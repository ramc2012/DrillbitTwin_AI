"""Dynamic Gas Blending skid (DGB) readings, interpreted on the edge server.

What this module is responsible for
-----------------------------------
* Reading the gas skid's instruments by device name from stored telemetry.
* Working out each valve's position from its two separate limit contacts, so a valve that is
  between positions, or wired wrong, is reported as such instead of being called open or closed.
* Totalling gas volume over a period, both from the skid's cumulative counter and by integrating
  the mass flow, and surviving a counter reset or rollover.
* Converting gas volume to its diesel equivalent using the calorific values already written into
  the DGB Savings dashboard, not a formula invented here.

What this module deliberately does not do
-----------------------------------------
* It never writes to the skid. Every query below is a read of stored telemetry.
* It never fills a gap with an estimate, and never substitutes zero for a missing reading. A
  channel with no data reads as None and is reported as unavailable.
* It applies no alarm or trip threshold. Pressures and temperatures are reported as measured;
  deciding what is high or low is an engineering judgement that has not been supplied.
* It reports no cost or emission figure. Those need a price and an emission factor that have not
  been agreed, and the two dashboards disagree on the constants (see DIESEL_EQUIVALENT below).
"""

import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from db_models import ModbusDevice, SystemPreference, User
from auth.router import get_current_user

router = APIRouter(prefix="/gas-skid", tags=["gas-skid"])

DEVICE_TYPE = "dgb"

# A reading older than this is reported as stale rather than current. The skid is polled on the
# device's own interval; four missed polls at the default 1 s is the same rule the power packs use.
STALE_AFTER_S = 15.0

# Analogue channels, in the order an operator reads them.
ANALOGUE_FIELDS = [
    "gas_inlet_pressure_psi",
    "gas_inlet_temperature_c",
    "cascade_inlet_pressure_psi",
    "skid_outlet_pressure_psi",
    "skid_outlet_temperature_c",
    "heater_outlet_temperature_c",
    "heater_control_temperature_c",
    "skid_outlet_mass_flow_m3h",
    "cumulative_gas_flow_m3",
]

# Each valve has two contacts. Both are read, and the pair decides the state.
VALVES = [
    ("esd_101_inlet", "Gas inlet shut-off ESD-101"),
    ("esd_101a_cascade_inlet", "Cascade inlet ESD-101A"),
    ("esd_102_skid_outlet", "Skid outlet shut-off ESD-102"),
    ("bdv_101_blowdown", "Blowdown BDV-101"),
    ("bdv_102_outlet_blowdown", "Skid outlet blowdown BDV-102"),
    ("lcv_101_kod_drain", "KOD-101 drain LCV-101"),
    ("lcv_102_filter_drain", "Filter CF-101A drain LCV-102"),
    ("lcv_103_condensate_drain", "Condensate tank drain LCV-103"),
]

OPEN, CLOSED, TRAVELLING, CONTACT_FAULT, UNKNOWN = "open", "closed", "travelling", "contact_fault", "unknown"

# Calorific values as written into the DGB Savings dashboard's own query. They are kept here as
# defaults only, and each can be overridden in system preferences. The dashboard contains a second
# panel that performs the same conversion with different constants supplied as dashboard variables,
# so these two can disagree; the value in use is always reported alongside the result.
DIESEL_EQUIVALENT = {
    "diesel_density_kg_per_l": 0.832,   # dashboard: dieselDensity
    "diesel_cv_kj_per_kg": 42700.0,     # dashboard: dieselCV
    "gas_cv_kj_per_m3": 48000.0,        # dashboard: gasCV
}

# A counter that falls by more than this is treated as a reset rather than a negative flow.
COUNTER_RESET_TOLERANCE_M3 = 0.0
# Gaps longer than this are not bridged when integrating flow; the volume in the gap is unknown.
MAX_CREDITED_GAP_S = 60.0


def _naive_utc(moment: datetime) -> datetime:
    """Timestamps are stored without a zone; keep everything in UTC and strip the marker."""
    if moment.tzinfo is not None:
        moment = moment.astimezone(timezone.utc).replace(tzinfo=None)
    return moment


def _moment(value) -> Optional[datetime]:
    """The time of a stored row. The history layer hands times over as ISO text."""
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    return _naive_utc(value) if isinstance(value, datetime) else None


def _window_rows(device: ModbusDevice, hours: float) -> List[Dict[str, Any]]:
    from services.timescale import TimescaleWrapper
    now = datetime.now(timezone.utc)
    return TimescaleWrapper().query_device_window(device.name, now - timedelta(hours=hours), now) or []


