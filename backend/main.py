from services.isolated_app_mode import configure as configure_isolated_app

ISOLATED_TEST = configure_isolated_app()

import copy
import time
from datetime import datetime, timezone
import threading
from fastapi import FastAPI, Depends, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from db_models import User, ModbusDevice, ModbusRegister
from database import get_db, engine, Base, SessionLocal, ensure_timescale_schema, ensure_well_gto_schema, ensure_power_plant_schema
from sqlalchemy.orm import Session
import uvicorn
from typing import Dict, List
import os
import re
from pathlib import Path
from dotenv import load_dotenv

# Analytics engine and WebSocket imports
from services.analytics import engine as analytics_engine
from services.websocket_server import ws_manager, websocket_endpoint

# Router imports
from auth.router import router as auth_router, get_current_user
from services.wells import router as wells_router
from services.export import router as export_router
from services.modbus_config import router as modbus_config_router, get_daq10_dashboard_mappings
from services.modbus_router import router as modbus_control_router
from services.edge_sync import router as edge_sync_router, initialize_edge_agents
from services.etp_agent import etp_agent
from services.central_message_agent import central_message_agent
from services.messages import router as messages_router, ingest_router as messages_ingest_router
from services.preferences import router as preferences_router
from services.mud_pump import router as mud_pump_router
from services.power_plant import router as power_plant_router, power_plant_latest
from services.gas_skid import router as gas_skid_router
from services.cameras import router as cameras_router
from services.sync_agent import sync_agent
from services.witsml_assignments import router as witsml_assignments_router

load_dotenv()
if not ISOLATED_TEST:
    from services.witsml_prod_access import refresh_settings_from_config
    refresh_settings_from_config(Path(__file__).resolve().parents[1] / 'config.env')
ENV = os.getenv("ENV", "development").lower()
is_prod = ENV == "production"
LIVE_MODE = os.getenv("LIVE_MODE", "false").lower() == "true"

app = FastAPI(
    title="DrillBit Digital Twin API", 
    version="1.0.0",
    docs_url=None if is_prod else "/docs",
    redoc_url=None if is_prod else "/redoc",
    openapi_url=None if is_prod else "/openapi.json"
)

if ISOLATED_TEST:
    class BlockIsolatedWebSockets:
        def __init__(self, app):
            self.app = app

        async def __call__(self, scope, receive, send):
            if scope['type'] == 'websocket':
                await send({'type': 'websocket.close', 'code': 1008})
                return
            await self.app(scope, receive, send)

    app.add_middleware(BlockIsolatedWebSockets)

    @app.middleware('http')
    async def isolated_request_guard(request, call_next):
        path, method = request.url.path, request.method
        allowed = ((path == '/auth/login' and method == 'POST') or
                   (path in {'/', '/docs', '/openapi.json', '/sync/status', '/sync/config',
                             '/etp/status', '/health/edge', '/rig/latest', '/wells/active'} and method == 'GET') or
                   path.startswith('/witsml-dev-admin/') or path.startswith('/witsml-admin/') or
                   path.startswith('/witsml-server/assignments') or
                   (path.startswith('/enertwin/dashboards') and
                    (method == 'GET' or (method == 'POST' and path.endswith('/data')))) or
                   # Power plant analytics are read-only and are exercised in isolated testing.
                   (path.startswith('/power-plant/') and method == 'GET') or
                   (path.startswith('/modbus-config') and method == 'GET') or
                   # Read-only endpoints the generator and energy pages need when the user
                   # interface is exercised in an isolated test. Writes stay blocked.
                   (method == 'GET' and (path.startswith('/rig/') or path.startswith('/preferences/')
                                         or path.startswith('/analytics/'))))
        if not allowed:
            return JSONResponse({'detail': 'Disabled in isolated test mode'}, status_code=403)
        return await call_next(request)

# CORS Configuration
CORS_ORIGINS = os.getenv("CORS_ORIGINS", "http://localhost:8081,http://127.0.0.1:8081,http://localhost:3001,http://127.0.0.1:3001").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Create tables if not exist
Base.metadata.create_all(bind=engine)
ensure_well_gto_schema()
ensure_power_plant_schema()
ensure_timescale_schema()

