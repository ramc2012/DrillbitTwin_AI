"""Diesel used by the generators since 06:00 rig time. Read-only.

The figure is measured, never estimated: it is the rise of each generator's own cumulative litre counter since the rig
day began at 06:00. Load, power and running hours are not used, because fuel cannot be derived from them.

Where a counter is read from, per generator:
1. the generator controller, when a fuel totaliser is configured on it and marked verified (power_plant.fuel_availability);
2. otherwise the rig historian: "GSn Fuel Consumption-Lt", the counters the EnerTwin diesel dashboards already use.
A generator with neither is reported as missing and is left out of the total, which then says how many are in it.
"""
import logging
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from auth.router import get_current_user
from database import get_db
from db_models import User
from services import enertwin, power_plant
from services.telegraf_sync import GENERATOR_SLOTS

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/power-plant", tags=["power-plant"])

DAY_START_HOUR = 6                          # the rig day runs 06:00 to 06:00, rig time
BASELINE_LOOKBACK = timedelta(minutes=15)   # the 06:00 reading is the last one in the 15 minutes before it
LATE_START = timedelta(minutes=5)           # a first reading later than this means the early part of the day is not counted
# No rig generator set burns anywhere near this. A larger step is a bad reading, not fuel.
MAX_LITRES_PER_HOUR = 1000.0
STEP_ALLOWANCE_L = 20.0                     # counters may be written in coarse steps
CACHE_S, RETRY_S = 60.0, 20.0

Sample = Tuple[datetime, float]
_lock = threading.Lock()
_cache: Dict[str, Any] = {}


def day_start(now: datetime) -> datetime:
    """The latest 06:00 on the rig's clock, in UTC. Before 06:00 the rig day is still yesterday's."""
    local = now.astimezone(power_plant._rig_zone())
    start = local.replace(hour=DAY_START_HOUR, minute=0, second=0, microsecond=0)
    if start > local:
        start -= timedelta(days=1)
    return start.astimezone(timezone.utc)


def counter_used(samples: List[Sample], start: datetime) -> Optional[Dict[str, Any]]:
    """Litres added to one cumulative counter since `start`; None without a reading since then.

    Zeros are dropped readings on these counters and are ignored. A step backwards is a counter reset: nothing is
    credited for it. A step up faster than any engine can burn is a bad reading and is not credited either.
    """
    points = sorted((t, v) for t, v in samples if v is not None and v > 0)
    before = [p for p in points if p[0] <= start]
    after = [p for p in points if p[0] > start]
    if not after:
        return None
    first = before[-1] if before else after[0]
    last_t, last_v = first
    litres, resets, rejected = 0.0, 0, 0
    for t, v in after:
        step = v - last_v
        hours = (t - last_t).total_seconds() / 3600.0
        if step < 0:
            resets += 1
        elif step > MAX_LITRES_PER_HOUR * hours + STEP_ALLOWANCE_L:
            rejected += 1
        else:
            litres += step
        last_t, last_v = t, v
    counted_from = max(first[0], start)
    return {"litres": round(litres, 1), "from": counted_from.isoformat(), "to": last_t.isoformat(),
            "whole_day": counted_from - start <= LATE_START, "resets": resets, "rejected": rejected}


def historian_query(start: datetime, stop: datetime) -> str:
    packs = " or\n       ".join(f'(r.equipment == "Power Pack {n}" and r._field == "GS{n} Fuel Consumption-Lt")' for n in range(1, 5))
    return f'''from(bucket: "rigdata")
  |> range(start: {enertwin.instant(start)}, stop: {enertwin.instant(stop)})
  |> filter(fn: (r) => r._measurement == "Energy Dashboard" and
      ({packs}))
  |> filter(fn: (r) => r._value > 0)
  |> group(columns: ["_field"])
  |> aggregateWindow(every: 1m, fn: last, createEmpty: false)
  |> keep(columns: ["_time", "_field", "_value"])'''


