"""Compares the Go server with the Python backend: the same requests to both, the answers side by side.

    python server/parity.py http://127.0.0.1:18100 http://127.0.0.1:18106 <group …>

Both must use the same database, which must be a development one: some groups create and delete rows. Fields that differ by
nature (ids, the time of the request) are masked; numbers must agree to 9 digits. Requests that Go still passes on to
Python are reported, so a "same" always means Go answered by itself.
"""
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

PY, GO = sys.argv[1], sys.argv[2]
MASK = set("id gto_id well_id created_at updated_at createdAt updatedAt startedAt completedAt receivedAt acknowledgedAt repliedAt server_time "
           "_server_time _sampled_at access_token to from local_from local_to age_s".split())
failures = passed = 0


def call(base, method, path, body=None, token=None, form=None, headers=None, raw=False):
    data, h = None, dict(headers or {})
    if form is not None:
        data = urllib.parse.urlencode(form).encode()
    elif body is not None:
        data = json.dumps(body).encode()
        h["Content-Type"] = "application/json"
    if token:
        h["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(base + path, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            status, text, server = r.status, r.read(), r.headers.get("server")
    except urllib.error.HTTPError as e:
        status, text, server = e.code, e.read(), e.headers.get("server")
    if raw:
        return status, text, server
    try:
        return status, json.loads(text) if text else None, server
    except ValueError:
        return status, text, server


def differences(a, b, at="", mask=MASK, near=1e-9):
    if at.rsplit(".", 1)[-1] in mask:
        return []
    if isinstance(a, dict) and isinstance(b, dict):
        out = [f"{at}.{k}: only Python = {json.dumps(a[k])[:80]}" for k in a.keys() - b.keys() - mask] + [f"{at}.{k}: only Go = {json.dumps(b[k])[:80]}" for k in b.keys() - a.keys() - mask]
        for k in a.keys() & b.keys():
            out += differences(a[k], b[k], f"{at}.{k}", mask, near)
        return out
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            return [f"{at}: {len(a)} items in Python, {len(b)} in Go"]
        return [d for i, (x, y) in enumerate(zip(a, b)) for d in differences(x, y, f"{at}[{i}]", mask, near)]
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool) and not isinstance(b, bool):
        # an average is rounded to 0.01, and PostgreSQL adds up in a varying order: two equal requests to Python differ as well
        return [] if math.isclose(a, b, rel_tol=1e-9, abs_tol=near) else [f"{at}: {a} / {b}"]
    return [] if a == b and type(a) == type(b) else [f"{at}: {json.dumps(a, default=str)[:90]} / {json.dumps(b, default=str)[:90]}"]


def compare(label, py, go, **how):
    global failures, passed
    found = [] if py[0] == go[0] else [f"status {py[0]} / {go[0]}"]
    if go[2] == "uvicorn":
        found.append("answered by Python, not ported")
    if py[0] == go[0] and py[0] != 422:              # the wording of a refused form is not compared
        found += differences(py[1], go[1], **how)
    if found:
        failures += 1
        print(f"DIFFERENT {label} ({len(found)})")
        for line in found[:how.get("show", 8)]:
            print("   ", line)
    else:
        passed += 1


def pair(*a, **kw):
    """The same request to both at the same time."""
    with ThreadPoolExecutor(2) as pool:
        return [f.result() for f in [pool.submit(call, base, *a, **kw) for base in (PY, GO)]]


def both(method, path, body=None, token=None, label=None, **kw):
    how = {k: kw.pop(k) for k in ("mask", "near") if k in kw}
    a, b = pair(method, path, body, token, **kw)
    compare(label or f"{method} {path} -> {a[0]}", a, b, **how)
    return a, b


def login(base, name, password):
    return call(base, "POST", "/auth/login", form={"username": name, "password": password})[1]["access_token"]


GROUPS = {}


def group(f):
    GROUPS[f.__name__] = f
    return f


class Tokens:
    admin = operator = viewer = None


T = Tokens()


def sign_in():
    T.admin = login(PY, "Drillbit_Twin", os.environ["ADMIN_PASSWORD"])
    for role in ("operator", "viewer"):
        name = f"parity_{role}"
        call(PY, "POST", "/auth/users", {"username": name, "email": f"{name}@test", "password": "parity-only", "role": role}, T.admin)
        setattr(T, role, login(PY, name, "parity-only"))