# Include Routers
app.include_router(auth_router)
app.include_router(wells_router)
app.include_router(export_router)
app.include_router(modbus_config_router)
app.include_router(modbus_control_router)
app.include_router(edge_sync_router)
app.include_router(messages_router)
app.include_router(messages_ingest_router)
app.include_router(preferences_router)
app.include_router(mud_pump_router)
app.include_router(power_plant_router)
app.include_router(gas_skid_router)
app.include_router(cameras_router)  # rig cameras: view only
from services.specialized import router as specialized_router
app.include_router(specialized_router)
from services.bop_opcua import router as bop_opcua_router
app.include_router(bop_opcua_router)

try:
    from services.enertwin import router as enertwin_router
    app.include_router(enertwin_router)
except Exception:
    import logging
    logging.getLogger(__name__).exception("EnerTwin unavailable; drilling services are unchanged")
def _enable_witsml_administration():
    """WITSML administration, only when it is switched on in config.env. Every safety check below is unchanged."""
    if os.getenv('WITSML_DEV_ADMIN_ENABLED') == '1':
        from services.witsml_dev_access import DEV_DB
        if os.getenv('DATABASE_URL') != DEV_DB:
            raise RuntimeError('WITSML development administration requires the isolated development database')
        from services.witsml_dev_admin import router as witsml_dev_admin_router
        app.include_router(witsml_assignments_router)
        app.include_router(witsml_dev_admin_router)
    if os.getenv('WITSML_ADMIN_ENABLED') == '1':
        if os.getenv('WITSML_DEV_ADMIN_ENABLED') == '1':
            raise RuntimeError('Development and production WITSML administration cannot run together')
        from services.witsml_prod_access import database_url
        database_url()
        from services.witsml_prod_admin import router as witsml_prod_admin_router
        app.include_router(witsml_assignments_router)
        app.include_router(witsml_prod_admin_router)


# A WITSML configuration problem must never stop the rig from being monitored: the application starts with WITSML
# OFF and says so in the log, instead of refusing to start. This only ever fails towards "WITSML not running" - the
# checks above (isolated development database, dev and production never together) still decide whether it starts.
try:
    _enable_witsml_administration()
except Exception as exc:   # pragma: no cover
    print(f"WITSML administration NOT started: {exc}. The rest of the application is unaffected.", flush=True)

# Rig Analytics (read-only historian analytics + isolated demo mode). Never allowed to stop the core app.
try:
    from services.drilling_analytics_api import router as drilling_analytics_router
    if not ISOLATED_TEST:
        app.include_router(drilling_analytics_router)
except Exception as exc:  # pragma: no cover
    print(f"Rig analytics API not loaded: {exc}")

@app.on_event("startup")
async def startup_event():
    if ISOLATED_TEST:
        print('Isolated test mode: collectors and background agents disabled.')
        # The power plant accumulator only reads stored telemetry and writes its own two tables,
        # so it runs here too and the analytics can be exercised in an isolated test.
        from services.power_plant import start_power_plant_analytics
        if start_power_plant_analytics():
            print('Power plant analytics started (isolated test).')
        return
    # Connect WebSocket manager to analytics engine
    analytics_engine.ws_manager = ws_manager
    db = SessionLocal()
    try:
        initialize_edge_agents(db)
    finally:
        db.close()
    sync_agent.start()
    etp_agent.start()
    central_message_agent.start()
    analytics_engine.start()
    from services.power_plant import start_power_plant_analytics
    if start_power_plant_analytics():
        print('Power plant analytics started.')
    if os.getenv('WITSML_ADMIN_ENABLED') == '1':
        from services.witsml_prod_lifecycle import lifecycle as witsml_lifecycle
        witsml_lifecycle.start()
    print("Backend started. Waiting for Modbus connections.")

@app.on_event("shutdown")
async def shutdown_event():
    if os.getenv('WITSML_ADMIN_ENABLED') == '1':
        from services.witsml_prod_lifecycle import lifecycle as witsml_lifecycle
        witsml_lifecycle.stop()
    if ISOLATED_TEST:
        if os.getenv('WITSML_DEV_ADMIN_ENABLED') == '1':
            from services.witsml_dev_lifecycle import lifecycle, etp_lifecycle
            lifecycle.stop()
            etp_lifecycle.stop()
        return
    await central_message_agent.stop()
    etp_agent.stop()
    sync_agent.stop()
    if analytics_engine.running:
        analytics_engine.stop()

