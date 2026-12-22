import json
import os
from datetime import datetime, timezone
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from auth.router import get_current_user, role_of
from database import get_db
from db_models import SystemPreference, User
from services.analytics import engine as analytics_engine
from services.central_trust import ca_status, save_ca
from services.etp_agent import DEFAULT_ETP_CONFIG, etp_agent
from services.sync_agent import DEFAULT_SYNC_CONFIG, SYNC_CONFIG_KEY, sync_agent
from services.witsml_export import active_well, log_1411, object_21, well_1411

router = APIRouter(tags=["edge-sync"])

ETP_CONFIG_KEY = "etp_config"


class SyncConfigPayload(BaseModel):
    enabled: bool = True
    centralUrl: str = ""
    deviceId: str = ""
    deviceToken: str | None = None
    batchSeconds: int | None = None
    flushIntervalMs: int | None = None
    maxBufferDays: int | None = None
    compression: bool = True
    centralCaPem: str | None = None


class EtpConfigPayload(BaseModel):
    enabled: bool = False
    url: str = ""
    deviceId: str = ""
    token: str | None = None
    streamSeconds: int | None = None
    mode: str | None = None
    authScheme: str | None = None
    backfillHours: int | None = None


def require_admin(current_user: User = Depends(get_current_user)):
    if role_of(current_user) != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return current_user


def _load_pref_json(db: Session, key: str, default: Dict[str, Any]) -> Dict[str, Any]:
    pref = db.query(SystemPreference).filter(SystemPreference.key == key).first()
    if not pref or not pref.value:
        return dict(default)
    try:
        parsed = json.loads(pref.value)
        if isinstance(parsed, dict):
            merged = dict(default)
            merged.update(parsed)
            return merged
    except json.JSONDecodeError:
        pass
    return dict(default)


def _save_pref_json(db: Session, key: str, value: Dict[str, Any]) -> Dict[str, Any]:
    pref = db.query(SystemPreference).filter(SystemPreference.key == key).first()
    payload = json.dumps(value)
    if pref:
        pref.value = payload
    else:
        pref = SystemPreference(key=key, value=payload)
        db.add(pref)
    db.commit()
    db.refresh(pref)
    return value


def _require_secure_url(url: str, secure_scheme: str, label: str) -> None:
    value = (url or "").strip().lower()
    if not value:
        return
    if value.startswith(f"{secure_scheme}://"):
        return
    if value.startswith(("http://localhost", "http://127.0.0.1", "ws://localhost", "ws://127.0.0.1")):
        return
    raise HTTPException(status_code=400, detail=f"{label} must use {secure_scheme.upper()} outside localhost")


def initialize_edge_agents(db: Session) -> None:
    if os.getenv("CENTRAL_SYNC") == "server":    # the Go server stores and uploads; two uploaders would send everything twice
        sync_agent.config["enabled"] = False
    else:
        sync_agent.update_config(_load_pref_json(db, SYNC_CONFIG_KEY, DEFAULT_SYNC_CONFIG))
    etp_agent.update_config(_load_pref_json(db, ETP_CONFIG_KEY, DEFAULT_ETP_CONFIG))


def _sync_status() -> Dict[str, Any]:
    return sync_agent.get_status()


def _etp_status(db: Session) -> Dict[str, Any]:
    config = _load_pref_json(db, ETP_CONFIG_KEY, DEFAULT_ETP_CONFIG)
    current = etp_agent.get_status()
    return {
        **current,
        "enabled": bool(config.get("enabled", current.get("enabled", False))),
        "url": (config.get("url") or current.get("url") or DEFAULT_ETP_CONFIG["url"]).strip(),
        "deviceId": config.get("deviceId") or current.get("deviceId") or DEFAULT_ETP_CONFIG["deviceId"],
        "tokenSet": bool(config.get("token")),
        "streamSeconds": int(config.get("streamSeconds") or current.get("streamSeconds") or DEFAULT_ETP_CONFIG["streamSeconds"]),
        "mode": config.get("mode") or current.get("mode") or "store",
        "authScheme": config.get("authScheme") or current.get("authScheme") or "basic",
        "backfillHours": int(config.get("backfillHours") if config.get("backfillHours") is not None else current.get("backfillHours", 24)),
    }


def _edge_health() -> Dict[str, Any]:
    from services.telemetry_contract import record_quality
    values = getattr(analytics_engine, "latest_data", None) or {}
    now = datetime.now(timezone.utc)
    quality = values.get("_quality", {})
    fresh = [key for key, item in quality.items()
             if item.get("quality") == "LIVE" and record_quality(values.get(key), item.get("timestamp"), now)["quality"] == "LIVE"]
    state = "LIVE" if quality and len(fresh) == len(quality) else "PARTIAL" if fresh else "STALE" if quality else "MISSING"
    sync_status = sync_agent.get_status()
    return {
        "score": None, "grade": state, "present": len(fresh), "expected": None,
        "components": [
            {"name": "Data freshness", "status": "good" if state == "LIVE" else "warning" if fresh else "stale",
             "score": None, "detail": f"{state}; per-tag timestamps, no synthetic quality score"},
            {"name": "Collector / PLC link", "status": "unknown",
             "score": None, "detail": "Connection state not independently verified; freshness is reported separately"},
            {"name": "Central sync", "status": "good" if sync_status.get("connected") else "warning",
             "score": None, "detail": "Connected" if sync_status.get("connected") else "Offline / buffering"}
        ],
        "missing": [key for key in quality if key not in fresh],
        "updatedAt": now.isoformat(),
    }