def as_each(steps):
    """Run a scenario once against each backend and compare step by step. `steps(call)` yields (label, answer)."""
    runs = [list(steps(lambda *a, base=base, **k: call(base, *a, **k))) for base in (PY, GO)]
    for (label, a), (_l, b) in zip(*runs):
        compare(label, a, b)
    if len(runs[0]) != len(runs[1]):
        print("DIFFERENT number of steps")


@group
def accounts():
    for token in (None, "nonsense", T.viewer, T.operator, T.admin):
        both("GET", "/auth/users", token=token)
    both("POST", "/auth/login", form={"username": "Drillbit_Twin", "password": "wrong"})
    both("POST", "/auth/login", form={"username": "nobody", "password": "x"})
    both("POST", "/auth/login", form={"username": "Drillbit_Twin"})
    both("POST", "/auth/login", form={"username": "Drillbit_Twin", "password": os.environ["ADMIN_PASSWORD"]})
    both("POST", "/auth/kiosk-login")
    both("POST", "/auth/verify-pin", {"pin": "1"}, T.viewer)
    both("POST", "/auth/verify-pin", {"pin": "1"}, T.operator)

    def steps(do):
        new = {"username": "p_tmp", "email": "p_tmp@test", "password": "pässword-1", "role": " Operator "}
        yield "create", do("POST", "/auth/users", new, T.admin)
        yield "again", do("POST", "/auth/users", new, T.admin)
        yield "same email", do("POST", "/auth/users", {**new, "username": "other"}, T.admin)
        yield "bad role", do("POST", "/auth/users", {**new, "username": "o", "email": "o", "role": "boss"}, T.admin)
        yield "missing", do("POST", "/auth/users", {"username": "o"}, T.admin)
        yield "as operator", do("POST", "/auth/users", new, T.operator)
        yield "sign in", do("POST", "/auth/login", form={"username": "p_tmp", "password": "pässword-1"})
        yield "list", do("GET", "/auth/users", None, T.admin)
        yield "delete", do("DELETE", "/auth/users/p_tmp", None, T.admin)
        yield "delete again", do("DELETE", "/auth/users/p_tmp", None, T.admin)
        yield "delete self", do("DELETE", "/auth/users/Drillbit_Twin", None, T.admin)
        yield "register", do("POST", "/auth/register", {**new, "username": "p_reg", "email": "p_reg"})
        yield "tidy", do("DELETE", "/auth/users/p_reg", None, T.admin)
    as_each(steps)
    # a password stored by one is accepted by the other
    for maker, checker in ((PY, GO), (GO, PY)):
        call(maker, "POST", "/auth/users", {"username": "p_x", "email": "p_x", "password": "crossover ✓"}, T.admin)
        status = call(checker, "POST", "/auth/login", form={"username": "p_x", "password": "crossover ✓"})[0]
        compare("password crossover", (200, None, None), (status, None, None))
        call(PY, "DELETE", "/auth/users/p_x", None, T.admin)


@group
def preferences():
    for key in ("rig_name", "edr-nothing", "sync_config", "rig_cameras", "etp_config"):
        both("GET", f"/preferences/{key}", token=T.viewer)
    both("GET", "/preferences/rig_name")

    def steps(do):
        for value in ({"a": [1, 2.5, None, "<b>&é"]}, "plain", 5, None, [], True):
            yield "save", do("POST", "/preferences/edr-parity", value, T.viewer)
            yield "read", do("GET", "/preferences/edr-parity", None, T.viewer)
        yield "refused", do("POST", "/preferences/sync_config", {}, T.admin)
    as_each(steps)
    call(PY, "POST", "/preferences/edr-parity", {"x": "<ü>"}, T.viewer)
    both("GET", "/preferences/edr-parity", token=T.viewer)