def historian_samples(start: datetime, stop: datetime) -> Tuple[Dict[str, List[Sample]], str]:
    """Counter readings per slot from the rig historian, and why there are none when it cannot be read."""
    token = os.getenv("ENERTWIN_QUERY_TOKEN") if os.getenv("ENERTWIN_ENABLED") == "1" else None
    if not token:
        return {}, "The rig historian (EnerTwin) is not enabled on this server."
    status, frames = enertwin.execute(historian_query(start, stop), token)
    if status != "ok":
        return {}, "The rig historian did not answer."
    out: Dict[str, List[Sample]] = {}
    for frame in frames:
        for row in frame["rows"]:
            slot = str(row.get("_field") or "")[:3].lower()
            value = power_plant._number(row.get("_value"))
            if slot in GENERATOR_SLOTS and value is not None and row.get("_time"):
                out.setdefault(slot, []).append((datetime.fromisoformat(str(row["_time"]).replace("Z", "+00:00")), value))
    return out, "" if out else "The rig historian holds no fuel counter readings for today."


def controller_samples(device, channel: str, start: datetime, stop: datetime) -> List[Sample]:
    from services.timescale import TimescaleWrapper
    rows = TimescaleWrapper().query_device_window(device.name, start, stop, fields=[channel]) or []
    return [(power_plant._as_utc(datetime.fromisoformat(str(r["time"]).replace("Z", "+00:00"))), v)
            for r in rows if (v := power_plant._number(r.get(channel))) is not None]


def diesel_today(db: Session, now: Optional[datetime] = None) -> Dict[str, Any]:
    now = (now or datetime.now(timezone.utc)).replace(microsecond=0)
    start = day_start(now)
    read_from = start - BASELINE_LOOKBACK
    devices = power_plant._slot_devices(db)
    found: Dict[str, Tuple[str, List[Sample]]] = {}
    for slot, device in devices.items():
        channel = power_plant.fuel_availability(db, device).get("total_channel")
        if channel:
            found[slot] = ("controller", controller_samples(device, channel, read_from, now))
    reason = ""
    if len(found) < len(GENERATOR_SLOTS):
        stored, reason = historian_samples(read_from, now)
        for slot, samples in stored.items():
            found.setdefault(slot, ("historian", samples))

    generators = {}
    for slot in GENERATOR_SLOTS:
        source, samples = found.get(slot, (None, []))
        used = counter_used(samples, start)
        generators[slot] = {"source": source, **used} if used else {"source": source, "litres": None}
    counted = [g for g in generators.values() if g["litres"] is not None]
    return {
        "available": bool(counted),
        "litres": round(sum(g["litres"] for g in counted), 1) if counted else None,
        "reporting": len(counted), "expected": len(GENERATOR_SLOTS),
        "day_start": start.isoformat(), "timezone": power_plant.RIG_TIMEZONE,
        "from": max(g["from"] for g in counted) if counted else None,
        "to": max(g["to"] for g in counted) if counted else None,
        "whole_day": all(g["whole_day"] for g in counted) if counted else False,
        "reason": "" if counted else reason or "No fuel counter readings since 06:00.",
        "generators": generators,
    }


@router.get("/diesel/today")
def get_diesel_today(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """For everyone signed in, like the generator readings beside it (a total, not access to the historian). Shared by every open page: worked out at most once a minute."""
    with _lock:
        key = day_start(datetime.now(timezone.utc)).isoformat()
        if _cache.get("key") == key and time.monotonic() < _cache["until"]:
            return _cache["result"]
        try:
            result = diesel_today(db)
        except Exception as error:                      # a reading problem must not break the page that shows it
            logger.warning("Diesel since 06:00 could not be worked out: %s", type(error).__name__)
            result = {"available": False, "litres": None, "reporting": 0, "expected": len(GENERATOR_SLOTS), "day_start": key,
                      "reason": "The fuel counters could not be read.", "generators": {}}
        _cache.update(key=key, result=result, until=time.monotonic() + (CACHE_S if result["available"] else RETRY_S))
        return result