@app.get("/")
def read_root():
    return {"status": "online", "service": "DrillBit Digital Twin Backend"}

from services.telemetry_contract import convert_units_to_metric, apply_dashboard_mapping, FIELD_REGISTRY
from services.chart_series import envelope_marks, gap_ranges, envelope_history_rows

# ── Rig Data Router ──
from fastapi import APIRouter
rig_router = APIRouter(prefix="/rig", tags=["Rig Telemetry"])

SAFE_METRIC_RE = re.compile(r'^[A-Za-z0-9_ ./%()#+:\-]+$')

# EDR persists the field labels selected in its strip configuration, while the
# DAQ-10 collector stores schema-safe fields and Analytics uses dashboard roles.
# Keep these aliases at the API boundary so live and historical EDR data use the
# same channel names after a Modbus configuration save.
EDR_DAQ_ALIASES = {
    # Legacy EDR layouts remain valid after DAQ-10 field names are refreshed.
    "drilling.wob": "WeightOnBit",
    "drilling.rop": "ROP",
    "drilling.rpm": "RPM",
    "drilling.torque": "Torque",
    "drilling.tong_torque": "Pipe Torque",
    "drawworks.hook_load": "HookLoad",
    "drawworks.block_position": "BlockPosition",
    "htd.rpm": "RPM",
    "htd.torque": "Torque",
    "mudpump.pressure": "StandpipePressure",
    "mudpump.spm": "TotalSPM",
    "mudpump.total_spm": "TotalSPM",
    "mudpump.pump_1_spm": "SPM1",
    "mudpump.pump_2_spm": "SPM2",
    "mudpump.flow_in": "FlowRate",
    "mudpump.flow_out_percentage": "FlowOutPercent",
    "drilling.hole_depth": "Depth",
    "drilling.bit_depth": "BitDepth",
    "WOB": "WeightOnBit",
    "WOH": "HookLoad",
    "PUMP1": "SPM1",
    "MP1_SPM": "SPM1",
    "PUMP2": "SPM2",
    "MP2_SPM": "SPM2",
    "STROKES1": "PumpStrokes1",
    "STROKES2": "PumpStrokes2",
    "STP_PRS": "StandpipePressure",
    "TOT_STRK": "TotalStrokes",
    "TOT_SPM": "TotalSPM",
    "RPM": "RPM",
    "TORQUE": "Torque",
    "TONG_TRQ": "Pipe Torque",
    "ROP": "ROP",
    "Depth": "Depth",
    "BitDepth": "BitDepth",
    "BH": "BlockPosition",
    "FLOW_IN": "FlowRate",
    "FLOW_RT": "FlowRate",
    "FLOW_OUT": "FlowOutPercent",
    "TANK_1": "PitVolume1",
    "TANK_2": "PitVolume2",
    "TANK_3": "PitVolume3",
    "TRIP_TNK": "TripTank1",
    "TOTAL_VOL": "TotalVolume",
    "GAIN_LSS": "GainLoss",
    "RAP": "rap",
    "AIR_PRESSURE": "rap",
    "activity": "RigActivity",
    "SLIPS_STAT": "SLIPS_STAT",
}

def parse_metric_filter(metrics: str = "") -> List[str]:
    """Parse a comma-separated metric list from EDR without allowing Flux injection."""
    if not metrics:
        return []
    selected = []
    seen = set()
    for raw in metrics.split(","):
        metric = raw.strip()
        if not metric or metric in seen or not SAFE_METRIC_RE.match(metric):
            continue
        seen.add(metric)
        selected.append(metric)
    return selected

def expand_history_fields(selected: List[str], daq10_mappings: Dict[str, str]) -> List[str]:
    if not selected:
        return []
    expanded = set(selected)
    # EDR's imported catalog uses these aliases; DAQ-10 history usually stores raw names.
    alias_fields = {
        "drilling.hole_depth": ["Depth"],
        "drilling.bit_depth": ["BitDepth"],
        "acs.block_position": ["BH", "BlockPosition"],
        "drawworks.block_position": ["BH", "BlockPosition"],
    }
    for metric in selected:
        expanded.update(alias_fields.get(metric, []))
        dashboard_key = EDR_DAQ_ALIASES.get(metric)
        if dashboard_key:
            expanded.add(dashboard_key)
    for source_field, dashboard_key in daq10_mappings.items():
        if dashboard_key in expanded:
            expanded.add(source_field)
    return list(expanded)