@group
def wells():
    for path in ("/wells", "/wells/", "/wells/active", "/wells/service-types", "/wells/archives", "/wells/archive/describe?bucket=b", "/wells/archive/data?bucket=b&metrics=a,b",
                 "/wells/999999/summary", "/wells/abc/summary", "/wells/999999/active-gto"):
        both("GET", path, token=T.viewer)
    both("GET", "/wells")
    well = {"name": " Parity 1 ", "rig": "R-1", "field": "Süd <1>", "plannedTdM": "3000", "operator": None, "serviceType": "Workover"}
    section = {"section_name": "A", "depth_from": 0, "depth_to": 500, "hole_size": 17.5, "bit_size": 17.5}
    formation = {"formation_name": "F", "formation_top_depth": 0, "formation_bottom_depth": 600, "mud_weight": 1.1}
    target = {"depth_from": 0, "depth_to": 400, "target_wob_min": 2, "expected_trouble_zone": "none"}
    plan = {"well": well, "gto": {"gto_number": " 7 ", "gto_version": "1"}, "sections": [section], "formations_pressure": [formation], "target_parameters": [target]}

    def steps(do):
        stamp = str(time.time())
        w = do("POST", "/wells", {**well, "uwi": "U" + stamp}, T.operator)
        yield "create", (w[0], {**w[1], "uwi": 0}, w[2])
        yield "twice", do("POST", "/wells", {**well, "uwi": "U" + stamp}, T.operator)
        yield "viewer", do("POST", "/wells", well, T.viewer)
        yield "no name", do("POST", "/wells", {}, T.operator)
        i = w[1]["id"]
        for path in ("summary", "active-gto", "gto-context?depth=5", "active-section?depth=5"):
            yield path, do("GET", f"/wells/{i}/{path}", None, T.viewer)
        yield "no depth", do("GET", f"/wells/{i}/gto-context", None, T.viewer)
        yield "change", (lambda a: (a[0], {**a[1], "uwi": 0}, a[2]))(do("PUT", f"/wells/{i}", {**well, "name": "Changed", "spudDate": "2026-01-02"}, T.operator))
        for change in ({"sections": []}, {"sections": [section, section]}, {"sections": [{**section, "depth_to": 9000}]}, {"sections": [{**section, "depth_to": 0}]},
                       {"sections": [{**section, "casing_shoe_depth": 900}]}, {"sections": [{"depth_from": 1}]}, {"formations_pressure": [{**formation, "formation_bottom_depth": 9999}]}):
            yield f"bad plan {list(change)[0]}", do("POST", f"/wells/{i}/gto", {**plan, **change}, T.operator)
        one = do("POST", f"/wells/{i}/gto", plan, T.operator)
        yield "plan", one
        two = do("POST", f"/wells/{i}/gto", {**plan, "gto": {"gto_number": "8", "gto_version": "2", "is_active": False}}, T.operator)
        yield "plan 2", two
        yield "activate", do("POST", f"/wells/{i}/gto/{two[1]['id']}/activate", None, T.operator)
        yield "activate none", do("POST", f"/wells/{i}/gto/0/activate", None, T.operator)
        for depth in (0, 450, 550, 2000):
            yield f"at {depth}", do("GET", f"/wells/{i}/gto-context?depth={depth}", None, T.viewer)
        yield "active plan", do("GET", f"/wells/{i}/active-gto", None, T.viewer)
        before = do("GET", "/wells/active", None, T.viewer)[1]
        if before:
            do("POST", f"/wells/{before['id']}/complete", None, T.operator)
        yield "start", (lambda a: (a[0], {**a[1], "uwi": 0}, a[2]))(do("POST", f"/wells/{i}/start", None, T.operator))
        yield "start other", do("POST", "/wells/0/start", None, T.operator)
        yield "active", (lambda a: (a[0], {**a[1], "uwi": 0}, a[2]))(do("GET", "/wells/active", None, T.viewer))
        yield "complete", (lambda a: (a[0], {**a[1], "uwi": 0}, a[2]))(do("POST", f"/wells/{i}/complete", None, T.operator))
        yield "report", (lambda a: (a[0], {**a[1], "well": 0}, a[2]))(do("GET", f"/wells/{i}/report", None, T.viewer))
        a = do("GET", f"/wells/{i}/export?format=csv", None, T.viewer, raw=True)
        yield "csv", (a[0], [line for line in a[1].decode().splitlines() if not re.match("UWI|Started|Completed", line)], a[2])
        if before:
            do("POST", f"/wells/{before['id']}/start", None, T.operator)
        made = do("POST", "/wells/create-with-gto", {**plan, "well": {**well, "uwi": "G" + stamp}}, T.operator)
        yield "together", (made[0], {**made[1], "well": {**made[1]["well"], "uwi": 0}}, made[2])
        yield "together, no rig", do("POST", "/wells/create-with-gto", {**plan, "well": {"name": "x"}}, T.operator)
    as_each(steps)
    first = call(PY, "GET", "/wells", None, T.viewer)[1][0]["id"]
    for path in ("", "?format=json"):
        a, b = (call(x, "GET", f"/wells/{first}/export{path}", None, T.viewer, raw=True) for x in (PY, GO))
        compare("well export" + path, (a[0], None, None), (b[0], None, b[2]))


