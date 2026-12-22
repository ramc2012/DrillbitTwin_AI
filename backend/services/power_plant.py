"""Power plant (CAT EMCP 4.4) analytics, computed on the edge server.

What this module is responsible for
-----------------------------------
* Reading each power pack separately, by device name, so four controllers that publish identical
  field names stay four distinct generators.
* Translating CAT channel names into the names the Gen Set and Energy pages already read.
* Classifying each generator into exactly one operating state at any instant, and accumulating the
  time spent in each state without any overlap between them.
* Accumulating runtime and energy here, on the server, and writing them down so a restart continues
  the same totals instead of starting again from zero.

What this module deliberately does not do
-----------------------------------------
* It never writes to a controller. Every query below is a read of stored telemetry.
* It never fills a gap with an estimate. A generator with no fresh data is "unknown", not
  "stopped", and time spent unknown is counted as unknown.
* It applies no operating threshold that an engineer has not configured. The only division it makes
  on its own is load greater than zero against load equal to zero, which is a physical fact rather
  than a judgement. The low-load band is reported only once a threshold has been entered.
* It reports no fuel figure at all unless a fuel channel has been configured and verified.
"""

import json
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import SessionLocal, get_db
from db_models import (
    GeneratorRuntimeTotal,
    GeneratorStateSpan,
    ModbusDevice,
    SystemPreference,
    User,
)
from auth.router import get_current_user
from services.telegraf_sync import GENERATOR_SLOTS, is_generator_device

router = APIRouter(prefix="/power-plant", tags=["power-plant"])

# ── Operating states ──────────────────────────────────────────────────────────
# Exactly one of these holds at any instant for any one generator, so the five durations always add
# up to the wall-clock time observed and never overlap.
RUNNING_LOADED = "running_loaded"
RUNNING_LOW_LOAD = "running_low_load"
RUNNING_UNLOADED = "running_unloaded"
STOPPED = "stopped"
UNKNOWN = "unknown"
STATES = (RUNNING_LOADED, RUNNING_LOW_LOAD, RUNNING_UNLOADED, STOPPED, UNKNOWN)
RUNNING_SET = {RUNNING_LOADED, RUNNING_LOW_LOAD, RUNNING_UNLOADED}

# The controller publishes energy in a pair of 16-bit registers at 1 kWh per bit. Cat documents
# the valid range as 0 to 4,211,081,215 kWh (LEBE0010 Appendix A, register 144); readings above
# that are status codes rather than measurements. A wrap is therefore treated as happening at the
# top of the documented range, not at the full 32-bit span. Cat does not document what the counter
# does when it reaches that value, so a wrap is only inferred when a reading near the top is
# followed by one near zero; anything else that goes backwards is recorded as a reset.
COUNTER_SPAN_KWH = 4211081216.0

STATE_LABELS = {
    RUNNING_LOADED: "Running - on load",
    RUNNING_LOW_LOAD: "Running - low load",
    RUNNING_UNLOADED: "Running - no load",
    STOPPED: "Stopped",
    UNKNOWN: "No data",
}
TOTAL_COLUMNS = {
    RUNNING_LOADED: "running_loaded_s",
    RUNNING_LOW_LOAD: "running_low_load_s",
    RUNNING_UNLOADED: "running_unloaded_s",
    STOPPED: "stopped_s",
    UNKNOWN: "unknown_s",
}

# How long a reading stays usable. A power pack is polled every 5 s by default, so four missed polls
# means the controller is not answering and the generator becomes "unknown" rather than keeping its
# last state. This is a freshness window for the data link, not an operating limit on the machine.
MISSED_POLLS_BEFORE_UNKNOWN = 4
DEFAULT_POLL_SECONDS = 5.0
MIN_STALE_WINDOW_S = 15.0

# Longest gap between two samples that may be credited to the state held before it. A longer gap
# (the server was down, the collector was stopped) is credited to "unknown", so runtime totals are
# never inflated by time nobody observed.
MAX_CREDITED_GAP_S = 60.0

SAMPLE_INTERVAL_S = 5.0        # how often the accumulator thread takes a reading
PERSIST_INTERVAL_S = 30.0      # how often totals are written down

LOW_LOAD_PREFERENCE_KEY = "power_plant_low_load_pct"       # superseded by STATE_CONFIG_KEY
STATE_CONFIG_KEY = "power_plant_state_config"
FUEL_PREFERENCE_KEY = "power_plant_fuel_channels"

# Operating bands, in percent of generator load as the controller reports it. These values were
# specified by the rig; they are starting values and every one of them is editable, per rig and
# per generator, without touching code.
#   load < no_load_below_pct              -> running, no load
#   no_load_below_pct <= load < low_load_below_pct  -> running, low load
#   load >= low_load_below_pct            -> running, on load
# hysteresis_pct widens the band the generator is already in, so a reading sitting on a boundary
# does not flip the state back and forth.
# confirm_seconds is how long a new state has to hold before it is recorded. Below that the
# previous state stands, so one odd sample cannot open a span of its own. The default is three
# sampling intervals.
DEFAULT_STATE_CONFIG = {
    "no_load_below_pct": 5.0,
    "low_load_below_pct": 30.0,
    "hysteresis_pct": 2.0,
    "confirm_seconds": 15.0,
    "shift_hours": 12,          # rig shift length, for the shift totals
    "shift_start_hour": 6,      # first shift starts at 06:00 local rig time
    "slots": {},                # optional per-slot overrides, e.g. {"gs1": {"rated_power_kw": 1100}}
}

# The rig works to Indian Standard Time, so a "day", a "shift", a "week" and a "month" are counted
# on that clock and not on UTC. Stored timestamps stay UTC throughout.
RIG_TIMEZONE = "Asia/Kolkata"

