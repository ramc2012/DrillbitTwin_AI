"""The Rust history engine and the SQL it replaces must give the same answers.

The comparison needs a disposable TimescaleDB / PostgreSQL: set DRILLBIT_TEST_POSTGRES to its address and build the
library (native/README.md). It creates and drops its own table; no other data is read or changed.
"""
import json
import math
import os
import random
import sys
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine, text

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from services import native_history, timescale  # noqa: E402

T0 = datetime(2026, 12, 1, tzinfo=timezone.utc)


def test_without_the_library_the_sql_is_used(monkeypatch):
    monkeypatch.setattr(native_history, "_lib", None)
    monkeypatch.setattr(native_history, "_state", "not loaded")
    monkeypatch.setenv("DRILLBIT_NATIVE_HISTORY_PATH", "/nowhere/lib.so")
    assert native_history.run(None, "modbus", T0, T0, 10) is None
    assert native_history.status() == "sql (library not installed)"


def test_a_foreign_library_is_refused(monkeypatch, tmp_path):
    fake = tmp_path / "lib"
    fake.write_bytes(b"not a library")
    monkeypatch.setattr(native_history, "_lib", None)
    monkeypatch.setattr(native_history, "_state", "not loaded")
    monkeypatch.setenv("DRILLBIT_NATIVE_HISTORY_PATH", str(fake))
    assert native_history.run(None, "modbus", T0, T0, 10) is None
    assert native_history.status().startswith("sql (library refused")


@pytest.fixture(scope="module")
def recorded():
    url = os.getenv("DRILLBIT_TEST_POSTGRES")
    if not url:
        pytest.skip("needs DRILLBIT_TEST_POSTGRES (a disposable database)")
    if native_history.status() != "rust":
        pytest.skip("the Rust library is not built: " + native_history.status())
    engine = create_engine(url.replace("postgresql://", "postgresql+psycopg2://", 1))
    table = "native_test_" + uuid.uuid4().hex[:10]
    rng = random.Random(7)
    samples = []                                     # (time, device, field, number or None)
    with engine.begin() as c:
        c.execute(text("CREATE SCHEMA IF NOT EXISTS telemetry"))
        c.execute(text(f"CREATE TABLE telemetry.{table} (time timestamptz NOT NULL, tags jsonb NOT NULL, fields jsonb NOT NULL)"))
        for i in range(6000):
            if 2000 < i < 2400:
                continue                             # a recording gap must stay a gap
            for device, offset in (("DAQ-10", 0), ("Pack 1", 137)):   # never the same instant, so "last" is unambiguous
                t = T0 + timedelta(milliseconds=500 * i + offset)
                fields = {"STP_PRS": round(rng.uniform(-5, 4000), 4), "SLIPS_STAT": rng.choice([0, 1, None]), " AIR \"SP\"": i % 7,
                          "tiny": rng.uniform(-1e-9, 1e-9), "big": rng.randint(10**14, 10**17), "text": rng.choice(["4.5", "1e3", "bad", "-", "1.", ""]),
                          "flag": rng.choice([True, False]), "nested": {"a": [1, "}"]}, "gone": None, "m³": -0.0}
                if rng.random() < 0.1:
                    del fields["STP_PRS"]
                c.execute(text(f"INSERT INTO telemetry.{table} VALUES (:t, CAST(:g AS jsonb), CAST(:f AS jsonb))"),
                          {"t": t, "g": json.dumps({"device_name": device}), "f": json.dumps(fields)})
                samples += [(t.timestamp(), device, k, float(v)) for k, v in fields.items() if isinstance(v, (int, float)) and not isinstance(v, bool)]
    try:
        yield engine, table, samples
    finally:
        with engine.begin() as c:
            c.execute(text(f"DROP TABLE telemetry.{table}"))
        engine.dispose()


