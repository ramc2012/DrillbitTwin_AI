"""Rig Analytics API (read-only with respect to PLCs, Modbus and rig control).

Data sources - exactly one per request, never mixed:
  real : SELECT-only reads of the TimescaleDB historian (telemetry.modbus) + DAQ-10 mappings
  demo : services/demo_source.py (SIMULATED, computed in memory, never stored as telemetry)
The source is chosen by the persisted data-source mode (analytics_store.get_mode), which only
changes through an explicit admin action. Every response carries a `source` block.
"""
from __future__ import annotations

from types import SimpleNamespace

import csv
import hashlib
import io
import json
import math
import os
import statistics
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from auth.router import get_current_user
from database import engine, get_db
from db_models import User, Well
from services import analytics_store as store, native_history
from services import demo_source as demo
from services import programme_schema as prog
from services import wellbore as wb
from services import drillstring as ds
from services import rig_performance as rp
from services import predictive as pv
from services import analytics_health as ah
from services import hydraulics as hyd
from services import wellbore as wbm
from services import wellbore_intel as wbi
from services import drilling_perf as dpf
from services import overview as ovw
from services import well_mgmt as wm
from services import sheets as shs
from services import requirements_catalog as rqc
from services import blank_page as bpg
from services import data_status as dstat
from services import methods as mth
from services import assistant as asst
from services.drilling_analytics import (DEFAULT_CONFIG, find_gaps, OPERATION_LABELS, SIGNALS, analyse, classify_operations, current_operation,
                                         daily_depth, equipment_usage, merged_config, section_comparison, signal_stats, trend_deviations)
from services.modbus_config import get_daq10_dashboard_mappings
from services.telemetry_contract import FIELD_REGISTRY, convert_units_to_metric

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None

router = APIRouter(prefix="/analytics", tags=["Rig Analytics"])
NUMERIC_RE = r"^-?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$"
RANGES = {"-15m": 900, "-1h": 3600, "-2h": 7200, "-6h": 21600, "-12h": 43200, "-24h": 86400, "-3d": 259200}
MAX_CUSTOM_S = 31 * 86400
DOC_DIR = Path(__file__).resolve().parent.parent / "data" / "programme_documents"
SIM_LABEL = "DEMO MODE - SIMULATED DATA"
# DAQ-10 FlowRate (FLOW_IN) is in L/min (confirmed by the rig, 7 Dec 2026). Rig Analytics calculations and labels use gpm,
# so the historian value is converted on read. The PLC / collector configuration is not changed.
FLOW_IN_SOURCE_UNIT = "L/min"
LPM_TO_GPM = 1.0 / 3.785411784
# history classified before every page window (>= the longest connection), so the same event is classified the same
# way on every page and range; only the window itself is reported
CLASSIFY_PAD_S = 2700.0

try:
    store.ensure_table()
except Exception as exc:  # pragma: no cover - surfaced through /analytics/source
    print(f"analytics_records table not ready: {exc}")

CANDIDATES: Dict[str, List[str]] = {
    "depth": ["Depth", "DEPTH"],
    "bit_depth": ["BitDepth", "BITDEPTH", "BIT DEPTH"],
    "rop": ["ROP"],
    "wob": ["WOB", "WeightOnBit"],
    "rpm": ["RPM", "TopDriveRPM", "RotaryRPM"],
    "torque": ["Torque", "TORQUE", "ROTARY TORQUE"],
    "hookload": ["HookLoad", "WOH", "WOHLoad"],
    "block": ["BlockPosition", "BH", "BLOCK_HEIGHT", "BlockHeight"],
    "spp": ["StandpipePressure", "STP_PRS", "PUMPPRESSURE", "PUMP_PRESSURE"],
    "flow_in": ["FlowRate", "FLOW_IN", "FLOW_RT"],
    "flow_out_pct": ["FlowOutPercent", "FLOW_OUT"],
    "spm1": ["SPM1", "PUMP1", "MP1_SPM"],
    "spm2": ["SPM2", "PUMP2", "MP2_SPM"],
    "spm": ["TotalSPM", "TOT_SPM", "SPM"],
    "total_vol": ["TotalVolume", "TOTAL_VOL"],
    "gain_loss": ["GainLoss", "GAIN_LSS"],
    "tank1": ["PitVolume1", "TANK_1"],
    "tank2": ["PitVolume2", "TANK_2"],
    "tank3": ["PitVolume3", "TANK_3"],
    "trip_tank": ["TripTank1", "TRIP_TNK", "TRIP_TANK"],
    "activity": ["RigActivity", "activity", "RIG_ACTIVITY", "OperationMode", "OP_MODE"],
    "slips": ["SLIPS_STAT", "SLIPS_STAT_RAW", "SlipsStatus"],
}
DISCRETE = {"activity", "slips"}
# registry name per canonical key (units/verification from telemetry_contract)
REGISTRY_NAME = {"depth": "Depth", "bit_depth": "BitDepth", "rop": "ROP", "wob": "WOB", "rpm": "RPM", "torque": "Torque",
                 "hookload": "HookLoad", "block": "BlockPosition", "spp": "StandpipePressure", "flow_in": "FlowRate",
                 "flow_out_pct": "FlowOutPercent", "spm1": "PUMP1", "spm2": "PUMP2", "spm": "TotalSPM", "total_vol": "TotalVolume",
                 "gain_loss": "GainLoss", "tank1": "PitVolume1", "tank2": "PitVolume2", "tank3": "PitVolume3",
                 "trip_tank": "TripTank1", "activity": "activity", "slips": "SLIPS_STAT"}

_cache: Dict[Tuple, Tuple[float, Dict[str, Any]]] = {}
_cache_lock = threading.Lock()
_swr_tl = threading.local()
_swr_inflight: set = set()
SWR_MAX_AGE_S = 900.0   # serve a cached page up to 15 min old instantly while it is recomputed in the background


def _tkey(live: bool, rng: str, a: float, b: float, step: int):
    """Cache-key part for the time window: live ranges keep one entry per range (refreshed in the background)."""
    return ("live", rng) if live else (round(a / step), round(b / step))


_warm: Dict[Tuple, List[Any]] = {}       # key -> [refresh, last user access]
WARM_EVERY_S = 300.0                      # keep recently opened pages computed in the background (every 5 min; cached views still open at once)
WARM_KEEP_S = 600.0                       # ... for 10 min after the last time someone opened them (no background work after people leave)


def _get_mode(db: Session) -> Dict[str, Any]:
    """Active data-source mode; a thread-local override is used only to build empty page layouts (see _no_data_page)."""
    ov = getattr(_swr_tl, "mode_override", None)
    return ov if ov else store.get_mode(db)


_blank_cache: Dict[Tuple, Tuple[float, Any]] = {}


_BLANK_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data", "analytics_cache")
_blank_ver: Optional[str] = None
_blank_lock = threading.Lock()


def _blank_version() -> str:
    """Layouts depend only on the code: one version per installed set of analytics modules."""
    global _blank_ver
    if _blank_ver is None:
        h = hashlib.sha256()
        d = os.path.dirname(os.path.abspath(__file__))
        for fn in sorted(os.listdir(d)):
            if fn.endswith(".py"):
                st = os.stat(os.path.join(d, fn))
                h.update(f"{fn}:{st.st_size}:{int(st.st_mtime)}".encode())
        _blank_ver = h.hexdigest()[:12]
    return _blank_ver


def _blank_template(fn_name: str, rng: str, db: Session, part: Optional[str] = None):
    """Structure of a page response with every value removed (blank_page.blankify). The structure is taken from the
    same calculation on the simulated timeline; no simulated value, text or event survives blankify.
    Layouts never change while the code is the same, so they are kept in memory and on disk (data/analytics_cache):
    after the first build, empty real-mode pages open instantly, also after a restart."""
    rng = rng if rng in RANGES else "-6h"
    key = (fn_name, rng)
    full = _blank_cache.get(key)
    if full is None:
        path = os.path.join(_BLANK_DIR, f"blank_{fn_name}_{rng}_{_blank_version()}.json")
        try:
            with open(path, encoding="utf-8") as f:
                full = json.load(f)
        except (OSError, ValueError):
            full = None
        if full is None:
            with _blank_lock:
                full = _blank_cache.get(key)
                if full is None:
                    cur = store.get_mode(db)
                    _swr_tl.mode_override = {"mode": "demo", "demo_epoch": cur.get("demo_epoch") or time.time() - 3 * 86400, "since": cur.get("since")}
                    _swr_tl.force = True
                    try:
                        tpl = globals()[fn_name](rng, "", "", "", "", db, None)
                    finally:
                        _swr_tl.mode_override = None
                        _swr_tl.force = False
                    full = {"__page__": bpg.blankify(tpl) if tpl and tpl.get("available") is not False else None}
                    for prt in ("drillstring", "wellbore"):
                        sub = (tpl or {}).get(prt)
                        if isinstance(sub, dict) and sub and sub.get("available") is not False:
                            full[prt] = bpg.blankify(sub)
                    try:
                        os.makedirs(_BLANK_DIR, exist_ok=True)
                        tmp = path + ".tmp"
                        with open(tmp, "w", encoding="utf-8") as f:
                            json.dump(full, f)
                        os.replace(tmp, path)
                    except OSError:
                        pass
        _blank_cache[key] = full
    return full.get(part) if part else full.get("__page__")


def _prebuild_blank_layouts():
    """Background, once per code version: build the empty layouts of the pages for the common periods so that the
    first visit to an empty real-mode page is instant. Read-only."""
    try:
        from database import SessionLocal
    except Exception:
        return
    db = SessionLocal()
    try:
        if store.get_mode(db).get("mode") == "demo":
            return                      # demo pages always have data; layouts are only needed in real mode
    except Exception:
        return
    finally:
        db.close()
    for rng in ("-6h", "-1h", "-24h", "-2h", "-12h", "-15m"):
        for fn in ("drilling_analytics", "wellbore_intelligence", "drilling_performance", "predictive"):
            if os.path.exists(os.path.join(_BLANK_DIR, f"blank_{fn}_{rng}_{_blank_version()}.json")):
                continue
            db = SessionLocal()
            try:
                _blank_template(fn, rng, db)
            except Exception:
                pass
            finally:
                db.close()
            time.sleep(1)


META_KEYS = ("source", "rig", "well", "range", "live", "start", "stop", "config_revision", "programme_revision", "timezone", "db_ok", "request_ms", "server_time")


def _no_data_page(fn_name: str, rng: str, out: Dict[str, Any], db: Session, mode: Dict[str, Any]) -> Dict[str, Any]:
    """Real mode, no samples in the period: return the page's normal structure with every value empty + a no-data notice."""
    if mode["mode"] == "demo" or out.get("available") is not False or not str(out.get("reason") or "").startswith("No samples"):
        return out
    try:
        blank = _blank_template(fn_name, rng, db)
    except Exception:
        blank = None
    if not blank:
        return out
    page = dict(blank)
    page.update({k: out[k] for k in META_KEYS if k in out})
    page.update(available=True, simulated=False, latest_t=None,
                no_data={"reason": out.get("reason"), "last_sample_t": _last_sample_t(db, mode, out.get("stop") or time.time())})
    return page


def _swr_hit(key, fresh_s: float, refresh):
    """Stale-while-revalidate: fresh hit -> return it; stale hit (< SWR_MAX_AGE_S) -> return it and recompute in a
    background thread with its own DB session; miss -> None (caller computes). Background recomputes bypass the cache."""
    if getattr(_swr_tl, "force", False):
        return None
    if not _warm_started:
        start_warmer()          # started lazily by the first page request - never during server start-up
    with _cache_lock:
        if not getattr(_swr_tl, "warming", False):
            _warm[key] = [refresh, time.time()]
        elif key not in _warm:
            _warm[key] = [refresh, time.time() - WARM_KEEP_S + 1800]
    with _cache_lock:
        hit = _cache.get(key)
    if not hit:
        return None
    age = time.time() - hit[0]
    if age < fresh_s:
        return _served(key, hit)
    if age < SWR_MAX_AGE_S:
        _swr_refresh(key, refresh)
        return _served(key, hit)
    return None


_refresh_errors: Dict[Tuple, Tuple[float, str]] = {}


def _served(key, hit):
    """Copy of a cached page stamped with the time it is served. Ages that were frozen at compute time
    (current operation age) are re-based on the serving time, so a cached page never looks fresher than it is."""
    computed, value = hit
    if not isinstance(value, dict):
        return value
    now = time.time()
    out = dict(value)
    out["computed_at"] = value.get("server_time", computed)
    out["served_at"] = now
    cur = value.get("current")
    if isinstance(cur, dict) and isinstance(cur.get("t"), (int, float)):
        out["current"] = {**cur, "age_s": round(now - cur["t"], 0)}
    err = _refresh_errors.get(key)
    if err and err[0] > computed:
        out["refresh_error"] = err[1]
    return out


def _swr_refresh(key, refresh):
    with _cache_lock:
        if key in _swr_inflight:
            return
        _swr_inflight.add(key)

    def run():
        from database import SessionLocal
        s = SessionLocal()
        _swr_tl.force = True
        try:
            refresh(s)
            _refresh_errors.pop(key, None)
        except Exception as exc:  # background refresh must never break anything - but the failure is reported with the page
            _refresh_errors[key] = (time.time(), (str(exc).splitlines() or ["error"])[0][:160])
        finally:
            _swr_tl.force = False
            s.close()
            with _cache_lock:
                _swr_inflight.discard(key)
    threading.Thread(target=run, daemon=True, name="analytics-refresh").start()


def _warm_loop(settle_s: float = 5.0):
    """Read-only background warmer: pre-computes the default page views after start-up, then re-computes any page
    view opened in the last few hours before it goes stale, so pages open from cache. Never writes to the PLC.

    `settle_s` is how long to wait before the first pass. Started from the application's own start-up it waits
    longer, so the collector, the database and the first live requests have the machine to themselves; the work
    then happens while nobody is waiting for a page, instead of under the first person who opens one."""
    time.sleep(settle_s)
    threading.Thread(target=_prebuild_blank_layouts, daemon=True, name="analytics-layouts").start()
    defaults = [("drilling_overview", "-2h"), ("drilling_overview", "-6h"), ("drilling_analytics", "-6h"), ("wellbore_intelligence", "-6h"),
                ("drilling_performance", "-6h"), ("predictive", "-6h"), ("analytics_health", "-6h"), ("analytics_health", "-24h")]
    first = True
    while True:
        try:
            from database import SessionLocal
            if first:
                for name, rng in defaults + [("rig_performance", "today"), ("rig_performance", "shift")]:
                    db = SessionLocal()
                    _swr_tl.warming = True
                    try:
                        fn = globals()[name]
                        if name == "rig_performance":
                            fn(rng, "", "", db, None)
                        else:
                            fn(rng, "", "", "", "", db, None)
                    except Exception:
                        pass
                    finally:
                        _swr_tl.warming = False
                        db.close()
                    time.sleep(2)            # spread the first pass: a page someone opens always comes first
                first = False
            now = time.time()
            with _cache_lock:
                items = [(k, v[0]) for k, v in _warm.items() if now - v[1] < WARM_KEEP_S]
                for k in [k for k, v in _warm.items() if now - v[1] >= WARM_KEEP_S]:
                    _warm.pop(k, None)
                ages = {k: now - _cache[k][0] for k, _r in items if k in _cache}
            for k, ref in items:
                if ages.get(k, 1e9) > WARM_EVERY_S:
                    _swr_refresh(k, ref)
                    time.sleep(6)            # spread the work so live pages stay responsive
        except Exception:
            pass
        time.sleep(30)


_warm_started = False


def start_warmer(settle_s: float = 5.0):
    global _warm_started
    if _warm_started:
        return
    _warm_started = True
    threading.Thread(target=_warm_loop, args=(settle_s,), daemon=True, name="analytics-warm").start()
    threading.Thread(target=_ask_warm_loop, daemon=True, name="assistant-warm").start()


CACHE_BUDGET_BYTES = 150 * 1024 * 1024   # server page cache: oldest pages are dropped beyond this (approximate JSON size)
_cache_size: Dict[Tuple, int] = {}


def _cache_put(key, value):
    try:
        size = len(json.dumps(value, default=str))
    except Exception:
        size = 1024 * 1024
    with _cache_lock:
        _cache[key] = (time.time(), value)
        _cache_size[key] = size
        total = sum(_cache_size.values())
        for k in sorted(_cache, key=lambda k: _cache[k][0]):
            if (total <= CACHE_BUDGET_BYTES and len(_cache) <= 120) or k == key:
                break
            total -= _cache_size.pop(k, 0)
            _cache.pop(k, None)


# ------------------------------------------------------------------ access

def _role(user) -> str:
    return (getattr(user, "role", "") or "").lower()


def require_admin(user: User = Depends(get_current_user)) -> User:
    if _role(user) != "admin":
        raise HTTPException(status_code=403, detail="Administrator access required")
    return user


def require_editor(user: User = Depends(get_current_user)) -> User:
    if _role(user) not in ("admin", "operator"):
        raise HTTPException(status_code=403, detail="Operator or administrator access required")
    return user


def _uname(user) -> str:
    return getattr(user, "username", None) or getattr(user, "email", None) or "user"


# ------------------------------------------------------------------ source / rig / well

def _source_block(mode: Dict[str, Any]) -> Dict[str, Any]:
    simulated = mode["mode"] == "demo"
    return {"mode": mode["mode"], "simulated": simulated, "label": SIM_LABEL if simulated else "Real data (historian)",
            "since": mode.get("since"), "changed_by": mode.get("by")}


def _real_wells(db: Session) -> List[Dict[str, Any]]:
    out = []
    for w in db.query(Well).order_by(Well.id.desc()).all():
        meta = {}
        try:
            meta = json.loads(w.description or "{}") if (w.description or "").startswith("{") else {}
        except json.JSONDecodeError:
            meta = {}
        out.append({"ref": f"well:{w.id}", "id": w.id, "name": w.name, "status": w.status, "rig": w.rig_id or meta.get("rig") or "",
                    "start": w.start_date.replace(tzinfo=timezone.utc).timestamp() if w.start_date else None,
                    "end": w.end_date.replace(tzinfo=timezone.utc).timestamp() if w.end_date else None, "simulated": False})
    return out


def _rig_profiles(db: Session, scope: str) -> List[Dict[str, Any]]:
    rigs = {}
    for rec in store.list_revisions_any(db, "rig", scope):
        if rec["status"] == "active":
            rigs[rec["well_ref"]] = {"ref": rec["well_ref"], **rec["payload"], "revision": rec["revision"]}
    return list(rigs.values())


def _default_rig_ref(db: Session, mode: Dict[str, Any]) -> str:
    if mode["mode"] == "demo":
        return "rig:DEMO"
    rigs = _rig_profiles(db, "real")
    if rigs:
        return rigs[0]["ref"]
    active = next((w for w in _real_wells(db) if w["status"] == "active" and w["rig"]), None)
    return f"rig:{active['rig']}" if active else "rig:default"


def _default_well_ref(db: Session, mode: Dict[str, Any]) -> Optional[str]:
    if mode["mode"] == "demo":
        return demo.DEMO_WELL_REF
    wells = _real_wells(db)
    active = next((w for w in wells if w["status"] == "active"), None)
    return (active or (wells[0] if wells else {})).get("ref")


def _check_well_scope(well_ref: Optional[str], mode: Dict[str, Any]) -> None:
    if not well_ref:
        return
    is_demo = well_ref.startswith("demo:")
    if is_demo != (mode["mode"] == "demo"):
        raise HTTPException(status_code=409, detail="This well belongs to the other data mode. Demo and real data are never mixed.")


