"""Narrow historian samples for chart and analytics reads.

The collector stores each poll as one JSON object. Chart and analytics queries were
expanding that JSON on every request, once per field. This store keeps the same
samples as one row per field, filled by a trigger on the JSON tables, so a time
window can be read by field without unpacking every payload again.

The JSON tables stay the source of truth. Until the one-time backfill finishes,
readers return None and the existing JSON queries run unchanged. Values are the
recorded samples: nothing is averaged into the store, interpolated, or invented.
"""
from __future__ import annotations

import threading
from datetime import datetime, timezone

from sqlalchemy import text

from database import TELEMETRY_MEASUREMENTS, engine

NUMERIC_RE = r"^-?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$"

_ready = False
_started = False
_lock = threading.Lock()


def samples_ready() -> bool:
    return _ready and engine.dialect.name == "postgresql"


def ensure_sample_store() -> None:
    """Create the sample table and trigger, then backfill in the background."""
    global _started
    if engine.dialect.name != "postgresql":
        return
    with _lock:
        if _started:
            return
        _started = True
    with engine.begin() as connection:
        connection.execute(text("CREATE SCHEMA IF NOT EXISTS telemetry"))
        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS telemetry.sample (
                id BIGSERIAL PRIMARY KEY,
                measurement TEXT NOT NULL,
                time TIMESTAMPTZ NOT NULL,
                device_name TEXT,
                field TEXT NOT NULL,
                raw TEXT NOT NULL,
                value DOUBLE PRECISION
            )
        """))
        connection.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_sample_field_time "
            "ON telemetry.sample (measurement, field, time)"
        ))
        connection.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_sample_time "
            "ON telemetry.sample (measurement, time)"
        ))
        connection.execute(text("""
            CREATE TABLE IF NOT EXISTS telemetry.sample_state (
                measurement TEXT PRIMARY KEY,
                ready BOOLEAN NOT NULL DEFAULT FALSE
            )
        """))
        connection.execute(text("""
            CREATE OR REPLACE FUNCTION telemetry.expand_sample() RETURNS trigger AS $$
            BEGIN
                IF TG_OP = 'DELETE' THEN
                    DELETE FROM telemetry.sample
                     WHERE measurement = TG_TABLE_NAME
                       AND time = OLD.time
                       AND device_name IS NOT DISTINCT FROM OLD.tags->>'device_name';
                    RETURN OLD;
                END IF;
                INSERT INTO telemetry.sample (measurement, time, device_name, field, raw, value)
                SELECT TG_TABLE_NAME, NEW.time, NEW.tags->>'device_name', item.key, item.value,
                       CASE WHEN item.value ~ '^-?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$'
                            THEN item.value::double precision END
                  FROM jsonb_each_text(COALESCE(NEW.fields, '{}'::jsonb)) AS item;
                RETURN NEW;
            END;
            $$ LANGUAGE plpgsql
        """))
        for measurement in TELEMETRY_MEASUREMENTS:
            connection.execute(text(f"DROP TRIGGER IF EXISTS trg_{measurement}_sample ON telemetry.{measurement}"))
            connection.execute(text(
                f"CREATE TRIGGER trg_{measurement}_sample "
                f"AFTER INSERT OR DELETE ON telemetry.{measurement} "
                f"FOR EACH ROW EXECUTE PROCEDURE telemetry.expand_sample()"
            ))
            connection.execute(text(
                "INSERT INTO telemetry.sample_state (measurement, ready) VALUES (:m, FALSE) "
                "ON CONFLICT (measurement) DO NOTHING"
            ), {"m": measurement})
        already = connection.execute(text(
            "SELECT COALESCE(bool_and(ready), FALSE) FROM telemetry.sample_state"
        )).scalar()
    if already:
        global _ready
        _ready = True
        return
    threading.Thread(target=_backfill, daemon=True, name="sample-backfill").start()


def _backfill() -> None:
    global _ready
    try:
        cutoff = datetime.now(timezone.utc)
        with engine.begin() as connection:
            connection.execute(text("UPDATE telemetry.sample_state SET ready = FALSE"))
            connection.execute(text("DELETE FROM telemetry.sample WHERE time < :cutoff"), {"cutoff": cutoff})
            for measurement in TELEMETRY_MEASUREMENTS:
                connection.execute(text(f"""
                    INSERT INTO telemetry.sample (measurement, time, device_name, field, raw, value)
                    SELECT :measurement, m.time, m.tags->>'device_name', item.key, item.value,
                           CASE WHEN item.value ~ :numre THEN item.value::double precision END
                      FROM telemetry.{measurement} AS m
                      CROSS JOIN LATERAL jsonb_each_text(COALESCE(m.fields, '{{}}'::jsonb)) AS item
                     WHERE m.time < :cutoff
                """), {"measurement": measurement, "numre": NUMERIC_RE, "cutoff": cutoff})
                # Rows that already existed at or after the cutoff were written before the trigger.
                connection.execute(text(f"""
                    INSERT INTO telemetry.sample (measurement, time, device_name, field, raw, value)
                    SELECT :measurement, m.time, m.tags->>'device_name', item.key, item.value,
                           CASE WHEN item.value ~ :numre THEN item.value::double precision END
                      FROM telemetry.{measurement} AS m
                      CROSS JOIN LATERAL jsonb_each_text(COALESCE(m.fields, '{{}}'::jsonb)) AS item
                     WHERE m.time >= :cutoff
                       AND NOT EXISTS (
                            SELECT 1 FROM telemetry.sample s
                             WHERE s.measurement = :measurement
                               AND s.time = m.time
                               AND s.device_name IS NOT DISTINCT FROM m.tags->>'device_name'
                               AND s.field = item.key
                       )
                """), {"measurement": measurement, "numre": NUMERIC_RE, "cutoff": cutoff})
            connection.execute(text("UPDATE telemetry.sample_state SET ready = TRUE"))
        _ready = True
        print("Historian sample store ready.", flush=True)
    except Exception as exc:
        _ready = False
        print(f"Historian sample store backfill failed: {exc}", flush=True)


def _filters(measurement, start, stop, fields, device_name):
    params = {"measurement": measurement, "start": start, "stop": stop}
    clauses = ["measurement = :measurement", "time >= :start", "time <= :stop"]
    if device_name is not None:
        clauses.append("device_name = :device_name")
        params["device_name"] = str(device_name)
    if fields:
        clauses.append("field = ANY(:fields)")
        params["fields"] = list(fields)
    return " AND ".join(clauses), params


def bucket_rows(start, stop, measurement, fields, device_name, bucket, last_fields):
    """Same shape as TimescaleWrapper._bucket_rows: {bucket epoch: row}."""
    if not samples_ready():
        return None
    where, params = _filters(measurement, start, stop, fields, device_name)
    params["bucket"] = f"{int(bucket)} seconds"
    params["last_fields"] = list(last_fields)
    statement = text(
        "SELECT date_bin(CAST(:bucket AS interval), time, TIMESTAMPTZ '1970-01-01') AS bucket, field, "
        "CASE WHEN field = ANY(:last_fields) THEN "
        "(array_agg(value ORDER BY time DESC) FILTER (WHERE value IS NOT NULL))[1] "
        "ELSE AVG(value) END AS value "
        f"FROM telemetry.sample WHERE {where} "
        "GROUP BY bucket, field ORDER BY bucket"
    )
    with engine.connect() as connection:
        records = connection.execute(statement, params).mappings().all()
    merged = {}
    for record in records:
        if record["value"] is None:
            continue
        stamp = record["bucket"]
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        epoch = int(stamp.timestamp())
        row = merged.get(epoch)
        if row is None:
            row = merged[epoch] = {"time": stamp.astimezone(timezone.utc).isoformat(), "_sample_interval_ms": bucket * 1000}
        row[record["field"]] = round(float(record["value"]), 2)
    return merged


def envelope_rows(start, stop, measurement, fields, bucket, device_name=None):
    """Same shape as TimescaleWrapper.envelope_rows."""
    if not samples_ready():
        return None
    where, params = _filters(measurement, start, stop, fields, device_name)
    params["bucket"] = f"{int(bucket)} seconds"
    statement = text(
        "SELECT date_bin(CAST(:bucket AS interval), time, TIMESTAMPTZ '1970-01-01') AS bucket, field, "
        "(array_agg(value ORDER BY value ASC))[1] AS vmin, "
        "(array_agg(time ORDER BY value ASC))[1] AS tmin, "
        "(array_agg(value ORDER BY value DESC))[1] AS vmax, "
        "(array_agg(time ORDER BY value DESC))[1] AS tmax, "
        "(array_agg(value ORDER BY time DESC))[1] AS vlast, "
        "count(value) AS n "
        f"FROM telemetry.sample WHERE {where} AND value IS NOT NULL "
        "GROUP BY bucket, field ORDER BY bucket"
    )
    with engine.connect() as connection:
        records = connection.execute(statement, params).mappings().all()
    out = {}
    for record in records:
        stamp = record["bucket"]
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        key = (int(stamp.timestamp()), record["field"])
        tmin = record["tmin"]
        tmax = record["tmax"]
        if tmin.tzinfo is None:
            tmin = tmin.replace(tzinfo=timezone.utc)
        if tmax.tzinfo is None:
            tmax = tmax.replace(tzinfo=timezone.utc)
        out[key] = {
            "vmin": record["vmin"], "tmin": tmin.timestamp(),
            "vmax": record["vmax"], "tmax": tmax.timestamp(),
            "vlast": record["vlast"], "n": int(record["n"] or 0),
        }
    return out


def analytics_records(start, stop, fields, discrete_fields, bucket):
    """Rows shaped like the analytics historian query: bucket time, source count, per-field value and count."""
    # Short windows stay on the JSON query: they already return one row per poll, and
    # expanding those few rows is cheaper than regrouping every field sample in Python.
    if not samples_ready() or not fields or not bucket:
        return None
    params = {"start": start, "stop": stop, "keys": list(fields)}
    with engine.connect() as connection:
        if bucket:
            params["bucket"] = f"{int(bucket)} seconds"
            counts = connection.execute(text(
                "SELECT date_bin(CAST(:bucket AS interval), time, TIMESTAMPTZ '1970-01-01') AS b, count(*) AS n "
                "FROM telemetry.modbus WHERE time >= :start AND time <= :stop AND fields ?| CAST(:keys AS text[]) "
                "GROUP BY b"
            ), params).mappings().all()
            aggregates = connection.execute(text(
                "SELECT date_bin(CAST(:bucket AS interval), time, TIMESTAMPTZ '1970-01-01') AS b, field, "
                "CASE WHEN field = ANY(:discrete) THEN "
                "(array_agg(value ORDER BY time DESC) FILTER (WHERE value IS NOT NULL))[1] "
                "ELSE AVG(value) END AS value, "
                "count(value) AS n "
                "FROM telemetry.sample WHERE measurement = 'modbus' AND time >= :start AND time <= :stop "
                "AND field = ANY(:keys) GROUP BY b, field"
            ), dict(params, discrete=list(discrete_fields))).mappings().all()
    by_time = {}
    for record in counts:
        by_time[record["b"]] = {"b": record["b"], "n": int(record["n"]), "values": {}}
    index = {name: i for i, name in enumerate(fields)}
    for record in aggregates:
        slot = by_time.get(record["b"])
        if slot is None or record["field"] not in index:
            continue
        slot["values"][record["field"]] = (record["value"], int(record["n"] or 0))
    records = []
    for stamp in sorted(by_time):
        slot = by_time[stamp]
        row = {"b": slot["b"], "n": slot["n"]}
        for i, name in enumerate(fields):
            value, count = slot["values"].get(name, (None, 0))
            row[f"c{i}"] = None if value is None else float(value)
            if bucket:
                row[f"n{i}"] = count
        records.append(row)
    return records


def field_records(start, stop, fields, bucket, future):
    """Rows shaped like read_fields: bucket, source count, future count, avg/count/min/max per field."""
    if not samples_ready() or not fields:
        return None
    params = {"start": start, "stop": stop, "keys": list(fields), "bucket": f"{int(bucket)} seconds", "future": future}
    with engine.connect() as connection:
        counts = connection.execute(text(
            "SELECT date_bin(CAST(:bucket AS interval), time, TIMESTAMPTZ '1970-01-01') AS b, "
            "count(*) AS n, count(*) FILTER (WHERE time > :future) AS fut "
            "FROM telemetry.modbus WHERE time >= :start AND time <= :stop AND fields ?| CAST(:keys AS text[]) "
            "GROUP BY b"
        ), params).mappings().all()
        aggregates = connection.execute(text(
            "SELECT date_bin(CAST(:bucket AS interval), time, TIMESTAMPTZ '1970-01-01') AS b, field, "
            "AVG(value) AS avg, count(value) AS n, min(value) AS low, max(value) AS high "
            "FROM telemetry.sample WHERE measurement = 'modbus' AND time >= :start AND time <= :stop "
            "AND field = ANY(:keys) AND value IS NOT NULL GROUP BY b, field"
        ), params).mappings().all()
    by_time = {record["b"]: {"b": record["b"], "n": int(record["n"]), "fut": int(record["fut"] or 0), "values": {}} for record in counts}
    for record in aggregates:
        slot = by_time.get(record["b"])
        if slot is not None:
            slot["values"][record["field"]] = record
    rows = []
    index = {name: i for i, name in enumerate(fields)}
    for stamp in sorted(by_time):
        slot = by_time[stamp]
        row = {"b": slot["b"], "n": slot["n"], "fut": slot["fut"]}
        for name, i in index.items():
            found = slot["values"].get(name)
            row[f"a{i}"] = None if not found else found["avg"]
            row[f"n{i}"] = 0 if not found else int(found["n"] or 0)
            row[f"l{i}"] = None if not found else found["low"]
            row[f"h{i}"] = None if not found else found["high"]
        rows.append(row)
    return rows