def _preference(db: Session, key: str, fallback: float) -> float:
    row = db.query(SystemPreference).filter(SystemPreference.key == key).first()
    if not row or row.value in (None, ""):
        return fallback
    try:
        return float(row.value)
    except (TypeError, ValueError):
        return fallback


def constants(db: Session) -> Dict[str, Any]:
    """The conversion constants actually in use, and where each came from."""
    out = {}
    for key, fallback in DIESEL_EQUIVALENT.items():
        value = _preference(db, f"gas_skid.{key}", fallback)
        out[key] = {"value": value,
                    "source": "configured" if value != fallback else "DGB Savings dashboard default"}
    return out


def valve_state(open_contact: Any, closed_contact: Any) -> str:
    """Position of one valve, from its open and closed limit contacts.

    Both contacts made, or neither made, is a real and useful distinction: the first means the
    feedback is contradictory, the second means the valve is between positions. Neither is
    reported as open or closed.
    """
    if open_contact is None or closed_contact is None:
        return UNKNOWN
    made_open, made_closed = bool(open_contact), bool(closed_contact)
    if made_open and not made_closed:
        return OPEN
    if made_closed and not made_open:
        return CLOSED
    if made_open and made_closed:
        return CONTACT_FAULT
    return TRAVELLING


def skid_device(db: Session) -> Optional[ModbusDevice]:
    for device in db.query(ModbusDevice).all():
        if getattr(device, "device_type", None) == DEVICE_TYPE:
            return device
    return None


def read_skid(db: Session, device: ModbusDevice, influx=None) -> Dict[str, Any]:
    """Latest reading for every configured channel, plus each valve's position."""
    if influx is None:
        from services.timescale import TimescaleWrapper
        influx = TimescaleWrapper()
    raw = influx.query_device_latest(device.name, "modbus") or {}

    sample_at = _moment(raw.get("time") or raw.get("_time"))
    age_s = None
    if sample_at is not None:
        age_s = max(0.0, (_naive_utc(datetime.now(timezone.utc)) - sample_at).total_seconds())

    configured = {r.field_name for r in (device.registers or [])}
    analogue = {}
    for name in ANALOGUE_FIELDS:
        value = raw.get(name)
        analogue[name] = {
            "value": value if isinstance(value, (int, float)) else None,
            "configured": name in configured,
        }

    valves = []
    for prefix, description in VALVES:
        open_fb, closed_fb = raw.get(prefix + "_open_fb"), raw.get(prefix + "_closed_fb")
        valves.append({
            "key": prefix,
            "description": description,
            "state": valve_state(open_fb, closed_fb),
            "open_contact": None if open_fb is None else bool(open_fb),
            "closed_contact": None if closed_fb is None else bool(closed_fb),
            "configured": (prefix + "_open_fb") in configured and (prefix + "_closed_fb") in configured,
        })

    if sample_at is None:
        status = "no_data"
    elif age_s is not None and age_s > STALE_AFTER_S:
        status = "stale"
    else:
        status = "live"

    return {
        "device": device.name,
        "status": status,
        "sample_at": sample_at.isoformat() if sample_at is not None else None,
        "age_s": age_s,
        "analogue": analogue,
        "valves": valves,
        "channels_configured": len(configured),
        "channels_expected": len(ANALOGUE_FIELDS) + 2 * len(VALVES),
    }


def counter_volume(rows: List[Dict[str, Any]], field: str = "cumulative_gas_flow_m3") -> Dict[str, Any]:
    """Gas volume over the rows, from the skid's own cumulative counter.

    A counter that falls is treated as a reset: the rise up to that point is kept and counting
    resumes from the new value, so a reset does not subtract from the total or produce a negative.
    """
    total, resets, previous = 0.0, 0, None
    samples = 0
    for row in rows:
        value = row.get(field)
        if not isinstance(value, (int, float)):
            continue
        samples += 1
        if previous is not None:
            step = value - previous
            if step >= -COUNTER_RESET_TOLERANCE_M3:
                total += max(0.0, step)
            else:
                resets += 1          # counter went backwards: a reset, not negative flow
        previous = value
    return {"volume_m3": round(total, 4) if samples else None,
            "samples": samples, "counter_resets": resets}