def newest():
    from datetime import datetime
    return datetime.fromisoformat(os.environ["NEWEST"])      # the time of the newest recorded sample (UTC)


EVERY = "WOB,drilling.wob,ROP,BH,acs.block_position,STP_PRS,SLIPS_STAT,TONG_TRQ,activity,Depth,FLOW_IN"


def windows(hours, shifts=(0, 0.37)):
    from datetime import timedelta
    for shift in shifts:
        stop = newest() - timedelta(hours=shift)
        window = f"start={(stop - timedelta(hours=hours)).isoformat()}Z&stop={stop.isoformat()}Z"
        for extra in ("", f"&metrics={EVERY}", f"&metrics={EVERY}&points=300", f"&metrics={EVERY}&points=300&envelope=1"):
            both("GET", f"/rig/history-range?{window}{extra}", token=T.viewer, mask=set(), near=.0101, label=f"history {hours} h {shift} {extra[:60]}")
        both("GET", f"/rig/series?metrics={EVERY}&points=200&{window}", token=T.viewer)


SHARED = set("last_value active_power_kw reactive_power_kvar apparent_power_kva generator_frequency_hz generator_voltage_v voltage_ry_v voltage_yb_v voltage_br_v current_r_a current_y_a "
             "current_b_a generator_current_a power_factor generator_load_pct engine_rpm engine_coolant_temp_c engine_oil_temp_c engine_oil_pressure_kpa battery_voltage_v fuel_level_pct "
             "engine_hours energy_exported_kwh".split())


@group
def readings():
    for path in ("/rig/latest", "/rig/field-registry", "/rig/sensors"):
        # generators report the same names at the same instant; which one the shared name shows is not defined in either
        both("GET", path, token=T.viewer, mask=MASK | SHARED if "field" not in path else MASK)
        both("GET", path)
    for bad in ("/rig/history-range", "/rig/series"):
        both("GET", bad, token=T.viewer)
    for hours in (0.05, 0.2, 0.9):
        windows(hours)


@group
def history5():
    windows(5)


@group
def history23():
    windows(23, (0.37,))


@group
def exports():
    from datetime import timedelta
    stop = newest() - timedelta(hours=1)
    for hours, kind in ((0.03, "csv"), (3, "csv"), (3, "excel")):
        path = f"/export/{kind}?start_date={(stop - timedelta(hours=hours)).isoformat()}Z&end_date={stop.isoformat()}Z"
        for fields in ("", "&fields=WOB,Depth,none"):
            a, b = pair("GET", path + fields, None, T.viewer, raw=True)
            if kind == "csv" and a[0] == 200:
                compare(f"export {hours} h {fields}", *((s, table(t.decode()), v) for s, t, v in (a, b)), near=.0101)
            else:
                compare(f"export {kind} {fields}", (a[0], None, None), (b[0], None, b[2]))


def table(text):
    """Lines as {column: value}: the columns are in another order. Lines of one instant are sorted, they have no order."""
    head, *lines = [line.split(",") for line in text.splitlines()]
    return sorted(({k: number(v) for k, v in zip(head, line) if v != ""} for line in lines), key=lambda line: (line["Time"], sorted(line)))


def number(text):
    try:
        return float(text)
    except ValueError:
        return text