# ── CAT channel -> the names the Gen Set and Energy pages read ────────────────
# Left: the field name collected from the controller. Right: the key the existing pages look for.
# Nothing is renamed in the database; this is a presentation mapping applied when the data is read.
CHANNEL_MAP = {
    "active_power_kw": "active_power_in_use",
    "reactive_power_kvar": "react_power_in_use",
    "apparent_power_kva": "total_apparant_power",
    "generator_frequency_hz": "frequency",
    "generator_voltage_v": "voltage",
    "voltage_ry_v": "voltage_l1_l2",
    "voltage_yb_v": "voltage_l2_l3",
    "voltage_br_v": "voltage_l3_l1",
    "current_r_a": "current_l1",
    "current_y_a": "current_l2",
    "current_b_a": "current_l3",
    "generator_current_a": "generator_current",
    "power_factor": "power_factor",
    "generator_load_pct": "load_percent",
    "engine_rpm": "speed",
    "engine_coolant_temp_c": "coolant_temp",
    "engine_oil_temp_c": "oil_temp",
    "engine_oil_pressure_kpa": "oil_pressure_kpa",
    "battery_voltage_v": "battery_voltage",
    "fuel_level_pct": "fuel_level",
    "engine_hours": "run_hours",
    "energy_exported_kwh": "tot_power_exported",
}

# Channels that would let a fuel figure be reported. None of these is part of the CAT EMCP 4.4
# register set supplied for this rig, so fuel stays unavailable until one is configured.
FUEL_RATE_CHANNELS = ("fuel_rate_lph", "fuel_rate", "InstFuelCons")
FUEL_TOTAL_CHANNELS = ("fuel_used_l", "total_fuel_consumption", "TotalFuelCons")


def _utc_now():
    return datetime.now(timezone.utc)