@router.get("/source")
def get_source(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    mode = _get_mode(db)
    scope = store.scope_for(mode)
    if mode["mode"] == "demo":
        wells = [{"ref": demo.DEMO_WELL_REF, "name": demo.DEMO_WELL_NAME, "status": "active", "rig": "DEMO RIG (simulated)",
                  "start": mode["demo_epoch"] - 20 * 86400, "simulated": True}]
        rigs = [{"ref": "rig:DEMO", "name": "DEMO RIG (simulated)", "timezone": "Asia/Kolkata"}]
    else:
        wells = _real_wells(db)
        rigs = _rig_profiles(db, scope)
    return {"source": _source_block(mode), "role": _role(user), "rigs": rigs, "wells": wells,
            "default_rig": _default_rig_ref(db, mode), "default_well": _default_well_ref(db, mode),
            "demo_epoch": mode.get("demo_epoch") if mode["mode"] == "demo" else None}


@router.put("/source")
def put_source(body: Dict[str, Any] = Body(...), db: Session = Depends(get_db), user: User = Depends(require_admin)):
    target = body.get("mode")
    if target not in ("demo", "real"):
        raise HTTPException(status_code=400, detail="mode must be 'demo' or 'real'")
    if not body.get("confirm"):
        raise HTTPException(status_code=400, detail="Changing the data source must be confirmed")
    mode = store.set_mode(db, target, _uname(user))
    with _cache_lock:
        _cache.clear()
    return {"source": _source_block(mode)}


@router.post("/source/restart-demo")
def restart_demo(body: Dict[str, Any] = Body(default={}), db: Session = Depends(get_db), user: User = Depends(require_admin)):
    mode = _get_mode(db)
    if mode["mode"] != "demo":
        raise HTTPException(status_code=409, detail="Only available in demo mode")
    if not body.get("confirm"):
        raise HTTPException(status_code=400, detail="Restarting the demo timeline must be confirmed")
    mode = dict(mode, demo_epoch=time.time() - 3 * 86400, by=_uname(user))
    store._save_mode(db, mode)
    with _cache_lock:
        _cache.clear()
    return {"source": _source_block(mode), "demo_epoch": mode["demo_epoch"]}


# ------------------------------------------------------------------ configuration (per rig, revisioned)

def _config_for(db: Session, mode: Dict[str, Any], rig_ref: str, at: float, with_records: bool = True,
                well_ref: Optional[str] = None) -> Tuple[Dict[str, Any], Optional[Dict[str, Any]]]:
    scope = store.scope_for(mode)
    rec = store.revision_at(db, "config", scope, at, rig_ref)
    saved = json.loads(rec.payload) if rec else {}
    base = dict(demo.DEMO_CONFIG) if mode["mode"] == "demo" else {}
    base.update(saved)
    cfg = merged_config(base)
    if mode["mode"] != "demo":
        uv = cfg.get("unit_verification") or {}
        cfg["_mse_units_ok"] = "wob" in uv and "rpm" in uv
    cfg["classify_lookback_s"] = max(CLASSIFY_PAD_S, float(cfg.get("connection_max_s") or 0))
    if with_records:
        cfg = _with_rig_equipment(db, mode, cfg, at, well_ref)
    return cfg, (store.to_dict(rec) if rec else None)


def _with_rig_equipment(db: Session, mode: Dict[str, Any], cfg: Dict[str, Any], at: float, well_ref: Optional[str] = None) -> Dict[str, Any]:
    """Rig equipment record (Records › Rig, pumps & surface lines) feeds the calculations:
    block weight (torque & drag / hook-load model) when Thresholds has none, and equipment ratings that are shown
    beside approved limits. A rating is never treated as an approved operating limit."""
    try:
        well_ref = well_ref or _default_well_ref(db, mode)     # the selected well (falls back to the default well)
        recs = _entries(db, mode, well_ref, 0, at, ["rig_equipment"]) if well_ref else []
    except Exception:
        return cfg
    cur = [r for r in recs if (r.get("event_time") or 0) <= at]
    if not cur:
        return cfg
    p = max(cur, key=lambda r: r.get("event_time") or 0).get("payload") or {}
    out = dict(cfg)
    src = dict(out.get("_cfg_sources") or {})
    if out.get("block_weight_t") is None and isinstance(p.get("block_weight_t"), (int, float)):
        out["block_weight_t"] = float(p["block_weight_t"])
        src["block_weight_t"] = "rig equipment record"
    out["_ratings"] = {k: float(p[f]) for k, f in (("spp_psi", "pump_rating_psi"), ("torque_knm", "top_drive_torque_knm"), ("hookload_t", "hook_rating_t"))
                       if isinstance(p.get(f), (int, float)) and p[f] > 0}
    out["_cfg_sources"] = src
    return out


@router.get("/config")
def get_config(rig: str = "", db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    mode = _get_mode(db)
    rig_ref = rig or _default_rig_ref(db, mode)
    effective, rev = _config_for(db, mode, rig_ref, time.time(), with_records=False)
    return {"source": _source_block(mode), "rig": rig_ref, "effective": effective, "active_revision": rev,
            "revisions": store.list_revisions(db, "config", store.scope_for(mode), rig_ref)[:50],
            "defaults": merged_config(demo.DEMO_CONFIG) if mode["mode"] == "demo" else DEFAULT_CONFIG}


@router.put("/config")
def put_config(value: Dict[str, Any] = Body(...), rig: str = "", db: Session = Depends(get_db), user: User = Depends(require_admin)):
    mode = _get_mode(db)
    rig_ref = rig or _default_rig_ref(db, mode)
    clean = {k: v for k, v in value.items() if k in DEFAULT_CONFIG}
    effective = merged_config(clean)
    stored = {k: v for k, v in effective.items() if k in clean}
    rec = store.create_revision(db, "config", store.scope_for(mode), stored, _uname(user), rig_ref)
    rec = store.activate_revision(db, rec, _uname(user))
    with _cache_lock:
        _cache.clear()
    return {"source": _source_block(mode), "active_revision": store.to_dict(rec), "effective": _config_for(db, mode, rig_ref, time.time(), with_records=False)[0]}


def _rig_profile(db: Session, mode: Dict[str, Any], rig_ref: str) -> Optional[Dict[str, Any]]:
    if mode["mode"] == "demo":
        return DEMO_RIG_PROFILE
    rec = store.revision_at(db, "rig", "real", time.time(), rig_ref)
    return json.loads(rec.payload) if rec else None


DEMO_RIG_PROFILE = {"name": "DEMO RIG (simulated)", "timezone": "Asia/Kolkata",
                    "shifts": [{"name": "Day", "start": "06:00"}, {"name": "Night", "start": "18:00"}]}


@router.get("/performance")
def rig_performance(view: str = "today", rig: str = "", well: str = "", db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Page 5 (Rig Performance). Fixed windows: Today (rig time zone) / current shift, plus Last 24 h timelines."""
    mode = _get_mode(db)
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    now = time.time()
    profile = _rig_profile(db, mode, rig_ref) or {}
    programme, prog_rev = _programme_at(db, mode, well_ref, now)
    tz_name = profile.get("timezone") or ((programme or {}).get("identity") or {}).get("timezone") or None
    tz = rp.tz_of(tz_name)
    base = {"source": _source_block(mode), "rig": rig_ref, "well": well_ref, "view": view, "range": view, "server_time": now,
            "timezone": tz_name or "server local time", "shifts": profile.get("shifts") or [], "programme_revision": prog_rev,
            "well_period": dict(zip(("start", "end"), _well_period(db, mode, well_ref)))}
    if view == "shift":
        sh = rp.shift_window(now, tz, profile.get("shifts") or [])
        if not sh:
            return {**base, "available": False, "db_ok": True, "reason": "No shift start times in the rig profile (Configure › Rig profile)."}
        W, L = (sh["start"], now, sh["label"] + " – elapsed"), (sh["start"], sh["end"], sh["label"])
    else:
        W, L = rp.today_window(now, tz), (now - 86400, now, "Last 24 hours")
    a, b = min(W[0], L[0]), now
    cfg, cfg_rev = _config_for(db, mode, rig_ref, b, well_ref=well_ref)
    cfg["bit_sizes"] = _bit_sizes(db, mode, well_ref, b)
    key = ("perf", view, mode["mode"], mode.get("demo_epoch"), rig_ref, well_ref, json.dumps(cfg, sort_keys=True, default=str))
    cached = _swr_hit(key, 30, lambda s_: rig_performance(view, rig, well, s_, None))
    if cached is not None:
        return cached
    rows, counts, sample_s, configured, _src, db_ok, db_error = _rows_for(db, mode, a, b, well_ref=well_ref, pad_s=cfg.get("classify_lookback_s") or 0.0)
    result = analyse(rows, a, b, cfg, counts=counts, configured=configured, sample_s=sample_s)
    ops = result.pop("_ops", [])
    rows = result.pop("_rows", rows)   # rows exactly as classified (window-filtered, sorted): keeps ops aligned
    records = _entries(db, mode, well_ref, a - 2 * 86400, b)
    wbr = _wellbore(db, mode, well_ref, rows, ops, programme, result) if rows else None
    try:
        perf = rp.build(rows, ops, result, records, _with_benchmarks(db, mode, well_ref, result["config"], b, programme), W, L, now, programme, tz, wbr)
        perf["available"] = True
    except Exception as exc:  # never fail the page
        perf = {"available": False, "reason": f"Rig performance calculation error: {str(exc)[:160]}"}
    cfgo = result["config"]
    out = {**base, **perf, "db_ok": db_ok, "db_error": db_error, "latest_t": result.get("latest_t"), "config_revision": cfg_rev,
           "quality": {"coverage_pct": result["quality"].get("coverage_pct")},
           "targets": {k: cfgo.get(k) for k in ("connection_target_min", "trip_rate_target_mph", "trip_speed_limit_mps")}}
    _cache_put(key, out)
    return out


OFFSET_COLUMNS = ["md", "rop", "wob", "rpm", "flow", "spp", "torque", "hole_in", "formation", "mw_sg", "inc_deg", "bit_type"]
OFFSET_HELP = ("md = measured depth (m, same datum as this well); rop m/hr; wob t; rpm; flow gpm; spp psi; torque kNm; hole_in inches; "
               "formation name as in the well programme; mw_sg mud weight sg; inc_deg inclination; bit_type e.g. PDC")


def _offsets(db: Session, mode: Dict[str, Any], well_ref: Optional[str]) -> List[Dict[str, Any]]:
    if mode["mode"] == "demo":
        return demo.demo_offsets()
    out = []
    for r in store.list_entries(db, "real", well_ref, ["offset"]) if well_ref else []:
        p = r["payload"]
        out.append({"name": p.get("name") or f"Offset {r['id']}", "simulated": False, "rows": p.get("rows") or [], "id": r["id"],
                    "source": p.get("source"), "imported_by": r.get("created_by"), "imported_at": r.get("event_time")})
    return out


_hist_cache: Dict[Tuple, Tuple[float, Any]] = {}


def _history_by_depth(db: Session, mode: Dict[str, Any], well_ref: Optional[str], cfg: Dict[str, Any], stop: float):
    """ROP / parameters by depth for this well over the last 10 days (coarse, cached 5 min) for offset comparison."""
    key = (mode["mode"], mode.get("demo_epoch"), well_ref, round(stop / 300))
    hit = _hist_cache.get(key)
    if hit:
        return hit[1]
    a = stop - 10 * 86400
    if mode["mode"] == "demo":
        a = max(a, mode["demo_epoch"])
    rows, counts, sample_s, configured, _s, ok_, _e = _rows_for(db, mode, a, stop, 60)
    res = analyse(rows, a, stop, cfg, counts=counts, configured=configured, sample_s=sample_s) if rows else None
    out = (res or {}).get("rop", {}) or {}
    out = out.get("by_depth") or []
    if len(_hist_cache) > 8:
        _hist_cache.clear()
    _hist_cache[key] = (time.time(), out)
    return out


@router.get("/predictive")
def predictive(range: str = "-6h", start: str = "", stop: str = "", rig: str = "", well: str = "",
               db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Page 6. Read-only indicators, extrapolations and benchmarks - no validated predictive model, no control output."""
    mode = _get_mode(db)
    a, b, live = resolve_window(range, start, stop)
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    cfg, cfg_rev = _config_for(db, mode, rig_ref, b, well_ref=well_ref)
    cfg["bit_sizes"] = _bit_sizes(db, mode, well_ref, b)
    key = ("pred", mode["mode"], mode.get("demo_epoch"), rig_ref, well_ref, *_tkey(live, range, a, b, 30), json.dumps(cfg, sort_keys=True, default=str))
    cached = _swr_hit(key, 30, lambda s_: predictive(range, start, stop, rig, well, s_, None))
    if cached is not None:
        return cached
    now = time.time()
    rows, counts, sample_s, configured, _src, db_ok, db_error = _rows_for(db, mode, a, b, well_ref=well_ref, pad_s=cfg.get("classify_lookback_s") or 0.0)
    result = analyse(rows, a, b, cfg, counts=counts, configured=configured, sample_s=sample_s)
    ops = result.pop("_ops", [])
    rows = result.pop("_rows", rows)   # rows exactly as classified (window-filtered, sorted): keeps ops aligned
    programme, prog_rev = _programme_at(db, mode, well_ref, b)
    records = _entries(db, mode, well_ref, 0, b, ["mud_check", "equipment", "survey", "event", "casing", "rig_equipment", "benchmark", "wellbore"])
    base = {"source": _source_block(mode), "db_ok": db_ok, "db_error": db_error, "rig": rig_ref, "well": well_ref, "range": None if start and stop else range,
            "live": live, "server_time": now, "latest_t": result.get("latest_t"), "start": a, "stop": b, "config_revision": cfg_rev,
            "programme_revision": prog_rev, "quality": result.get("quality"), "latest": result.get("latest"), "config": result.get("config")}
    if not rows:
        out = {**base, "available": False, "reason": "No samples in the selected period." if db_ok else f"Historian database unavailable: {db_error}"}
    else:
        try:
            wbr = _wellbore(db, mode, well_ref, rows, ops, programme, result)
            dsr = _drillstring(db, mode, well_ref, rows, ops, programme, result)
            hist = _history_by_depth(db, mode, well_ref, dict(cfg), b)
            offs = _offsets(db, mode, well_ref)
            out = {**base, "available": True, **pv.build(rows, ops, result, result["config"], programme, records, offs, hist, wbr, dsr, now, mode["mode"] == "demo")}
        except Exception as exc:  # never fail the page
            out = {**base, "available": False, "reason": f"Predictive calculation error: {str(exc)[:200]}"}
    out = _no_data_page("predictive", range, out, db, mode)
    _cache_put(key, out)
    return out


@router.get("/offsets")
def list_offsets(well: str = "", db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    mode = _get_mode(db)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    offs = _offsets(db, mode, well_ref)
    return {"source": _source_block(mode), "well": well_ref, "columns": OFFSET_COLUMNS, "help": OFFSET_HELP,
            "items": [{k: o.get(k) for k in ("id", "name", "simulated", "source", "imported_by", "imported_at")} | {"rows": len(o["rows"]),
                       "md_from": min((r.get("md") for r in o["rows"] if isinstance(r.get("md"), (int, float))), default=None),
                       "md_to": max((r.get("md") for r in o["rows"] if isinstance(r.get("md"), (int, float))), default=None)} for o in offs]}


@router.get("/offsets/template.csv")
def offsets_template(_: User = Depends(get_current_user)):
    buf = io.StringIO()
    csv.writer(buf).writerow(OFFSET_COLUMNS)
    return Response(content=buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="offset_well_template.csv"'})


@router.post("/offsets/import")
def import_offset(body: Dict[str, Any] = Body(...), db: Session = Depends(get_db), user: User = Depends(require_editor)):
    """Offset well data set (CSV text, fixed units, see template). Stored per well and data scope; never mixed with demo."""
    mode = _get_mode(db)
    if mode["mode"] == "demo":
        raise HTTPException(status_code=409, detail="Demo mode uses simulated offset wells; exit demo mode to import real offsets.")
    well_ref = body.get("well") or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    name = str(body.get("name") or "").strip()
    if not well_ref or not name:
        raise HTTPException(status_code=400, detail="Choose a well and give the offset a name")
    reader = csv.DictReader(io.StringIO(str(body.get("csv") or "")))
    missing = [c for c in ("md", "rop") if c not in (reader.fieldnames or [])]
    if missing:
        raise HTTPException(status_code=400, detail=f"Missing columns: {', '.join(missing)} (see template)")
    rows, bad = [], 0
    for line in reader:
        row = {}
        for c in OFFSET_COLUMNS:
            v = (line.get(c) or "").strip()
            if c in ("formation", "bit_type"):
                row[c] = v or None
            else:
                try:
                    row[c] = float(v) if v != "" else None
                except ValueError:
                    row[c] = None
        if row.get("md") is None or row.get("rop") is None or row["rop"] < 0 or row["md"] < 0:
            bad += 1
            continue
        rows.append(row)
    if len(rows) < 5:
        raise HTTPException(status_code=400, detail=f"Need at least 5 valid rows with md and rop ({bad} rejected)")
    rec = store.add_entry(db, "offset", "real", well_ref, {"name": name, "rows": rows, "source": body.get("source") or "CSV import", "units": OFFSET_HELP},
                          _uname(user), time.time(), None, source="import")
    with _cache_lock:
        _cache.clear()
    return {"id": rec.id, "rows": len(rows), "rejected": bad}


@router.post("/offsets/{rec_id}/void")
def void_offset(rec_id: int, body: Dict[str, Any] = Body(...), db: Session = Depends(get_db), user: User = Depends(require_editor)):
    mode = _get_mode(db)
    rec = store.get_record(db, rec_id)
    if not rec or rec.kind != "offset" or rec.scope != store.scope_for(mode):
        raise HTTPException(status_code=404, detail="Offset not found in this data scope")
    store.void_entry(db, rec, _uname(user), str(body.get("reason") or "removed"))
    with _cache_lock:
        _cache.clear()
    return {"ok": True}


DERIVED_ROLES = {"TotalSPM", "TotalStrokes", "GainLoss", "TotalVolume", "ROP"}


def _inventory(db: Session) -> List[Dict[str, Any]]:
    """Configured sensor inventory from the Modbus register configuration (read-only). Shared tags counted once."""
    from db_models import ModbusDevice  # local import: core app model
    mappings, _u = get_daq10_dashboard_mappings(db)
    mappings = mappings or {}
    role_of = {src: role for src, role in mappings.items()}
    inv, seen = [], {}
    for dev in db.query(ModbusDevice).filter(ModbusDevice.is_enabled == True).all():  # noqa: E712
        proto = "Modbus TCP" if (dev.protocol or "tcp").lower() == "tcp" else "Modbus RTU"
        for reg in dev.registers:
            tag = reg.field_name
            if not tag:
                continue
            if tag in seen:
                seen[tag]["shared_with"] = (seen[tag].get("shared_with") or []) + [dev.name]
                continue
            role = role_of.get(tag) or (tag if tag in mappings.values() else None)
            kind = next((k for k, names in CANDIDATES.items() if tag in names or (role and role in names)), None)
            item = {"id": reg.id, "tag": tag, "name": role or tag, "device": dev.name, "protocol": proto, "category": dev.device_type or "sensor",
                    "unit": reg.unit, "kind": kind, "min": reg.min_value, "max": reg.max_value, "address": reg.address, "role": role,
                    "derived": (role or tag) in DERIVED_ROLES, "discrete": kind in DISCRETE if kind else False}
            seen[tag] = item
            inv.append(item)
    return inv


def read_fields(a: float, b: float, fields: List[str], bucket: int):
    """SELECT-only per-tag bucket aggregates: (t, avg, count, min, max) plus record counts and future-dated rows."""
    out = {f: {"t": [], "avg": [], "n": [], "min": [], "max": []} for f in fields}
    if not fields:
        return out, {"records": 0, "future_records": 0, "times": []}
    params: Dict[str, Any] = {"start": datetime.fromtimestamp(a, timezone.utc), "stop": datetime.fromtimestamp(b, timezone.utc), "numre": NUMERIC_RE,
                              "bucket": f"{bucket} seconds", "keys": fields, "future": datetime.fromtimestamp(time.time() + 5, timezone.utc)}
    cols = []
    for i, name in enumerate(fields):
        params[f"k{i}"] = name
        num = f"(CASE WHEN fields->>:k{i} ~ :numre THEN (fields->>:k{i})::double precision END)"
        cols += [f"avg({num}) AS a{i}", f"count({num}) AS n{i}", f"min({num}) AS l{i}", f"max({num}) AS h{i}"]
    sql = ("SELECT date_bin(CAST(:bucket AS interval), time, TIMESTAMPTZ '1970-01-01') AS b, count(*) AS n, count(*) FILTER (WHERE time > :future) AS fut, "
           + ", ".join(cols) + " FROM telemetry.modbus WHERE time >= :start AND time <= :stop AND fields ?| CAST(:keys AS text[]) GROUP BY b ORDER BY b")
    with engine.connect() as conn:
        recs = conn.execute(text(sql), params).mappings().all()
    total = fut = 0
    times = []
    for r in recs:
        t = r["b"].timestamp()
        times.append(t)
        total += int(r["n"])
        fut += int(r["fut"] or 0)
        for i, name in enumerate(fields):
            n = int(r[f"n{i}"] or 0)
            if n:
                o = out[name]
                o["t"].append(t)
                o["avg"].append(float(r[f"a{i}"]))
                o["n"].append(n)
                o["min"].append(float(r[f"l{i}"]))
                o["max"].append(float(r[f"h{i}"]))
    return out, {"records": total, "future_records": fut, "times": times}


def _health(db: Session, mode: Dict[str, Any], a: float, b: float, rig_ref: str, well_ref: Optional[str], cfg: Dict[str, Any]):
    now = time.time()
    timings: Dict[str, Any] = {}
    span = b - a
    bucket = 60 if span > 6 * 3600 else 20 if span > 3600 else 5
    tq = time.time()
    db_info = {"ok": True, "error": None, "latency_ms": None, "scope": "point-in-time check (no availability history recorded)"}
    if mode["mode"] == "demo":
        inv = demo.demo_inventory()
        fs, rows, sample_s = demo.demo_field_series(mode["demo_epoch"], a, b, bucket, cfg.get("health_expected_interval_s") or 1.0)
        flow = {"records": sum(len(v["t"]) for v in fs.values()), "future_records": 0, "times": [r["t"] for r in rows]}
        counts = configured = None
        db_info.update(latency_ms=None, scope="demo mode - simulated, no database query")
    else:
        try:
            inv = _inventory(db)
            fs, flow = read_fields(a, b, [s["tag"] for s in inv], bucket)
            db_info["latency_ms"] = round((time.time() - tq) * 1000)
        except Exception as exc:
            inv, fs, flow = [], {}, {"records": 0, "future_records": 0, "times": []}
            db_info.update(ok=False, error=str(exc).splitlines()[0][:200])
        rows, counts, sample_s, configured, _src, ok_, err_ = _rows_for(db, mode, a, b, well_ref=well_ref, pad_s=cfg.get("classify_lookback_s") or 0.0)
    t1 = time.time()
    if mode["mode"] == "demo":
        rows, counts, sample_s, configured, _src, ok_, err_ = _rows_for(db, mode, a, b, well_ref=well_ref, pad_s=cfg.get("classify_lookback_s") or 0.0)
    result = analyse(rows, a, b, cfg, counts=counts, configured=configured, sample_s=sample_s)
    ops = result.pop("_ops", [])
    rows = result.pop("_rows", rows)   # rows exactly as classified (window-filtered, sorted): keeps ops aligned
    timings["analysis"] = round((time.time() - t1) * 1000)
    programme, _pr = _programme_at(db, mode, well_ref, b)
    records = _entries(db, mode, well_ref, 0, b, ["mud_check", "equipment", "survey", "event", "calibration", "casing", "rig_equipment", "benchmark", "wellbore"]) if well_ref else []
    t2 = time.time()
    wbr = _wellbore(db, mode, well_ref, rows, ops, programme, result) if rows else None
    timings["wellbore"] = round((time.time() - t2) * 1000) if rows else None
    t3 = time.time()
    dsr = _drillstring(db, mode, well_ref, rows, ops, programme, result) if rows else None
    timings["drillstring"] = round((time.time() - t3) * 1000) if dsr and dsr.get("available") else None
    t4 = time.time()
    an = pv.detect(rows, ops, {**result["config"], "_sample_s": sample_s}, a, b) if rows else {"events": []}
    timings["anomaly"] = round((time.time() - t4) * 1000) if rows else None
    t5 = time.time()
    if rows:
        pv.extrapolate(rows, ops, result["config"], int(result["config"].get("forecast_horizon_min") or 60))
    timings["extrap"] = round((time.time() - t5) * 1000) if rows else None
    timings["predictive"] = None
    truth = None
    if mode["mode"] == "demo" and rows:
        truth = demo.demo_truth(mode["demo_epoch"], rows, a, b)
    gaps = find_gaps(sorted(flow.get("times") or []), max(cfg.get("gap_s") or 30, 2.5 * bucket), a, b) if flow.get("times") is not None else []
    mins = max(1.0, span / 60)
    flow_info = {"records": flow.get("records", 0), "future_records": flow.get("future_records", 0), "records_per_min": round(flow.get("records", 0) / mins, 1),
                 "gaps": [{**g, "duration_s": round(g["duration_s"])} for g in gaps], "bucket_s": bucket,
                 "coverage_pct": round(100 * (1 - sum(g["duration_s"] for g in gaps) / span), 1) if span else None,
                 "last_record_t": max(flow.get("times") or [0]) + bucket if flow.get("times") else None}
    hyd_state = None
    if rows and wbr and wbr.get("available"):
        last = next((r for r in reversed(rows) if (r.get("flow_in") or 0) > (cfg.get("flow_on") or 50)), None)
        if last:
            hyd_state = wbm.state_at(last, records, programme, result["config"], wbm._surveys(records, programme))
    out = ah.build(inv, fs, bucket, a, b, now, result["config"], rows, ops, records, wbr, dsr, an, truth, timings, db_info, flow_info,
                   mode["mode"] == "demo", pv.extrapolate, pv.theil_sen, hyd_state, hyd.compute)
    out["truth_label"] = (truth or {}).get("label")
    return out, result


@router.get("/health")
def analytics_health(range: str = "-24h", start: str = "", stop: str = "", rig: str = "", well: str = "",
                     db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Page 7. Read-only data-quality, agreement and model evaluation. Nothing is written to PLCs or sensors."""
    mode = _get_mode(db)
    a, b, live = resolve_window(range, start, stop)
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    cfg, cfg_rev = _config_for(db, mode, rig_ref, b, well_ref=well_ref)
    cfg["bit_sizes"] = _bit_sizes(db, mode, well_ref, b)
    key = ("health", mode["mode"], mode.get("demo_epoch"), rig_ref, well_ref, *_tkey(live, range, a, b, 30), json.dumps(cfg, sort_keys=True, default=str))
    cached = _swr_hit(key, 30, lambda s_: analytics_health(range, start, stop, rig, well, s_, None))
    if cached is not None:
        return cached
    t0 = time.time()
    try:
        h, result = _health(db, mode, a, b, rig_ref, well_ref, cfg)
        out = {"available": True, **h}
    except Exception as exc:
        out, result = {"available": False, "reason": f"Analytics health calculation error: {str(exc)[:200]}"}, {}
    out.update({"source": _source_block(mode), "rig": rig_ref, "well": well_ref, "range": None if start and stop else range, "live": live,
                "start": a, "stop": b, "server_time": time.time(), "latest_t": result.get("latest_t"), "db_ok": (out.get("db") or {}).get("ok", True),
                "config_revision": cfg_rev, "request_ms": round((time.time() - t0) * 1000)})
    _cache_put(key, out)
    return out


@router.get("/health/export.csv")
def analytics_health_export(part: str = "sensors", range: str = "-24h", start: str = "", stop: str = "", rig: str = "", well: str = "",
                            db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    h = analytics_health(range, start, stop, rig, well, db, user)
    mode = _get_mode(db)
    buf = io.StringIO()
    w = csv.writer(buf)
    sim = mode["mode"] == "demo"
    w.writerow(["# DEMO MODE - SIMULATED DATA" if sim else "# REAL DATA"])
    w.writerow([f"# Range: {datetime.fromtimestamp(h['start'], timezone.utc).isoformat()} to {datetime.fromtimestamp(h['stop'], timezone.utc).isoformat()} (UTC)", f"rig {h.get('rig')}", f"well {h.get('well')}"])
    if not h.get("available"):
        w.writerow([f"# {h.get('reason')}"])
    elif part == "accuracy":
        w.writerow(["# Accuracy = within tolerance of an INDEPENDENT reference; model comparisons are AGREEMENT. Tolerances are configured values."])
        w.writerow(["check", "kind", "reference", "unit", "tolerance", "tolerance_kind", "tolerance_source", "pairs", "within_pct", "mae", "rmse", "bias", "r2", "status", "reason"])
        for c in h["accuracy"]["checks"]:
            w.writerow([c["label"], c["kind"], c["reference"], c["unit"], c["tolerance"], c["tolerance_kind"], c["tolerance_source"], c.get("n"), c.get("within_pct"),
                        c.get("mae"), c.get("rmse"), c.get("bias"), c.get("r2"), c["status"], c.get("reason")])
    elif part == "models":
        w.writerow(["# Metrics differ by model type and are not averaged. Synthetic ground truth (demo) is not real-world validation."])
        w.writerow(["model", "version", "type", "service", "status", "latency_ms", "metrics", "validation"])
        for m in h["models"]:
            w.writerow([m["name"], m["version"], m["type"], m["service"], m["status"], m["latency_ms"], json.dumps(m["metrics"]), m["validation"]])
    else:
        w.writerow([f"# Expected sampling interval {h['settings'].get('health_expected_interval_s')} s; stale > {h['settings'].get('health_stale_s')} s; stuck >= {h['settings'].get('health_stuck_s')} s with driver active"])
        w.writerow(["tag", "name", "device", "protocol", "category", "unit", "range_min", "range_max", "status", "communication", "calibration", "value", "last_update_utc",
                    "completeness_pct", "validity_pct", "spike_rate_pct", "quality_pct", "derived", "reasons"])
        for s in h["sensors"]:
            w.writerow([s["tag"], s["name"], s["device"], s["protocol"], s["category"], s["unit"], s["range"][0], s["range"][1], s["status"], s["communication"], s["calibration"],
                        s["value"], datetime.fromtimestamp(s["last_t"], timezone.utc).isoformat() if s["last_t"] else "", s["completeness_pct"], s["validity_pct"],
                        s["spike_rate_pct"], s["quality_pct"], s.get("derived"), "; ".join(s["reasons"])])
    name = f"{'SIMULATED_' if sim else ''}analytics_health_{part}.csv"
    return Response(content=buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}"'})


def _wellbore_intel(db, mode, a, b, rig_ref, well_ref, cfg):
    now = time.time()
    rows, counts, sample_s, configured, _src, db_ok, db_error = _rows_for(db, mode, a, b, well_ref=well_ref, pad_s=cfg.get("classify_lookback_s") or 0.0)
    result = analyse(rows, a, b, cfg, counts=counts, configured=configured, sample_s=sample_s)
    ops = result.pop("_ops", [])
    rows = result.pop("_rows", rows)
    programme, prog_rev = _programme_at(db, mode, well_ref, b)
    base = {"db_ok": db_ok, "db_error": db_error, "programme_revision": prog_rev, "quality": result.get("quality"), "latest": result.get("latest"),
            "config": result.get("config"), "sample_s": sample_s}
    if not rows:
        return {**base, "available": False, "reason": "No samples in the selected period." if db_ok else f"Historian database unavailable: {db_error}"}
    records = _entries(db, mode, well_ref, 0, b, ["mud_check", "equipment", "survey", "event", "ppfg", "fit", "psd", "casing", "rig_equipment", "benchmark", "wellbore"]) if well_ref else []
    wbr = _wellbore(db, mode, well_ref, rows, ops, programme, result)
    an = pv.detect(rows, ops, {**result["config"], "_sample_s": sample_s}, a, b, None if mode["mode"] == "demo" else (now - result["latest_t"]) if result.get("latest_t") else None)
    datum = ((programme or {}).get("depth_reference") or {}).get("datum") or None
    out = wbi.build(rows, ops, result, wbr if wbr and wbr.get("available") else None, records, programme, result["config"], an, now, mode["mode"] == "demo", datum)
    return {**base, **out}


@router.get("/wellbore")
def wellbore_intelligence(range: str = "-6h", start: str = "", stop: str = "", rig: str = "", well: str = "",
                          db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Page 3. Read-only well balance, hole cleaning, hydraulics and wellbore indicator scores. No control output."""
    mode = _get_mode(db)
    a, b, live = resolve_window(range, start, stop)
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    cfg, cfg_rev = _config_for(db, mode, rig_ref, b, well_ref=well_ref)
    cfg["bit_sizes"] = _bit_sizes(db, mode, well_ref, b)
    key = ("wbi", mode["mode"], mode.get("demo_epoch"), rig_ref, well_ref, *_tkey(live, range, a, b, 30), json.dumps(cfg, sort_keys=True, default=str))
    cached = _swr_hit(key, 30, lambda s_: wellbore_intelligence(range, start, stop, rig, well, s_, None))
    if cached is not None:
        return cached
    t0 = time.time()
    try:
        out = _wellbore_intel(db, mode, a, b, rig_ref, well_ref, cfg)
    except Exception as exc:  # never fail the page
        out = {"available": False, "reason": f"Wellbore calculation error: {str(exc)[:200]}"}
    out.update({"source": _source_block(mode), "rig": rig_ref, "well": well_ref, "range": None if start and stop else range, "live": live,
                "start": a, "stop": b, "server_time": time.time(), "config_revision": cfg_rev, "request_ms": round((time.time() - t0) * 1000)})
    out = _no_data_page("wellbore_intelligence", range, out, db, mode)
    _cache_put(key, out)
    return out


@router.get("/wellbore/export.csv")
def wellbore_export(part: str = "series", range: str = "-6h", start: str = "", stop: str = "", rig: str = "", well: str = "",
                    db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    h = wellbore_intelligence(range, start, stop, rig, well, db, user)
    sim = _get_mode(db)["mode"] == "demo"
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["# DEMO MODE - SIMULATED DATA - SIMULATED EXAMPLE - NOT VALIDATED" if sim else "# REAL DATA"])
    w.writerow([f"# Range: {datetime.fromtimestamp(h['start'], timezone.utc).isoformat()} to {datetime.fromtimestamp(h['stop'], timezone.utc).isoformat()} (UTC)", f"rig {h.get('rig')}", f"well {h.get('well')}",
                f"config r{(h.get('config_revision') or {}).get('revision', '-')}", f"programme r{(h.get('programme_revision') or {}).get('revision', '-')}"])
    if not h.get("available"):
        w.writerow([f"# {h.get('reason')}"])
    elif part == "profile":
        w.writerow([f"# PP/FG source: {((h['inputs'].get('ppfg') or {}).get('label')) or 'none'}. Depth datum: {h['depth']['datum']}. EMW in sg; pressures in bar at TVD."])
        w.writerow(["md_m", "tvd_m", "pp_sg", "fg_sg", "mw_sg", "ecd_sg_model", "pp_bar", "fg_bar", "mw_bar", "ecd_bar_model", "lot_fit_sg"])
        for p in h["balance"]["profile"]:
            w.writerow([p.get("md"), p.get("tvd"), p.get("pp_sg"), p.get("fg_sg"), p.get("mw_sg"), p.get("ecd_sg"), p.get("pp_bar"), p.get("fg_bar"), p.get("mw_bar"), p.get("ecd_bar"), p.get("fit_sg")])
    elif part == "risk":
        w.writerow(["# Indicator scores 0-100 - NOT probabilities. " + h["risk"]["method"]])
        w.writerow(["risk", "contributor", "value", "unit", "limit", "level", "limit_used_pct", "basis"])
        for key, items in h["risk"]["contributors"].items():
            for c in items:
                w.writerow([key, c["name"], c["value"], c["unit"], c["limit"], c["status"], c["utilisation_pct"], c["basis"]])
    else:
        w.writerow(["# measured: flow_in_gpm, spp_psi, paddle_pct, spm; configured: return_flow_cal_gpm (calibration table); model: ecd_sg, apl_psi, av_mps, cuttings_pct, model_spp_psi; planned/approved: pp_sg, fg_sg"])
        keys = ["t", "hole_md", "bit_md", "tvd", "op", "flow_in", "flow_out_pct", "flow_out_cal", "pump_out", "spp", "model_spp", "mw_sg", "ecd_sg", "apl_psi", "pp_sg", "fg_sg", "ob_sg", "fm_sg", "va_mps", "rt", "cuttings_pct"]
        w.writerow(["time_utc"] + keys[1:])
        for s in h["series"]:
            if s.get("gap"):
                continue
            w.writerow([datetime.fromtimestamp(s["t"], timezone.utc).isoformat()] + [s.get(k) for k in keys[1:]])
    name = f"{'SIMULATED_' if sim else ''}wellbore_{part}.csv"
    return Response(content=buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}"'})


_run_cache: Dict[Any, Any] = {}


def _run_window(db, mode, cfg, a, b):
    """Rows + operation labels for a bit-run window at a resolution suited to its length (cached)."""
    key = (mode["mode"], mode.get("demo_epoch"), round(a), round(b / 300), json.dumps(cfg, sort_keys=True, default=str))
    with _cache_lock:
        hit = _run_cache.get(key)
    if hit:
        return hit
    span = max(60.0, b - a)
    bucket = 5 if span <= 12 * 3600 else 30 if span <= 8 * 86400 else 120
    rows, counts, sample_s, configured, _s, ok_, _e = _rows_for(db, mode, a, b, bucket)
    res = analyse(rows, a, b, cfg, counts=counts, configured=configured, sample_s=sample_s) if rows else None
    out = (res.pop("_rows", rows) if res else [], res.pop("_ops", []) if res else [], sample_s)
    with _cache_lock:
        if len(_run_cache) > 40:
            _run_cache.clear()
        _run_cache[key] = out
    return out


def _drilling_perf(db, mode, a, b, rig_ref, well_ref, cfg):
    now = time.time()
    rows, counts, sample_s, configured, _src, db_ok, db_error = _rows_for(db, mode, a, b, well_ref=well_ref, pad_s=cfg.get("classify_lookback_s") or 0.0)
    result = analyse(rows, a, b, cfg, counts=counts, configured=configured, sample_s=sample_s)
    ops = result.pop("_ops", [])
    rows = result.pop("_rows", rows)
    programme, prog_rev = _programme_at(db, mode, well_ref, b)
    base = {"db_ok": db_ok, "db_error": db_error, "programme_revision": prog_rev, "quality": result.get("quality"), "config": result.get("config"), "sample_s": sample_s}
    if not rows:
        return {**base, "available": False, "reason": "No samples in the selected period." if db_ok else f"Historian database unavailable: {db_error}"}
    rcfg = result["config"]
    records = _entries(db, mode, well_ref, 0, b, ["mud_check", "equipment", "survey", "event", "casing", "rig_equipment", "benchmark", "wellbore"]) if well_ref else []
    tqf = dpf.TQ.get(rcfg.get("torque_unit"))
    runs = dpf.bit_runs(records, b)
    runs = runs[-4:]
    run_trend = []
    for r in runs:
        ra, rb = max(r["start"], b - 20 * 86400), min(r["end"], b)
        if rb - ra < 300:
            continue
        rrows, rops, _ss = _run_window(db, mode, rcfg, ra, rb)
        r["stats"] = dpf.run_stats(rrows, rops, rcfg, tqf, ra, rb)
        r["stats_window"] = [ra, rb]
        if r["in_hole"] or r is runs[-1]:
            run_trend = dpf.time_bins(rrows, rops, rcfg, tqf, ra, rb, nb=60)
    wbr = _wellbore(db, mode, well_ref, rows, ops, programme, result)
    cur = (wbr or {}).get("current") or {}
    bit_share = cur.get("bit_hhp_pct") if (rows[-1].get("flow_in") or 0) > (rcfg.get("flow_on") or 50) else None
    an = pv.detect(rows, ops, {**rcfg, "_sample_s": sample_s}, a, b, None if mode["mode"] == "demo" else (now - result["latest_t"]) if result.get("latest_t") else None)
    hb = min(b, result.get("latest_t") or b)
    if mode["mode"] == "demo":
        hr = demo.demo_highrate(mode["demo_epoch"], max(a, hb - 3600), hb)
        wave = demo.demo_waveform(mode["demo_epoch"], max(a, hb - 3600), hb, rcfg.get("dysf_window_s") or 30.0)
    else:
        hrows, _c, hs, _cf, _ts, hok, _he = _rows_for(db, mode, max(a, hb - 3600), hb, 0)
        hr = {"rows": hrows, "sample_s": hs, "span_s": hb - max(a, hb - 3600), "source": "historian raw samples", "simulated": False}
        wave = None     # no accelerometer waveform source is mapped
    offs = _offsets(db, mode, well_ref)
    out = dpf.build(rows, ops, result, records, programme, rcfg, an, hr, wave, offs, now, mode["mode"] == "demo",
                    {"runs": runs, "run_trend": run_trend, "bit_share_pct": bit_share})
    return {**base, **out}


@router.get("/drilling-performance")
def drilling_performance(range: str = "-6h", start: str = "", stop: str = "", rig: str = "", well: str = "",
                         db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Page 2. Read-only drilling KPIs, observed optimisation data, bit runs and dysfunction indicators. Advisory only:
    nothing is written to the PLC or equipment; 'Apply to Scenario' only changes the on-screen analysis."""
    mode = _get_mode(db)
    a, b, live = resolve_window(range, start, stop)
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    cfg, cfg_rev = _config_for(db, mode, rig_ref, b, well_ref=well_ref)
    cfg["bit_sizes"] = _bit_sizes(db, mode, well_ref, b)
    key = ("dperf", mode["mode"], mode.get("demo_epoch"), rig_ref, well_ref, *_tkey(live, range, a, b, 30), json.dumps(cfg, sort_keys=True, default=str))
    cached = _swr_hit(key, 30, lambda s_: drilling_performance(range, start, stop, rig, well, s_, None))
    if cached is not None:
        return cached
    t0 = time.time()
    try:
        out = _drilling_perf(db, mode, a, b, rig_ref, well_ref, cfg)
    except Exception as exc:  # never fail the page
        out = {"available": False, "reason": f"Drilling performance calculation error: {str(exc)[:200]}"}
    out.update({"source": _source_block(mode), "rig": rig_ref, "well": well_ref, "range": None if start and stop else range, "live": live,
                "start": a, "stop": b, "server_time": time.time(), "config_revision": cfg_rev, "request_ms": round((time.time() - t0) * 1000)})
    out = _no_data_page("drilling_performance", range, out, db, mode)
    _cache_put(key, out)
    return out


@router.get("/sheets")
def operation_sheets(range: str = "-24h", start: str = "", stop: str = "", rig: str = "", well: str = "",
                     db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Stand-by-stand drilling sheet, trip sheet and pump-stop flowback comparison (read-only, from recorded data)."""
    mode = _get_mode(db)
    a, b, live = resolve_window(range, start, stop)
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    cfg, cfg_rev = _config_for(db, mode, rig_ref, b, well_ref=well_ref)
    cfg["bit_sizes"] = _bit_sizes(db, mode, well_ref, b)
    key = ("sheets", mode["mode"], mode.get("demo_epoch"), rig_ref, well_ref, *_tkey(live, range, a, b, 60), json.dumps(cfg, sort_keys=True, default=str))
    cached = _swr_hit(key, 60, lambda s_: operation_sheets(range, start, stop, rig, well, s_, None))
    if cached is not None:
        return cached
    t0 = time.time()
    try:
        rows, counts, sample_s, configured, _src, db_ok, db_error = _rows_for(db, mode, a, b, 5 if b - a <= 36 * 3600 else 15, well_ref=well_ref, pad_s=cfg.get("classify_lookback_s") or 0.0)
        result = analyse(rows, a, b, cfg, counts=counts, configured=configured, sample_s=sample_s) if rows else None
        if not result:
            out = {"available": False, "reason": "No samples in the selected period." if db_ok else f"Historian database unavailable: {db_error}"}
        else:
            ops = result.pop("_ops", [])
            rows = result.pop("_rows", rows)
            programme, prog_rev = _programme_at(db, mode, well_ref, b)
            records = _entries(db, mode, well_ref, 0, b, ["equipment", "event", "casing", "benchmark", "rig_equipment"]) if well_ref else []
            rcfg = _with_benchmarks(db, mode, well_ref, result["config"], b, programme)
            out = {"available": True, "sample_s": sample_s, "programme_revision": prog_rev,
                   "stand_sheet": shs.stand_sheet(rows, ops, result, rcfg, programme),
                   "trip_sheet": shs.trip_sheet(rows, result, rcfg, records),
                   "flowback": shs.flowback(rows, ops, rcfg, programme, records)}
    except Exception as exc:  # never fail the page
        out = {"available": False, "reason": f"Sheet calculation error: {str(exc)[:200]}"}
    out.update({"source": _source_block(mode), "rig": rig_ref, "well": well_ref, "range": None if start and stop else range, "live": live,
                "start": a, "stop": b, "config_revision": cfg_rev, "request_ms": round((time.time() - t0) * 1000)})
    _cache_put(key, out)
    return out


@router.get("/sheets/export.csv")
def operation_sheets_export(part: str = "stands", range: str = "-24h", start: str = "", stop: str = "", rig: str = "", well: str = "",
                            db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    h = operation_sheets(range, start, stop, rig, well, db, user)
    sim = _get_mode(db)["mode"] == "demo"
    iso = lambda t: datetime.fromtimestamp(t, timezone.utc).isoformat() if t else ""  # noqa: E731
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["# DEMO MODE - SIMULATED DATA - SIMULATED EXAMPLE - NOT VALIDATED" if sim else "# REAL DATA"])
    w.writerow([f"# Range {iso(h['start'])} to {iso(h['stop'])} (UTC)", f"rig {h.get('rig')}", f"well {h.get('well')}"])
    if not h.get("available"):
        w.writerow([f"# {h.get('reason')}"])
    elif part == "trips":
        ts = h["trip_sheet"]
        w.writerow([f"# {ts['method']}", f"pipe fill assumption: {ts.get('pipe_fill') or 'NOT CONFIGURED'}"])
        w.writerow(["trip", "direction", "stand", "start_utc", "bit_from_m", "bit_to_m", "length_m", "component", "expected_open_m3", "expected_closed_m3",
                    "expected_m3", "measured_m3", "deviation_m3", "cum_deviation_m3", "indicator", "flags"])
        for k, t in enumerate(ts["trips"], start=1):
            for x in t["stands"]:
                w.writerow([k, t["direction"], x["n"], iso(x["start"]), x["bit_from"], x["bit_to"], x["length_m"], x["component"], x["expected_open_m3"],
                            x["expected_closed_m3"], x["expected_m3"], x["measured_m3"], x["deviation_m3"], x["cum_deviation_m3"], x["indicator"], " | ".join(x["flags"])])
    elif part == "flowback":
        fb = h["flowback"]
        w.writerow([f"# {fb.get('method') or fb.get('reason')}"])
        w.writerow(["stop_time_utc", "depth_m", "flow_before_gpm", "section", "duration_s", "max_pit_change_m3", "flow_out_below_5pct_s", "n_reference", "transfer_in_window", "indicator"])
        for e in fb.get("events") or []:
            w.writerow([iso(e["t"]), e["depth"], e["flow_before_gpm"], e["section"], e["duration_s"], e["max_gain_m3"], e["flow_out_decay_s"], e["n_reference"],
                        e["transfer_in_window"], e.get("indicator") or e.get("note") or ""])
    else:
        ss = h["stand_sheet"]
        w.writerow([f"# {ss['method']}"])
        w.writerow(["stand", "start_utc", "depth_from_m", "depth_to_m", "footage_m", "on_bottom_s", "rop_mph", "slide_pct", "wob_avg", "rpm_avg", "flow_avg", "spp_avg",
                    "connection_s", "bottom_to_slips_s", "in_slips_s", "slips_to_bottom_s", "connection_excess_s", "wob_in_range_pct", "rpm_in_range_pct", "flow_in_range_pct", "spp_in_range_pct"])
        for x in ss["stands"]:
            ph, av, ad = x.get("phases") or {}, x["avg"], x["adherence"]
            w.writerow([x["n"], iso(x["start"]), x["depth_from"], x["depth_to"], x["footage_m"], x["on_bottom_s"], x["rop_mph"], x["slide_pct"], av.get("wob"), av.get("rpm"),
                        av.get("flow"), av.get("spp"), x["connection_s"], ph.get("bottom_to_slips_s"), ph.get("in_slips_s"), ph.get("slips_to_bottom_s"), x["conn_excess_s"],
                        *[(ad.get(k) or {}).get("pct_in_range") for k in ("wob", "rpm", "flow", "spp")]])
    return Response(content=buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="sheet_{part}.csv"'})


@router.get("/drilling-performance/export.csv")
def drilling_performance_export(part: str = "series", range: str = "-6h", start: str = "", stop: str = "", rig: str = "", well: str = "",
                                db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    h = drilling_performance(range, start, stop, rig, well, db, user)
    sim = _get_mode(db)["mode"] == "demo"
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["# DEMO MODE - SIMULATED DATA - SIMULATED EXAMPLE - NOT VALIDATED" if sim else "# REAL DATA"])
    w.writerow([f"# Range: {datetime.fromtimestamp(h['start'], timezone.utc).isoformat()} to {datetime.fromtimestamp(h['stop'], timezone.utc).isoformat()} (UTC)",
                f"rig {h.get('rig')}", f"well {h.get('well')}", f"config r{(h.get('config_revision') or {}).get('revision', '-')}"])
    if not h.get("available"):
        w.writerow([f"# {h.get('reason')}"])
    elif part == "dysfunction":
        d = h["dysfunction"]
        w.writerow([f"# Indicators from {d.get('source')} ({d.get('sample_s')} s samples), {d['window_s']} s windows. Surface indicators - not confirmed downhole dysfunction. Scores are not probabilities."])
        w.writerow(["window_time_utc", "operation", "ssi_surface", "torque_osc_pct", "vibration_rms_g", "pressure_surge_index", "flow_instability_pct"])
        for x in d["windows"]:
            w.writerow([datetime.fromtimestamp(x["t"], timezone.utc).isoformat(), x.get("op"), x.get("ssi"), x.get("tq_osc"), x.get("vib"), x.get("surge"), x.get("flow_inst")])
        w.writerow([])
        w.writerow(["event", "start_utc", "duration_s", "severity", "peak", "status", "evidence", "method"])
        for e in d["events"]:
            w.writerow([e["label"], datetime.fromtimestamp(e["start"], timezone.utc).isoformat(), e["duration_s"], e["severity"], e["peak"], e["status"], e["evidence"], e["method"]])
    elif part == "bit":
        w.writerow(["# Bit runs from bit/BHA records; wear only from IADC dull grades recorded at pull-out."])
        w.writerow(["run", "bit_type", "size_in", "manufacturer", "serial", "iadc_code", "iadc_valid", "start_utc", "end_utc", "end_basis", "md_in", "md_out",
                    "footage_m", "on_bottom_h", "rop_mph", "wob_t", "torque_knm", "mse_mpa", "dull_grade", "wear_pct"])
        for r in (h.get("bit") or {}).get("runs") or []:
            i, st = r["info"], r.get("stats") or {}
            w.writerow([r["label"], i.get("bit_type"), i.get("bit_size_in"), i.get("manufacturer"), i.get("serial"), r["iadc"].get("code"), r["iadc"].get("valid"),
                        datetime.fromtimestamp(r["start"], timezone.utc).isoformat(), datetime.fromtimestamp(r["end"], timezone.utc).isoformat(), r.get("end_basis"),
                        r.get("md_in"), r.get("md_out"), st.get("footage_m"), st.get("on_bottom_h"), st.get("rop_mph"), st.get("wob_t"), st.get("torque_knm"), st.get("mse_mpa"),
                        (r.get("dull") or {}).get("grade"), r.get("wear")])
    else:
        w.writerow(["# Time bins: on-bottom ROP = footage while drilling / drilling time (>= 60 s drilling); means over drilling samples; MSE/DOC from rotary means. Empty = not drilling."])
        keys = ["rop", "sensor_rop", "wob", "rpm", "torque_knm", "spp", "flow", "mse_mpa", "doc", "drill_s", "rotary_share"]
        w.writerow(["time_utc", "on_bottom_rop_mph", "sensor_rop_mph", "wob_t", "rpm", "torque_knm", "spp_psi", "flow_gpm", "mse_mpa", "doc_mm_rev", "drilling_s", "rotary_share"])
        for x in h["series"]:
            w.writerow([datetime.fromtimestamp(x["t"], timezone.utc).isoformat()] + [x.get(k) for k in keys])
    name = f"{'SIMULATED_' if sim else ''}drilling_performance_{part}.csv"
    return Response(content=buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}"'})


def _range_label(rng: str, start: str, stop: str) -> str:
    if start and stop:
        return "Selected period"
    m = {"-15m": "Last 15 min", "-1h": "Last hour", "-2h": "Last 2 hours", "-6h": "Last 6 hours", "-12h": "Last 12 hours", "-24h": "Last 24 hours", "-7d": "Last 7 days"}
    return m.get(rng, f"Last {rng.lstrip('-')}")


@router.get("/overview")
def drilling_overview(range: str = "-2h", start: str = "", stop: str = "", rig: str = "", well: str = "",
                      db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Page 1 (single-screen overview). Read-only composition of the documented calculations; no control output."""
    mode = _get_mode(db)
    a, b, live = resolve_window(range, start, stop)
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    cfg, cfg_rev = _config_for(db, mode, rig_ref, b, well_ref=well_ref)
    cfg["bit_sizes"] = _bit_sizes(db, mode, well_ref, b)
    key = ("ovw", mode["mode"], mode.get("demo_epoch"), rig_ref, well_ref, *_tkey(live, range, a, b, 15), json.dumps(cfg, sort_keys=True, default=str))
    cached = _swr_hit(key, 15, lambda s_: drilling_overview(range, start, stop, rig, well, s_, None))
    if cached is not None:
        return cached
    t0 = time.time()
    now = time.time()
    profile = _rig_profile(db, mode, rig_ref) or {}
    programme, prog_rev = _programme_at(db, mode, well_ref, b)
    tz_name = profile.get("timezone") or ((programme or {}).get("identity") or {}).get("timezone") or None
    out: Dict[str, Any]
    try:
        rows, counts, sample_s, configured, _src, db_ok, db_error = _rows_for(db, mode, a, b, well_ref=well_ref, pad_s=cfg.get("classify_lookback_s") or 0.0)
        result = analyse(rows, a, b, cfg, counts=counts, configured=configured, sample_s=sample_s)
        ops = result.pop("_ops", [])
        rows = result.pop("_rows", rows)
        if not rows:
            reason = "No samples in the selected period." if db_ok else f"Historian database unavailable: {db_error}"
            last_t = _last_sample_t(db, mode, b) if db_ok else None
            out = {"available": False, "db_ok": db_ok, "reason": reason, "last_sample_t": last_t,
                   "blank": ovw.blank(_range_label(range, start, stop), reason, last_t)}
        else:
            rcfg = result["config"]
            label = _range_label(range, start, stop)
            records = _entries(db, mode, well_ref, a - 2 * 86400, b)
            all_recs = _entries(db, mode, well_ref, 0, b, ["mud_check", "equipment", "survey", "event", "ppfg", "fit", "psd", "casing", "rig_equipment", "benchmark", "wellbore"]) if well_ref else []
            wbr = _wellbore(db, mode, well_ref, rows, ops, programme, result)
            an = pv.detect(rows, ops, {**rcfg, "_sample_s": sample_s}, a, b, None if mode["mode"] == "demo" else (now - result["latest_t"]) if result.get("latest_t") else None)
            try:
                rcfg = _with_benchmarks(db, mode, well_ref, rcfg, b, programme)
                perf = rp.build(rows, ops, result, records, rcfg, (a, b, label), (a, b, label), min(now, b), programme, rp.tz_of(tz_name), wbr)
            except Exception as exc:  # keep the page
                perf = {"kpi": {}, "ilt_reason": f"Rig performance calculation error: {str(exc)[:120]}"}
            datum = ((programme or {}).get("depth_reference") or {}).get("datum") or None
            wi = wbi.build(rows, ops, result, wbr if wbr and wbr.get("available") else None, all_recs, programme, rcfg, an, now, mode["mode"] == "demo", datum)
            ex = pv.extrapolate(rows, ops, rcfg, int(rcfg.get("forecast_horizon_min") or 60))
            out = ovw.build(rows, ops, result, perf, wi, an, ex, records, rcfg, now, mode["mode"] == "demo", label)
            out.update({"db_ok": db_ok, "series": result.get("series"), "quality": result.get("quality"), "sample_s": sample_s,
                        "config": {k: rcfg.get(k) for k in ("torque_unit", "health_stale_s", "connection_target_min", "trip_rate_target_mph", "on_bottom_exit_m", "gap_s")}})
    except Exception as exc:  # never fail the page
        out = {"available": False, "reason": f"Overview calculation error: {str(exc)[:200]}"}
    out.update({"source": _source_block(mode), "rig": rig_ref, "well": well_ref, "range": None if start and stop else range, "live": live,
                "start": a, "stop": b, "server_time": time.time(), "timezone": tz_name, "config_revision": cfg_rev, "programme_revision": prog_rev,
                "request_ms": round((time.time() - t0) * 1000)})
    _cache_put(key, out)
    return out


_last_t_cache: Dict[Any, Tuple[float, Optional[float]]] = {}


def _last_sample_t(db: Session, mode: Dict[str, Any], before: float, days: int = 30) -> Optional[float]:
    """Time of the most recent historian sample within `days` before `before` (None if none). Cached 60 s;
    a `before` within 2 min of now shares one cache entry, so a disconnected PLC does not cause a new scan every minute."""
    live = abs(time.time() - before) <= 120
    ck = (mode.get("mode"), "now" if live else int(before // 60), days)
    hit = _last_t_cache.get(ck)
    if hit and time.time() - hit[0] < 60:
        return hit[1]
    val = _last_sample_t_uncached(db, mode, before, days)
    if len(_last_t_cache) > 50:
        _last_t_cache.clear()
    _last_t_cache[ck] = (time.time(), val)
    return val


def _last_sample_t_uncached(db: Session, mode: Dict[str, Any], before: float, days: int) -> Optional[float]:
    if mode["mode"] != "demo":
        # newest record that carries any mapped analytics tag: walks the time index backwards (no per-field parsing)
        try:
            mappings, _u = get_daq10_dashboard_mappings(db)
            keys = sorted({f for names in source_fields(mappings or {}).values() for f in names})
            with engine.connect() as conn:
                t = conn.execute(text("SELECT time FROM telemetry.modbus WHERE time < :before AND time >= :lo "
                                      "AND fields ?| CAST(:keys AS text[]) ORDER BY time DESC LIMIT 1"),
                                 {"before": datetime.fromtimestamp(before, timezone.utc),
                                  "lo": datetime.fromtimestamp(before - days * 86400, timezone.utc), "keys": keys}).scalar()
            return t.timestamp() if t is not None else None
        except Exception:
            return None
    try:
        rows = _rows_for(db, mode, before - days * 86400, before, 3600)[0]
    except Exception:
        return None
    has = lambda r: any(v is not None for k, v in r.items() if k != "t")  # noqa: E731
    ts = [r["t"] for r in rows if has(r)]
    if not ts:
        return None
    try:                                   # refine to the minute inside the last hour that had data
        fine = [r["t"] for r in _rows_for(db, mode, max(ts), min(before, max(ts) + 3600), 60)[0] if has(r)]
        return max(fine) if fine else max(ts)
    except Exception:
        return max(ts)


def _validate_wm(kind: str, p: Dict[str, Any], md) -> List[str]:
    """Validation for Well Management records. Missing specifications stay missing - never treated as zero."""
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)  # noqa: E731
    errs: List[str] = []
    if kind == "wellbore":
        if not str(p.get("wellbore_id") or "").strip() or not str(p.get("name") or "").strip():
            errs.append("Wellbore needs a unique ID and a name")
        if p.get("status") not in ("planned", "actual"):
            errs.append("Wellbore status must be planned or actual")
        if p.get("parent_id") and not num(p.get("kickoff_md")):
            errs.append("A sidetrack (parent set) needs its kick-off MD")
        if p.get("vs_azimuth_deg") is not None and not (num(p["vs_azimuth_deg"]) and 0 <= p["vs_azimuth_deg"] < 360):
            errs.append("Vertical-section azimuth must be 0-<360 deg")
    elif kind == "casing":
        c = {"name": p.get("name") or "Casing", "od_in": p.get("od_in") if num(p.get("od_in")) else None, "id_in": p.get("id_in") if num(p.get("id_in")) else None,
             "top_md": p.get("top_md") if num(p.get("top_md")) else 0.0, "shoe_md": md if num(md) else None}
        errs += [e["text"] for e in wm.validate_casing([c])]
        if p.get("status") not in ("installed", "planned"):
            errs.append("Casing status must be installed or planned")
    elif kind == "survey":
        if not (0 <= p.get("inc", -1) <= 180) or not (0 <= p.get("azi", -1) < 360):
            errs.append("Survey inclination must be 0-180 deg and azimuth 0-<360 deg")
        if p.get("north_ref") not in (None, "", "True", "Grid", "Magnetic"):
            errs.append("North reference must be True, Grid or Magnetic")
    elif kind == "mud_check":
        if not num(p.get("mud_weight_sg")) or not 0.7 < p["mud_weight_sg"] < 3.0:
            errs.append("Mud report needs the density (sp.gr 0.7-3.0)")
        f6, f3 = p.get("fann_600"), p.get("fann_300")
        if num(f6) and num(f3) and not f6 > f3 > 0:
            errs.append("Fann 600 must be greater than Fann 300 (> 0)")
        seq = [p.get(k) for k in ("fann_600", "fann_300", "fann_200", "fann_100", "fann_6", "fann_3") if num(p.get(k))]
        if any(b > a for a, b in zip(seq, seq[1:])):
            errs.append("Fann readings must decrease with speed (600 > 300 > 200 > 100 > 6 > 3)")
    elif kind == "rig_equipment":
        errs += wm.validate_rig_equipment(p)
    elif kind == "benchmark":
        if p.get("metric") not in wm.BENCHMARK_METRICS:
            errs.append("Benchmark metric must be one of: " + ", ".join(wm.BENCHMARK_METRICS))
        if not num(p.get("value")) or p["value"] <= 0:
            errs.append("Benchmark value must be positive")
        if p.get("hole", "any") not in wm.HOLE_SCOPES:
            errs.append("Benchmark hole scope must be any, cased or open")
        if p.get("approval") not in ("draft", "approved"):
            errs.append("Benchmark approval must be draft or approved (only approved benchmarks are applied)")
        if not str(p.get("source") or "").strip():
            errs.append("Benchmark needs its source (document / approval reference)")
    elif kind == "equipment" and isinstance(p.get("components"), list):
        for i, c in enumerate(p["components"]):
            od, idd, ln = c.get("od_in"), c.get("id_in"), c.get("length_m")
            if not num(ln) or ln <= 0:
                errs.append(f"BHA component {i + 1}: length must be positive")
            if num(od) and num(idd) and idd >= od:
                errs.append(f"BHA component {i + 1}: ID must be smaller than OD")
            if num(od) and num(p.get("bit_size_in")) and c.get("kind") != "bit" and od > p["bit_size_in"]:
                errs.append(f"BHA component {i + 1}: OD {od} in exceeds the bit size {p['bit_size_in']} in")
    return errs


def _rig_eq_view(recs, t):
    cur = [r for r in recs if r["kind"] == "rig_equipment" and (r.get("event_time") or 0) <= t]
    if not cur:
        return None
    r = max(cur, key=lambda r: r.get("event_time") or 0)
    return {**(r.get("payload") or {}), "t": r.get("event_time"), "simulated": r.get("source") == "demo", "id": r.get("id")}


WM_KINDS = ["wellbore", "casing", "survey", "mud_check", "equipment", "rig_equipment", "benchmark", "event", "ppfg", "fit"]


@router.get("/well-management")
def well_management(well: str = "", rig: str = "", db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Shared Well Management view: records with validation, derived survey table, casing, rheology, benchmarks and readiness."""
    mode = _get_mode(db)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    rig_ref = rig or _default_rig_ref(db, mode)
    now = time.time()
    t = min(now, (demo.demo_rows(mode["demo_epoch"], now - 60, now, 60)[0] or [{"t": now}])[-1]["t"]) if mode["mode"] == "demo" else now
    cfg, cfg_rev = _config_for(db, mode, rig_ref, t)
    recs = _entries(db, mode, well_ref, 0, t, WM_KINDS) if well_ref else []
    programme, prog_rev = _programme_at(db, mode, well_ref, t)
    wbs = [r for r in recs if r["kind"] == "wellbore"]
    vs_az = next((r["payload"].get("vs_azimuth_deg") for r in sorted(wbs, key=lambda r: r["event_time"] or 0, reverse=True) if r["payload"].get("vs_azimuth_deg") is not None), None)
    if vs_az is None:
        vs_az = cfg.get("vs_azimuth_deg")
    sv = wm.survey_table(recs, vs_az, t)
    cas = wm.casing_strings(recs, t, programme)
    muds = sorted([r for r in recs if r["kind"] == "mud_check"], key=lambda r: r["event_time"] or 0, reverse=True)[:30]
    mud_rows = []
    for r in muds:
        rh = wm.rheology(r["payload"])
        mud_rows.append({"t": r["event_time"], "md": r.get("md"), **{k: r["payload"].get(k) for k in ("mud_weight_sg", "pv_cp", "yp_lb100ft2", "fann_600", "fann_300", "fann_100", "fann_3",
                                                                                                      "temperature_c", "sample_location", "fluid_system", "quality")},
                         "n_pipe": round(rh["n_pipe"], 3) if rh.get("available") else None, "n_ann": round(rh["n_ann"], 3) if rh.get("available") else None,
                         "rheology_source": rh.get("source"), "ann_source": rh.get("ann_source"), "simulated": r.get("source") == "demo", "id": r.get("id")})
    rq = None
    try:
        rq = requirements(rig=rig_ref, db=db, _=None)
    except Exception:
        rq = None
    avail = {}
    for f in (rq or {}).get("features") or []:
        for s_ in f.get("required", []) + f.get("optional", []):
            avail[s_["key"]] = avail.get(s_["key"]) or (s_.get("status") not in (None, "No data", "Unmapped") and bool(s_.get("tags")))
    if mode["mode"] == "demo":
        avail = {k: True for k in SIGNALS}
    bm_all = wm.benchmarks_at(recs, t, approved_only=False)
    runs = []
    for r in sorted([r for r in recs if r["kind"] == "equipment"], key=lambda r: r["event_time"] or 0):
        p = r["payload"]
        comps = p.get("components") if isinstance(p.get("components"), list) else []
        runs.append({"t": r["event_time"], "md": r.get("md"), "bit_run": p.get("bit_run"), "bit_size_in": p.get("bit_size_in"), "bit_type": p.get("bit_type"),
                     "serial": p.get("serial"), "iadc_code": p.get("iadc_code"), "dull_grade": p.get("dull_grade"),
                     "bha_length_m": p.get("bha_length_m") or (round(sum(c.get("length_m") or 0 for c in comps), 2) if comps else None),
                     "components": len(comps), "simulated": r.get("source") == "demo"})
    return {"source": _source_block(mode), "well": well_ref, "rig": rig_ref, "at": t, "config_revision": cfg_rev, "programme_revision": prog_rev,
            "identity": (programme or {}).get("identity"), "depth_reference": (programme or {}).get("depth_reference"),
            "wellbores": [{"t": r["event_time"], **r["payload"], "simulated": r.get("source") == "demo", "id": r.get("id")} for r in wbs],
            "surveys": sv, "vs_azimuth_deg": vs_az, "casing": cas, "mud": mud_rows, "rig_equipment": _rig_eq_view(recs, t),
            "benchmarks": [b for v in bm_all.values() for b in v], "runs": runs,
            "readiness": wm.readiness(recs, programme, {**cfg, "vs_azimuth_deg": vs_az}, t, avail), "schedule": [{"what": a, "where": b_, "when": c} for a, b_, c in wm.SCHEDULE],
            "definitions": wm.DEFINITIONS, "benchmark_metrics": {k: {"label": v[0], "unit": v[1]} for k, v in wm.BENCHMARK_METRICS.items()}}


TEMPLATES = {
    "survey": ("md_m,inc_deg,azi_deg,north_ref,source,revision,tool", "1200,12.5,200.0,Grid,MWD,1,\n"),
    "casing": ("name,string_type,status,od_in,id_in,drift_in,grade,weight_ppf,top_md_m,shoe_md_m,run_time_iso", "9 5/8in intermediate,casing,installed,9.625,8.681,8.525,L80,47,0,1800,2026-11-20T10:00:00+05:30\n"),
    "mud_check": ("time_iso,md_m,mud_weight_sg,pv_cp,yp_lb100ft2,fann_600,fann_300,fann_200,fann_100,fann_6,fann_3,temperature_c,sample_location,fluid_system",
                  "2026-11-20T10:00:00+05:30,1500,1.30,16,22,54,38,31,22,8,6,50,flowline,WBM\n"),
    "benchmark": ("metric,value,hole,hole_size_in,approval,source,effective_from_iso", "connection_s,420,any,,approved,Ops benchmark rev 2,2026-11-01T00:00:00+05:30\n"),
    "bha_components": ("name,kind,od_in,id_in,length_m,weight_kgpm", "PDC bit,bit,8.5,,0.3,\nMud motor,motor,6.75,,8.5,\nDrill collar,dc,6.5,2.8125,54,\nHWDP,hwdp,5,3,110,\n"),
}


@router.get("/templates/{kind}.csv")
def record_template(kind: str, _: User = Depends(get_current_user)):
    if kind not in TEMPLATES:
        raise HTTPException(status_code=404, detail="Unknown template")
    head, ex = TEMPLATES[kind]
    return Response(content=f"{head}\n{ex}", media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="template_{kind}.csv"'})


@router.post("/records/parse-csv")
def parse_records_csv(body: Dict[str, Any] = Body(...), db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Parse an import file into reviewable draft rows (nothing is saved). Each row carries its validation messages."""
    kind, text_ = body.get("kind"), str(body.get("text") or "")
    if kind not in ("survey", "casing", "mud_check", "benchmark"):
        raise HTTPException(status_code=400, detail="Import supports survey, casing, mud_check and benchmark")
    rows = list(csv.DictReader(io.StringIO(text_.strip())))
    if not rows:
        raise HTTPException(status_code=400, detail="No rows found (check the header against the template)")
    out = []

    def f(v):
        try:
            return float(v) if v not in (None, "") else None
        except ValueError:
            return "bad"

    def ts(v):
        if not v:
            return None
        try:
            d = datetime.fromisoformat(v.replace("Z", "+00:00"))
            return d.timestamp() if d.tzinfo else "bad"
        except ValueError:
            return "bad"
    for i, r in enumerate(rows, start=2):
        msgs = []
        if kind == "survey":
            md, payload, t_ = f(r.get("md_m")), {"inc": f(r.get("inc_deg")), "azi": f(r.get("azi_deg")), "north_ref": (r.get("north_ref") or None),
                                                  "source": r.get("source") or None, "revision": r.get("revision") or None, "tool": r.get("tool") or None}, None
        elif kind == "casing":
            md, t_ = f(r.get("shoe_md_m")), ts(r.get("run_time_iso"))
            payload = {"name": r.get("name"), "string_type": r.get("string_type") or "casing", "status": r.get("status") or "installed", "od_in": f(r.get("od_in")),
                       "id_in": f(r.get("id_in")), "drift_in": f(r.get("drift_in")), "grade": r.get("grade") or None, "weight_ppf": f(r.get("weight_ppf")), "top_md": f(r.get("top_md_m"))}
        elif kind == "mud_check":
            md, t_ = f(r.get("md_m")), ts(r.get("time_iso"))
            payload = {k: f(r.get(k)) for k in ("mud_weight_sg", "pv_cp", "yp_lb100ft2", "fann_600", "fann_300", "fann_200", "fann_100", "fann_6", "fann_3", "temperature_c")}
            payload.update(sample_location=r.get("sample_location") or None, fluid_system=r.get("fluid_system") or None)
        else:
            md, t_ = None, ts(r.get("effective_from_iso"))
            payload = {"metric": r.get("metric"), "value": f(r.get("value")), "hole": r.get("hole") or "any", "hole_size_in": f(r.get("hole_size_in")),
                       "approval": r.get("approval") or "draft", "source": r.get("source") or None}
        bad = [k for k, v in payload.items() if v == "bad"] + (["md"] if md == "bad" else []) + (["time"] if t_ == "bad" else [])
        if bad:
            msgs.append("Unreadable value(s): " + ", ".join(bad) + " (left blank - not guessed)")
            payload = {k: (None if v == "bad" else v) for k, v in payload.items()}
            md = None if md == "bad" else md
            t_ = None if t_ == "bad" else t_
        if kind == "survey" and (payload["inc"] is None or payload["azi"] is None or md is None):
            msgs.append("MD, inclination and azimuth are required")
        elif kind != "benchmark" or payload.get("metric"):
            msgs += _validate_wm(kind, {k: v for k, v in payload.items() if v is not None}, md)
        if kind in ("casing", "mud_check", "benchmark") and t_ is None:
            msgs.append("Time with time zone is required (ISO 8601, e.g. 2026-11-20T10:00:00+05:30)")
        out.append({"line": i, "md": md, "event_time": t_, "payload": payload, "issues": msgs, "ok": not msgs})
    return {"kind": kind, "rows": out, "ok": sum(1 for r in out if r["ok"]), "total": len(out),
            "note": "Review the rows, then save. Rows with issues are not saved."}


@router.get("/rig-profile")
def get_rig_profile(rig: str = "", db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    mode = _get_mode(db)
    rig_ref = rig or _default_rig_ref(db, mode)
    if mode["mode"] == "demo":
        return {"source": _source_block(mode), "rig": rig_ref, "profile": DEMO_RIG_PROFILE, "revisions": []}
    rec = store.revision_at(db, "rig", "real", time.time(), rig_ref)
    return {"source": _source_block(mode), "rig": rig_ref, "profile": json.loads(rec.payload) if rec else None,
            "revisions": store.list_revisions(db, "rig", "real", rig_ref)[:20]}


@router.put("/rig-profile")
def put_rig_profile(value: Dict[str, Any] = Body(...), db: Session = Depends(get_db), user: User = Depends(require_admin)):
    mode = _get_mode(db)
    if mode["mode"] == "demo":
        raise HTTPException(status_code=409, detail="The demo rig profile is fixed sample data")
    name = (value.get("name") or "").strip()
    rig_id = (value.get("rig_id") or name).strip()
    if not rig_id:
        raise HTTPException(status_code=400, detail="Rig name is required")
    tz = (value.get("timezone") or "").strip()
    if tz and ZoneInfo:
        try:
            ZoneInfo(tz)
        except Exception:
            raise HTTPException(status_code=400, detail=f"Unknown time zone {tz}")
    payload = {"name": name or rig_id, "rig_id": rig_id, "timezone": tz, "rig_type": value.get("rig_type", ""),
               "contractor": value.get("contractor", ""), "shifts": value.get("shifts") or []}
    rec = store.create_revision(db, "rig", "real", payload, _uname(user), f"rig:{rig_id}")
    rec = store.activate_revision(db, rec, _uname(user))
    return {"rig": f"rig:{rig_id}", "profile": payload, "revision": store.to_dict(rec)}


# ------------------------------------------------------------------ time window & historian

def resolve_window(range_: str, start: str, stop: str) -> Tuple[float, float, bool]:
    if start and stop:
        try:
            t0 = datetime.fromisoformat(start.replace("Z", "+00:00"))
            t1 = datetime.fromisoformat(stop.replace("Z", "+00:00"))
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid start/stop")
        if t0.tzinfo is None or t1.tzinfo is None:
            raise HTTPException(status_code=400, detail="start/stop need a time zone")
        a, b = t0.timestamp(), t1.timestamp()
        if b <= a:
            raise HTTPException(status_code=400, detail="stop must be after start")
        if b - a > MAX_CUSTOM_S:
            raise HTTPException(status_code=400, detail="Custom range is limited to 31 days")
        return a, min(b, time.time()), False
    seconds = RANGES.get(range_)
    if not seconds:
        raise HTTPException(status_code=400, detail=f"range must be one of {', '.join(RANGES)}")
    now = time.time()
    return now - seconds, now, True


def bucket_for(duration_s: float) -> int:
    if duration_s <= 2 * 3600:
        return 0
    if duration_s <= 26 * 3600:
        return 5
    if duration_s <= 8 * 86400:
        return 30
    return 120


def source_fields(mappings: Dict[str, str]) -> Dict[str, List[str]]:
    out = {}
    for key, names in CANDIDATES.items():
        fields = set(names)
        for src, dashboard in mappings.items():
            if dashboard in names or src in names:
                fields.add(src)
                fields.add(dashboard)
        out[key] = sorted(fields)
    return out


def _sql_rows(start: float, stop: float, all_fields: List[str], discrete_fields, bucket: int):
    """The same read in SQL: for single samples, and when the Rust reader is not installed."""
    params: Dict[str, Any] = {"start": datetime.fromtimestamp(start, timezone.utc), "stop": datetime.fromtimestamp(stop, timezone.utc),
                              "keys": all_fields, "numre": NUMERIC_RE}
    cols = []
    for i, name in enumerate(all_fields):
        params[f"k{i}"] = name
        num = f"(CASE WHEN fields->>:k{i} ~ :numre THEN (fields->>:k{i})::double precision END)"
        if bucket:
            if name in discrete_fields:
                cols.append(f"(array_agg({num} ORDER BY time DESC) FILTER (WHERE {num} IS NOT NULL))[1] AS c{i}")
            else:
                cols.append(f"avg({num}) AS c{i}")
            cols.append(f"count({num}) AS n{i}")
        else:
            cols.append(f"{num} AS c{i}")
    if bucket:
        params["bucket"] = f"{bucket} seconds"
        sql = ("SELECT date_bin(CAST(:bucket AS interval), time, TIMESTAMPTZ '1970-01-01') AS b, count(*) AS n, " + ", ".join(cols) +
               " FROM telemetry.modbus WHERE time >= :start AND time <= :stop AND fields ?| CAST(:keys AS text[]) GROUP BY b ORDER BY b")
    else:
        sql = ("SELECT time AS b, " + ", ".join(cols) +
               " FROM telemetry.modbus WHERE time >= :start AND time <= :stop AND fields ?| CAST(:keys AS text[]) ORDER BY time")
    with engine.connect() as conn:
        return conn.execute(text(sql), params).mappings().all()


def read_rows(start: float, stop: float, fields_by_key: Dict[str, List[str]], mappings: Dict[str, str], bucket: Optional[int] = None):
    """SELECT-only historian read. Returns (rows with canonical keys, per-bucket counts, sample seconds)."""
    all_fields = sorted({f for names in fields_by_key.values() for f in names})
    discrete_fields = {f for k in DISCRETE for f in fields_by_key[k]}
    bucket = bucket_for(stop - start) if bucket is None else bucket
    merged: Dict[float, Dict[str, Any]] = {}
    counts_by_t: Dict[float, Dict[str, int]] = {}
    fast = native_history.run(engine, "modbus", datetime.fromtimestamp(start, timezone.utc), datetime.fromtimestamp(stop, timezone.utc), bucket,
                              all_fields, discrete=sorted(discrete_fields), mode="counted") if bucket else None
    for epoch, name, value, n in fast or []:
        cnt = counts_by_t.setdefault(float(epoch), {"_n": 0})
        if name:
            merged.setdefault(float(epoch), {})[name] = value
            cnt[name] = int(n)
        else:                                      # how many samples the bucket has
            merged.setdefault(float(epoch), {})
            cnt["_n"] = int(n)
    records = _sql_rows(start, stop, all_fields, discrete_fields, bucket) if fast is None else []
    for rec in records:
        t = rec["b"].timestamp()
        raw = merged.setdefault(t, {})
        cnt = counts_by_t.setdefault(t, {"_n": 0})
        cnt["_n"] += int(rec["n"]) if bucket else 1
        for i, name in enumerate(all_fields):
            value = rec[f"c{i}"]
            if value is not None:
                raw[name] = float(value)
            if bucket:
                cnt[name] = cnt.get(name, 0) + int(rec[f"n{i}"] or 0)
            elif value is not None:
                cnt[name] = cnt.get(name, 0) + 1
    rows, counts = [], []
    for t in sorted(merged):
        raw = merged[t]
        for src, dashboard in mappings.items():
            if raw.get(src) is not None:
                raw[dashboard] = raw[src]
        convert_units_to_metric(raw)
        row = {"t": t}
        cnt_row = {"_n": counts_by_t[t]["_n"]}
        if not bucket and counts_by_t[t]["_n"] > 1:
            cnt_row["_dup"] = counts_by_t[t]["_n"] - 1      # several raw records with the same time stamp
        for key, names in CANDIDATES.items():
            names_all = fields_by_key[key]
            value = next((raw[n] for n in names if isinstance(raw.get(n), (int, float))), None)
            if value is None:
                value = next((raw[n] for n in names_all if isinstance(raw.get(n), (int, float))), None)
            row[key] = float(value) if value is not None else None
            cnt_row[key] = max((counts_by_t[t].get(n, 0) for n in names_all), default=0)
        if row["spm"] is None and row["spm1"] is not None and row["spm2"] is not None:
            row["spm"] = row["spm1"] + row["spm2"]
        if FLOW_IN_SOURCE_UNIT == "L/min" and row["flow_in"] is not None:
            row["flow_in"] = row["flow_in"] * LPM_TO_GPM
        rows.append(row)
        counts.append(cnt_row)
    if bucket:
        sample_s = float(bucket)
    else:
        dts = [b["t"] - a["t"] for a, b in zip(rows, rows[1:]) if b["t"] > a["t"]]
        sample_s = statistics.median(dts) if dts else None
    return rows, counts, sample_s


# Short-lived shared historian read: pages opened together (and the prefetch) read the same window once.
_rows_cache: Dict[Tuple, Tuple[float, float, float, Any]] = {}
_rows_cache_lock = threading.Lock()
ROWS_CACHE_S = 10.0
ROWS_GRID_S = 15.0


def _read_rows_shared(a: float, b: float, fields_by_key, mappings, bucket):
    bucket = bucket_for(b - a) if bucket is None else bucket
    lo, hi = math.floor(a / ROWS_GRID_S) * ROWS_GRID_S, math.ceil(b / ROWS_GRID_S) * ROWS_GRID_S
    key = (lo, hi, bucket, json.dumps(mappings, sort_keys=True))
    now = time.time()
    with _rows_cache_lock:
        hit = _rows_cache.get(key)
    if hit and now - hit[0] < ROWS_CACHE_S:
        rows_all, counts_all, sample_s = hit[3]
    else:
        rows_all, counts_all, sample_s = read_rows(lo, min(hi, now), fields_by_key, mappings, bucket)
        with _rows_cache_lock:
            for k in [k for k, v in _rows_cache.items() if now - v[0] >= ROWS_CACHE_S]:
                _rows_cache.pop(k, None)
            if len(_rows_cache) < 8:
                _rows_cache[key] = (now, lo, hi, (rows_all, counts_all, sample_s))
    idx = [i for i, r in enumerate(rows_all) if a <= r["t"] <= b]
    # copies: callers may add keys to their rows
    return [dict(rows_all[i]) for i in idx], [dict(counts_all[i]) for i in idx], sample_s


def configured_keys(fields_by_key: Dict[str, List[str]], mappings: Dict[str, str]) -> List[str]:
    known = set(mappings) | set(mappings.values())
    return [k for k, names in fields_by_key.items() if known & set(names)]


def _well_period(db: Session, mode: Dict[str, Any], well_ref: Optional[str]) -> Tuple[Optional[float], Optional[float]]:
    """Start / end time of a real well (Well Management dates); (None, None) when unknown or in demo mode."""
    if not well_ref or mode["mode"] == "demo":
        return None, None
    w = next((x for x in _real_wells(db) if x["ref"] == well_ref), None)
    if not w:
        return None, None
    end = w.get("end")
    if end is not None and w.get("start") is not None and end <= w["start"]:
        end = None
    if end is not None:
        end += 86400.0            # end_date is a date: include that whole day
    return w.get("start"), end


def _rows_for(db: Session, mode: Dict[str, Any], a: float, b: float, bucket: Optional[int] = None, well_ref: Optional[str] = None,
              pad_s: float = 0.0):
    """Single-source rows: returns (rows, counts, sample_s, configured, tag_sources, db_ok, db_error).
    With well_ref (real mode), samples outside the well's start / end dates are dropped: historian data carries no well
    tag, so data recorded before the well started or after it ended is never shown under that well.
    pad_s: extra history before `a` for classification context; the resolution stays the one chosen for [a, b]."""
    if pad_s and bucket is None and mode["mode"] != "demo":
        bucket = bucket_for(b - a)
    if well_ref and mode["mode"] != "demo":
        ws, we = _well_period(db, mode, well_ref)
        lo, hi = max(a - pad_s, ws) if ws is not None else a - pad_s, min(b, we) if we is not None else b
        if hi <= max(a, ws or a):
            return [], None, None, [], {}, True, None
        return _rows_for(db, mode, lo, hi, bucket_for(b - a) if bucket is None else bucket)
    if pad_s:
        if mode["mode"] == "demo":
            rows, step = demo.demo_rows(mode["demo_epoch"], a - pad_s, b, float(bucket if bucket is not None else max(5, bucket_for(b - a))))
            cfg_keys = [k for k in SIGNALS if k not in ("activity", "gain_loss")]
            return rows, None, step, cfg_keys, {k: ["SIMULATED"] for k in cfg_keys}, True, None
        return _rows_for(db, mode, a - pad_s, b, bucket)
    if mode["mode"] == "demo":
        rows, step = demo.demo_rows(mode["demo_epoch"], a, b, float(bucket if bucket is not None else max(5, bucket_for(b - a))))
        cfg_keys = [k for k in SIGNALS if k not in ("activity", "gain_loss")]
        return rows, None, step, cfg_keys, {k: ["SIMULATED"] for k in cfg_keys}, True, None
    try:
        mappings, _units = get_daq10_dashboard_mappings(db)
        mappings = mappings or {}
        fields_by_key = source_fields(mappings)
        rows, counts, sample_s = _read_rows_shared(a, b, fields_by_key, mappings, bucket)
        tag_sources = {k: [n for n in names if n in mappings or n in mappings.values()] for k, names in fields_by_key.items()}
        return rows, counts, sample_s, configured_keys(fields_by_key, mappings), tag_sources, True, None
    except Exception as exc:
        return [], None, None, [], {}, False, str(exc).splitlines()[0][:200]


# ------------------------------------------------------------------ programme helpers

def _programme_at(db: Session, mode: Dict[str, Any], well_ref: Optional[str], at: float):
    if not well_ref:
        return None, None
    if mode["mode"] == "demo":
        p = prog.sample_programme()
        p["milestones"]["day_zero_date"] = datetime.fromtimestamp(mode["demo_epoch"] - 20 * 86400, timezone.utc).date().isoformat()
        return p, {"revision": "SAMPLE", "status": "active", "source": "demo", "effective_from": mode["demo_epoch"] - 20 * 86400}
    rec = store.revision_at(db, "programme", "real", at, well_ref)
    return (json.loads(rec.payload), store.to_dict(rec)) if rec else (None, None)


def _with_benchmarks(db: Session, mode: Dict[str, Any], well_ref: Optional[str], cfg: Dict[str, Any], b: float, programme=None) -> Dict[str, Any]:
    """Apply approved, effective benchmark records (Records › Benchmarks) to the rig-performance targets.
    Records without approval are ignored; Thresholds targets are kept when no benchmark exists."""
    if not well_ref:
        return cfg
    recs = _entries(db, mode, well_ref, 0, b, ["benchmark", "casing"])
    out = wm.apply_benchmarks(cfg, wm.benchmarks_at(recs, b))
    shoes = [s_ for s_ in (wm.casing_strings(recs, b, programme).get("installed") or []) if s_.get("shoe_md")]
    if shoes:
        out["_shoe_md"] = max(s_["shoe_md"] for s_ in shoes)
    return out


def _entries(db: Session, mode: Dict[str, Any], well_ref: Optional[str], a: float, b: float, kinds: Optional[List[str]] = None):
    scope = store.scope_for(mode)
    items = store.list_entries(db, scope, well_ref, kinds, a, b) if well_ref else []
    if mode["mode"] == "demo":
        for ann in demo.demo_annotations(mode["demo_epoch"], a, b):
            if kinds and ann["kind"] not in kinds:
                continue
            payload = {k: v for k, v in ann.items() if k not in ("kind", "t", "md")}
            items.append({"id": None, "kind": ann["kind"], "scope": "demo", "well_ref": demo.DEMO_WELL_REF, "status": "entry",
                          "event_time": ann["t"], "md": ann.get("md"), "source": "demo", "payload": payload, "created_by": "simulator"})
        for wr in demo.demo_wellbore_records(mode["demo_epoch"], b):
            if (kinds and wr["kind"] not in kinds) or wr["t"] < a:
                continue
            items.append({"id": None, "kind": wr["kind"], "scope": "demo", "well_ref": demo.DEMO_WELL_REF, "status": "entry", "event_time": wr["t"], "md": wr.get("md"),
                          "source": "demo", "payload": {k: v for k, v in wr.items() if k not in ("kind", "t", "md")}, "created_by": "simulator"})
        if not kinds or "mud_check" in kinds:
            for chk in demo.demo_mud_checks(mode["demo_epoch"], a, b):
                items.append({"id": None, "kind": "mud_check", "scope": "demo", "well_ref": demo.DEMO_WELL_REF, "status": "entry",
                              "event_time": chk["t"], "md": chk.get("md"), "source": "demo",
                              "payload": {k: v for k, v in chk.items() if k not in ("t", "md")}, "created_by": "simulator"})
        items.sort(key=lambda r: r.get("event_time") or 0, reverse=True)
    return items


def _bit_sizes(db: Session, mode: Dict[str, Any], well_ref: Optional[str], until: float) -> List[Tuple[float, float]]:
    eq = _entries(db, mode, well_ref, 0, until, ["equipment"])
    sizes = sorted((e["event_time"], float(e["payload"]["bit_size_in"])) for e in eq
                   if e.get("event_time") is not None and isinstance(e["payload"].get("bit_size_in"), (int, float)))
    return sizes


def _tz_offset(tz: Optional[str], at: float) -> float:
    if not tz or not ZoneInfo:
        return 0.0
    try:
        return datetime.fromtimestamp(at, ZoneInfo(tz)).utcoffset().total_seconds()
    except Exception:
        return 0.0


# ------------------------------------------------------------------ main analytics

@router.get("/current")
def current_operation_endpoint(range: str = "-15m", rig: str = "", well: str = "",
                               db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Light read for the header and Drilling Overview: only the current operation (same classifier and window
    rules as /analytics/drilling, without ROP, mud, events, series, wellbore or drillstring)."""
    mode = _get_mode(db)
    a, b, live = resolve_window(range, "", "")
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    cfg, _rev = _config_for(db, mode, rig_ref, b, well_ref=well_ref)
    key = ("current", mode["mode"], mode.get("demo_epoch"), rig_ref, well_ref, range, json.dumps(cfg, sort_keys=True, default=str))
    cached = _swr_hit(key, 10, lambda s_: current_operation_endpoint(range, rig, well, s_, None))
    if cached is not None:
        return cached
    rows, _counts, sample_s, _cf, _ts, db_ok, db_error = _rows_for(db, mode, a, b, well_ref=well_ref, pad_s=cfg.get("classify_lookback_s") or 0.0)
    cur = current_operation(rows, a, b, cfg, sample_s=sample_s) if rows else None
    out = {"source": _source_block(mode), "rig": rig_ref, "well": well_ref, "range": range, "live": live, "start": a, "stop": b,
           "server_time": time.time(), "db_ok": db_ok, "db_error": db_error, "current": cur,
           "latest_t": cur["t"] if cur else None}
    _cache_put(key, out)
    return out


@router.get("/drilling")
def drilling_analytics(range: str = "-6h", start: str = "", stop: str = "", rig: str = "", well: str = "",
                       db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    mode = _get_mode(db)
    a, b, live = resolve_window(range, start, stop)
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    cfg, cfg_rev = _config_for(db, mode, rig_ref, b, well_ref=well_ref)
    cfg["bit_sizes"] = _bit_sizes(db, mode, well_ref, b)
    cfg = _with_benchmarks(db, mode, well_ref, cfg, b)          # approved connection / trip benchmarks drive the targets
    key = (mode["mode"], mode.get("demo_epoch"), rig_ref, well_ref, *_tkey(live, range, a, b, 10), json.dumps(cfg, sort_keys=True, default=str))
    cached = _swr_hit(key, 15, lambda s_: drilling_analytics(range, start, stop, rig, well, s_, None))
    if cached is not None:
        return cached
    started = time.time()
    rows, counts, sample_s, configured, tag_sources, db_ok, db_error = _rows_for(db, mode, a, b, well_ref=well_ref, pad_s=cfg.get("classify_lookback_s") or 0.0)
    result = analyse(rows, a, b, cfg, counts=counts, configured=configured, sample_s=sample_s)
    programme, prog_rev = _programme_at(db, mode, well_ref, b)
    ops = result.pop("_ops", [])
    rows = result.pop("_rows", rows)   # rows exactly as classified (window-filtered, sorted): keeps ops aligned
    latest_md = result.get("latest", {}).get("depth") if rows else None
    from services.programme_schema import section_at
    records = _entries(db, mode, well_ref, a, b)
    # NPT events overlapping the window (an event that started before the window still counts for its overlap);
    # each carries overlap_s = seconds inside the window (Rig time & NPT page totals use it, as Rig Performance does)
    npt = []
    for r in (_entries(db, mode, well_ref, a - 7 * 86400, b, ["event"]) if well_ref else []):
        p_ = r.get("payload") or {}
        if p_.get("category") != "NPT" or r.get("event_time") is None:
            continue
        e0, dur = float(r["event_time"]), float(p_.get("duration_s") or 0)
        ov = max(0.0, min(e0 + dur, b) - max(e0, a))
        if ov > 0 or a <= e0 <= b:
            npt.append({**r, "overlap_s": round(ov, 0)})
    result.update({
        "source": _source_block(mode), "db_ok": db_ok, "db_error": db_error,
        "rig": rig_ref, "well": well_ref, "live": live, "range": None if start and stop else range, "server_time": time.time(), "well_period": dict(zip(("start", "end"), _well_period(db, mode, well_ref))),
        "signals": {k: {"label": v[0], "unit": v[1], "kind": v[2]} for k, v in SIGNALS.items()},
        "operation_labels": OPERATION_LABELS, "tag_sources": tag_sources,
        "config_revision": cfg_rev, "programme_revision": prog_rev,
        "programme_section": section_at(programme, latest_md) if programme else None,
        "programme_tz": ((programme or {}).get("identity") or {}).get("timezone") or None,
        "section_comparison": section_comparison(result["rop"]["by_depth"], (programme or {}).get("sections")) if rows and programme else [],
        "equipment_usage": equipment_usage(rows, result["config"]) if rows else None,
        "stats": signal_stats(rows) if rows else {},
        "trend_deviations": trend_deviations(rows, ops, ["rop", "wob", "rpm", "torque", "spp", "hookload", "flow_in", "spm"]) if rows else [],
        "records": records[:300], "npt_events": npt,
        "wellbore": _wellbore(db, mode, well_ref, rows, ops, programme, result),
        "drillstring": _drillstring(db, mode, well_ref, rows, ops, programme, result),
        "compute_ms": round((time.time() - started) * 1000),
    })
    if not db_ok:
        result["quality"]["status"] = "DATABASE_UNAVAILABLE"
    if not rows and db_ok and mode["mode"] != "demo":
        # no samples: keep the Drillstring panels with empty values instead of a single message
        try:
            for part in ("drillstring", "wellbore"):
                blank = _blank_template("drilling_analytics", range, db, part)
                if blank:
                    result[part] = {**blank, "available": True, "simulated": False}
            result["no_data"] = {"reason": "No samples in the selected period.", "last_sample_t": _last_sample_t(db, mode, b)}
        except Exception:
            pass
    _cache_put(key, result)
    return result


def _drillstring(db, mode, well_ref, rows, ops, programme, result):
    try:
        recs = _entries(db, mode, well_ref, 0, result["stop"], ["mud_check", "equipment", "survey", "casing", "rig_equipment", "benchmark", "wellbore"]) if well_ref else []
        return ds.build(rows, ops, recs, programme, result["config"], result)
    except Exception as exc:
        return {"available": False, "reason": f"Drillstring calculation error: {str(exc)[:160]}"}


def _wellbore(db, mode, well_ref, rows, ops, programme, result):
    try:
        recs = _entries(db, mode, well_ref, 0, result["stop"], ["mud_check", "equipment", "survey", "casing", "rig_equipment", "benchmark", "wellbore"]) if well_ref else []
        return wb.build(rows, ops, recs, programme, result["config"], result)
    except Exception as exc:  # never break the other pages
        return {"available": False, "reason": f"Wellbore calculation error: {str(exc)[:160]}"}


@router.get("/depth-days")
def depth_days(well: str = "", tz: str = "", db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Actual max depth per day since the well start (or 60 days), plus planned milestones."""
    mode = _get_mode(db)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    now = time.time()
    programme, prog_rev = _programme_at(db, mode, well_ref, now)
    if mode["mode"] == "demo":
        start = mode["demo_epoch"]
    else:
        w = next((x for x in _real_wells(db) if x["ref"] == well_ref), None)
        start = (w or {}).get("start") or now - 60 * 86400
        start = max(start, now - 120 * 86400)
    tzname = tz or ((programme or {}).get("identity") or {}).get("timezone") or "UTC"
    ck = ("depth_days", mode["mode"], mode.get("demo_epoch"), well_ref, tzname, round(start), int(now // 600))
    with _cache_lock:
        hit = _cache.get(ck)
    if hit:
        return hit[1]
    if mode["mode"] == "demo":
        rows, _c, _s, _cfg, _ts, db_ok, db_error = _rows_for(db, mode, start, now, bucket=600)
    else:
        # only hole depth / bit depth are read (the other ~60 fields are not parsed): this window can be months long
        try:
            mappings, _u = get_daq10_dashboard_mappings(db)
            fb = {k: (v if k in ("depth", "bit_depth") else []) for k, v in source_fields(mappings or {}).items()}
            rows, _c, _s = read_rows(start, now, fb, mappings or {}, 600)
            db_ok, db_error = True, None
        except Exception as exc:
            rows, db_ok, db_error = [], False, str(exc).splitlines()[0][:200]
    out = {"source": _source_block(mode), "well": well_ref, "timezone": tzname, "db_ok": db_ok, "db_error": db_error,
            "actual": daily_depth(rows, _tz_offset(tzname, now)), "programme_revision": prog_rev,
            "milestones": (programme or {}).get("milestones"), "target_md": ((programme or {}).get("identity") or {}).get("target_md_m")}
    if db_ok:
        _cache_put(ck, out)
    return out


# ------------------------------------------------------------------ programme endpoints

@router.get("/programme")
def get_programme(well: str = "", db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    mode = _get_mode(db)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    if mode["mode"] == "demo":
        p, rev = _programme_at(db, mode, well_ref, time.time())
        return {"source": _source_block(mode), "well": well_ref, "active": {**rev, "payload": p, "issues": prog.validate(p)},
                "revisions": [], "template": prog.blank_programme(), "units": prog.RANGE_UNITS, "editable": False}
    revs = store.list_revisions(db, "programme", "real", well_ref) if well_ref else []
    for r in revs:
        r["issues"] = prog.validate(r["payload"], for_activation=r["status"] == "draft")
    active = next((r for r in revs if r["status"] == "active"), None)
    return {"source": _source_block(mode), "well": well_ref, "active": active, "revisions": revs,
            "template": prog.blank_programme(), "units": prog.RANGE_UNITS, "editable": True}


@router.post("/programme/draft")
def create_programme_draft(body: Dict[str, Any] = Body(...), db: Session = Depends(get_db), user: User = Depends(require_admin)):
    mode = _get_mode(db)
    if mode["mode"] == "demo":
        raise HTTPException(status_code=409, detail="The demo programme is fixed sample data. Programmes are created for real wells.")
    well_ref = body.get("well")
    if not well_ref or not str(well_ref).startswith("well:"):
        raise HTTPException(status_code=400, detail="Choose a real well")
    base = body.get("copy_from")
    payload = prog.blank_programme()
    if base:
        src = store.get_record(db, int(base))
        if not src or src.kind != "programme" or src.well_ref != well_ref:
            raise HTTPException(status_code=404, detail="Revision not found for this well")
        payload = json.loads(src.payload)
    if isinstance(body.get("payload"), dict):
        payload = body["payload"]
    rec = store.create_revision(db, "programme", "real", payload, _uname(user), well_ref, source=body.get("source") or "manual")
    out = store.to_dict(rec)
    out["issues"] = prog.validate(payload, for_activation=True)
    return out


@router.put("/programme/{rec_id}")
def update_programme_draft(rec_id: int, body: Dict[str, Any] = Body(...), db: Session = Depends(get_db), user: User = Depends(require_admin)):
    rec = store.get_record(db, rec_id)
    if not rec or rec.kind != "programme" or rec.scope != "real":
        raise HTTPException(status_code=404, detail="Programme revision not found")
    if rec.status != "draft":
        raise HTTPException(status_code=409, detail="Only drafts can be edited. Copy this revision to a new draft.")
    payload = body.get("payload")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="payload required")
    rec.payload = json.dumps(payload)
    db.commit()
    out = store.to_dict(rec)
    out["issues"] = prog.validate(payload, for_activation=True)
    return out


@router.post("/programme/{rec_id}/activate")
def activate_programme(rec_id: int, body: Dict[str, Any] = Body(...), db: Session = Depends(get_db), user: User = Depends(require_admin)):
    rec = store.get_record(db, rec_id)
    if not rec or rec.kind != "programme" or rec.scope != "real":
        raise HTTPException(status_code=404, detail="Programme revision not found")
    payload = json.loads(rec.payload)
    issues = prog.validate(payload, for_activation=True)
    errors = [i for i in issues if i["level"] == "error"]
    if errors:
        raise HTTPException(status_code=422, detail={"message": "Resolve the errors before activation", "issues": errors})
    if not body.get("reviewed"):
        raise HTTPException(status_code=400, detail="Confirm that every value and flag has been reviewed")
    eff = body.get("effective_from")
    eff_ts = None
    if eff:
        try:
            eff_ts = datetime.fromisoformat(str(eff).replace("Z", "+00:00")).timestamp()
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid effective_from")
    rec = store.activate_revision(db, rec, _uname(user), eff_ts)
    synced = _sync_existing_gto(db, rec, payload)
    return {**store.to_dict(rec), "existing_gto_sync": synced}


def _sync_existing_gto(db: Session, rec, payload) -> Dict[str, Any]:
    """Mirror section geometry (hole/bit/casing) into the existing Well GTO record so the Well
    page shows the same sections. Planned parameter ranges are NOT written as targets."""
    try:
        from db_models import WellGTO, WellGTOSection
        from services.well_gto import WellGTOService
        well_id = int(rec.well_ref.split(":", 1)[1])
        well = db.query(Well).filter(Well.id == well_id).first()
        if not well:
            return {"synced": False, "reason": "well not found"}
        ident = payload.get("identity") or {}
        gto = WellGTO(well_id=well_id, rig_id=well.rig_id or ident.get("rig_name") or "unassigned",
                      gto_number=ident.get("gto_number") or ident.get("well_name") or f"PROG-{rec.id}",
                      gto_version=f"{ident.get('gto_revision') or 'R'} (analytics rev {rec.revision})", status="draft", is_active=False)
        db.add(gto)
        db.flush()
        for s in payload.get("sections") or []:
            if s.get("depth_basis") != "MD" or s.get("md_from") is None or s.get("md_to") is None:
                continue
            db.add(WellGTOSection(gto_id=gto.id, section_name=s.get("name") or "Section", depth_from=float(s["md_from"]),
                                  depth_to=float(s["md_to"]), hole_size=float(s.get("hole_size_in") or 0), bit_size=float(s.get("bit_size_in") or 0),
                                  casing_size=s.get("casing_size_in"), casing_shoe_depth=s.get("casing_shoe_md")))
        db.flush()
        WellGTOService.activate(db, well_id, gto.id)
        well.active_gto_id = gto.id
        db.commit()
        return {"synced": True, "well_gto_id": gto.id}
    except Exception as exc:
        db.rollback()
        return {"synced": False, "reason": str(exc)[:200]}


@router.get("/programme/template.csv")
def programme_csv_template(_: User = Depends(get_current_user)):
    return Response(prog.csv_template(), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="programme_sections_template.csv"'})


@router.post("/programme/import")
async def import_programme(well: str = Query(...), file: UploadFile = File(...), db: Session = Depends(get_db), user: User = Depends(require_admin)):
    """Import into a NEW DRAFT only. Never activates, never replaces the active revision,
    never changes the data-source mode. Supported: programme JSON, section CSV, PDF (reference)."""
    mode_before = _get_mode(db)["mode"]
    if mode_before == "demo":
        raise HTTPException(status_code=409, detail="Imports are for real wells. Exit demo mode to configure real wells; the demo uses fixed sample values.")
    if not well.startswith("well:"):
        raise HTTPException(status_code=400, detail="Choose a real well")
    data = await file.read()
    if len(data) > 20 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="File too large (20 MB max)")
    name = (file.filename or "upload").replace("\\", "/").split("/")[-1]
    sha = hashlib.sha256(data).hexdigest()
    payload = prog.blank_programme()
    notes: List[str] = []
    lower = name.lower()
    if lower.endswith(".json"):
        try:
            incoming = json.loads(data.decode("utf-8"))
        except Exception:
            raise HTTPException(status_code=400, detail="Not valid JSON")
        for k in payload:
            if k in incoming:
                payload[k] = incoming[k]
    elif lower.endswith(".csv"):
        try:
            parsed = prog.sections_from_csv(data.decode("utf-8-sig"))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        payload["sections"] = parsed["sections"]
        notes += parsed["notes"]
    elif lower.endswith(".pdf"):
        DOC_DIR.mkdir(parents=True, exist_ok=True)
        (DOC_DIR / f"{sha}.pdf").write_bytes(data)
        notes.append("PDF stored as the source reference. Values are not extracted automatically: GTO layouts and "
                     "font encodings vary, so transcribe values into this draft and review them.")
    else:
        raise HTTPException(status_code=400, detail="Use a programme .json, a section .csv (see template) or the GTO .pdf")
    payload["source_document"] = {"title": payload.get("source_document", {}).get("title") or name, "filename": name, "sha256": sha,
                                  "notes": " ".join(notes)}
    payload.setdefault("flags", [])
    payload["flags"] = list(payload["flags"]) + ["Imported values must be reviewed before activation."]
    rec = store.create_revision(db, "programme", "real", payload, _uname(user), well, source="import")
    assert _get_mode(db)["mode"] == mode_before  # importing never changes the data mode
    out = store.to_dict(rec)
    out["issues"] = prog.validate(payload, for_activation=True)
    out["notes"] = notes
    return out


@router.get("/context")
def programme_context(well: str = "", at: Optional[float] = None, md: Optional[float] = None, db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    mode = _get_mode(db)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    p, rev = _programme_at(db, mode, well_ref, at or time.time())
    return {"source": _source_block(mode), "well": well_ref, "revision": rev, "section": prog.section_at(p, md)}


# ------------------------------------------------------------------ manual records

@router.get("/records")
def list_records(well: str = "", kind: str = "", start: Optional[float] = None, stop: Optional[float] = None,
                 db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    mode = _get_mode(db)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    kinds = [k for k in kind.split(",") if k in store.ENTRY_KINDS] or None
    return {"source": _source_block(mode), "well": well_ref,
            "items": _entries(db, mode, well_ref, start if start is not None else 0, stop if stop is not None else time.time() + 86400, kinds)}


@router.post("/records")
def add_record(body: Dict[str, Any] = Body(...), db: Session = Depends(get_db), user: User = Depends(require_editor)):
    mode = _get_mode(db)
    well_ref = body.get("well") or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    if not well_ref:
        raise HTTPException(status_code=400, detail="Choose a well")
    kind = body.get("kind")
    if kind not in store.ENTRY_KINDS:
        raise HTTPException(status_code=400, detail="kind must be one of: " + ", ".join(sorted(store.ENTRY_KINDS)))
    payload = body.get("payload") or {}
    if kind == "survey":
        for f in ("inc", "azi"):
            if not isinstance(payload.get(f), (int, float)):
                raise HTTPException(status_code=400, detail="Survey needs inclination and azimuth")
        if body.get("md") is None:
            raise HTTPException(status_code=400, detail="Survey needs MD")
    if kind == "calibration" and not (str(payload.get("tag") or "").strip() and payload.get("result")):
        raise HTTPException(status_code=400, detail="Calibration record needs the sensor tag and a result (record only - nothing is written to the PLC or sensor)")
    if kind == "ppfg":
        pts = payload.get("points")
        ok = isinstance(pts, list) and len(pts) >= 2 and all(isinstance(p, dict) and isinstance(p.get("md"), (int, float)) and p["md"] >= 0
                                                             and isinstance(p.get("pp_sg"), (int, float)) and isinstance(p.get("fg_sg"), (int, float))
                                                             and 0.5 < p["pp_sg"] < p["fg_sg"] < 3.5 for p in pts)
        if not ok or not str(payload.get("source") or "").strip() or not str(payload.get("approved_by") or "").strip():
            raise HTTPException(status_code=400, detail="PP/FG profile needs >= 2 points (MD m, PP sg < FG sg), the source document and who approved it")
    if kind == "fit":
        emw = payload.get("emw_sg")
        if not isinstance(emw, (int, float)) or not 0.8 < emw < 3.5 or payload.get("test_type") not in ("LOT", "FIT") or body.get("md") is None:
            raise HTTPException(status_code=400, detail="LOT/FIT needs the test type, the shoe MD and the EMW in sg")
    if kind == "psd":
        bins = payload.get("bins")
        if not isinstance(bins, list) or len(bins) < 3 or not all(isinstance(x, dict) and isinstance(x.get("size_um"), (int, float)) and x["size_um"] > 0
                                                                   and isinstance(x.get("pct"), (int, float)) and x["pct"] >= 0 for x in bins):
            raise HTTPException(status_code=400, detail="Particle-size distribution needs >= 3 bins (size µm, % by mass)")
    errs = _validate_wm(kind, payload, body.get("md"))
    if errs:
        raise HTTPException(status_code=400, detail="; ".join(errs))
    if kind == "event" and not (payload.get("category") and (payload.get("text") or payload.get("reason"))):
        raise HTTPException(status_code=400, detail="Event needs a category and a description")
    t = body.get("event_time")
    if not isinstance(t, (int, float)):
        raise HTTPException(status_code=400, detail="event_time (epoch seconds) required")
    rec = store.add_entry(db, kind, store.scope_for(mode), well_ref, payload, _uname(user), float(t),
                          body.get("md") if isinstance(body.get("md"), (int, float)) else None)
    with _cache_lock:
        _cache.clear()
    return store.to_dict(rec)


@router.post("/records/{rec_id}/void")
def void_record(rec_id: int, body: Dict[str, Any] = Body(...), db: Session = Depends(get_db), user: User = Depends(require_editor)):
    mode = _get_mode(db)
    rec = store.get_record(db, rec_id)
    if not rec or rec.kind not in store.ENTRY_KINDS or rec.scope != store.scope_for(mode):
        raise HTTPException(status_code=404, detail="Record not found in the current data mode")
    if not (body.get("reason") or "").strip():
        raise HTTPException(status_code=400, detail="A reason is required")
    store.void_entry(db, rec, _uname(user), body["reason"].strip())
    with _cache_lock:
        _cache.clear()
    return store.to_dict(rec)


# ------------------------------------------------------------------ requirements table

FEATURES = [
    # page, feature, required, optional, method, exclusions, manual inputs
    ("Overview", "Current operation & time breakdown", ["depth", "bit_depth"], ["wob", "rpm", "spm", "flow_in", "spp"],
     "Bit distance to bottom with hysteresis; WOB+pumps=drilling; RPM splits rotary/slide; bit speed for moving.", "Data gaps, unknown inputs, states shorter than the minimum duration.",
     ["State thresholds (Configure > Thresholds, per rig, when the rig or sensors change)"]),
    ("Overview / Performance", "Drilled footage", ["depth"], [], "Sum of validated hole-depth increases.",
     "Depth resets, steps faster than the ROP limit, steps across gaps.", ["Depth reset / max ROP limits (Thresholds)"]),
    ("Performance", "On-bottom ROP", ["depth", "bit_depth", "wob"], ["spm", "flow_in", "spp", "rpm"], "Footage in drilling states / drilling time.",
     "Connections, trips, reaming, gaps, resets.", []),
    ("Performance", "Instantaneous ROP", ["rop"], [], "DAQ ROP tag during drilling samples only.", "Non-drilling samples.", []),
    ("Performance", "MSE", ["wob", "rpm", "torque", "depth", "bit_depth"], [], "Teale MSE per depth interval.",
     "Disabled until torque units and bit size are verified.", ["Torque unit (Thresholds > MSE)", "Bit size (Records > Bit/BHA, at each bit change)"]),
    ("Operations", "Connections", ["depth", "bit_depth", "wob"], ["slips", "hookload", "spm"], "Off-bottom interval between drilling periods within limits.",
     "Intervals with gaps or unknown states; trips.", ["Connection target (Thresholds, approved value)", "Slips codes or hook-load threshold for phases"]),
    ("Operations", "Trip in / trip out", ["depth", "bit_depth"], ["hookload", "block", "slips"], "Off-bottom episodes beyond the trip distance; split at shallowest bit depth.",
     "Long stationary periods, gaps.", ["Stand length, trip distance (Thresholds)"]),
    ("Mud & hydraulics", "Active volume & indicators", ["tank1", "tank2"], ["tank3", "trip_tank", "flow_in", "flow_out_pct"],
     "Sum of selected active tanks; change over window; transfer/sensor checks.", "Gaps; not a kick/loss diagnosis.",
     ["Active tank selection (Thresholds > Mud)", "Tank transfer annotations (Records > Events, when they occur)"]),
    ("Mud & hydraulics", "Flow / pressure / pumps", [], ["flow_in", "flow_out_pct", "spp", "spm1", "spm2", "spm"], "Trends on separate axes.",
     "Flow in (volumetric) and flow out (%) are never subtracted.", []),
    ("Wellbore", "Planned vs actual by section", ["depth", "bit_depth"], ["wob", "rpm", "spp", "flow_in"], "Drilled-interval statistics per programme section (MD).",
     "Sections without MD basis; planned ranges are references only.", ["Well programme (Configure > Well programme, once per well / revision)"]),
    ("Wellbore", "Depth vs days", ["depth"], [], "Daily maximum validated depth vs planned milestones.", "Resets.", ["Milestones + day zero (Well programme)"]),
    ("Wellbore", "Surveys vs plan", [], [], "Accepted surveys vs planned deviation.", "Unaccepted surveys.", ["Surveys (Records > Surveys, after each accepted survey)"]),
    ("Wellbore", "Mud properties vs plan", [], [], "Latest manual mud check vs section ranges.", "—", ["Mud checks (Records > Mud checks, each measurement)"]),
    ("Rig NPT", "NPT time", [], [], "Sum of NPT event annotations; never inferred from data.", "—", ["NPT events with reason (Records > Events, when they occur)"]),
    ("Health", "Equipment usage", [], ["spm1", "spm2", "rpm", "torque", "spp", "block"], "Running time, strokes, block travel, pump balance.", "No health scores.", []),
    ("Reports", "Shift / daily report", ["depth"], [], "Selected period summary.", "—", ["Rig profile: name, time zone, shifts (Configure > Rig, once per rig)"]),
    ("Data quality", "Availability & freshness", [], list(SIGNALS), "Sample counts, gaps, last valid value, flat-lines.", "—", []),
]


@router.get("/requirements")
def requirements(rig: str = "", db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    mode = _get_mode(db)
    now = time.time()
    rows, counts, sample_s, configured, tag_sources, db_ok, db_error = _rows_for(db, mode, now - 86400, now)
    cfg, _rev = _config_for(db, mode, rig or _default_rig_ref(db, mode), now)
    res = analyse(rows, now - 86400, now, cfg, counts=counts, configured=configured, sample_s=sample_s)
    res.pop("_ops", None)
    res.pop("_rows", None)
    tags = {t["key"]: t for t in res["quality"]["tags"]}
    units = {}
    if mode["mode"] != "demo":
        try:
            _m, units = get_daq10_dashboard_mappings(db)
        except Exception:
            units = {}

    def sig(key):
        spec = FIELD_REGISTRY.get(REGISTRY_NAME.get(key, ""), {})
        t = tags.get(key, {})
        return {"key": key, "label": SIGNALS[key][0], "tags": tag_sources.get(key, []),
                "unit": SIGNALS[key][1], "configured_unit": units.get(f"{spec.get('canonical_name', '')}_UNIT") if units else None,
                "scaling": spec.get("acquisition_scale"), "verification": "SIMULATED" if mode["mode"] == "demo" else spec.get("confirmation", "UNKNOWN"),
                "status": t.get("status"), "availability_pct": t.get("availability_pct"), "last_t": t.get("last_t"),
                "input_type": "simulated" if mode["mode"] == "demo" else ("derived" if key == "spm" and not tag_sources.get("spm") else "measured")}

    features = []
    for page, feature, req, opt, method, excl, manual in FEATURES:
        req_s = [sig(k) for k in req]
        opt_s = [sig(k) for k in opt]
        missing = [s["label"] for s in req_s if s["status"] in (None, "MISSING", "NOT CONFIGURED")]
        unverified = [s["label"] for s in req_s if s["verification"] not in ("CONFIGURED", "SIMULATED")]
        cfg_missing = []
        if feature == "MSE" and (not cfg.get("torque_unit") or not (cfg.get("bit_diameter_in") or cfg.get("bit_sizes"))):
            cfg_missing.append("torque unit and/or bit size")
        if feature == "Connections" and not cfg.get("connection_target_min"):
            cfg_missing.append("connection target (optional)")
        status = "Available" if not missing and not cfg_missing else ("Missing inputs" if missing else "Needs configuration")
        features.append({"page": page, "feature": feature, "required": req_s, "optional": opt_s, "method": method, "exclusions": excl,
                         "manual_inputs": manual, "missing": missing, "unverified": unverified, "config_missing": cfg_missing, "status": status})
    return {"source": _source_block(mode), "db_ok": db_ok, "db_error": db_error, "window": "last 24 h", "features": features}


@router.get("/data-status")
def data_status(range: str = "-1h", start: str = "", stop: str = "", db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Why a page has (or has not) data: valid zero / unmapped / stale / PLC disconnected / database unavailable / insufficient history."""
    mode = _get_mode(db)
    a, b, live = resolve_window(range, start, stop)
    key = ("dstat", mode["mode"], *_tkey(live, range, a, b, 15))
    cached = _swr_hit(key, 10, lambda s_: data_status(range, start, stop, s_, None))
    if cached is not None:
        return cached
    now = time.time()
    rows, _c, _ss, configured, tag_sources, db_ok, db_error = _rows_for(db, mode, a, b, 15 if b - a <= 6 * 3600 else 60)
    demo_ = mode["mode"] == "demo"
    last = None if (demo_ or rows or not db_ok) else _last_sample_t(db, mode, b)
    out = dstat.classify(rows, rqc.used_tag_keys(), configured, tag_sources or {}, db_ok=db_ok, db_error=db_error, live=live, now=now, demo=demo_,
                         collector=dstat.collector_state(now) if not demo_ else {}, last_sample_t=last, labels={k: v[0] for k, v in SIGNALS.items()})
    out.update({"start": a, "stop": b, "live": live, "server_time": now, "source": _source_block(mode),
                # background page refreshes that failed (monitoring): pages computed from them show "Not updating"
                "refresh_errors": [{"t": round(v[0]), "error": v[1]} for v in sorted(_refresh_errors.values(), key=lambda v: -v[0])[:5]]})
    _cache_put(key, out)
    return out


@router.get("/trace")
def trace(page: str = "overview", range: str = "-1h", start: str = "", stop: str = "", rig: str = "", well: str = "",
          db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Evidence for a page: source tags/records, rig/well/section/run, window and time zone, method versions,
    applicable configuration and benchmarks, coverage, exclusions and limitations. Read-only."""
    page = page if page in mth.METHODS else "overview"
    mode = _get_mode(db)
    a, b, live = resolve_window(range, start, stop)
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    cfg, cfg_rev = _config_for(db, mode, rig_ref, b, well_ref=well_ref)
    cfg = _with_benchmarks(db, mode, well_ref, cfg, b)
    programme, prog_rev = _programme_at(db, mode, well_ref, b)
    prof = _rig_profile(db, mode, rig_ref) or {}
    tz = (programme or {}).get("identity", {}).get("timezone") or prof.get("timezone")
    st = data_status(range, start, stop, db, user)
    wanted = set(mth.PAGE_TAGS.get(page) or [])
    sigs = [x for x in st["signals"] if not wanted or x["key"] in wanted]
    an = None
    try:
        an = drilling_analytics(range, start, stop, rig, well, db, user)
    except Exception:
        an = None
    depth = ((an or {}).get("latest") or {}).get("depth")
    sec = None
    try:
        from services.programme_schema import section_at
        sec = section_at(programme, depth) if (programme and depth is not None) else None
    except Exception:
        sec = None
    recs = _entries(db, mode, well_ref, 0, b, ["equipment", "wellbore"]) if well_ref else []
    bit = wbm.active_bit_record(recs, b)
    q = (an or {}).get("quality") or {}
    rop = (an or {}).get("rop") or {}
    conns = (an or {}).get("connections") or {}
    excl = []
    if q.get("gaps"):
        excl.append(f"{len(q['gaps'])} data gap(s), {fmt_dur(sum(g['duration_s'] for g in q['gaps']))} without samples")
    if rop.get("depth_resets"):
        excl.append(f"{rop['depth_resets']} depth reset(s) excluded from footage")
    if rop.get("rejected_depth_steps"):
        excl.append(f"{rop['rejected_depth_steps']} implausible depth step(s) rejected")
    if conns.get("excluded"):
        excl.append(f"{len(conns['excluded'])} off-bottom interval(s) not counted as connections (see Connection log)")
    feats = []
    try:
        rq = requirements_detail("current", rig, db, user)
        name = mth.PAGE_FEATURE.get(page, "")
        feats = [{"feature": f"{f['subpage']} · {f['feature']}" if f["subpage"] != "—" else f["feature"], "status": f["status"],
                  "missing": f["missing_required"] + [f"confirm {x}" for x in f["unverified_required"]] + [f"optional: {x}" for x in f["missing_optional"]]}
                 for f in rq["features"] if f["page"] == name]
    except Exception:
        feats = []
    return {"page": page, "source": _source_block(mode), "simulated": mode["mode"] == "demo",
            "window": {"start": a, "stop": b, "live": live, "range": None if start and stop else range, "timezone": tz or "browser time zone"},
            "context": {"rig": rig_ref, "rig_name": prof.get("name"), "well": well_ref, "section": (sec or {}).get("name"),
                        "hole_depth_m": depth, "bit_run": ((bit or {}).get("payload") or {}).get("bit_run"),
                        "bit": ((bit or {}).get("payload") or {}).get("bit_size_in"), "bit_serial": ((bit or {}).get("payload") or {}).get("serial")},
            "data_status": {k: st[k] for k in ("code", "label", "detail", "samples", "last_sample_t")},
            "tags": sigs, "methods": [{"result": r, "method": m, "version": v} for r, m, v in mth.METHODS["common"] + mth.METHODS[page]],
            "configuration": {"config_revision": cfg_rev, "programme_revision": prog_rev,
                              "benchmarks": cfg.get("_benchmark_sources") or {}, "connection_target_min": cfg.get("connection_target_min"),
                              "torque_unit": cfg.get("torque_unit"), "units_confirmed": sorted((cfg.get("unit_verification") or {}).keys()),
                              "mse_units_ok": cfg.get("_mse_units_ok", True)},
            "coverage": {"samples": st["samples"], "quality_status": q.get("status"), "coverage_pct": q.get("coverage_pct"), "exclusions": excl},
            "limitations": feats}


def fmt_dur(s):
    s = int(s or 0)
    return f"{s // 3600} h {s % 3600 // 60} min" if s >= 3600 else f"{s // 60} min {s % 60} s"


def _period_kpis(an: Dict[str, Any], cfg: Dict[str, Any]) -> Dict[str, Any]:
    conns = (an or {}).get("connections") or {}
    items = conns.get("items") or []
    tgt = cfg.get("connection_target_min")
    excess = sum(max(0.0, c["duration_s"] - tgt * 60) for c in items) if tgt else None
    rop = (an or {}).get("rop") or {}
    trips = ((an or {}).get("trips") or {}).get("items") or []
    tr = {}
    for d in ("TRIP_IN", "TRIP_OUT"):
        ts = [t for t in trips if t["direction"] == d]
        dist = sum(t.get("distance_m") or 0 for t in ts)
        mv = sum((t.get("moving_s") or 0) + (t.get("stationary_s") or 0) for t in ts)
        rate = cfg.get("trip_rate_target_in_mph" if d == "TRIP_IN" else "trip_rate_target_out_mph") or cfg.get("trip_rate_target_mph")
        bench_s = dist / rate * 3600 if (rate and dist) else None
        tr[d] = {"count": len(ts), "distance_m": round(dist, 1), "trip_time_s": round(mv, 0),
                 "speed_mph": round(dist / (mv / 3600), 1) if mv > 0 and dist else None, "benchmark_mph": rate,
                 "excess_s": round(max(0.0, mv - bench_s), 0) if bench_s else None,
                 "median_stand_cycle_s": _median_or_none([t.get("median_stand_cycle_s") for t in ts])}
    return {"connections": {"count": conns.get("count", 0), "median_s": conns.get("median_s"), "p10_s": conns.get("p10_s"), "p90_s": conns.get("p90_s"),
                            "target_min": tgt, "above_target": conns.get("above_target"), "excess_s": round(excess, 0) if excess is not None else None,
                            "excluded": len(conns.get("excluded") or []), "phases_available": conns.get("phases_available")},
            "drilling": {"footage_m": rop.get("footage_m"), "on_bottom_rop_mph": rop.get("on_bottom_rop_mph"), "interval_rop_mph": rop.get("interval_rop_mph"),
                         "drilling_s": rop.get("drilling_s"), "depth_resets": len(rop.get("depth_resets") or []) if isinstance(rop.get("depth_resets"), list) else rop.get("depth_resets"),
                         "rejected_steps": rop.get("rejected_depth_steps")},
            "trips": tr}


def _median_or_none(v):
    v = sorted(x for x in v if x is not None)
    return v[len(v) // 2] if v else None


@router.get("/evidence-report")
def evidence_report(range: str = "-24h", start: str = "", stop: str = "", baseline_start: str = "", baseline_stop: str = "", rig: str = "", well: str = "",
                    db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Management evidence: coverage/validation, connection, drilling and trip performance against APPROVED targets,
    excess-time opportunities with assumptions, and a before/after comparison only when a baseline period is given."""
    mode = _get_mode(db)
    a, b, live = resolve_window(range, start, stop)
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    cfg, cfg_rev = _config_for(db, mode, rig_ref, b, well_ref=well_ref)
    cfg = _with_benchmarks(db, mode, well_ref, cfg, b)
    an = drilling_analytics(range, start, stop, rig, well, db, user)
    st = data_status(range, start, stop, db, user)
    cur = _period_kpis(an, cfg)
    base = None
    if baseline_start and baseline_stop:
        ba, bb, _l = resolve_window("", baseline_start, baseline_stop)
        ban = drilling_analytics("", baseline_start, baseline_stop, rig, well, db, user)
        bcfg = _with_benchmarks(db, mode, well_ref, _config_for(db, mode, rig_ref, bb)[0], bb)
        bk = _period_kpis(ban, bcfg)
        prog_a, _r1 = _programme_at(db, mode, well_ref, b)
        recs = _entries(db, mode, well_ref, 0, b, ["equipment"]) if well_ref else []
        bit_a, bit_b = wbm.active_bit_record(recs, b), wbm.active_bit_record(recs, bb)
        from services.programme_schema import section_at
        da, dbb = ((an or {}).get("latest") or {}).get("depth"), ((ban or {}).get("latest") or {}).get("depth")
        sa = (section_at(prog_a, da) or {}).get("name") if (prog_a and da is not None) else None
        sb = (section_at(prog_a, dbb) or {}).get("name") if (prog_a and dbb is not None) else None
        checks = [("Same programme section", sa is not None and sa == sb, f"{sb or '?'} vs {sa or '?'}"),
                  ("Same bit size", bool(bit_a and bit_b and (bit_a["payload"].get("bit_size_in") == bit_b["payload"].get("bit_size_in"))),
                   f"{((bit_b or {}).get('payload') or {}).get('bit_size_in') or '?'} in vs {((bit_a or {}).get('payload') or {}).get('bit_size_in') or '?'} in"),
                  ("Both periods ≥ 5 connections", (bk["connections"]["count"] or 0) >= 5 and (cur["connections"]["count"] or 0) >= 5,
                   f"{bk['connections']['count']} vs {cur['connections']['count']}"),
                  ("Data coverage", (ban.get("quality") or {}).get("status") == (an.get("quality") or {}).get("status"),
                   f"{(ban.get('quality') or {}).get('status')} vs {(an.get('quality') or {}).get('status')}")]
        comparable = all(c[1] for c in checks)
        diff = lambda x, y: round(y - x, 1) if (x is not None and y is not None) else None  # noqa: E731
        base = {"start": ba, "stop": bb, "kpis": bk, "checks": [{"check": c, "ok": o, "detail": d} for c, o, d in checks], "comparable": comparable,
                "differences": {"connection_median_s": diff(bk["connections"]["median_s"], cur["connections"]["median_s"]),
                                "on_bottom_rop_mph": diff(bk["drilling"]["on_bottom_rop_mph"], cur["drilling"]["on_bottom_rop_mph"]),
                                "trip_in_speed_mph": diff(bk["trips"]["TRIP_IN"]["speed_mph"], cur["trips"]["TRIP_IN"]["speed_mph"]),
                                "trip_out_speed_mph": diff(bk["trips"]["TRIP_OUT"]["speed_mph"], cur["trips"]["TRIP_OUT"]["speed_mph"])},
                "note": ("Observed difference between two comparable periods (all checks passed). It is evidence of change, not proof of its cause."
                         if comparable else "Periods are NOT comparable (see failed checks) - the differences must not be reported as an improvement.")}
    opps = []
    if cur["connections"]["excess_s"] is not None:
        opps.append({"area": "Connections", "excess_s": cur["connections"]["excess_s"],
                     "assumption": f"time above the approved target of {cfg['connection_target_min']:g} min, summed over {cur['connections']['count']} connections "
                                   f"({(cfg.get('_benchmark_sources') or {}).get('connection_target_min') or 'Thresholds target'})"})
    for d, lab in (("TRIP_IN", "Trips in"), ("TRIP_OUT", "Trips out")):
        if cur["trips"][d]["excess_s"] is not None:
            opps.append({"area": lab, "excess_s": cur["trips"][d]["excess_s"],
                         "assumption": f"trip time above distance ÷ approved rate {cur['trips'][d]['benchmark_mph']:g} m/hr (moving + stand-connection time)"})
    rq = requirements_detail("current", rig, db, user)
    feats = {}
    for f in rq["features"]:
        feats[f["status"]] = feats.get(f["status"], 0) + 1
    return {"source": _source_block(mode), "simulated": mode["mode"] == "demo", "rig": rig_ref, "well": well_ref,
            "window": {"start": a, "stop": b, "live": live}, "config_revision": cfg_rev,
            "data": {"status": {k: st[k] for k in ("code", "label", "detail", "samples")}, "quality": (an.get("quality") or {}).get("status"),
                     "unverified": [x["label"] for x in rq["inputs"] if x["type"] == "auto" and x["status"] == "unverified"],
                     "features": feats},
            "kpis": cur, "opportunities": opps,
            "opportunity_note": "Estimated time that would be recovered if every event had met its approved benchmark. An estimate under stated assumptions - not an achieved saving.",
            "before_after": base,
            "deployment": ["PLC / DAQ-10 reachable from this PC (Modbus TCP 10.1.0.191:502) and the collector running",
                           "Sensor units confirmed (Configure › Data source) and torque unit set",
                           "Well programme, bit/BHA runs, mud checks, surveys and approved benchmarks entered (Configure)",
                           "Read-only: no set points or commands are written to the PLC; runs locally on this PC"],
            "limitations": [x["item"] + " - " + x["detail"] for x in rq["groups"]["D_not_implemented"]],
            "benchmarks": cfg.get("_benchmark_sources") or {}}


# ------------------------------------------------------------------ Ask DrillBit Twin (local, read-only)
class AskTurn(BaseModel):
    q: str = ""
    tool: Optional[str] = None
    args: Optional[Dict[str, Any]] = None


class AskBody(BaseModel):
    question: str
    use_llm: bool = True
    force_llm: bool = False          # "Not what I meant" - let the local model re-read the question
    history: List[AskTurn] = []


def _iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).isoformat()


@router.get("/assistant/status")
def assistant_status(user: User = Depends(get_current_user)):
    from services import assistant_docs as adocs
    cfg = asst.llm_config()
    return {"llm": asst.llm_status(), "config": {k: cfg.get(k) for k in ("enabled", "api", "endpoint", "model", "timeout_s", "log_retention_days",
                                                                        "allow_private_network", "managed", "override_runtime", "word_answers")},
            "docs": adocs.status(), "tools": [{"name": n, "description": t_["desc"]} for n, t_ in asst.T.TOOLS.items()], "role": _role(user),
            "note": "All numbers are calculated by the analytics backend (read-only). The local model only interprets questions and words answers."}


_ASK_CACHE: Dict[Any, Any] = {}


def _ask_put(k, v):
    _ASK_CACHE[k] = (time.time(), v)
    if len(_ASK_CACHE) > 40:
        for old_k in sorted(_ASK_CACHE, key=lambda x: _ASK_CACHE[x][0])[:10]:
            _ASK_CACHE.pop(old_k, None)


def _assistant_ctx(db: Session, user: User) -> Dict[str, Any]:
    mode = _get_mode(db)
    rig_ref = _default_rig_ref(db, mode)
    well_ref = _default_well_ref(db, mode)
    profile = _rig_profile(db, mode, rig_ref) or {}
    tz_name = profile.get("timezone")
    tz = rp.tz_of(tz_name)
    memo: Dict[Any, Any] = {}
    ck = (mode["mode"], mode.get("demo_epoch"), rig_ref, well_ref)

    def _win(a, b):                 # 60 s quantisation so repeated / follow-up questions reuse results (and the warmer's work)
        return int(a // 60) * 60, int(b // 60) * 60 + 60

    def _rows_full(a, b):
        a, b = _win(a, b)
        k = ("rows", a, b)
        if k not in memo:
            hit = _ASK_CACHE.get(ck + k)
            if hit and time.time() - hit[0] < 75:
                memo[k] = hit[1]
            else:
                r_, cn, ss, cf, ts, ok, err = _rows_for(db, mode, a, min(b, time.time()))
                memo[k] = (r_, ts or {}, ok, err, cn, ss, cf, a, b)
                _ask_put(ck + k, memo[k])
        return memo[k]

    def rows(a, b):
        return _rows_full(a, b)[:4]

    def analysis(a, b):
        """Light analysis for the assistant: classification, connections, trips, ROP and records (not the full page build)."""
        k = ("an",) + _win(a, b)
        if k not in memo:
            hit = _ASK_CACHE.get(ck + k)
            if hit and time.time() - hit[0] < 75:
                memo[k] = hit[1]
            else:
                r_, ts, ok, err, cn, ss, cf, qa, qb = _rows_full(a, b)
                qb = min(qb, time.time())
                cfg, _rev = _config_for(db, mode, rig_ref, qb)
                cfg["bit_sizes"] = _bit_sizes(db, mode, well_ref, qb)
                cfg = _with_benchmarks(db, mode, well_ref, cfg, qb)
                res = analyse(r_, qa, qb, cfg, counts=cn, configured=cf, sample_s=ss)
                res["records"] = _entries(db, mode, well_ref, qa, qb)[:300]
                res["db_ok"], res["db_error"] = ok, err
                memo[k] = res
                _ask_put(ck + k, res)
        return memo[k]

    def classified(a, b):
        res = analysis(a, b)
        return res.get("_rows") or [], res.get("_ops") or []

    def kpis(a, b):
        an = analysis(a, b)
        cfg = _with_benchmarks(db, mode, well_ref, _config_for(db, mode, rig_ref, b)[0], b)
        out = _period_kpis(an, cfg)
        out["benchmark_sources"] = cfg.get("_benchmark_sources") or {}
        return out

    def fmt_t(t):
        if tz:
            return datetime.fromtimestamp(t, tz).strftime("%Y-%m-%d %H:%M") + f" ({tz_name})"
        return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    return {"now": time.time(), "tz": tz, "tz_name": tz_name or "UTC", "rig": rig_ref, "well": well_ref, "sample_s": 5,
            "today": lambda: rp.today_window(time.time(), tz)[:2], "rows": rows, "analysis": analysis, "classified": classified, "kpis": kpis,
            "data_status": lambda a, b: data_status("", _iso(a), _iso(b), db, user), "requirements": lambda: requirements_detail("current", "", db, user),
            "source": lambda: _source_block(mode), "labels": {k: (v[0], v[1]) for k, v in SIGNALS.items()}, "fmt_t": fmt_t,
            "shifts": profile.get("shifts") or [], "user": getattr(user, "username", None)}


_ASK_USED = {"at": 0.0, "user": None}
ASK_WARM_KEEP_S = 3600


def _ask_warm_loop():
    """Read-only: while Ask DrillBit Twin has been used in the last 4 h, re-calculates the common question windows (last hour,
    today, current shift) at the start of every minute so answers come from memory, and keeps the local model's prompt cache warm."""
    time.sleep(20)
    while True:
        try:
            time.sleep(181 - (time.time() % 60))        # every ~3 min (was every minute)
            if time.time() - _ASK_USED["at"] > ASK_WARM_KEEP_S or _ASK_USED["user"] is None:
                continue
            from database import SessionLocal
            db = SessionLocal()
            try:
                ctx = _assistant_ctx(db, _ASK_USED["user"])
                now = ctx["now"]
                wins = [(now - 3600, now), tuple(ctx["today"]())]
                if ctx.get("shifts"):
                    try:
                        from services import assistant_report as arep
                        wins.append(arep.resolve_window(ctx, "shift", "current", "", "")[:2])
                    except Exception:
                        pass
                for a, b in wins:
                    ctx["analysis"](a, b)
                asst.warm_llm(ctx)
            finally:
                db.close()
        except Exception:
            pass


@router.post("/assistant/ask")
def assistant_ask(body: AskBody, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Read-only: every tool reads through the same permission-checked analytics functions as the pages."""
    _ASK_USED["at"], _ASK_USED["user"] = time.time(), SimpleNamespace(username=getattr(user, "username", None), role=getattr(user, "role", None),
                                                                        id=getattr(user, "id", None))
    if not _warm_started:
        start_warmer()
    ctx = _assistant_ctx(db, user)
    hist = [h.dict() for h in (body.history or [])][-asst.MAX_HISTORY:]
    out = asst.answer(body.question or "", ctx, hist, use_llm=body.use_llm, force_llm=body.force_llm)
    out["rig"], out["well"], out["timezone"] = ctx["rig"], ctx["well"], ctx["tz_name"]
    out["simulated"] = bool(ctx["source"]().get("simulated"))
    out["turn"] = {"q": out["question"], "tool": (out["calls"][-1]["tool"] if out["calls"] else None), "args": (out["calls"][-1]["args"] if out["calls"] else None)}
    asst.log_turn(getattr(user, "username", None), out["question"], out)
    return out


@router.get("/assistant/files/{fid}")
def assistant_file(fid: str, user: User = Depends(get_current_user)):
    """Download a report/export generated by Ask DrillBit Twin (stored on this PC in data/assistant_files, deleted after 30 days)."""
    from services import assistant_report as arep
    hit = arep.get_file(fid)
    if not hit:
        raise HTTPException(status_code=404, detail="File not found or expired - ask again to regenerate it.")
    path, meta = hit
    media = "application/pdf" if meta.get("format") == "pdf" else "text/csv"
    with open(path, "rb") as f:
        data = f.read()
    return Response(content=data, media_type=media, headers={"Content-Disposition": f'attachment; filename="{meta.get("name") or fid}"',
                                                             "Cache-Control": "no-store"})


class LlmConfigBody(BaseModel):
    override_runtime: bool = False
    enabled: bool = False
    api: str = "openai"
    endpoint: str = "http://127.0.0.1:18095"
    model: str = ""
    timeout_s: int = 90
    log_retention_days: int = 30
    allow_private_network: bool = False
    word_answers: bool = False


@router.put("/assistant/config")
def assistant_config(body: LlmConfigBody, _: User = Depends(require_admin)):
    """Admin: assistant settings. The packaged local model is started by the launcher on 127.0.0.1; an administrator may instead point
    to another LOCAL server (loopback, or private network when explicitly allowed). Public addresses are refused; nothing is downloaded."""
    if body.api not in ("ollama", "openai"):
        raise HTTPException(status_code=400, detail="api must be 'openai' (llama.cpp / OpenAI-compatible local server) or 'ollama'")
    if body.enabled and body.override_runtime:
        ok, why = asst.endpoint_allowed(body.endpoint, body.allow_private_network)
        if not ok:
            raise HTTPException(status_code=400, detail=why)
        if body.api == "ollama" and not body.model.strip():
            raise HTTPException(status_code=400, detail="model name is required for Ollama")
    cfg = {"override_runtime": body.override_runtime, "enabled": body.enabled, "api": body.api, "endpoint": body.endpoint.strip(), "model": body.model.strip(),
           "timeout_s": max(5, min(180, body.timeout_s)), "log_retention_days": max(1, min(365, body.log_retention_days)), "allow_private_network": body.allow_private_network,
           "word_answers": body.word_answers}
    with open(asst.CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)
    return {"config": cfg, "status": asst.llm_status()}


@router.get("/requirements/detail")
def requirements_detail(scope: str = "real", rig: str = "", db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """Page-wise input requirements with live status. scope=real evaluates the REAL configuration, records and tags
    (read-only) even while demo mode is active; scope=current evaluates the active mode. The mode is never changed."""
    cur = _get_mode(db)
    ev = dict(cur, mode="real") if scope == "real" else cur
    sim = ev["mode"] == "demo"
    now = time.time()
    rig_ref = rig or _default_rig_ref(db, ev)
    well_ref = _default_well_ref(db, ev)
    cfg, _rev = _config_for(db, ev, rig_ref, now)
    saved_rec = store.revision_at(db, "config", store.scope_for(ev), now, rig_ref)
    saved = json.loads(saved_rec.payload) if saved_rec else {}
    if sim:
        saved = dict(demo.DEMO_CONFIG, **saved)
    win = 7 * 86400
    rows, _counts, _ss, configured, tag_sources, db_ok, db_error = _rows_for(db, ev, now - win, now, 900)
    verif = cfg.get("unit_verification") or {}
    tags, unverified = {}, []
    for key in rqc.used_tag_keys():
        spec = FIELD_REGISTRY.get(REGISTRY_NAME.get(key, ""), {})
        vals = [(r["t"], r.get(key)) for r in rows if r.get(key) is not None]
        last_t = vals[-1][0] if vals else None
        confirmed = sim or spec.get("confirmation") == "CONFIGURED" or key in verif
        if key == "torque":
            confirmed = sim or bool(cfg.get("torque_unit"))        # setting the torque unit is the engineering confirmation
        tags[key] = {"mapped": key in (configured or []), "names": tag_sources.get(key, []), "has_data": bool(vals), "verified": confirmed,
                     "last_t": last_t, "last_iso": datetime.fromtimestamp(last_t, timezone.utc).isoformat()[:16] + "Z" if last_t else None}
        if tags[key]["mapped"] and not confirmed and key not in ("activity", "total_vol", "gain_loss"):
            unverified.append(SIGNALS[key][0])
    records = _entries(db, ev, well_ref, 0, now + 60) if well_ref else []
    programme, prog_rev = _programme_at(db, ev, well_ref, now)
    try:
        offs = len(_offsets(db, ev, well_ref)) if well_ref else 0
    except Exception:
        offs = 0
    iso = lambda t: datetime.fromtimestamp(t, timezone.utc).isoformat()[:16] + "Z" if t else "—"  # noqa: E731
    ctx = {"tags": tags, "cfg": cfg, "saved_cfg": saved, "defaults": DEFAULT_CONFIG, "unverified_tags": unverified, "records": records,
           "active_bit": wbm.active_bit_record(records, now), "programme": programme, "rig_profile": _rig_profile(db, ev, rig_ref) or {},
           "well": well_ref, "offsets_n": offs, "iso": iso, "window_label": "7 days"}
    out = rqc.evaluate(ctx)
    out.update({"scope": "demo (simulated)" if sim else "real", "active_mode": cur["mode"], "simulated": sim, "rig": rig_ref, "well": well_ref,
                "programme_revision": prog_rev, "db_ok": db_ok, "db_error": db_error, "evaluated_at": now,
                "note": ("Evaluated against the REAL configuration, records and historian tags (read-only). Demo mode stays active; "
                         "entries made while demo mode is active are saved in the demo scope and do not count here.")
                if (not sim and cur["mode"] == "demo") else ("Simulated demo configuration - not a validation of real data." if sim else None)})
    return out


# ------------------------------------------------------------------ exports

def _csv_header(mode, a, b, well_ref, rig_ref) -> List[List[str]]:
    lines = [["# source", SIM_LABEL if mode["mode"] == "demo" else "Real data (historian)"],
             ["# rig", rig_ref], ["# well", well_ref or ""],
             ["# period_utc", datetime.fromtimestamp(a, timezone.utc).isoformat(), datetime.fromtimestamp(b, timezone.utc).isoformat()]]
    if mode["mode"] == "demo":
        lines.insert(0, ["# SIMULATED DATA - NOT REAL RIG DATA - DEMO MODE"])
    return lines


@router.get("/drilling/export.csv")
def export_csv(range: str = "-6h", start: str = "", stop: str = "", rig: str = "", well: str = "",
               db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    mode = _get_mode(db)
    a, b, _live = resolve_window(range, start, stop)
    rig_ref = rig or _default_rig_ref(db, mode)
    well_ref = well or _default_well_ref(db, mode)
    _check_well_scope(well_ref, mode)
    cfg, _rev = _config_for(db, mode, rig_ref, b)
    rows, _counts, sample_s, *_rest = _rows_for(db, mode, a, b, well_ref=well_ref, pad_s=cfg.get("classify_lookback_s") or 0.0)
    if sample_s:
        cfg = dict(cfg, gap_s=max(cfg["gap_s"], 3 * sample_s), min_state_s=max(cfg["min_state_s"], 2 * sample_s))
    ops = classify_operations(rows, cfg)["ops"] if rows else []
    keys = list(SIGNALS)
    buf = io.StringIO()
    w = csv.writer(buf)
    for line in _csv_header(mode, a, b, well_ref, rig_ref):
        w.writerow(line)
    w.writerow(["time_utc", "operation"] + [f"{SIGNALS[k][0]} ({SIGNALS[k][1]})" for k in keys])
    for row, op in zip(rows, ops):
        if row["t"] < a:      # classification context before the period is not exported
            continue
        w.writerow([datetime.fromtimestamp(row["t"], timezone.utc).isoformat(), OPERATION_LABELS.get(op, op)] + ["" if row.get(k) is None else round(row[k], 4) for k in keys])
    prefix = "SIMULATED_DEMO_" if mode["mode"] == "demo" else ""
    name = f"{prefix}rig_analytics_{datetime.fromtimestamp(a, timezone.utc):%Y%m%d_%H%M}_{datetime.fromtimestamp(b, timezone.utc):%Y%m%d_%H%M}.csv"
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/report.csv")
def report_csv(range: str = "-24h", start: str = "", stop: str = "", rig: str = "", well: str = "",
               db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = drilling_analytics(range, start, stop, rig, well, db, user)
    mode = _get_mode(db)
    buf = io.StringIO()
    w = csv.writer(buf)
    for line in _csv_header(mode, data["start"], data["stop"], data["well"], data["rig"]):
        w.writerow(line)
    rop = data.get("rop") or {}
    con = data.get("connections") or {}
    w.writerow([])
    w.writerow(["Summary", "Value", "Unit", "Definition"])
    w.writerow(["Drilled footage", rop.get("footage_m"), "m", "Validated hole-depth increase"])
    w.writerow(["On-bottom ROP", rop.get("on_bottom_rop_mph"), "m/hr", "Footage while drilling / drilling time"])
    w.writerow(["Drilling time", rop.get("drilling_s"), "s", "On bottom, WOB, pumps"])
    w.writerow(["Connections", con.get("count"), "", "Bottom-to-bottom"])
    w.writerow(["Median connection", con.get("median_s"), "s", ""])
    w.writerow(["Data coverage", data["quality"]["coverage_pct"], "%", "Period covered by samples"])
    w.writerow([])
    w.writerow(["Operation", "Duration (s)"])
    for t in data.get("operation_totals") or []:
        w.writerow([t["label"], t["duration_s"]])
    w.writerow([])
    w.writerow(["Event time (UTC)", "Event", "Duration (s)", "Evidence", "Status"])
    for e in data.get("events") or []:
        w.writerow([datetime.fromtimestamp(e["t"], timezone.utc).isoformat(), e["type"], e.get("duration_s"), e.get("evidence"), e.get("status")])
    w.writerow([])
    w.writerow(["NPT annotation (UTC)", "Reason", "Duration (s)", "Description", "Entered by"])
    for r in data.get("npt_events") or []:
        w.writerow([datetime.fromtimestamp(r["event_time"], timezone.utc).isoformat(), r["payload"].get("reason"), r["payload"].get("duration_s"),
                    r["payload"].get("text"), r.get("created_by")])
    prefix = "SIMULATED_DEMO_" if mode["mode"] == "demo" else ""
    name = f"{prefix}rig_report_{datetime.fromtimestamp(data['start'], timezone.utc):%Y%m%d_%H%M}.csv"
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}"'})


# ================================================================== operational alerts (Drilling Overview)
# Central, read-only alert engine: every ALERT_CYCLE_S it reads the historian (never the PLC), classifies the operation,
# evaluates the switched-on rules (services/alerts.py) and keeps one open event per rule in analytics_alert_events.
from services import alerts as al                    # noqa: E402
from services import alerts_store as alst            # noqa: E402

try:
    alst.ensure_table()
except Exception as exc:  # pragma: no cover - reported by /analytics/alerts/active
    print(f"analytics_alert_events table not ready: {exc}")

ALERT_CYCLE_S = 5.0
ALERT_CTX_REFRESH_S = 30.0
ALERT_CTX_S = 6 * 3600.0
ALERT_CTX_BUCKET = 10
ALERT_LIVE_S = 900.0
_ALERT: Dict[str, Any] = {"started": False, "last_cycle_t": None, "error": None, "ctx": None, "ctx_t": 0.0, "lc": {}, "results": {}, "ready": [],
                          "facts": {}, "notices": [], "scope": None}
_alert_store = alst.DbStore()


def _alert_notices(cx: "al.Context", cfg: Dict[str, Any], facts: Dict[str, Any], now: float) -> List[Dict[str, Any]]:
    """Data-quality notices (kept apart from operational alerts)."""
    out = []
    if cx.data_t is None or now - cx.data_t > cx.fresh_s:
        out.append({"key": "no_data", "text": "No live data" + (f" since {datetime.fromtimestamp(cx.data_t).strftime('%H:%M:%S')}" if cx.data_t else ""),
                    "detail": "Newest historian sample is older than the freshness limit. Open alerts are kept as unresolved."})
    if cx.fresh("depth") and cx.fresh("bit_depth"):
        off = cx.last("depth")[1] - cx.last("bit_depth")[1]
        if off < -(cfg.get("bit_below_hole_tol_m") or 0.5):
            out.append({"key": "depth", "text": f"Bit depth {-off:.1f} m deeper than hole depth", "detail": "Hole-depth or bit-depth signal suspect."})
    if facts.get("hookload_zero") == "failing":
        out.append({"key": "hookload_zero", "text": "Hook-load zero check failing", "detail": facts.get("hookload_zero_detail")})
    if "trip_tank" in (cfg.get("active_tanks") or []):
        out.append({"key": "tanks", "text": "Trip tank is in the active tanks", "detail": "Remove it in Configure: pit rule stays off until then."})
    return out


def _alert_cycle() -> None:
    from database import SessionLocal
    from services.sheets import _pipe_at
    db = SessionLocal()
    try:
        mode = _get_mode(db)
        scope = store.scope_for(mode)
        now = time.time()
        rig_ref = _default_rig_ref(db, mode)
        well_ref = _default_well_ref(db, mode)
        st = _ALERT
        if st["ctx"] is None or now - st["ctx_t"] >= ALERT_CTX_REFRESH_S or st.get("ctx_scope") != scope:
            cfg, cfg_rev = _config_for(db, mode, rig_ref, now, well_ref=well_ref)
            # No alert switched on: no historian reads at all (the engine only keeps the readiness table current), so the
            # engine costs nothing while alerts are not in use. Switching one on takes effect within 30 s.
            any_on = any(isinstance(v, dict) and v.get("enabled") is True for v in (cfg.get("alert_rules") or {}).values())
            ctx_rows = _rows_for(db, mode, now - ALERT_CTX_S, now, ALERT_CTX_BUCKET, well_ref=well_ref)[0] if any_on else []
            c2 = dict(cfg, gap_s=max(cfg["gap_s"], 3 * ALERT_CTX_BUCKET), min_state_s=max(cfg["min_state_s"], 2 * ALERT_CTX_BUCKET))
            cls = classify_operations(ctx_rows, c2) if ctx_rows else {"ops": [], "trips": []}
            records = _entries(db, mode, well_ref, 0, now, ["equipment", "event"]) if well_ref else []
            if mode["mode"] == "demo":
                mapped = set(SIGNALS)
            else:
                mappings, _u = get_daq10_dashboard_mappings(db)
                mapped = set(configured_keys(source_fields(mappings or {}), mappings or {}))
            z, zd = al.hookload_zero(ctx_rows, cfg) if ctx_rows else (None, "not checked (no alert switched on)")
            srec = wb.active_bit_record(records, now)
            st.update(any_on=any_on, ctx=ctx_rows, ctx_ops=cls["ops"], trips=cls["trips"], records=records, cfg=cfg, cfg_rev=cfg_rev, ctx_t=now, ctx_scope=scope,
                      facts={"mapped": mapped, "string_record": bool(srec and _pipe_at(srec, 5000.0)), "hookload_zero": z, "hookload_zero_detail": zd})
        cfg = st["cfg"]
        live = _rows_for(db, mode, now - ALERT_LIVE_S, now, None if mode["mode"] == "demo" else 0, well_ref=well_ref)[0] if st.get("any_on") else []
        cx = al.Context(live, st["ctx"], st["ctx_ops"], st["trips"], st["records"], cfg, now, st["facts"])
        ready = al.readiness(cfg, st["facts"])
        results = al.evaluate(cx, ready)
        lc = st["lc"].get(scope)
        if lc is None:
            lc = st["lc"][scope] = al.Lifecycle(_alert_store, scope)
        lc.step(results, now, cfg, cx.op)
        st.update(results=results, ready=ready, op=cx.op, data_t=cx.data_t, scope=scope, notices=_alert_notices(cx, cfg, st["facts"], now),
                  last_cycle_t=time.time(), error=None, simulated=mode["mode"] == "demo")
    finally:
        db.close()


def _alert_loop() -> None:
    time.sleep(8)
    while True:
        t0 = time.time()
        try:
            _alert_cycle()
        except Exception as exc:   # never stop: the page shows "ALERTS NOT UPDATING" from the stale cycle time
            _ALERT["error"] = (str(exc).splitlines() or ["error"])[0][:200]
        # never more than about a third of the time busy, so live data, EDR and pages always get the CPU first
        took = time.time() - t0
        time.sleep(max(0.5, ALERT_CYCLE_S - took, 2.0 * took))


def start_alert_engine() -> None:
    if _ALERT["started"]:
        return
    _ALERT["started"] = True
    threading.Thread(target=_alert_loop, daemon=True, name="alert-engine").start()


@router.on_event("startup")
def _start_alert_engine_on_startup():
    start_alert_engine()
    # Compute the usual page views in the background now, rather than under the first person who opens one.
    # 45 s lets the collector, the database and the first live requests settle first.
    start_warmer(settle_s=45.0)


@router.get("/alerts/active")
def alerts_active(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    start_alert_engine()
    mode = _get_mode(db)
    scope = store.scope_for(mode)
    st = _ALERT
    now = time.time()
    try:
        events = sorted(_alert_store.open_events(scope).values(), key=al.sort_key)
        db_error = None
    except Exception as exc:
        events, db_error = [], (str(exc).splitlines() or ["error"])[0][:200]
    same = st.get("scope") == scope
    return {"server_time": now, "scope": scope, "simulated": scope == "demo", "source": _source_block(mode),
            "engine": {"last_cycle_t": st["last_cycle_t"], "error": st["error"] or db_error, "cycle_s": ALERT_CYCLE_S, "data_t": st.get("data_t") if same else None},
            "operation": st.get("op") if same else None, "alerts": events, "notices": st["notices"] if same else [],
            "status": al.monitoring_status(st["ready"], st["results"]) if same else None}


@router.post("/alerts/{event_id}/ack")
def alerts_ack(event_id: int, body: Dict[str, Any] = Body(default={}), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    ev = _alert_store.get(event_id)
    if not ev:
        raise HTTPException(status_code=404, detail="Alert not found")
    if ev["scope"] != store.scope_for(_get_mode(db)):
        raise HTTPException(status_code=409, detail="This alert belongs to the other data mode.")
    return _alert_store.acknowledge(event_id, _uname(user), str(body.get("comment") or "")[:300] or None, time.time())


@router.get("/alerts/history")
def alerts_history(days: float = 7, rule: str = "", db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    scope = store.scope_for(_get_mode(db))
    days = max(0.1, min(float(days), 366))
    return {"scope": scope, "simulated": scope == "demo", "items": _alert_store.history(scope, time.time() - days * 86400, 1000, rule or None),
            "rules": [{"id": r["id"], "title": r["title"]} for r in al.RULES]}


@router.get("/alerts/history.csv")
def alerts_history_csv(days: float = 30, db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    scope = store.scope_for(_get_mode(db))
    items = _alert_store.history(scope, time.time() - max(0.1, min(float(days), 366)) * 86400, 5000)
    buf = io.StringIO()
    w = csv.writer(buf)
    iso = lambda t: datetime.fromtimestamp(t, timezone.utc).isoformat() if t else ""  # noqa: E731
    w.writerow(["# DrillBit Twin operational alert history", "scope", scope, "SIMULATED" if scope == "demo" else "real data"])
    w.writerow(["id", "rule", "title", "severity", "state", "operation", "value", "unit", "limit_or_evidence", "data_time_utc", "raised_utc", "acknowledged_utc",
                "acknowledged_by", "ack_comment", "cleared_utc", "clear_reason", "unresolved_since_utc", "escalated", "evidence_json"])
    for e in items:
        w.writerow([e["id"], e["rule_id"], e["title"], e["severity"], e["state"], e["operation"], e["value"], e["unit"], e["ref"], iso(e["data_t"]),
                    iso(e["raised_t"]), iso(e["ack_t"]), e["ack_by"], e["ack_comment"], iso(e["cleared_t"]), e["clear_reason"], iso(e["unresolved_since"]),
                    e["escalated"], json.dumps(e["evidence"], default=str)])
    name = f"{'SIMULATED_DEMO_' if scope == 'demo' else ''}alert_history_{datetime.now(timezone.utc):%Y%m%d_%H%M}.csv"
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/alerts/config")
def alerts_config(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    """The configuration path: per operational alert, the settings it needs, the value stored now and where it comes from,
    what is missing and whether it is ready to switch on. Read from this PC's own configuration."""
    start_alert_engine()
    mode = _get_mode(db)
    rig_ref = _default_rig_ref(db, mode)
    well_ref = _default_well_ref(db, mode)
    now = time.time()
    cfg, rev = _config_for(db, mode, rig_ref, now, well_ref=well_ref)
    facts = dict(_ALERT.get("facts") or {}) if _ALERT.get("scope") == store.scope_for(mode) else {}
    if "string_record" not in facts:
        from services.sheets import _pipe_at
        recs = _entries(db, mode, well_ref, 0, now, ["equipment"]) if well_ref else []
        srec = wb.active_bit_record(recs, now)
        facts["string_record"] = bool(srec and _pipe_at(srec, 5000.0))
    src_rev = f"configuration revision {rev['revision']} ({rev.get('created_by') or '?'}, {str(rev.get('created_at') or '')[:10]})" if rev else None
    other_src = cfg.get("_cfg_sources") or {}
    ready = al.readiness(cfg, facts)
    for rd in ready:
        for s_ in rd["settings"]:
            s_["source"] = (other_src.get(s_["key"]) or src_rev) if s_["set"] else None
    return {"source": _source_block(mode), "rig": rig_ref, "well": well_ref, "config_revision": rev, "rules": ready,
            "prerequisites": {"string_record": facts.get("string_record"), "hookload_zero": facts.get("hookload_zero"),
                              "hookload_zero_detail": facts.get("hookload_zero_detail"), "mapped": sorted(facts["mapped"]) if facts.get("mapped") else None},
            "unavailable": al.UNAVAILABLE, "method": {k: cfg.get(k) for k in ("alert_fresh_s", "alert_pump_steady_pct", "alert_pump_steady_s", "alert_spp_baseline_min",
                                                                             "alert_settle_s", "alert_baseline_stands", "alert_accel_skip_s", "alert_cooldown_s")}}