@group
def equipment():
    skip = MASK | {"last_run_at", "last_sample_at", "running", "seconds", "observed_s", "running_s", "durations_s", "energy_kwh", "utilization_pct", "loaded_share_pct"}
    both("GET", "/power-plant/status", token=T.viewer, mask=skip)
    for slot in ("gs1", "gs2", "gs4", "GS1", "gs9"):
        both("GET", f"/power-plant/history/{slot}?hours=48", token=T.viewer, mask=MASK | {"seconds"}, near=1e-3)
        both("GET", f"/power-plant/timeline/{slot}?hours=48", token=T.viewer, near=.2)
        both("GET", f"/power-plant/series/{slot}?range=-10m", token=T.viewer)
        both("GET", f"/power-plant/profile/{slot}?hours=30", token=T.viewer, near=.2)
    if "NEWEST" in os.environ:
        from datetime import datetime, timedelta
        end = datetime.fromisoformat(os.environ["NEWEST"])
        for hours in (0.1, 6, 20):
            both("GET", f"/power-plant/series/gs1?start={(end - timedelta(hours=hours)).isoformat()}Z&stop={end.isoformat()}Z", token=T.viewer, near=.0101)
    both("GET", "/power-plant/series/gs1?start=2026-01-02T00:00:00Z", token=T.viewer)
    for path in ("status", "totals", "totals?hours=0", "totals?hours=100", "series", "series?hours=30"):
        both("GET", f"/gas-skid/{path}", token=T.viewer, near=.0101)
    for path in ("MP1/live", "mp2/live", "MP3/live", "MP1/configuration", "MP2/history?range=-30h"):
        both("GET", f"/mud-pumps/{path}", token=T.viewer)

    def steps(do):
        yield "save", do("PUT", "/mud-pumps/MP2/configuration", {"limits": {"spm": 90}}, T.operator)
        yield "viewer", do("PUT", "/mud-pumps/MP2/configuration", {}, T.viewer)
        yield "read", do("GET", "/mud-pumps/MP2/configuration", None, T.viewer)
        yield "clear", do("PUT", "/mud-pumps/MP2/configuration", {}, T.operator)
    as_each(steps)


@group
def messages():
    def steps(do):
        first = do("POST", "/messages", {"message_type": "Safety", "priority": "odd", "subject": " s ", "body": " Größe "}, T.operator)
        yield "send", first
        yield "viewer", do("POST", "/messages/", {"body": "x"}, T.viewer)
        yield "empty", do("POST", "/messages/", {"body": ""}, T.operator)
        yield "long", do("POST", "/messages/", {"body": "x" * 2001}, T.operator)
        i = first[1]["id"]
        yield "ack", do("POST", f"/messages/{i}/ack", None, T.operator)
        yield "reply", do("POST", f"/messages/{i}/reply", {"reply_text": " ok "}, T.operator)
        yield "none", do("POST", "/messages/0/ack", None, T.operator)
        yield "central", do("POST", "/messages/incoming", {"message": "m", "title": "t", "sender_name": "hq"}, None)
        yield "central empty", do("POST", "/messages/receive", {"message": "  "}, None)
        yield "newest", do("GET", "/messages/?limit=2", None, T.viewer)
        yield "bad limit", do("GET", "/messages/?limit=0", None, T.viewer)
    as_each(steps)


def conf(name):
    text = open(os.environ[name], encoding="utf-8").read()
    return (200, [line.rstrip() for line in text.splitlines() if line.strip()], None)