def _naive_utc(value: datetime) -> datetime:
    """UTC with the tzinfo removed, for the timestamp columns.

    The span and total columns are "timestamp without time zone". Handing the driver an aware
    datetime lets it convert to the server's local zone on the way in, which then reads back as a
    time in the future and makes every elapsed interval negative. Everything stored here is UTC,
    and is written without a zone so it reads back as the same instant.
    """
    if value.tzinfo is None:
        return value
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def _as_utc(value):
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _number(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed == parsed and parsed not in (float("inf"), float("-inf")) else None


# ── Configuration read from the database (never guessed) ──────────────────────

def _preference(db: Session, key: str):
    row = db.query(SystemPreference).filter(SystemPreference.key == key).first()
    if not row:
        return None
    try:
        return json.loads(row.value)
    except (TypeError, ValueError):
        return row.value


def state_config(db: Session) -> Dict[str, Any]:
    """The operating bands and timings in force, with anything unset falling back to the defaults."""
    stored = _preference(db, STATE_CONFIG_KEY)
    cfg = dict(DEFAULT_STATE_CONFIG)
    cfg["slots"] = dict(DEFAULT_STATE_CONFIG["slots"])
    if isinstance(stored, dict):
        for key, value in stored.items():
            if key == "slots" and isinstance(value, dict):
                cfg["slots"] = value
            elif key in cfg and _number(value) is not None:
                cfg[key] = _number(value)
    # An older deployment may still hold only the single low-load number.
    legacy = _number(_preference(db, LOW_LOAD_PREFERENCE_KEY))
    if legacy is not None and (not isinstance(stored, dict) or "low_load_below_pct" not in stored):
        cfg["low_load_below_pct"] = legacy
    if cfg["no_load_below_pct"] > cfg["low_load_below_pct"]:
        cfg["no_load_below_pct"] = cfg["low_load_below_pct"]
    return cfg


def low_load_threshold_pct(db: Session) -> Optional[float]:
    """Kept for callers that only want the low-load boundary."""
    return state_config(db)["low_load_below_pct"]


def generator_devices(db: Session) -> List[ModbusDevice]:
    devices = [d for d in db.query(ModbusDevice).all() if is_generator_device(d)]
    return sorted(devices, key=lambda d: (d.generator_slot or "zz", d.id))


def _slot_devices(db: Session) -> Dict[str, ModbusDevice]:
    mapped = {}
    for device in generator_devices(db):
        if device.generator_slot in GENERATOR_SLOTS:
            mapped[device.generator_slot] = device
    return mapped


def _stale_window(device: Optional[ModbusDevice]) -> float:
    interval = DEFAULT_POLL_SECONDS
    raw = (getattr(device, "poll_interval", None) or "").strip().lower() if device else ""
    if raw.endswith("ms"):
        interval = _number(raw[:-2]) or (DEFAULT_POLL_SECONDS * 1000.0)
        interval = interval / 1000.0
    elif raw.endswith("s"):
        interval = _number(raw[:-1]) or DEFAULT_POLL_SECONDS
    return max(MIN_STALE_WINDOW_S, interval * MISSED_POLLS_BEFORE_UNKNOWN)


# ── Reading one generator ─────────────────────────────────────────────────────

def read_generator(db: Session, device: ModbusDevice, influx=None) -> Dict[str, Any]:
    """Latest readings for one power pack, by device name, with page-ready names.

    A value is reported only while it is fresh. A value that has aged out is reported as absent,
    not as its last known number, so a dead link cannot look like a steady reading.
    """
    if influx is None:
        from services.timescale import TimescaleWrapper
        influx = TimescaleWrapper()

    raw = influx.query_device_latest(device.name, "modbus") or {}
    quality = raw.get("_quality", {}) or {}
    window = _stale_window(device)
    now = _utc_now()

    values: Dict[str, Any] = {}
    newest: Optional[datetime] = None
    for source_field, page_key in CHANNEL_MAP.items():
        entry = quality.get(source_field)
        if not entry:
            continue
        stamp = entry.get("timestamp")
        try:
            sampled = datetime.fromisoformat(str(stamp).replace("Z", "+00:00")) if stamp else None
        except ValueError:
            sampled = None
        sampled = _as_utc(sampled)
        if sampled is None:
            continue
        newest = sampled if newest is None or sampled > newest else newest
        if (now - sampled).total_seconds() > window:
            continue                      # aged out: report nothing rather than a stale number
        value = raw.get(source_field)
        if value is None:
            value = entry.get("last_value")
        value = _number(value)
        if value is not None:
            values[page_key] = value

    # Average phase current, computed here so every page shows the same figure.
    phases = [values.get(key) for key in ("current_l1", "current_l2", "current_l3")]
    present = [p for p in phases if p is not None]
    if len(present) == 3:
        values["average_current"] = sum(present) / 3.0

    connected = bool(values)
    values["_device_name"] = device.name
    values["_slot"] = device.generator_slot
    values["_connected"] = connected
    values["_sampled_at"] = newest.isoformat() if newest else None
    values["_stale_window_s"] = window

    # "online" is derived, and only where there is something to derive it from.
    speed = values.get("speed")
    power = values.get("active_power_in_use")
    if speed is not None:
        values["online"] = 1 if speed > 0 else 0
    elif power is not None:
        values["online"] = 1 if power > 0 else 0

    ranges = _display_ranges(device)
    if ranges:
        values["display_ranges"] = ranges
    return values


def _display_ranges(device: ModbusDevice) -> Dict[str, Dict[str, float]]:
    """Bar and dial scales, taken only from limits an engineer entered against the register.

    Nothing is derived from the encoding range of the register, because the range a CAT channel can
    encode says nothing about the range this machine actually works over.
    """
    ranges = {}
    for register in device.registers or []:
        page_key = CHANNEL_MAP.get(register.field_name)
        if not page_key:
            continue
        low, high = register.min_value, register.max_value
        if high is None:
            continue
        ranges[page_key] = {"min": float(low) if low is not None else 0.0, "max": float(high)}
    return ranges


def fuel_availability(db: Session, device: ModbusDevice) -> Dict[str, Any]:
    """Whether a fuel figure may be shown for this generator, and why not when it may not.

    Fuel burn and kWh per litre are only meaningful from a measured fuel rate or a fuel totaliser.
    Neither can be derived from load, power or running hours, so when no such channel is configured
    this reports unavailable and the pages show nothing instead of an estimate.
    """
    configured = {r.field_name for r in (device.registers or [])}
    rate = next((c for c in FUEL_RATE_CHANNELS if c in configured), None)
    total = next((c for c in FUEL_TOTAL_CHANNELS if c in configured), None)
    verified = _preference(db, FUEL_PREFERENCE_KEY) or {}
    slot_verified = bool(isinstance(verified, dict) and verified.get(device.generator_slot))
    if not rate and not total:
        return {
            "available": False,
            "reason": "No fuel rate or fuel totaliser channel is configured on this controller. "
                      "The CAT EMCP 4.4 register set in use reports fuel level only, which cannot "
                      "give consumption or efficiency.",
        }
    if not slot_verified:
        return {
            "available": False,
            "reason": f"A fuel channel is configured ({rate or total}) but has not been verified "
                      "against a measured fill or flow meter.",
        }
    return {"available": True, "rate_channel": rate, "total_channel": total}


# ── State classification ──────────────────────────────────────────────────────

def load_percent_for(values: Dict[str, Any], slot_cfg: Dict[str, Any]) -> Optional[float]:
    """Generator load in percent.

    Taken from the controller where it reports it. Where it does not, it is worked out from active
    power against a rating an engineer has entered. With neither, there is no load percentage, and
    no band can be applied to it: nothing is assumed about the size of the machine.
    """
    reported = _number(values.get("load_percent"))
    if reported is not None:
        return reported
    rated = _number((slot_cfg or {}).get("rated_power_kw"))
    power = _number(values.get("active_power_in_use"))
    if rated and rated > 0 and power is not None:
        return (power / rated) * 100.0
    return None


def classify(values: Dict[str, Any], cfg: Any = None, current_state: Optional[str] = None,
             slot_cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """The state this generator is in now, before confirmation.

    Order matters. Anything missing, non-numeric or past its freshness window is UNKNOWN, decided
    first, so a generator that has stopped answering is never reported as stopped - which would
    read as a deliberate shutdown rather than a dead link.

    Hysteresis widens whichever band the generator is already in, so a load sitting exactly on a
    boundary does not flip the state back and forth.
    """
    if isinstance(cfg, (int, float)) or cfg is None:          # older callers passed a bare number
        cfg = dict(DEFAULT_STATE_CONFIG, low_load_below_pct=_number(cfg) or DEFAULT_STATE_CONFIG["low_load_below_pct"])
    no_load_pct = float(cfg["no_load_below_pct"])
    low_load_pct = float(cfg["low_load_below_pct"])
    hysteresis = max(0.0, float(cfg.get("hysteresis_pct") or 0.0))

    if not values.get("_connected"):
        return {"state": UNKNOWN, "why": "no fresh data from the controller", "load_pct": None}

    speed = _number(values.get("speed"))
    power = _number(values.get("active_power_in_use"))

    if speed is None and power is None:
        return {"state": UNKNOWN, "why": "neither engine speed nor active power is being reported",
                "load_pct": None}

    running = (speed is not None and speed > 0) or (power is not None and power > 0)
    if not running:
        if speed is None:
            return {"state": UNKNOWN, "why": "engine speed is not reported and active power is zero",
                    "load_pct": None}
        return {"state": STOPPED, "why": "engine speed is zero", "load_pct": 0.0}

    load = load_percent_for(values, slot_cfg or {})
    if load is None:
        if power is not None and power <= 0:
            return {"state": RUNNING_UNLOADED, "why": "engine running, active power zero", "load_pct": None}
        return {"state": UNKNOWN,
                "why": "engine running but load percentage is not reported and no rating is configured",
                "load_pct": None}

    # Hysteresis: the band in force keeps the generator until the reading clears the boundary by
    # the configured margin.
    no_edge, low_edge = no_load_pct, low_load_pct
    if current_state == RUNNING_UNLOADED:
        no_edge = no_load_pct + hysteresis
    elif current_state == RUNNING_LOW_LOAD:
        no_edge = no_load_pct - hysteresis
        low_edge = low_load_pct + hysteresis
    elif current_state == RUNNING_LOADED:
        low_edge = low_load_pct - hysteresis

    if load < no_edge:
        return {"state": RUNNING_UNLOADED,
                "why": f"engine running, load {load:.1f}% is below the no-load threshold of {no_load_pct:.1f}%",
                "load_pct": load}
    if load < low_edge:
        return {"state": RUNNING_LOW_LOAD,
                "why": f"engine running, load {load:.1f}% is between {no_load_pct:.1f}% and {low_load_pct:.1f}%",
                "load_pct": load}
    return {"state": RUNNING_LOADED,
            "why": f"engine running, load {load:.1f}% at or above {low_load_pct:.1f}%"
                   + (f", active power {power:.1f} kW" if power is not None else ""),
            "load_pct": load}


# ── Accumulating state time and energy, and writing it down ───────────────────

class PowerPlantAccumulator:
    """Keeps the per-slot ledger of state time and energy on the server.

    The ledger is a chain of spans that touch but never overlap: when the state changes the open
    span is closed at that instant and the next one starts at the same instant, so the five state
    durations sum to the observed time exactly once.

    A state stands until a reading contradicts it. The interval between two samples is therefore
    credited to the state that was already established over it, and the change is recorded at the
    moment it was first observed. A generator seen stopped at 10:00:00 and running at 10:00:05 is
    credited with five more seconds stopped, not five seconds running: running time is never
    claimed for an interval in which nothing confirmed it.
    """

    def __init__(self):
        self._lock = threading.Lock()
        self._thread = None
        self._stop = threading.Event()
        self._last_persist = 0.0
        self.last_error: Optional[str] = None
        self.last_run_at: Optional[str] = None

    # -- one sample ----------------------------------------------------------
    def sample(self, db: Session, now: Optional[datetime] = None) -> Dict[str, Any]:
        now = now or _utc_now()
        from services.timescale import TimescaleWrapper
        influx = TimescaleWrapper()
        devices = _slot_devices(db)
        cfg = state_config(db)
        observed = {}

        for slot in GENERATOR_SLOTS:
            device = devices.get(slot)
            if device is None:
                continue
            total = db.query(GeneratorRuntimeTotal).filter(GeneratorRuntimeTotal.slot == slot).first()
            values = read_generator(db, device, influx)
            verdict = classify(values, cfg, total.last_state if total else None, cfg["slots"].get(slot))
            power = _number(values.get("active_power_in_use")) or 0.0
            counter = _number(values.get("tot_power_exported"))
            observed[slot] = self._advance(db, slot, device.name, verdict["state"], power, now,
                                           cfg, counter)
            observed[slot]["why"] = verdict["why"]
            observed[slot]["candidate"] = verdict["state"]
        db.commit()
        self.last_run_at = now.isoformat()
        return observed

    def _advance(self, db: Session, slot: str, device_name: str, state: str,
                 power_kw: float, now: datetime, cfg: Optional[Dict[str, Any]] = None,
                 counter_kwh: Optional[float] = None) -> Dict[str, Any]:
        cfg = cfg or DEFAULT_STATE_CONFIG
        total = db.query(GeneratorRuntimeTotal).filter(GeneratorRuntimeTotal.slot == slot).first()
        if total is None:
            total = GeneratorRuntimeTotal(slot=slot, device_name=device_name)
            db.add(total)
            db.flush()

        # ── confirmation ───────────────────────────────────────────────────────
        # A state has to hold for confirm_seconds before it is recorded. Until then the previous
        # one stands, so one odd reading cannot open a span of its own. UNKNOWN is the exception:
        # a controller that has stopped answering is recorded straight away rather than being held
        # as running for a further confirmation window.
        confirmed = total.last_state
        confirm_seconds = max(0.0, float(cfg.get("confirm_seconds") or 0.0))
        if confirmed is None or state == confirmed or state == UNKNOWN or confirm_seconds <= 0:
            total.pending_state, total.pending_since = None, None
            state_to_record = state
        else:
            if total.pending_state != state:
                total.pending_state, total.pending_since = state, _naive_utc(now)
            held = (now - _as_utc(total.pending_since)).total_seconds() if total.pending_since else 0.0
            if held >= confirm_seconds:
                total.pending_state, total.pending_since = None, None
                state_to_record = state
            else:
                state_to_record = confirmed
        state = state_to_record

        last_at = _as_utc(total.last_sample_at)
        elapsed = (now - last_at).total_seconds() if last_at else 0.0
        if elapsed < 0:
            elapsed = 0.0

        open_span = (
            db.query(GeneratorStateSpan)
            .filter(GeneratorStateSpan.slot == slot, GeneratorStateSpan.ended_at.is_(None))
            .order_by(GeneratorStateSpan.started_at.desc())
            .first()
        )

        if elapsed > 0 and last_at is not None:
            if elapsed > MAX_CREDITED_GAP_S:
                # Nobody was watching for this long. Credit it to unknown, under its own span, so
                # the gap is visible in the history instead of silently extending a running state.
                if open_span is not None:
                    self._close(open_span, _naive_utc(last_at), total)
                    open_span = None
                gap = GeneratorStateSpan(
                    slot=slot, device_name=device_name, state=UNKNOWN,
                    started_at=_naive_utc(last_at), ended_at=_naive_utc(now),
                    seconds=elapsed, energy_kwh=0.0, samples=0,
                )
                db.add(gap)
                total.unknown_s = (total.unknown_s or 0.0) + elapsed
            elif open_span is not None:
                # Credit the gap to the state that was held over it, and the energy with it, at the
                # power that was known over that interval rather than the reading that ends it.
                held_power = float(total.last_power_kw or 0.0)
                energy = max(0.0, held_power) * (elapsed / 3600.0) if open_span.state in (
                    RUNNING_LOADED, RUNNING_LOW_LOAD, RUNNING_UNLOADED) else 0.0
                open_span.seconds = (open_span.seconds or 0.0) + elapsed
                open_span.energy_kwh = (open_span.energy_kwh or 0.0) + energy
                open_span.samples = (open_span.samples or 0) + 1
                column = TOTAL_COLUMNS[open_span.state]
                setattr(total, column, (getattr(total, column) or 0.0) + elapsed)
                total.energy_kwh = (total.energy_kwh or 0.0) + energy

        if open_span is None or open_span.state != state:
            if open_span is not None:
                self._close(open_span, _naive_utc(now), total)
            open_span = GeneratorStateSpan(
                slot=slot, device_name=device_name, state=state,
                started_at=_naive_utc(now), ended_at=None, seconds=0.0, energy_kwh=0.0, samples=0,
            )
            db.add(open_span)

        open_span.device_name = device_name
        total.device_name = device_name
        self._advance_counter(total, counter_kwh)
        if state in RUNNING_SET and (total.last_state not in RUNNING_SET):
            total.starts = (total.starts or 0) + 1
        total.last_power_kw = float(power_kw or 0.0)
        total.last_state = state
        total.last_sample_at = _naive_utc(now)
        db.flush()
        return {
            "slot": slot,
            "state": state,
            "since": _as_utc(open_span.started_at).isoformat(),
            "seconds_in_state": float(open_span.seconds or 0.0),
        }

    @staticmethod
    def _advance_counter(total: GeneratorRuntimeTotal, counter_kwh: Optional[float]):
        """Follow the controller's own cumulative energy counter across rollover and reset.

        The counter is a 32-bit register, so it wraps. It is also zeroed when a controller is
        replaced or its totals are cleared. A wrap is credited in full; anything else that goes
        backwards is treated as a reset and credited nothing, because the energy produced in that
        interval is not knowable. Both are counted so commissioning can see they happened.
        """
        if counter_kwh is None:
            return
        last = total.last_energy_counter
        if last is None:
            total.last_energy_counter = counter_kwh
            return
        delta = counter_kwh - last
        if delta >= 0:
            total.counter_energy_kwh = (total.counter_energy_kwh or 0.0) + delta
        elif last > COUNTER_SPAN_KWH * 0.9 and counter_kwh < COUNTER_SPAN_KWH * 0.1:
            total.counter_energy_kwh = (total.counter_energy_kwh or 0.0) + (COUNTER_SPAN_KWH - last) + counter_kwh
            total.counter_rollovers = (total.counter_rollovers or 0) + 1
        else:
            total.counter_resets = (total.counter_resets or 0) + 1
        total.last_energy_counter = counter_kwh

    @staticmethod
    def _close(span: GeneratorStateSpan, at: datetime, total: GeneratorRuntimeTotal):
        span.ended_at = at

    # -- background loop -----------------------------------------------------
    def _loop(self):
        while not self._stop.wait(SAMPLE_INTERVAL_S):
            db = SessionLocal()
            try:
                self.sample(db)
                self.last_error = None
            except Exception as error:               # never take the server down over analytics
                self.last_error = f"{type(error).__name__}: {error}"
                try:
                    db.rollback()
                except Exception:
                    pass
            finally:
                db.close()

    def start(self):
        with self._lock:
            if self._thread and self._thread.is_alive():
                return
            self._stop.clear()
            self._thread = threading.Thread(target=self._loop, name="power-plant-analytics", daemon=True)
            self._thread.start()

    def stop(self):
        self._stop.set()


accumulator = PowerPlantAccumulator()


def start_power_plant_analytics(db: Optional[Session] = None):
    """Start the accumulator, but only once a generator controller has been configured, and only when the Go server
    (server/plant.go) does not keep this ledger."""
    if os.getenv("GENERATOR_LEDGER") == "server":
        return False
    own = db is None
    db = db or SessionLocal()
    try:
        if not _slot_devices(db):
            return False
        accumulator.start()
        return True
    finally:
        if own:
            db.close()


# ── Read models for the API ───────────────────────────────────────────────────

def _rig_zone():
    from zoneinfo import ZoneInfo
    return ZoneInfo(RIG_TIMEZONE)


def period_bounds(period: str, cfg: Dict[str, Any], now: Optional[datetime] = None):
    """Start and end of the current day, shift, week or month on the rig's own clock.

    Boundaries are worked out in Indian Standard Time and then converted to UTC, so a "day" is the
    rig's day and not a UTC day. The conversion goes through the zone rather than a fixed offset,
    so this stays correct if the rig ever moves.
    """
    now = (now or _utc_now()).astimezone(_rig_zone())
    if period == "day":
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        end = start + timedelta(days=1)
    elif period == "shift":
        length = max(1, int(cfg.get("shift_hours") or 12))
        first = int(cfg.get("shift_start_hour") or 0) % 24
        anchor = now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(hours=first)
        if anchor > now:
            anchor -= timedelta(days=1)
        elapsed = int((now - anchor).total_seconds() // (length * 3600))
        start = anchor + timedelta(hours=length * elapsed)
        end = start + timedelta(hours=length)
    elif period == "week":
        start = (now - timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
        end = start + timedelta(days=7)
    elif period == "month":
        start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        end = (start + timedelta(days=32)).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    else:
        raise ValueError(f"unknown period {period}")
    return start.astimezone(timezone.utc), end.astimezone(timezone.utc), start, end


def spans_between(db: Session, slot: str, start: datetime, end: datetime) -> List[GeneratorStateSpan]:
    return (
        db.query(GeneratorStateSpan)
        .filter(GeneratorStateSpan.slot == slot)
        .filter(GeneratorStateSpan.started_at < _naive_utc(end))
        .filter((GeneratorStateSpan.ended_at.is_(None)) | (GeneratorStateSpan.ended_at > _naive_utc(start)))
        .order_by(GeneratorStateSpan.started_at)
        .all()
    )


def totals_between(db: Session, slot: str, start: datetime, end: datetime,
                   now: Optional[datetime] = None) -> Dict[str, Any]:
    """State time, energy and starts inside one window.

    Worked out from the stored spans every time it is asked for, clipping each span to the window
    and prorating its energy by the clipped fraction. It adds nothing to any running total, so
    asking for the same window twice gives the same answer twice: reading history can never
    inflate what has been accumulated.
    """
    now = now or _utc_now()
    durations = {state: 0.0 for state in STATES}
    energy = 0.0
    starts = 0
    previous_running = None
    for row in spans_between(db, slot, start, end):
        span_start = _as_utc(row.started_at)
        span_end = _as_utc(row.ended_at) or now
        full = (span_end - span_start).total_seconds()
        clipped_start = max(span_start, start)
        clipped_end = min(span_end, end)
        clipped = (clipped_end - clipped_start).total_seconds()
        if clipped <= 0:
            previous_running = row.state in RUNNING_SET
            continue
        durations[row.state] = durations.get(row.state, 0.0) + clipped
        if full > 0:
            energy += float(row.energy_kwh or 0.0) * min(1.0, clipped / full)
        running_now = row.state in RUNNING_SET
        if running_now and previous_running is False and span_start >= start:
            starts += 1
        previous_running = running_now
    observed = sum(durations.values())
    running_s = sum(durations[state] for state in RUNNING_SET)
    return {
        "from": start.isoformat(), "to": end.isoformat(),
        "durations_s": durations, "observed_s": observed, "running_s": running_s,
        "energy_kwh": energy, "starts": starts,
        "utilization_pct": (running_s / observed * 100.0) if observed > 0 else None,
        "loaded_share_pct": (durations[RUNNING_LOADED] / running_s * 100.0) if running_s > 0 else None,
    }


def _window_totals(db: Session, slot: str, hours: float = 24.0) -> Dict[str, Any]:
    """The last N hours, counted from the stored spans."""
    now = _utc_now()
    out = totals_between(db, slot, now - timedelta(hours=hours), now, now)
    out["hours"] = hours
    return out


def _totals_for(db: Session, slot: str) -> Dict[str, Any]:
    total = db.query(GeneratorRuntimeTotal).filter(GeneratorRuntimeTotal.slot == slot).first()
    durations = {state: float(getattr(total, TOTAL_COLUMNS[state]) or 0.0) if total else 0.0
                 for state in STATES}
    observed = sum(durations.values())
    return {
        "durations_s": durations,
        "labels": STATE_LABELS,
        "observed_s": observed,
        "energy_kwh": float(total.energy_kwh or 0.0) if total else 0.0,
        # The controller's own counter, carried across rollover and reset. Shown beside the
        # integrated figure so the two can be compared at commissioning.
        "counter_energy_kwh": float(total.counter_energy_kwh or 0.0) if total else 0.0,
        "counter_resets": int(total.counter_resets or 0) if total else 0,
        "counter_rollovers": int(total.counter_rollovers or 0) if total else 0,
        "starts": int(total.starts or 0) if total else 0,
        "last_state": total.last_state if total else None,
        "pending_state": total.pending_state if total else None,
        "last_sample_at": _as_utc(total.last_sample_at).isoformat() if total and total.last_sample_at else None,
        "running_s": durations[RUNNING_LOADED] + durations[RUNNING_LOW_LOAD] + durations[RUNNING_UNLOADED],
    }


def continuous_running(db: Session, slot: str, now: Optional[datetime] = None) -> Dict[str, Any]:
    """How long this generator has been running without a break, and since when.

    Counts back through consecutive running spans, so a set that moved from no load to on load
    without stopping is reported as one continuous run rather than two.
    """
    now = now or _utc_now()
    rows = (
        db.query(GeneratorStateSpan)
        .filter(GeneratorStateSpan.slot == slot)
        .order_by(GeneratorStateSpan.started_at.desc())
        .limit(500)
        .all()
    )
    if not rows or rows[0].state not in RUNNING_SET:
        return {"running": False, "seconds": 0.0, "since": None}
    since = _as_utc(rows[0].started_at)
    for row in rows[1:]:
        if row.state not in RUNNING_SET:
            break
        since = _as_utc(row.started_at)
    return {"running": True, "seconds": (now - since).total_seconds(), "since": since.isoformat()}


def power_plant_snapshot(db: Session) -> Dict[str, Any]:
    """Everything the generator pages need, device by device."""
    devices = _slot_devices(db)
    cfg = state_config(db)
    from services.timescale import TimescaleWrapper
    influx = TimescaleWrapper()
    periods = {name: period_bounds(name, cfg) for name in ("day", "shift", "week", "month")}

    generators = {}
    for slot in GENERATOR_SLOTS:
        device = devices.get(slot)
        if device is None:
            generators[slot] = {
                "configured": False,
                "state": UNKNOWN,
                "state_label": STATE_LABELS[UNKNOWN],
                "why": "no generator controller is assigned to this slot",
                "fuel": {"available": False, "reason": "no controller configured"},
                "totals": _totals_for(db, slot),
                "window_24h": _window_totals(db, slot),
                "data": {},
            }
            continue
        values = read_generator(db, device, influx)
        totals = _totals_for(db, slot)
        verdict = classify(values, cfg, totals.get("last_state"), cfg["slots"].get(slot))
        generators[slot] = {
            "configured": True,
            "device_name": device.name,
            "ip_address": device.ip_address,
            "enabled": bool(device.is_enabled),
            "connected": bool(values.get("_connected")),
            "sampled_at": values.get("_sampled_at"),
            "state": verdict["state"],
            "state_label": STATE_LABELS[verdict["state"]],
            "why": verdict["why"],
            "fuel": fuel_availability(db, device),
            "totals": totals,
            "window_24h": _window_totals(db, slot),
            "periods": {name: totals_between(db, slot, bounds[0], bounds[1])
                        for name, bounds in periods.items()},
            "continuous": continuous_running(db, slot),
            "load_pct": verdict.get("load_pct"),
            "data": values,
        }

    online = [g for g in generators.values() if g.get("state") in (RUNNING_LOADED, RUNNING_LOW_LOAD, RUNNING_UNLOADED)]
    powers = [_number(g["data"].get("active_power_in_use")) for g in generators.values() if g.get("configured")]
    powers = [p for p in powers if p is not None]
    reactive = [_number(g["data"].get("react_power_in_use")) for g in generators.values() if g.get("configured")]
    reactive = [r for r in reactive if r is not None]
    apparent = [_number(g["data"].get("total_apparant_power")) for g in generators.values() if g.get("configured")]
    apparent = [a for a in apparent if a is not None]

    return {
        "generators": generators,
        "plant": {
            "configured_count": sum(1 for g in generators.values() if g.get("configured")),
            "running_count": len(online),
            "total_active_power_kw": sum(powers) if powers else None,
            "reporting_active_power": len(powers),
            "total_reactive_power_kvar": sum(reactive) if reactive else None,
            "total_apparent_power_kva": sum(apparent) if apparent else None,
            "energy_kwh": sum(g["totals"]["energy_kwh"] for g in generators.values()),
            "energy_kwh_24h": sum(g["window_24h"]["energy_kwh"] for g in generators.values()),
        },
        "settings": {
            **{k: v for k, v in cfg.items() if k != "slots"},
            "slots": cfg["slots"],
            "low_load_threshold_pct": cfg["low_load_below_pct"],
            "low_load_configured": True,
            "max_credited_gap_s": MAX_CREDITED_GAP_S,
            "sample_interval_s": SAMPLE_INTERVAL_S,
            "timezone": RIG_TIMEZONE,
            "period_bounds": {name: {"from": b[0].isoformat(), "to": b[1].isoformat(),
                                     "local_from": b[2].isoformat(), "local_to": b[3].isoformat()}
                              for name, b in periods.items()},
        },
        "analytics": {
            "running": bool(accumulator._thread and accumulator._thread.is_alive()),
            "last_run_at": accumulator.last_run_at,
            "last_error": accumulator.last_error,
        },
        "server_time": _utc_now().isoformat(),
    }


def power_plant_latest(db: Session) -> Dict[str, Any]:
    """The gs1..gs4 blocks merged into /rig/latest.

    Returns an empty dictionary when no power pack is configured, so a rig without generator
    controllers sees exactly the payload it sees today.
    """
    devices = _slot_devices(db)
    if not devices:
        return {}
    cfg = state_config(db)
    from services.timescale import TimescaleWrapper
    influx = TimescaleWrapper()
    out: Dict[str, Any] = {}
    for slot, device in devices.items():
        values = read_generator(db, device, influx)
        total = db.query(GeneratorRuntimeTotal).filter(GeneratorRuntimeTotal.slot == slot).first()
        verdict = classify(values, cfg, total.last_state if total else None, cfg["slots"].get(slot))
        values["_state"] = verdict["state"]
        values["_state_label"] = STATE_LABELS[verdict["state"]]
        values["_why"] = verdict["why"]
        out[slot] = values
    return out


# ── Endpoints (all read-only) ─────────────────────────────────────────────────

@router.get("/status")
def get_power_plant_status(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    return power_plant_snapshot(db)


@router.get("/history/{slot}")
def get_slot_history(
    slot: str,
    hours: float = 24.0,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """Closed and open state spans for one generator over a window, newest first."""
    slot = slot.lower()
    if slot not in GENERATOR_SLOTS:
        raise HTTPException(status_code=404, detail="Unknown generator slot")
    hours = max(0.1, min(float(hours), 24.0 * 90))
    since = _naive_utc(_utc_now() - timedelta(hours=hours))
    rows = (
        db.query(GeneratorStateSpan)
        .filter(GeneratorStateSpan.slot == slot)
        .filter((GeneratorStateSpan.ended_at.is_(None)) | (GeneratorStateSpan.ended_at >= since))
        .order_by(GeneratorStateSpan.started_at.desc())
        .limit(5000)
        .all()
    )
    spans = [{
        "state": row.state,
        "label": STATE_LABELS.get(row.state, row.state),
        "device_name": row.device_name,
        "started_at": _as_utc(row.started_at).isoformat(),
        "ended_at": _as_utc(row.ended_at).isoformat() if row.ended_at else None,
        "seconds": float(row.seconds or 0.0),
        "energy_kwh": float(row.energy_kwh or 0.0),
    } for row in rows]
    totals = {state: 0.0 for state in STATES}
    for span in spans:
        totals[span["state"]] = totals.get(span["state"], 0.0) + span["seconds"]
    return {"slot": slot, "hours": hours, "spans": spans, "window_durations_s": totals,
            "lifetime": _totals_for(db, slot)}

@router.get("/series/{slot}")
def get_slot_series(
    slot: str,
    range: str = "-1h",
    start: Optional[datetime] = None,
    stop: Optional[datetime] = None,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """Recorded history for one generator only: the last `range`, or the exact period `start` to `stop`.

    Needed because all four controllers publish the same field names: the shared history endpoint
    merges them by time and cannot say which set a value came from. This one filters by the device
    behind the slot, so a trend on this page is that machine and no other.
    """
    slot = slot.lower()
    if slot not in GENERATOR_SLOTS:
        raise HTTPException(status_code=404, detail="Unknown generator slot")
    device = _slot_devices(db).get(slot)
    if device is None:
        return {"slot": slot, "configured": False, "rows": []}
    from services.timescale import TimescaleWrapper
    if start or stop:
        if not start or not stop or not timedelta(0) < _as_utc(stop) - _as_utc(start) <= timedelta(days=31):
            raise HTTPException(status_code=422, detail="Give a start and a later stop, at most 31 days apart")
        rows = TimescaleWrapper().query_device_window(device.name, _as_utc(start), _as_utc(stop)) or []
    else:
        rows = TimescaleWrapper().query_device_range(device.name, range, "modbus") or []
    renamed = []
    for row in rows:
        out = {"time": row.get("time"), "_interval_ms": row.get("_interval_ms")}     # so a chart can tell a gap from a coarse step
        for source_field, page_key in CHANNEL_MAP.items():
            if row.get(source_field) is not None:
                out[page_key] = row[source_field]
        renamed.append(out)
    return {"slot": slot, "configured": True, "device_name": device.name,
            "range": range, "rows": renamed}

# ── Per-generator profile: everything worked out here, nothing in the browser ──

LOAD_BUCKETS = [(0, 5), (5, 10), (10, 20), (20, 30), (30, 40), (40, 50),
                (50, 60), (60, 70), (70, 80), (80, 90), (90, 101)]


def _generator_rows(db: Session, device: ModbusDevice, start: datetime, end: datetime):
    """This generator's recorded samples over a window, by device, newest last."""
    from services.timescale import TimescaleWrapper
    rows = TimescaleWrapper().query_device_window(device.name, start, end) or []
    out = []
    for row in rows:
        stamp = row.get("time")
        try:
            when = datetime.fromisoformat(str(stamp).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            continue
        when = _as_utc(when)
        if when is None or when < start or when > end:
            continue
        out.append({
            "t": when,
            "load": _number(row.get("generator_load_pct")),
            "power": _number(row.get("active_power_kw")),
            "step_s": (row.get("_interval_ms") or 0) / 1000.0,      # longer windows arrive as averages over this long
        })
    out.sort(key=lambda item: item["t"])
    return out


def load_profile(rows, sample_gap_s: float) -> Dict[str, Any]:
    """Load histogram, average and maximum, weighted by the time each reading stood for.

    Weighting by time rather than counting samples means a steady hour at 70% is not outvoted by a
    minute of rapid changes.
    """
    buckets = [{"from": lo, "to": hi, "seconds": 0.0} for lo, hi in LOAD_BUCKETS]
    total_s, weighted, peak = 0.0, 0.0, None
    for index, row in enumerate(rows):
        load = row["load"]
        if load is None:
            continue
        nxt = rows[index + 1]["t"] if index + 1 < len(rows) else None
        span = (nxt - row["t"]).total_seconds() if nxt else sample_gap_s
        span = min(max(span, 0.0), max(sample_gap_s * 3, row.get("step_s") or 0.0))
        if span <= 0:
            continue
        total_s += span
        weighted += load * span
        peak = load if peak is None or load > peak else peak
        for bucket in buckets:
            if bucket["from"] <= load < bucket["to"]:
                bucket["seconds"] += span
                break
    for bucket in buckets:
        bucket["share_pct"] = (bucket["seconds"] / total_s * 100.0) if total_s > 0 else None
    return {
        "buckets": buckets,
        "observed_s": total_s,
        "average_pct": (weighted / total_s) if total_s > 0 else None,
        "maximum_pct": peak,
        "samples": len(rows),
    }


def energy_by_activity(db: Session, rows, start: datetime, end: datetime) -> Dict[str, Any]:
    """Generator energy split by what the rig was doing, where the rig activity is known.

    The activity comes from Rig Analytics, which classifies drilling, tripping, circulating and so
    on from the drilling data. If that is unavailable, or is running on simulated data, no split is
    produced: attributing real generator energy to a simulated activity would be meaningless.
    """
    try:
        from services.drilling_analytics_api import _get_mode, _rows_for, _config_for, _default_rig_ref, _default_well_ref
        from services.drilling_analytics import classify_operations, OPERATION_LABELS, _runs
    except Exception as error:
        return {"available": False, "reason": f"Rig Analytics is not available ({type(error).__name__})"}

    try:
        mode = _get_mode(db)
        if (mode or {}).get("mode") == "demo":
            return {"available": False,
                    "reason": "Rig Analytics is in simulated mode. Real generator energy is not "
                              "attributed to simulated rig activity."}
        rig_ref = _default_rig_ref(db, mode)
        well_ref = _default_well_ref(db, mode)
        cfg, _rev = _config_for(db, mode, rig_ref, end.timestamp())
        drill_rows, _counts, sample_s, *_rest = _rows_for(
            db, mode, start.timestamp(), end.timestamp(), well_ref=well_ref,
            pad_s=cfg.get("classify_lookback_s") or 0.0)
        if not drill_rows:
            return {"available": False, "reason": "No drilling data was recorded over this period."}
        if sample_s:
            cfg = dict(cfg, gap_s=max(cfg["gap_s"], 3 * sample_s),
                       min_state_s=max(cfg["min_state_s"], 2 * sample_s))
        ops = classify_operations(drill_rows, cfg)["ops"]
        runs = _runs([r["t"] for r in drill_rows], ops, cfg["gap_s"])
    except Exception as error:
        return {"available": False, "reason": f"Rig activity could not be worked out ({type(error).__name__})"}

    totals: Dict[str, float] = {}
    unattributed = 0.0
    for index, row in enumerate(rows):
        power = row["power"]
        if power is None or power <= 0:
            continue
        nxt = rows[index + 1]["t"] if index + 1 < len(rows) else None
        span = (nxt - row["t"]).total_seconds() if nxt else 0.0
        if span <= 0 or span > max(60, 1.5 * (row.get("step_s") or 0.0)):
            continue
        kwh = power * span / 3600.0
        stamp = row["t"].timestamp()
        label = next((run["state"] for run in runs if run["start"] <= stamp <= run["end"]), None)
        if label is None:
            unattributed += kwh
        else:
            key = OPERATION_LABELS.get(label, label)
            totals[key] = totals.get(key, 0.0) + kwh
    if not totals and unattributed <= 0:
        return {"available": False, "reason": "No generator energy was recorded over this period."}
    ordered = sorted(totals.items(), key=lambda item: item[1], reverse=True)
    return {
        "available": True,
        "activities": [{"activity": name, "energy_kwh": value} for name, value in ordered],
        "unattributed_kwh": unattributed,
        "total_kwh": sum(totals.values()) + unattributed,
    }


@router.get("/profile/{slot}")
def get_slot_profile(
    slot: str,
    hours: float = 24.0,
    activity: int = 1,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """Everything the individual generator page shows, worked out on the server.

    The browser receives finished figures: it does no averaging, bucketing or accumulation of its
    own, so two people looking at the same generator always see the same numbers.
    """
    slot = slot.lower()
    if slot not in GENERATOR_SLOTS:
        raise HTTPException(status_code=404, detail="Unknown generator slot")
    device = _slot_devices(db).get(slot)
    if device is None:
        return {"slot": slot, "configured": False}
    hours = max(0.25, min(float(hours), 24.0 * 62))
    now = _utc_now()
    start = now - timedelta(hours=hours)
    cfg = state_config(db)
    rows = _generator_rows(db, device, start, now)
    gap = _stale_window(device) / MISSED_POLLS_BEFORE_UNKNOWN
    return {
        "slot": slot,
        "configured": True,
        "device_name": device.name,
        "hours": hours,
        "window": totals_between(db, slot, start, now, now),
        "periods": {name: totals_between(db, slot, *period_bounds(name, cfg)[:2])
                    for name in ("day", "shift", "week", "month")},
        "continuous": continuous_running(db, slot, now),
        "load": load_profile(rows, gap),
        "energy_by_activity": energy_by_activity(db, rows, start, now) if activity else
                              {"available": False, "reason": "not requested"},
        "lifetime": _totals_for(db, slot),
        "server_time": now.isoformat(),
    }


@router.get("/timeline/{slot}")
def get_slot_timeline(
    slot: str,
    hours: float = 24.0,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """The operating state over a window as a list of coloured bands, ready to draw."""
    slot = slot.lower()
    if slot not in GENERATOR_SLOTS:
        raise HTTPException(status_code=404, detail="Unknown generator slot")
    hours = max(0.25, min(float(hours), 24.0 * 31))
    now = _utc_now()
    start = now - timedelta(hours=hours)
    bands = []
    for row in spans_between(db, slot, start, now):
        span_start = max(_as_utc(row.started_at), start)
        span_end = min(_as_utc(row.ended_at) or now, now)
        seconds = (span_end - span_start).total_seconds()
        if seconds <= 0:
            continue
        bands.append({
            "state": row.state, "label": STATE_LABELS.get(row.state, row.state),
            "from": span_start.isoformat(), "to": span_end.isoformat(), "seconds": seconds,
            "offset_pct": (span_start - start).total_seconds() / (hours * 3600) * 100.0,
            "width_pct": seconds / (hours * 3600) * 100.0,
        })
    return {"slot": slot, "hours": hours, "from": start.isoformat(), "to": now.isoformat(),
            "bands": bands, "totals": totals_between(db, slot, start, now, now)}