def integrated_volume(rows: List[Dict[str, Any]], field: str = "skid_outlet_mass_flow_m3h") -> Dict[str, Any]:
    """Gas volume over the rows, by integrating the mass flow.

    Flow is held across each interval and gaps longer than MAX_CREDITED_GAP_S are not bridged, so
    a period with no telemetry contributes nothing rather than being filled in.
    """
    total, samples, skipped_gap_s = 0.0, 0, 0.0
    previous_time, previous_flow = None, None
    for row in rows:
        moment = _moment(row.get("time") or row.get("_time"))
        flow = row.get(field)
        if moment is None or not isinstance(flow, (int, float)):
            continue
        # A longer window arrives as averages; consecutive averages are not a gap.
        bridged = max(MAX_CREDITED_GAP_S, 1.5 * (row.get("_interval_ms") or 0) / 1000.0)
        samples += 1
        if previous_time is not None and previous_flow is not None:
            elapsed = (moment - previous_time).total_seconds()
            if 0 < elapsed <= bridged:
                total += previous_flow * elapsed / 3600.0     # m³/h × h = m³
            elif elapsed > bridged:
                skipped_gap_s += elapsed
        previous_time, previous_flow = moment, flow
    return {"volume_m3": round(total, 4) if samples else None,
            "samples": samples, "uncounted_gap_s": round(skipped_gap_s, 1)}


def diesel_equivalent_litres(volume_m3: Optional[float], values: Dict[str, float]) -> Optional[float]:
    """Diesel volume carrying the same energy as the gas, by the DGB Savings dashboard's formula.

        litres = gas_m3 × gas_cv_kj_per_m3 / (diesel_density_kg_per_l × diesel_cv_kj_per_kg)
    """
    if volume_m3 is None:
        return None
    diesel_kj_per_litre = values["diesel_density_kg_per_l"] * values["diesel_cv_kj_per_kg"]
    if diesel_kj_per_litre <= 0:
        return None
    return round(volume_m3 * values["gas_cv_kj_per_m3"] / diesel_kj_per_litre, 3)


@router.get("/status")
def status(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    device = skid_device(db)
    if device is None:
        return {"configured": False,
                "detail": "No gas blending skid device is configured in Modbus Configuration."}
    if not device.ip_address:
        return {"configured": True, "device": device.name, "status": "not_connected",
                "detail": f"'{device.name}' has no IP address, so the collector skips it.",
                "channels_configured": len(device.registers or []),
                "channels_expected": len(ANALOGUE_FIELDS) + 2 * len(VALVES)}
    return {"configured": True, **read_skid(db, device)}


@router.get("/totals")
def totals(hours: float = 24.0, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Gas volume over the period, both ways, and its diesel equivalent."""
    if not 0 < hours <= 31 * 24:
        raise HTTPException(422, "hours must be greater than 0 and at most 744")
    device = skid_device(db)
    if device is None:
        return {"configured": False,
                "detail": "No gas blending skid device is configured in Modbus Configuration."}
    rows = _window_rows(device, hours)

    by_counter = counter_volume(rows)
    by_flow = integrated_volume(rows)
    values = constants(db)
    plain = {k: v["value"] for k, v in values.items()}

    return {
        "configured": True,
        "device": device.name,
        "hours": hours,
        "by_counter": {**by_counter,
                       "diesel_equivalent_l": diesel_equivalent_litres(by_counter["volume_m3"], plain)},
        "by_flow_integral": {**by_flow,
                             "diesel_equivalent_l": diesel_equivalent_litres(by_flow["volume_m3"], plain)},
        "constants": values,
        "primary": "by_counter",
        "note": "Use by_counter as the figure of record. The skid's own totaliser accumulates "
                "continuously at the meter's sample rate, while the integrated flow can only see "
                "polled samples and credits nothing across a gap, so it reads low whenever "
                "telemetry is interrupted. Both are reported because a persistent difference "
                "between them points at a metering or collection problem worth investigating.",
    }


@router.get("/series")
def series(hours: float = 6.0, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Analogue channels over time, with gaps preserved."""
    if not 0 < hours <= 31 * 24:
        raise HTTPException(422, "hours must be greater than 0 and at most 744")
    device = skid_device(db)
    if device is None:
        return {"configured": False, "points": []}
    rows = _window_rows(device, hours)
    points = []
    for row in rows:
        moment = _moment(row.get("time") or row.get("_time"))
        if moment is None:
            continue
        reading = {name: (row.get(name) if isinstance(row.get(name), (int, float)) else None)
                   for name in ANALOGUE_FIELDS}
        points.append({"time": moment.isoformat(), **reading})
    return {"configured": True, "device": device.name, "hours": hours,
            "fields": ANALOGUE_FIELDS, "points": points}