def apply_edr_aliases(row: Dict):
    """Expose configured DAQ values under the EDR strip labels as well."""
    for edr_key, dashboard_key in EDR_DAQ_ALIASES.items():
        if row.get(edr_key) is None and row.get(dashboard_key) is not None:
            row[edr_key] = row[dashboard_key]
    return row

def trim_history_rows(rows, selected: List[str], queried_fields: List[str]):
    if not selected and not queried_fields:
        return rows
    keep = set(selected) | set(queried_fields) | {"time", "timestamp", "_time", "_quality", "_normalized_contract", "_sample_interval_ms"}
    trimmed = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        trimmed.append({key: value for key, value in row.items() if key in keep})
    return trimmed

# Read-only endpoints below are plain "def" so FastAPI runs their database queries in worker threads. As "async def"
# they blocked the server's event loop, so every other request (other pages, other tabs) waited behind them.
_LATEST_CACHE = {"at": 0.0, "data": None}
_LATEST_LOCK = threading.Lock()
LATEST_TTL_S = 0.8          # all pages/tabs polling within the same second share one database read


@rig_router.get("/latest")
def get_latest_data(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    with _LATEST_LOCK:
        if _LATEST_CACHE["data"] is not None and time.time() - _LATEST_CACHE["at"] < LATEST_TTL_S:
            return copy.deepcopy(_LATEST_CACHE["data"])
        data = _latest_uncached(db)
        _LATEST_CACHE.update(at=time.time(), data=data)
        return copy.deepcopy(data)


def _latest_uncached(db):
    from services.timescale import TimescaleWrapper
    influx = TimescaleWrapper()

    sensor_data = influx.query_sensors_latest("modbus") or {}
    merged_data = {**sensor_data}

    daq10_mappings, daq10_units = get_daq10_dashboard_mappings(db)
    for src_field, dashboard_key in daq10_mappings.items():
        if merged_data.get(src_field) is not None:
            merged_data[dashboard_key] = merged_data[src_field]
            
    merged_data.update(daq10_units)
    apply_dashboard_mapping(merged_data, daq10_mappings)
    payload = convert_units_to_metric(merged_data)
    # Generator controllers publish identical field names on every unit, so they are read per
    # device and nested under their own slot. Added after the unit conversion above so the flat
    # DAQ-10 fields are untouched, and skipped entirely when no power pack is configured.
    try:
        payload.update(power_plant_latest(db))
    except Exception as error:
        payload["_power_plant_error"] = f"{type(error).__name__}: {error}"
    return payload

@rig_router.get("/field-registry")
def get_field_registry(_: User = Depends(get_current_user)):
    return {"version": "daq10-v1", "fields": FIELD_REGISTRY}

# Display-ready history: a client may say how many points its chart can show (one per pixel column at most). The
# server then picks a coarser averaging bucket so the browser receives exactly what it draws and never thins,
# averages or re-buckets the data itself. 0 / absent keeps the previous behaviour.
MAX_HISTORY_POINTS = 4000


def _history_envelope(influx, t0, t1, fields, want):
    """Reduced history rows that keep the extremes, or None when the window is short enough to send unchanged."""
    from services.telemetry_contract import DISCRETE_FIELDS
    span = (t1 - t0).total_seconds()
    bucket = influx.bucket_for_buckets(span, max(1, want // 2))
    if not bucket:
        return None
    env = influx.envelope_rows(t0, t1, "modbus", fields or None, bucket)
    if not env:
        return []
    rows = envelope_history_rows(env, set(fields or ()), bucket, DISCRETE_FIELDS)
    for row in rows:
        row["time"] = datetime.fromtimestamp(row["time"], timezone.utc).isoformat()
    return rows


def _points_arg(points):
    try:
        n = int(points or 0)
    except (TypeError, ValueError):
        return 0
    return min(n, MAX_HISTORY_POINTS) if n > 0 else 0


def _native_historian(request: Request, path: str):
    """Serve historian reads from the Go API when that process is up. Python remains the fallback."""
    base = os.getenv("ANALYTICS_GO_URL", "").rstrip("/")
    if not base:
        return None
    import requests
    try:
        reply = requests.get(
            base + path,
            params=list(request.query_params.multi_items()),
            headers={"Authorization": request.headers.get("authorization", "")},
            timeout=60,
        )
    except requests.RequestException:
        return None
    if reply.status_code >= 500:
        return None
    return JSONResponse(reply.json(), status_code=reply.status_code)


@rig_router.get("/history")
def get_history(
    request: Request,
    range: str = "-5m",
    metrics: str = Query("", max_length=4000),
    points: int = 0,
    envelope: int = 0,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user)
):
    native = _native_historian(request, "/rig/history")
    if native is not None:
        return native
    from services.timescale import TimescaleWrapper
    influx = TimescaleWrapper()
    selected_metrics = parse_metric_filter(metrics)
    daq10_mappings, _ = get_daq10_dashboard_mappings(db)
    query_fields = expand_history_fields(selected_metrics, daq10_mappings)
    modbus_rows = None
    if envelope and _points_arg(points):
        stop_at = datetime.now(timezone.utc)
        modbus_rows = _history_envelope(influx, influx._range_start(range), stop_at, query_fields, _points_arg(points))
    if modbus_rows is None:
        modbus_rows = influx.query_range(range, "modbus", fields=query_fields or None, points=_points_arg(points))
    all_rows = modbus_rows
    
    if modbus_rows:
        merged = {}
        for row in all_rows:
            t = row.get("time", "")
            if t not in merged:
                merged[t] = row
            else:
                merged[t].update(row)
        all_rows = sorted(merged.values(), key=lambda r: r.get("time", ""))
        
        # Apply DAQ-10 mappings to each history row
        for row in all_rows:
            for src_field, dashboard_key in daq10_mappings.items():
                if row.get(src_field) is not None:
                    row[dashboard_key] = row[src_field]
            apply_edr_aliases(row)
    
    return trim_history_rows(convert_units_to_metric(all_rows), selected_metrics, query_fields)

@rig_router.get("/history-range")
def get_history_range(
    request: Request,
    start: str = "",
    stop: str = "",
    metrics: str = Query("", max_length=4000),
    points: int = 0,
    envelope: int = 0,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user)
):
    native = _native_historian(request, "/rig/history-range")
    if native is not None:
        return native
    from services.timescale import TimescaleWrapper
    influx = TimescaleWrapper()
    if not start or not stop:
        return []
    
    selected_metrics = parse_metric_filter(metrics)
    daq10_mappings, _ = get_daq10_dashboard_mappings(db)
    query_fields = expand_history_fields(selected_metrics, daq10_mappings)
    modbus_rows = None
    if envelope and _points_arg(points):
        modbus_rows = _history_envelope(influx, influx._utc(start), influx._utc(stop), query_fields, _points_arg(points))
    if modbus_rows is None:
        modbus_rows = influx.query_custom_range(start, stop, "modbus", fields=query_fields or None, points=_points_arg(points))
    all_rows = modbus_rows
    
    if modbus_rows:
        merged = {}
        for row in all_rows:
            t = row.get("time", "")
            if t not in merged:
                merged[t] = row
            else:
                merged[t].update(row)
        all_rows = sorted(merged.values(), key=lambda r: r.get("time", ""))
        
        # Apply DAQ-10 mappings to each history row
        for row in all_rows:
            for src_field, dashboard_key in daq10_mappings.items():
                if row.get(src_field) is not None:
                    row[dashboard_key] = row[src_field]
            apply_edr_aliases(row)
    
    return trim_history_rows(convert_units_to_metric(all_rows), selected_metrics, query_fields)

@rig_router.get("/series")
def get_series(
    request: Request,
    range: str = "-1h",
    start: str = "",
    stop: str = "",
    metrics: str = Query("", max_length=4000),
    points: int = 600,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    native = _native_historian(request, "/rig/series")
    if native is not None:
        return native
    """Display-ready chart series: the server decides the resolution, the browser only draws.

    For every requested field it returns at most `points` samples, the unit, and where data is missing. When a window
    holds more samples than the chart can show, each bucket contributes its lowest and its highest sample (with the
    time each was measured) instead of an average, so a spike or a dropout is still visible at any zoom level. Every
    value is a recorded sample: nothing is averaged away, interpolated or filled in. Gaps are reported, never bridged.

    The scaling, aliasing and unit conversion are the existing history pipeline (convert_units_to_metric), not a
    second implementation.
    """
    from services.timescale import TimescaleWrapper
    influx = TimescaleWrapper()
    selected_metrics = parse_metric_filter(metrics)
    if not selected_metrics:
        return {"error": "metrics is required"}
    daq10_mappings, _units = get_daq10_dashboard_mappings(db)
    query_fields = expand_history_fields(selected_metrics, daq10_mappings)

    if start and stop:
        t0, t1 = influx._utc(start), influx._utc(stop)
    else:
        t1 = datetime.now(timezone.utc)
        t0 = influx._range_start(range)
    if t1 <= t0:
        return {"error": "start must be before stop"}
    span = (t1 - t0).total_seconds()
    want = _points_arg(points) or 600
    # an envelope contributes up to two samples per bucket (the lowest and the highest), so the bucket count is
    # half the point budget: the chart gets what it asked for, with the extremes intact.
    bucket = influx.bucket_for_buckets(span, max(1, want // 2))

    def _finish(rows):
        """The same post-processing the history endpoints use."""
        for row in rows:
            for src_field, dashboard_key in daq10_mappings.items():
                if row.get(src_field) is not None:
                    row[dashboard_key] = row[src_field]
            apply_edr_aliases(row)
        return convert_units_to_metric(rows)

    series = {}
    if not bucket:
        # short window: every recorded sample, unchanged
        raw = influx.query_custom_range(t0, t1, "modbus", fields=query_fields or None)
        rows = _finish(raw)
        for metric in selected_metrics:
            pts = []
            for row in rows:
                value = row.get(metric)
                stamp = row.get("time")
                if value is None or stamp is None:
                    continue
                try:
                    pts.append([int(datetime.fromisoformat(str(stamp).replace("Z", "+00:00")).timestamp() * 1000), float(value)])
                except (TypeError, ValueError):
                    continue
            series[metric] = {"points": pts, "samples": len(pts), "reduced": False}
    else:
        env = influx.envelope_rows(t0, t1, "modbus", query_fields or None, bucket)
        for metric in selected_metrics:
            marks = envelope_marks(env, metric)
            converted = _finish([{"time": datetime.fromtimestamp(t, timezone.utc).isoformat(), metric: v} for t, v in marks])
            pts = []
            for (t, _raw), row in zip(marks, converted):
                value = row.get(metric)
                if value is not None:
                    pts.append([int(t * 1000), float(value)])
            series[metric] = {"points": pts, "samples": len(pts), "reduced": True}

    # where the rig recorded nothing: reported, never drawn through
    present = {}
    for (bucket_epoch, field) in (env.keys() if bucket else []):
        present.setdefault(field, set()).add(bucket_epoch)
    step = bucket or 0
    for metric in selected_metrics:
        info = series.get(metric) or {}
        info["gaps"] = gap_ranges(present.get(metric, set()), t0.timestamp(), t1.timestamp(), step)
        unit = next((u for key, u in (_units or {}).items() if key == f"{metric}_UNIT"), None)
        info["unit"] = unit
        series[metric] = info

    return {"start": t0.timestamp(), "stop": t1.timestamp(), "bucket_s": bucket,
            "max_points": want, "server_time": datetime.now(timezone.utc).timestamp(),
            "series": series}


@rig_router.get("/sensors")
def get_sensors(_: User = Depends(get_current_user)):
    from services.timescale import TimescaleWrapper
    influx = TimescaleWrapper()
    return influx.query_sensors_latest("modbus")

app.include_router(rig_router)

@app.get("/health")
def health_check():
    return {
        "status": "ok", 
        "live_mode": LIVE_MODE
    }

@app.websocket("/ws/realtime")
async def realtime_websocket(websocket: WebSocket):
    await websocket_endpoint(websocket)

@app.get("/ws/stats")
async def websocket_stats():
    return ws_manager.get_stats()

if __name__ == "__main__":
    host = os.getenv("API_HOST", "0.0.0.0")
    port = int(os.getenv("API_PORT", 8000))
    reload = os.getenv("API_RELOAD", "true").lower() == "true" and not is_prod
    uvicorn.run("main:app", host=host, port=port, reload=reload)