@group
def devices():
    """PY_CONF and GO_CONF: where each writes the collector's configuration (TELEGRAF_CONF_PATH)."""
    both("GET", "/modbus-config/", token=T.viewer)
    both("GET", "/modbus-config/")
    both("GET", "/modbus-config/status", token=T.viewer)

    def steps(do):
        written = lambda: conf("PY_CONF" if do("GET", "/health")[2] == "uvicorn" and not go(do) else "GO_CONF")
        ids = []
        for kind in ("engine", "catpowerpack", "dgb", "mudpump", "bop", "twinstop", "other"):
            new = do("POST", "/modbus-config/", {"name": f'P {kind}', "device_type": kind, "ip_address": "192.0.2.99", "port": 1502}, T.admin)
            ids.append(new[1]["id"])
            yield f"add {kind}", (new[0], {**new[1], "registers": [{**r, "device_id": 0} for r in new[1]["registers"]]}, new[2])
        yield "file with all", written()
        yield "no slot left", do("POST", "/modbus-config/", {"name": "five", "device_type": "catpowerpack"}, T.admin)
        yield "no name", do("POST", "/modbus-config/", {}, T.admin)
        yield "operator", do("POST", "/modbus-config/", {"name": "x"}, T.operator)
        cat, engine = ids[1], ids[0]
        plain = lambda a: (a[0], {**a[1], "registers": len(a[1]["registers"])} if "registers" in a[1] else a[1], a[2])
        yield "slot taken", do("PUT", f"/modbus-config/{cat}", {"generator_slot": "gs1"}, T.admin)
        yield "slot wrong", do("PUT", f"/modbus-config/{cat}", {"generator_slot": "gs7"}, T.admin)
        yield "change", plain(do("PUT", f"/modbus-config/{cat}", {"name": "New name", "poll_interval": "2s", "timeout": "3s"}, T.admin))
        yield "other type", plain(do("PUT", f"/modbus-config/{cat}", {"device_type": "engine"}, T.admin))
        yield "toggle", plain(do("PUT", f"/modbus-config/{ids[3]}/toggle", None, T.admin))
        yield "serial", plain(do("PUT", f"/modbus-config/{ids[6]}", {"protocol": "rtu"}, T.admin))
        yield "toggle none", do("PUT", "/modbus-config/0/toggle", None, T.admin)
        bulk = do("PUT", f"/modbus-config/{engine}/registers/bulk", [{"field_name": "A b", "address": 5, "scale": 1e-7}, {"field_name": "B", "register_type": "input", "function_code": 4, "data_type": "INT16"},
                  {"field_name": "C", "register_type": "coil", "function_code": None, "address": 9}, {"field_name": "D", "data_type": "FLOAT64", "byte_order": "XX", "scale": 0}], T.admin)
        yield "registers", (bulk[0], [{**r, "device_id": 0} for r in bulk[1]], bulk[2])
        yield "bad registers", do("PUT", f"/modbus-config/{engine}/registers/bulk", [{"address": 5}], T.admin)
        yield "file after changes", written()
        for i in ids:
            yield "delete", do("DELETE", f"/modbus-config/{i}", None, T.admin)
        yield "delete again", do("DELETE", f"/modbus-config/{ids[0]}", None, T.admin)
        yield "file at the end", written()
    as_each(steps)


@group
def cameras():
    def steps(do):
        cam = {"name": "Parity", "kind": "snapshot", "url": "http://127.0.0.1:9/x.jpg", "username": "u", "password": "pw", "fps": "2"}
        before = do("GET", "/cameras", None, T.viewer)[1]["cameras"]
        saved = do("PUT", "/cameras", {"cameras": [*before, cam, {**cam, "name": "Live", "kind": "rtsp", "url": "rtsp://127.0.0.1/s", "enabled": False}]}, T.admin)
        yield "save", saved
        yield "list", do("GET", "/cameras", None, T.viewer)
        a, b = [c["id"] for c in saved[1]["cameras"][-2:]]
        for i in (a, b, "none"):
            t = do("GET", f"/cameras/{i}/ticket", None, T.viewer)
            yield "ticket", (t[0], {**t[1], "ticket": 0}, t[2])
        yield "no ticket", do("GET", f"/cameras/{a}/mjpeg", None)
        for bad in ({"url": "ftp://x"}, {"name": ""}, {"kind": "x"}, {"fps": 9}, {"fps": "x"}, {"url": "http://a:b@c/"}):
            yield f"bad {bad}", do("PUT", "/cameras", {"cameras": [{**cam, **bad}]}, T.admin)
        yield "operator", do("PUT", "/cameras", {"cameras": []}, T.operator)
        yield "restore", do("PUT", "/cameras", {"cameras": before}, T.admin)
    as_each(steps)


def go(do):
    return do("GET", "/modbus-config/", None, T.viewer)[2] != "uvicorn"


ANALYTICS_MASK = MASK - {"id", "created_at", "updated_at", "to", "from"} | {"computed_at", "served_at", "compute_ms", "request_ms", "db_error", "since"}