@router.get("/sync/status")
def get_sync_status(_: User = Depends(get_current_user)):
    return _sync_status()


@router.get("/sync/config")
def get_sync_config(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    config = _load_pref_json(db, SYNC_CONFIG_KEY, DEFAULT_SYNC_CONFIG)
    return {
        **{key: value for key, value in config.items() if key != "deviceToken"},
        "deviceTokenSet": bool(config.get("deviceToken")),
        **ca_status(),
    }


@router.put("/sync/config")
def update_sync_config(payload: SyncConfigPayload, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    current = _load_pref_json(db, SYNC_CONFIG_KEY, DEFAULT_SYNC_CONFIG)
    central_url = (payload.centralUrl or current["centralUrl"]).strip()
    _require_secure_url(central_url, "https", "Central URL")
    if payload.centralCaPem:
        try:
            save_ca(payload.centralCaPem)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    next_config = {
        **current,
        "enabled": payload.enabled,
        "centralUrl": central_url,
        "deviceId": (payload.deviceId or current["deviceId"]).strip(),
        "compression": payload.compression,
        "batchSeconds": max(1, int(payload.batchSeconds or current["batchSeconds"])),
        "flushIntervalMs": max(1000, int(payload.flushIntervalMs or current["flushIntervalMs"])),
        "maxBufferDays": max(1, int(payload.maxBufferDays or current["maxBufferDays"])),
    }
    if payload.deviceToken is not None and payload.deviceToken != "":
        next_config["deviceToken"] = payload.deviceToken
    _save_pref_json(db, SYNC_CONFIG_KEY, next_config)
    sync_agent.update_config(next_config)
    return {
        "success": True,
        "config": {
            **{key: value for key, value in next_config.items() if key != "deviceToken"},
            "deviceTokenSet": bool(next_config.get("deviceToken")),
            **ca_status(),
        },
    }


@router.post("/sync/flush")
def flush_sync(_: Session = Depends(get_db), __: User = Depends(require_admin)):
    sync_agent.flush(heartbeat_when_empty=True)
    return {"success": True, "status": _sync_status()}


@router.get("/health/edge")
def get_edge_health(_: User = Depends(get_current_user)):
    return _edge_health()


@router.get("/etp/status")
def get_etp_status(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    return _etp_status(db)


@router.put("/etp/config")
def update_etp_config(payload: EtpConfigPayload, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    current = _load_pref_json(db, ETP_CONFIG_KEY, DEFAULT_ETP_CONFIG)
    url = (payload.url or current["url"]).strip()
    _require_secure_url(url, "wss", "ETP URL")
    mode = payload.mode or current.get("mode", "store")
    auth_scheme = payload.authScheme or current.get("authScheme", "basic")
    if mode not in {"store", "producer"}:
        raise HTTPException(status_code=400, detail="ETP mode must be store or producer")
    if auth_scheme not in {"basic", "bearer"}:
        raise HTTPException(status_code=400, detail="Authorization must be basic or bearer")
    next_config = {
        **current,
        "enabled": payload.enabled,
        "url": url,
        "deviceId": (payload.deviceId or current["deviceId"]).strip(),
        "streamSeconds": max(1, int(payload.streamSeconds or current["streamSeconds"])),
        "mode": mode,
        "authScheme": auth_scheme,
        "backfillHours": max(0, min(720, int(payload.backfillHours if payload.backfillHours is not None else current.get("backfillHours", 24)))),
    }
    if payload.token is not None and payload.token != "":
        next_config["token"] = payload.token
    _save_pref_json(db, ETP_CONFIG_KEY, next_config)
    etp_agent.update_config(next_config)
    return {"success": True, "status": _etp_status(db)}


@router.get("/witsml/well")
def export_witsml_well(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    try:
        content = well_1411(active_well(db))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Response(content=content, media_type="application/xml", headers={"Content-Disposition": 'attachment; filename="witsml-well.xml"'})


@router.get("/witsml/log")
def export_witsml_log(minutes: int = Query(15, ge=1, le=60), db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    try:
        content = log_1411(active_well(db), minutes)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Response(content=content, media_type="application/xml", headers={"Content-Disposition": 'attachment; filename="witsml-log.xml"'})


@router.get("/witsml21/{kind}")
def export_witsml_21(kind: str, data: bool = False, db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    if kind not in {"well", "wellbore", "rigutilization", "log", "channelset"}:
        raise HTTPException(status_code=404, detail="Unknown WITSML 2.1 object")
    try:
        content = object_21(active_well(db), kind, include_data=data)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Response(content=content, media_type="application/xml", headers={"Content-Disposition": f'attachment; filename="witsml21-{kind}.xml"'})
