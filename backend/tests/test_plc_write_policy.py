"""Nothing reaches the PLC unless every rule is met, and nothing on the server is readable without signing in."""
import os
import sys

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import main  # noqa: E402
from auth.router import normalize_role_text  # noqa: E402
from auth.utils import create_access_token, get_password_hash  # noqa: E402
from database import Base, get_db  # noqa: E402
from db_models import ModbusDevice, ModbusRegister, PlcWriteAudit, SystemPreference, User  # noqa: E402
from services import modbus_router, plc_write_policy  # noqa: E402

PIN = "4821"


@pytest.fixture()
def rig(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    tables = [User.__table__, ModbusDevice.__table__, ModbusRegister.__table__, PlcWriteAudit.__table__, SystemPreference.__table__]
    Base.metadata.create_all(engine, tables=tables)
    Session = sessionmaker(bind=engine)
    db = Session()
    for name, role in (("boss", "admin"), ("driller", "Operator"), ("guest", "viewer")):
        db.add(User(username=name, email=f"{name}@x", hashed_password=get_password_hash("pw"), role=role))
    db.add(ModbusDevice(id=1, name="DAQ-10", device_type="daq10", ip_address="192.0.2.1"))
    db.add(ModbusDevice(id=2, name="Engine 1", device_type="catpowerpack", ip_address="192.0.2.2"))
    db.add(ModbusRegister(device_id=1, field_name="Depth", address=1242, scale=0.3048, unit="m", min_value=0, max_value=6000))
    db.add(ModbusRegister(device_id=1, field_name="NoLimits", address=30, scale=1.0))
    db.add(ModbusRegister(device_id=2, field_name="RPM", address=10, scale=1.0, min_value=0, max_value=10))
    db.add(SystemPreference(key="sync_config", value='{"deviceToken": "secret-token"}'))
    db.commit()

    sent = []

    def fake(kind):
        async def write(*args, **kwargs):
            sent.append((kind, args, kwargs))
            return {"success": True}
        return write
    for kind in ("write_coil", "write_register", "write_registers", "write_float", "write_register_bit"):
        monkeypatch.setattr(modbus_router.modbus_writer, kind, fake(kind), raising=False)

    def override():
        session = Session()
        try:
            yield session
        finally:
            session.close()
    main.app.dependency_overrides[get_db] = override
    plc_write_policy._failures.clear()
    monkeypatch.setenv("PLC_WRITES_ENABLED", "1")
    monkeypatch.setenv("MANAGER_PIN", PIN)
    monkeypatch.delenv("TWINSTOP_HOOTER_HOST", raising=False)
    monkeypatch.delenv("KIOSK_USERNAME", raising=False)
    client = TestClient(main.app)          # no "with": the background agents must not start

    class Rig:
        pass
    rig = Rig()
    rig.sent, rig.db, rig.client = sent, db, client
    rig.as_ = lambda user, **h: {"Authorization": "Bearer " + create_access_token({"sub": user}), **h}
    rig.depth = lambda user="driller", value=100.0, pin=PIN, address=1242, device=1: client.post(
        "/modbus/write-float", json={"device_id": device, "address": address, "value": value},
        headers=rig.as_(user, **({"X-Safety-PIN": pin} if pin else {})))
    yield rig
    main.app.dependency_overrides.clear()
    db.close()


def test_a_fully_authorised_write_is_sent_and_audited(rig):
    assert rig.depth().status_code == 200
    assert len(rig.sent) == 1
    row = rig.db.query(PlcWriteAudit).one()
    assert (row.username, row.field_name, row.outcome) == ("driller", "Depth", "sent")


@pytest.mark.parametrize("value", ["", "0", "true", "yes"])
def test_switched_off_unless_explicitly_on(rig, monkeypatch, value):
    monkeypatch.setenv("PLC_WRITES_ENABLED", value)
    assert rig.depth().status_code == 403
    assert rig.sent == []


def test_off_is_the_default(rig, monkeypatch):
    monkeypatch.delenv("PLC_WRITES_ENABLED")
    assert rig.depth().status_code == 403
    assert rig.client.get("/modbus/write-status", headers=rig.as_("guest")).json()["enabled"] is False
    assert rig.sent == []


def test_no_manager_pin_means_no_writes(rig, monkeypatch):
    monkeypatch.setenv("MANAGER_PIN", "")
    assert rig.depth(pin="").status_code == 403
    assert rig.sent == []


@pytest.mark.parametrize("pin", [None, "", "0000", "482", "48211"])
def test_wrong_or_missing_pin_is_refused_without_signing_the_user_out(rig, pin):
    assert rig.depth(pin=pin).status_code == 403          # 401 would make the browser drop the session
    assert rig.sent == []


def test_pin_guessing_locks_out_even_the_right_pin(rig):
    for _ in range(plc_write_policy.MAX_PIN_FAILURES):
        rig.depth(pin="0000")
    assert rig.depth(pin=PIN).status_code == 429
    assert rig.client.post("/auth/verify-pin", json={"pin": PIN}, headers=rig.as_("driller")).status_code == 429
    assert rig.sent == []


def test_formerly_exempt_registers_need_the_pin_too(rig):
    rig.db.add(ModbusRegister(device_id=1, field_name="Crown", address=2308, scale=1.0, min_value=0, max_value=40))
    rig.db.commit()
    assert rig.depth(address=2308, value=30, pin=None).status_code == 403
    assert rig.sent == []


@pytest.mark.parametrize("address,value,why", [
    (999, 1.0, "not in this device's register map"),
    (30, 1.0, "no approved minimum and maximum"),
    (1242, 100000.0, "outside the approved range"),
    (1242, -5.0, "outside the approved range"),
])
def test_unknown_unlimited_or_out_of_range_is_refused(rig, address, value, why):
    reply = rig.depth(address=address, value=value)
    assert reply.status_code == 400 and why in reply.json()["detail"]
    assert rig.sent == []


def test_every_register_of_a_bulk_write_is_checked(rig):
    reply = rig.client.post("/modbus/write-registers-bulk", json={"device_id": 1, "address": 1242, "values": [1, 1]},
                            headers=rig.as_("driller", **{"X-Safety-PIN": PIN}))
    assert reply.status_code == 400 and "1243" in reply.json()["detail"]
    assert rig.sent == []


def test_monitored_plant_is_never_written_even_by_an_administrator(rig):
    assert rig.depth(user="boss", device=2, address=10, value=5).status_code == 403
    assert rig.sent == []


def test_viewers_cannot_write(rig):
    assert rig.depth(user="guest").status_code == 403
    assert rig.sent == []


def test_nothing_is_sent_when_the_audit_cannot_be_stored(rig):
    PlcWriteAudit.__table__.drop(rig.db.get_bind())
    assert rig.depth().status_code == 503
    assert rig.sent == []


def test_hooter_needs_sign_in_switch_and_address(rig, monkeypatch):
    path = "/modbus/twinstop/hooter-sync"
    assert rig.client.post(path, json={"active": True}).status_code == 401
    assert rig.client.post(path, json={"active": True}, headers=rig.as_("driller")).status_code == 409
    monkeypatch.setenv("TWINSTOP_HOOTER_HOST", "192.0.2.9")
    assert rig.client.post(path, json={"active": True}, headers=rig.as_("driller")).json()["status"] == "ok"
    assert rig.sent[0][2]["ip"] == "192.0.2.9"
    monkeypatch.setenv("PLC_WRITES_ENABLED", "0")
    assert rig.client.post(path, json={"active": True}, headers=rig.as_("driller")).status_code == 403


# ── Nothing is readable without signing in ──────────────────────────────────

PUBLIC = {("get", "/"), ("get", "/health"), ("post", "/auth/login"), ("post", "/auth/register"), ("post", "/auth/kiosk-login"),
          # These four check a device token, the camera stream a one-time ticket.
          ("post", "/messages/incoming"), ("post", "/messages/receive"), ("post", "/central-messages"),
          ("post", "/central-messages/incoming"), ("get", "/cameras/{cid}/mjpeg")}


def test_every_other_route_requires_sign_in():
    main.app.openapi_schema = None
    open_routes = {(method, path) for path, methods in main.app.openapi()["paths"].items()
                   for method, spec in methods.items() if not spec.get("security")}
    assert open_routes - PUBLIC == set()


def test_preferences_cannot_reach_server_settings(rig):
    assert rig.client.get("/preferences/rig_name").status_code == 401
    for key in ("sync_config", "etp_config", "rig_cameras", "analytics_data_mode", "power_plant_state_config", "something_new"):
        assert rig.client.get(f"/preferences/{key}", headers=rig.as_("boss")).status_code == 403
        assert rig.client.post(f"/preferences/{key}", json={}, headers=rig.as_("boss")).status_code == 403
    for key in ("rig_name", "edr-main", "edr-genset-gs1", "camera_dashboard", "drilling_overview", "drillingTwinLayout_admin_v11"):
        assert rig.client.get(f"/preferences/{key}", headers=rig.as_("guest")).status_code == 200, key


def test_sync_token_is_never_returned(rig):
    reply = rig.client.get("/sync/config", headers=rig.as_("boss"))
    assert reply.status_code == 200 and "secret-token" not in reply.text and reply.json()["deviceTokenSet"] is True


def test_automatic_sign_in_is_off_local_only_and_never_admin(rig, monkeypatch):
    local, remote = {"X-Real-IP": "127.0.0.1"}, {"X-Real-IP": "10.1.0.50"}
    assert rig.client.post("/auth/kiosk-login", headers=local).status_code == 403
    monkeypatch.setenv("KIOSK_USERNAME", "driller")
    assert rig.client.post("/auth/kiosk-login", headers=remote).status_code == 403
    assert rig.client.post("/auth/kiosk-login", headers=local).json()["role"] == "operator"
    monkeypatch.setenv("KIOSK_USERNAME", "boss")
    assert rig.client.post("/auth/kiosk-login", headers=local).status_code == 403


def test_disabled_accounts_are_locked_out(rig):
    rig.db.query(User).filter(User.username == "driller").update({"is_active": False})
    rig.db.commit()
    assert rig.client.get("/modbus/write-status", headers=rig.as_("driller")).status_code == 401
    assert rig.client.post("/auth/login", data={"username": "driller", "password": "pw"}).status_code == 401


@pytest.mark.parametrize("raw", ["admin", "Admin", " ADMIN ", "UserRole.ADMIN"])
def test_roles_have_one_spelling(raw):
    assert normalize_role_text(raw) == "admin"


def test_no_password_or_test_file_encoding_regression():
    root = os.path.join(os.path.dirname(__file__), "..", "..")
    for path in ("backend/seed_users.py", "frontend/src/App.tsx", "verify_windows.py"):
        with open(os.path.join(root, path), encoding="utf-8") as handle:
            text = handle.read()
        assert "operator123" not in text and "Ongc@" not in text, path
    for folder, _dirs, files in os.walk(os.path.dirname(__file__)):
        for name in files:
            if name.endswith(".py"):
                with open(os.path.join(folder, name), "rb") as handle:
                    assert b"\0" not in handle.read(), name