def real_records(do):
    """A real well with a full set of records, entered through the backend; returns what removes it again."""
    was = do("GET", "/analytics/source", None, T.admin)[1]["source"]["mode"]
    do("PUT", "/analytics/source", {"mode": "real", "confirm": True}, T.admin)
    source = do("GET", "/analytics/source", None, T.admin)[1]
    well, start, now, made = source["default_well"], source["wells"][0]["start"], time.time(), []

    def add(kind, ago, md, **payload):
        status, body, _ = do("POST", "/analytics/records", {"kind": kind, "well": well, "event_time": now - ago, "md": md, "payload": payload}, T.admin)
        if status != 200:
            sys.exit(f"record {kind}: {status} {body}")
        made.append(body["id"])
    add("equipment", 9 * 86400, 500, bit_run=1, bit_size_in=12.25, bit_type="PDC")
    add("equipment", 7200, 1500, bit_run=2, bit_size_in=8.5, bit_type="PDC", nozzles="3x16", mud_motor=True, components=[
        {"name": "PDC bit", "kind": "bit", "od_in": 8.5, "length_m": 0.3}, {"name": "Motor", "kind": "motor", "od_in": 6.75, "length_m": 8.5, "weight_kgpm": 140},
        {"name": "Collar", "kind": "dc", "od_in": 6.5, "id_in": 2.8125, "length_m": 54, "weight_kgpm": 137}, {"name": "HWDP", "kind": "hwdp", "od_in": 5, "id_in": 3, "length_m": 110, "weight_kgpm": 73}])
    add("casing", 8 * 86400, 1000, name="9 5/8 in", status="installed", od_in=9.625, id_in=8.681, top_md=0)
    add("mud_check", 3 * 3600, 1500, mud_weight_sg=1.3, pv_cp=16, yp_lb100ft2=22, fann_600=54, fann_300=38, fann_200=31, fann_100=22, fann_6=8, fann_3=6)
    for i, md in enumerate((0, 600, 1200, 1500)):
        add("survey", 7 * 86400 - i, md, inc=md / 60, azi=200 + md / 100, north_ref="Grid")
    add("rig_equipment", 9 * 86400, None, block_weight_t=18, pump_rating_psi=5000, top_drive_torque_knm=50, hook_rating_t=350, pumps=[{"liner_in": 6.5, "stroke_in": 12, "efficiency_pct": 95}] * 2)
    add("benchmark", 9 * 86400, None, metric="connection_s", value=420, hole="any", approval="approved", source="parity")
    add("event", 5400, 1400, category="NPT", reason="Pump", duration_s=3000)
    add("event", 1200, 1400, category="NOTE", text="note")
    return was, made, well, now, start


@group
def analytics():
    do = lambda *a: call(PY, *a)  # noqa: E731
    saved = do("GET", "/analytics/config", None, T.admin)
    was, made, well, now, _start = real_records(do)
    try:
        do("PUT", "/analytics/config", {"torque_unit": "kNm", "unit_verification": {"wob": "test", "rpm": "test"}, "spm_on": 12}, T.admin)
        iso = lambda t: urllib.parse.quote(time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(t)))  # noqa: E731
        period = lambda ago, long: f"start={iso(now - ago)}&stop={iso(now - ago + long)}"  # noqa: E731
        end = float(os.environ.get("NEWEST_T") or now)
        for path in ("/analytics/current", "/analytics/drilling"):
            both("GET", path)
            both("GET", f"{path}?range=-5y", token=T.viewer)
            both("GET", f"{path}?well=demo:1", token=T.viewer)
            both("GET", f"{path}?well=well:999999&range=-15m", token=T.viewer, mask=LIVE)
        for bad in ("start=x&stop=y", "start=2026-12-01&stop=2026-12-02", f"start={iso(now)}&stop={iso(now - 60)}", f"start={iso(now - 40 * 86400)}&stop={iso(now)}"):
            both("GET", f"/analytics/drilling?{bad}", token=T.viewer)
        for ago, long in ((3600, 3000), (3 * 3600, 7000), (8 * 3600, 6 * 3600), (26 * 3600, 24 * 3600), (60 * 3600, 48 * 3600), (20 * 86400, 86400)):
            both("GET", f"/analytics/drilling?{period(ago + now - end, long)}", token=T.viewer, mask=ANALYTICS_MASK, near=0.0101)
    finally:
        for i in made:
            do("POST", f"/analytics/records/{i}/void", {"reason": "comparison finished"}, T.admin)
        do("PUT", "/analytics/source", {"mode": was, "confirm": True}, T.admin)