def both(monkeypatch, recorded, method, *args):
    engine, table, _ = recorded
    monkeypatch.setattr(timescale, "engine", engine)
    monkeypatch.setattr(timescale.TimescaleWrapper, "MEASUREMENTS", {table})
    store = object.__new__(timescale.TimescaleWrapper)
    start, stop = T0 + timedelta(seconds=7.3), T0 + timedelta(seconds=2990)
    call = lambda: getattr(store, method)(start, stop, table, *args)   # noqa: E731
    fast = call()
    with monkeypatch.context() as m:
        m.setattr(native_history, "run", lambda *a, **k: None)
        return fast, call()


CASES = [(None, None, 10), (None, "DAQ-10", 30), (["STP_PRS", "SLIPS_STAT", "text"], None, 120), ([" AIR \"SP\"", "m³"], "Pack 1", 3),
         (["not recorded"], None, 10), (None, "no such device", 10)]


@pytest.mark.parametrize("fields,device,bucket", CASES)
def test_averages_match_the_sql(monkeypatch, recorded, fields, device, bucket):
    fast, sql = both(monkeypatch, recorded, "_bucket_rows", fields, device, bucket)
    assert fast.keys() == sql.keys()
    for epoch, row in sql.items():
        assert fast[epoch].keys() == row.keys()
        for name, value in row.items():
            if isinstance(value, str):
                assert fast[epoch][name] == value
            else:                                    # an exact half may round either way in the second decimal
                assert math.isclose(fast[epoch][name], value, rel_tol=1e-12, abs_tol=0.0100001), (epoch, name)


@pytest.mark.parametrize("fields,device,bucket", CASES)
def test_envelopes_match_the_sql(monkeypatch, recorded, fields, device, bucket):
    fast, sql = both(monkeypatch, recorded, "envelope_rows", fields, bucket, device)
    at = {(t, name, v) for t, dev, name, v in recorded[2] if device in (None, dev)}
    assert fast.keys() == sql.keys()
    for key, row in sql.items():
        mine = fast[key]
        assert [mine[k] for k in ("vmin", "vmax", "vlast", "n")] == [row[k] for k in ("vmin", "vmax", "vlast", "n")], key
        if key[1] != "text":                         # equal extremes may be reported at either time, but only at a real one
            assert (mine["tmin"], key[1], mine["vmin"]) in at and (mine["tmax"], key[1], mine["vmax"]) in at


def test_a_library_error_falls_back_to_the_sql(monkeypatch, recorded):
    engine, table, _ = recorded
    monkeypatch.setattr(native_history._Sink, "flush", lambda self: (_ for _ in ()).throw(RuntimeError("history engine error -1")))
    assert native_history.run(engine, table, T0, T0 + timedelta(hours=1), 10) is None


def test_counted_averages_match_the_samples(recorded):
    engine, table, samples = recorded
    start, stop = T0 + timedelta(seconds=7.3), T0 + timedelta(seconds=2990)
    names = ["STP_PRS", "SLIPS_STAT", "not recorded"]
    rows = native_history.run(engine, table, start, stop, 30, names, discrete=["SLIPS_STAT"], mode="counted")
    want, total = {}, {}
    for t, _device, name, value in sorted(samples):
        if start.timestamp() <= t <= stop.timestamp() and name in names:
            want.setdefault((int(t // 30 * 30), name), []).append(value)
    for t in {(t, d) for t, d, _n, _v in samples if start.timestamp() <= t <= stop.timestamp()}:
        total[int(t[0] // 30 * 30)] = total.get(int(t[0] // 30 * 30), 0) + 1      # every sample holds SLIPS_STAT, a number or not
    assert {r[0]: r[3] for r in rows if r[1] == ""} == total
    got = {(r[0], r[1]): r[2:] for r in rows if r[1]}
    assert got.keys() == want.keys()
    for key, values in want.items():
        assert got[key][1] == len(values)
        assert math.isclose(got[key][0], values[-1] if key[1] == "SLIPS_STAT" else sum(values) / len(values), rel_tol=1e-9)