LIVE = ANALYTICS_MASK | {"start", "stop", "server_time"}


@group
def commands():
    """Needs PLC_WRITES_ENABLED=1 and MANAGER_PIN=2468 in both, and PLC=port,port of two stand-in PLCs. Never a real one."""
    both("GET", "/modbus/write-status", token=T.viewer)
    pin = {"X-Safety-PIN": "2468"}
    ports = dict(zip((PY, GO), os.environ["PLC"].split(",")))

    def steps(do):
        port = int(ports[GO if go(do) else PY])
        made = do("POST", "/modbus-config/", {"name": "P plc", "device_type": "other", "ip_address": "127.0.0.1", "port": port, "slave_id": 7}, T.admin)[1]["id"]
        do("PUT", f"/modbus-config/{made}/registers/bulk", [{"field_name": "ok", "address": 5, "min_value": 0, "max_value": 100, "scale": 0.5, "offset": 1, "unit": "m"},
           {"field_name": "ok2", "address": 6, "min_value": 0, "max_value": 100}, {"field_name": "open", "address": 8}, {"field_name": "c", "address": 3, "register_type": "coil"},
           {"field_name": "bad", "address": 901, "min_value": 0, "max_value": 100}], T.admin)
        for path, body in (("write-register", {"address": 5, "value": 198}), ("write-register", {"address": 5, "value": 199}), ("write-register", {"address": 5, "value": 70000}),
                           ("write-register", {"address": 7, "value": 1}), ("write-register", {"address": 8, "value": 1}), ("write-registers-bulk", {"address": 5, "values": [10, 20]}),
                           ("write-registers-bulk", {"address": 5, "values": [10, 20, 30]}), ("write-registers-bulk", {"address": 5, "values": []}), ("write-float", {"address": 5, "value": 12.34}),
                           ("write-float", {"address": 5, "value": -9.5}), ("write-float", {"address": 5, "value": 1e39}), ("write-coil", {"address": 3, "value": True}),
                           ("write-coil", {"address": 3, "value": False}), ("write-coil", {"address": 5, "value": True})):
            yield f"{path} {body}", do("POST", f"/modbus/{path}", {"device_id": made, **body}, T.operator, headers=pin)
        body = {"device_id": made, "address": 5, "value": 1}
        yield "refused by the PLC", (do("POST", "/modbus/write-register", {"device_id": made, "address": 901, "value": 1}, T.operator, headers=pin)[0], None, None)
        yield "viewer", do("POST", "/modbus/write-register", body, T.viewer, headers=pin)
        yield "no PIN", do("POST", "/modbus/write-register", body, T.operator)
        yield "no sign-in", do("POST", "/modbus/write-register", body, None, headers=pin)
        yield "no device", do("POST", "/modbus/write-register", {**body, "device_id": 0}, T.operator, headers=pin)
        pack = [d for d in do("GET", "/modbus-config/", None, T.viewer)[1] if d["device_type"] == "catpowerpack"][0]["id"]
        yield "generator", do("POST", "/modbus/write-register", {**body, "device_id": pack}, T.admin, headers=pin)
        for on in (True, True, False):
            yield f"hooter {on}", do("POST", "/modbus/twinstop/hooter-sync", {"active": on}, T.operator)
        do("PUT", f"/modbus-config/{made}", {"port": 1}, T.admin)
        yield "PLC off", (do("POST", "/modbus/write-register", body, T.operator, headers=pin)[0], None, None)
        for _ in range(5):
            last = do("POST", "/modbus/write-register", body, T.operator, headers={"X-Safety-PIN": "0"})
        yield "wrong PIN", last
        yield "locked", do("POST", "/modbus/write-register", body, T.operator, headers=pin)
        do("DELETE", f"/modbus-config/{made}", None, T.admin)
    as_each(steps)


if __name__ == "__main__":
    sign_in()
    for name in sys.argv[3:] or GROUPS:
        GROUPS[name]()
    print(f"{passed} the same, {failures} different")
    sys.exit(bool(failures))
