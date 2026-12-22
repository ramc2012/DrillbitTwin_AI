import json
import math
import re
from datetime import datetime, timedelta, timezone

import pandas as pd
from sqlalchemy import text

from database import engine, ensure_timescale_schema
from services import native_history
from services.telemetry_contract import DISCRETE_FIELDS, finite, record_quality


import threading
import time as _time
_LATEST_STATE = {}
_LATEST_LOCK = threading.Lock()

# History cache for rolling ("last N hours") trend requests. Buckets that are complete never change, so only the newest
# minutes and the partial first bucket are re-read from the database; the result is the same as a full query.
# Safety: the newest HIST_MARGIN_S are always re-read, every series is fully re-read every HIST_FULL_EVERY_S, and any
# delete or back-dated write clears the cache. Read-only; nothing is invented or interpolated.
_HIST_CACHE = {}
_HIST_LOCK = threading.Lock()
HIST_MARGIN_S = 120
HIST_FULL_EVERY_S = 300
HIST_MAX_KEYS = 12
HIST_LIVE_SLACK_S = 5
RAW_SAMPLE_S = 0.5          # collector interval: how many unaveraged samples a window holds
_HIST_SPAN = {3: 900, 10: 3600, 30: 21600, 120: 86400, 600: 259200, 1800: 604800, 7200: 2592000}


def clear_history_cache(measurement=None):
    with _HIST_LOCK:
        for key in [k for k in _HIST_CACHE if measurement is None or k[0] == measurement]:
            _HIST_CACHE.pop(key, None)


class TimescaleWrapper:
    """TimescaleDB-backed telemetry store with the application's existing API shape."""

    STALE_AFTER_SECONDS = 10
    MEASUREMENTS = {"realtime_drilling", "modbus", "witsml"}

    def __init__(self):
        self.extension_ready = ensure_timescale_schema()

    @staticmethod
    def _measurement(value):
        return value if value in TimescaleWrapper.MEASUREMENTS else "realtime_drilling"

    @staticmethod
    def _utc(value):
        parsed = value if isinstance(value, datetime) else datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            raise ValueError("Telemetry timestamps must include a timezone")
        return parsed.astimezone(timezone.utc)

    @staticmethod
    def _range_start(range_str):
        match = re.fullmatch(r"-?([0-9]+)([smhdwy])", str(range_str))
        if not match:
            match = re.fullmatch(r"([0-9]+)([smhdwy])", "5m")
        value, unit = int(match.group(1)), match.group(2)
        seconds = value * {"s": 1, "m": 60, "h": 3600, "d": 86400, "w": 604800, "y": 31536000}[unit]
        return datetime.now(timezone.utc) - timedelta(seconds=seconds)

    # Bucket sizes the server may choose, smallest first. A request that asks for a maximum number of points is
    # answered with the smallest of these that stays within it, so the browser receives display-ready data and never
    # has to thin, average or re-bucket anything itself.
    BUCKET_LADDER = (3, 10, 30, 120, 600, 1800, 7200, 21600, 43200)

    @staticmethod
    def _bucket_for_points(duration_seconds, bucket, points):
        """Coarsen `bucket` until the window fits in `points` samples. Server-side only; nothing is interpolated."""
        try:
            points = int(points)
        except (TypeError, ValueError):
            return bucket
        if points <= 0 or duration_seconds <= 0:
            return bucket
        # bucket 0 = unaveraged samples, about one every RAW_SAMPLE_S
        if duration_seconds / (bucket or RAW_SAMPLE_S) <= points:
            return bucket
        for step in TimescaleWrapper.BUCKET_LADDER:
            if step > bucket and duration_seconds / step <= points:
                return step
        return TimescaleWrapper.BUCKET_LADDER[-1]

    @staticmethod
    def _bucket_seconds(duration_seconds):
        if duration_seconds <= 5 * 60:
            return 0
        if duration_seconds <= 15 * 60:
            return 3
        if duration_seconds <= 60 * 60:
            return 10
        if duration_seconds <= 6 * 60 * 60:
            return 30
        if duration_seconds <= 24 * 60 * 60:
            return 120
        if duration_seconds <= 3 * 24 * 60 * 60:
            return 600
        if duration_seconds <= 7 * 24 * 60 * 60:
            return 1800
        if duration_seconds <= 30 * 24 * 60 * 60:
            return 7200
        if duration_seconds <= 90 * 24 * 60 * 60:
            return 21600
        return 43200

    @staticmethod
    def _append_latest_metadata(result, now, freshest_dt):
        result["_server_time"] = now.isoformat()
        result["_source_time"] = freshest_dt.isoformat() if freshest_dt else None
        statuses = [item["quality"] for item in result.get("_quality", {}).values()]
        result["_stale"] = not any(status == "LIVE" for status in statuses)
        result["_quality_state"] = (
            "LIVE" if statuses and all(status == "LIVE" for status in statuses)
            else "PARTIAL" if not result["_stale"]
            else "STALE" if statuses else "MISSING"
        )
        return result

    def _latest(self, measurement, device_name=None):
        measurement = self._measurement(measurement)
        where = "WHERE time >= now() - interval '365 days'"
        params = {}
        if device_name is not None:
            where += " AND tags->>'device_name' = :device_name"
            params["device_name"] = str(device_name)
        # Newest value of every field within the latest 5000 samples, picked inside PostgreSQL (one row per field) instead
        # of sending 5000 JSON rows to Python on every call. Same result; the old query remains as a fallback.
        try:
            rows = self._latest_rows_incremental(measurement, where, params, device_name)
        except Exception:
            statement = text(
                f"SELECT time, fields FROM telemetry.{measurement} {where} "
                "ORDER BY time DESC LIMIT 5000"
            )
            with engine.connect() as connection:
                rows = connection.execute(statement, params).mappings().all()

        result, freshest = {}, None
        now = datetime.now(timezone.utc)
        for row in rows:
            timestamp = self._utc(row["time"])
            freshest = max(freshest, timestamp) if freshest else timestamp
            fields = row["fields"] if isinstance(row["fields"], dict) else json.loads(row["fields"] or "{}")
            for field, value in fields.items():
                if field in result.get("_quality", {}):
                    continue
                status = record_quality(value, timestamp, now)
                result.setdefault("_quality", {})[field] = status
                if status["quality"] == "LIVE":
                    result[field] = value
                else:
                    status["last_value"] = value if finite(value) else None
                    result[field] = None
        if freshest:
            result["_time"] = freshest.isoformat()
        return self._append_latest_metadata(result, now, freshest)

    def _latest_rows_incremental(self, measurement, where, params, device_name):
        """Newest value of every field. A full scan of the latest 5000 samples (done inside PostgreSQL, one row per field) at
        most every 5 minutes; in between only the samples newer than the previous call are read. Read-only."""
        key = (measurement, device_name)
        with _LATEST_LOCK:
            st = _LATEST_STATE.get(key)
            now_s = datetime.now(timezone.utc)
            if st is None or (now_s - st["full_at"]).total_seconds() > 300:
                fast = text(
                    f"SELECT DISTINCT ON (item.key) t.time, item.key, item.value FROM "
                    f"(SELECT time, fields FROM telemetry.{measurement} {where} ORDER BY time DESC LIMIT 5000) t "
                    "CROSS JOIN LATERAL jsonb_each(t.fields::jsonb) AS item ORDER BY item.key, t.time DESC"
                )
                with engine.connect() as connection:
                    per_field = connection.execute(fast, params).mappings().all()
                per = {r["key"]: (r["value"], r["time"]) for r in per_field}
                st = {"per": per, "upto": max((t for _v, t in per.values()), default=None), "full_at": now_s}
            elif st["upto"] is not None:
                newer = text(
                    f"SELECT time, fields FROM telemetry.{measurement} {where} AND time > :upto ORDER BY time DESC LIMIT 5000"
                )
                with engine.connect() as connection:
                    recs = connection.execute(newer, dict(params, upto=st["upto"])).mappings().all()
                for rec in reversed(recs):                       # oldest first, so the newest value wins
                    vals = rec["fields"] if isinstance(rec["fields"], dict) else json.loads(rec["fields"] or "{}")
                    for k, v in vals.items():
                        st["per"][k] = (v, rec["time"])
                if recs:
                    st["upto"] = max(st["upto"], recs[0]["time"])
            _LATEST_STATE[key] = st
            return sorted(({"time": t, "fields": {k: v}} for k, (v, t) in st["per"].items()), key=lambda r: r["time"], reverse=True)

    def query_latest(self, measurement="realtime_drilling"):
        return self._latest(measurement)

    def query_sensors_latest(self, measurement="modbus"):
        return self._latest(measurement)

    def query_device_latest(self, device_name, measurement="modbus"):
        return self._latest(measurement, device_name)

    def _query_window(self, start, stop, measurement, fields=None, device_name=None, points=None):
        measurement = self._measurement(measurement)
        start, stop = self._utc(start), self._utc(stop)
        if stop <= start:
            raise ValueError("History requires start before stop")
        span = (stop - start).total_seconds()
        bucket = self._bucket_seconds(span)
        if points:
            bucket = self._bucket_for_points(span, bucket, points)
        params = {"start": start, "stop": stop}
        device_clause = ""
        if device_name is not None:
            device_clause = " AND tags->>'device_name' = :device_name"
            params["device_name"] = str(device_name)

        if not bucket:
            statement = text(
                f"SELECT time, fields FROM telemetry.{measurement} "
                "WHERE time >= :start AND time <= :stop" + device_clause + " ORDER BY time"
            )
            with engine.connect() as connection:
                records = connection.execute(statement, params).mappings().all()
            rows = []
            allowed = set(fields or [])
            for record in records:
                values = record["fields"] if isinstance(record["fields"], dict) else json.loads(record["fields"] or "{}")
                row = {"time": self._utc(record["time"]).isoformat(), "_interval_ms": 0}
                row.update({key: value for key, value in values.items() if not allowed or key in allowed})
                rows.append(row)
            return rows

        stop_is_now = abs((datetime.now(timezone.utc) - stop).total_seconds()) <= HIST_LIVE_SLACK_S
        if not stop_is_now or bucket not in _HIST_SPAN:
            rows = self._bucket_rows(start, stop, measurement, fields, device_name, bucket)
            return [rows[k] for k in sorted(rows)]
        return self._cached_bucket_rows(start, stop, measurement, fields, device_name, bucket)

    @staticmethod
    def bucket_for_buckets(duration_seconds, target_buckets, floor_bucket=None):
        """Bucket length that divides the window into about `target_buckets` parts.

        Used for the envelope queries, where the caller knows exactly how many points its chart can show. It never
        goes finer than the bucket the server would have chosen anyway, so asking for a big number cannot turn into
        a heavier query than the current behaviour; 0 (unaveraged samples) stays 0.
        """
        default = TimescaleWrapper._bucket_seconds(duration_seconds) if floor_bucket is None else floor_bucket
        if not default:
            return 0
        try:
            target = int(target_buckets)
        except (TypeError, ValueError):
            return default
        if target <= 0 or duration_seconds <= 0:
            return default
        return max(default, int(math.ceil(duration_seconds / target)))

    def envelope_rows(self, start, stop, measurement, fields, bucket, device_name=None):
        """Per bucket and field: the lowest and highest sample, with the time each was measured, plus the last value.

        This is what a chart needs: averaging a bucket hides a pressure spike, while the lowest and highest sample of
        the bucket keep it. Same source rows and the same single scan as the averaged query - no second pipeline, and
        nothing is interpolated or invented: every value returned is a sample that was actually recorded.
        Returns {(bucket epoch seconds, field): {vmin, tmin, vmax, tmax, vlast, n}}.
        """
        measurement = self._measurement(measurement)
        start, stop = self._utc(start), self._utc(stop)
        native = native_history.run(engine, measurement, start, stop, bucket, fields, device_name, mode="envelope")
        if native is not None:
            return {(epoch, name): {"vmin": vmin, "tmin": tmin, "vmax": vmax, "tmax": tmax, "vlast": vlast, "n": int(n)}
                    for epoch, name, vmin, tmin, vmax, tmax, vlast, n in native}
        params = {"start": start, "stop": stop, "bucket": f"{int(bucket)} seconds"}
        device_clause = ""
        if device_name is not None:
            device_clause = " AND tags->>'device_name' = :device_name"
            params["device_name"] = str(device_name)
        field_clause = ""
        if fields:
            field_clause = " AND item.key = ANY(:fields)"
            params["fields"] = list(fields)
        statement = text(
            "SELECT date_bin(CAST(:bucket AS interval), s.t, TIMESTAMPTZ '1970-01-01') AS bucket, s.key, "
            "(array_agg(s.v ORDER BY s.v ASC))[1] AS vmin, "
            "(array_agg(s.t ORDER BY s.v ASC))[1] AS tmin, "
            "(array_agg(s.v ORDER BY s.v DESC))[1] AS vmax, "
            "(array_agg(s.t ORDER BY s.v DESC))[1] AS tmax, "
            "(array_agg(s.v ORDER BY s.t DESC))[1] AS vlast, "
            "count(s.v) AS n FROM ("
            "  SELECT time AS t, item.key AS key, CASE WHEN item.value ~ "
            "    '^-?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$' THEN item.value::double precision END AS v"
            f"  FROM telemetry.{measurement} CROSS JOIN LATERAL jsonb_each_text(fields) AS item"
            "  WHERE time >= :start AND time <= :stop" + device_clause + field_clause +
            ") s WHERE s.v IS NOT NULL GROUP BY bucket, s.key ORDER BY bucket"
        )
        with engine.connect() as connection:
            records = connection.execute(statement, params).mappings().all()
        out = {}
        for record in records:
            key = (int(self._utc(record["bucket"]).timestamp()), record["key"])
            out[key] = {
                "vmin": record["vmin"], "tmin": self._utc(record["tmin"]).timestamp(),
                "vmax": record["vmax"], "tmax": self._utc(record["tmax"]).timestamp(),
                "vlast": record["vlast"], "n": int(record["n"] or 0),
            }
        return out

    def _bucket_rows(self, start, stop, measurement, fields, device_name, bucket):
        """Bucketed AVG (last value for discrete fields) between start and stop: {bucket epoch seconds: row}."""
        native = native_history.run(engine, measurement, start, stop, bucket, fields, device_name, discrete=DISCRETE_FIELDS)
        if native is not None:
            merged = {}
            for epoch, name, value in native:
                row = merged.get(epoch)
                if row is None:
                    row = merged[epoch] = {"time": datetime.fromtimestamp(epoch, timezone.utc).isoformat(), "_interval_ms": bucket * 1000}
                row[name] = round(value, 2)
            return merged
        params = {"start": start, "stop": stop, "bucket": f"{bucket} seconds", "last_fields": list(DISCRETE_FIELDS)}
        device_clause = ""
        if device_name is not None:
            device_clause = " AND tags->>'device_name' = :device_name"
            params["device_name"] = str(device_name)
        field_clause = ""
        if fields:
            field_clause = " AND item.key = ANY(:fields)"
            params["fields"] = list(fields)
        statement = text(
            f"SELECT date_bin(CAST(:bucket AS interval), time, TIMESTAMPTZ '1970-01-01') AS bucket, "
            "item.key, CASE WHEN item.key = ANY(:last_fields) THEN "
            "(array_agg(CASE WHEN item.value ~ '^-?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$' "
            "THEN item.value::double precision END ORDER BY time DESC))[1] ELSE "
            "AVG(CASE WHEN item.value ~ '^-?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$' "
            "THEN item.value::double precision END) END AS value "
            f"FROM telemetry.{measurement} CROSS JOIN LATERAL jsonb_each_text(fields) AS item "
            "WHERE time >= :start AND time <= :stop" + device_clause + field_clause +
            " GROUP BY bucket, item.key ORDER BY bucket"
        )
        with engine.connect() as connection:
            records = connection.execute(statement, params).mappings().all()
        merged = {}
        for record in records:
            if record["value"] is None:
                continue
            stamp_dt = self._utc(record["bucket"])
            epoch = int(stamp_dt.timestamp())
            row = merged.get(epoch)
            if row is None:
                row = merged[epoch] = {"time": stamp_dt.isoformat(), "_interval_ms": bucket * 1000}
            row[record["key"]] = round(float(record["value"]), 2)
        return merged

    def _cached_bucket_rows(self, start, stop, measurement, fields, device_name, bucket):
        key = (measurement, device_name, tuple(sorted(fields)) if fields else None, bucket)
        start_s, stop_s = start.timestamp(), stop.timestamp()
        head_end = int(math.ceil(start_s / bucket)) * bucket    # first bucket boundary at or after start
        now = _time.time()
        with _HIST_LOCK:
            entry = _HIST_CACHE.get(key)
        usable = (entry is not None and now - entry["full_at"] < HIST_FULL_EVERY_S
                  and entry["start"] <= head_end < entry["closed"])
        if not usable:
            rows = self._bucket_rows(start, stop, measurement, fields, device_name, bucket)
            complete = {k: v for k, v in rows.items() if k >= head_end}
            new_entry = {"rows": complete, "start": head_end, "closed": int(stop_s // bucket) * bucket, "full_at": now}
            out = rows
        else:
            tail_from = int((entry["closed"] - HIST_MARGIN_S) // bucket) * bucket
            tail_from = max(tail_from, head_end)
            out = {}
            if head_end > start_s:
                out.update(self._bucket_rows(start, datetime.fromtimestamp(head_end, timezone.utc) - timedelta(microseconds=1),
                                             measurement, fields, device_name, bucket))
            out.update({k: v for k, v in entry["rows"].items() if head_end <= k < tail_from})
            tail = self._bucket_rows(datetime.fromtimestamp(tail_from, timezone.utc), stop, measurement, fields, device_name, bucket)
            out.update(tail)
            kept = {k: v for k, v in entry["rows"].items() if k < tail_from}
            kept.update(tail)
            new_entry = {"rows": kept, "start": entry["start"], "closed": int(stop_s // bucket) * bucket, "full_at": entry["full_at"]}
        span_floor = stop_s - _HIST_SPAN[bucket] - 2 * bucket
        new_entry["rows"] = {k: v for k, v in new_entry["rows"].items() if k >= span_floor}
        new_entry["start"] = max(new_entry["start"], int(-(-span_floor // bucket) * bucket))
        with _HIST_LOCK:
            _HIST_CACHE.pop(key, None)
            _HIST_CACHE[key] = new_entry
            while len(_HIST_CACHE) > HIST_MAX_KEYS:
                _HIST_CACHE.pop(next(iter(_HIST_CACHE)))
        return [dict(out[k]) for k in sorted(out) if start_s - bucket < k <= stop_s]

    def query_range(self, range_str="-5m", measurement="realtime_drilling", fields=None, points=None):
        stop = datetime.now(timezone.utc)
        return self._query_window(self._range_start(range_str), stop, measurement, fields, points=points)

    def query_custom_range(self, start_iso, stop_iso, measurement="realtime_drilling", fields=None, points=None):
        return self._query_window(start_iso, stop_iso, measurement, fields, points=points)

    def query_device_range(self, device_name, range_str="-1h", measurement="modbus", fields=None):
        stop = datetime.now(timezone.utc)
        return self._query_window(self._range_start(range_str), stop, measurement, fields, device_name)

    def query_device_window(self, device_name, start, stop, measurement="modbus", fields=None):
        return self._query_window(self._utc(start), self._utc(stop), measurement, fields, device_name)

    def query_data_frame(self, start, stop, measurement, fields=None):
        rows = self.query_custom_range(start, stop, measurement, fields)
        frame = pd.DataFrame(rows)
        if not frame.empty:
            frame.rename(columns={"time": "_time"}, inplace=True)
            frame.drop(columns=["_interval_ms"], inplace=True, errors="ignore")
        return frame

    def delete_measurement_data(self, start_iso, stop_iso, measurement):
        measurement = self._measurement(measurement)
        clear_history_cache(measurement)
        with engine.begin() as connection:
            connection.execute(
                text(f"DELETE FROM telemetry.{measurement} WHERE time >= :start AND time < :stop"),
                {"start": self._utc(start_iso), "stop": self._utc(stop_iso)},
            )

    def delete_all_well_data(self, start_iso, stop_iso):
        for measurement in ("realtime_drilling", "modbus"):
            self.delete_measurement_data(start_iso, stop_iso, measurement)

    def write_values(self, measurement, timestamp, fields, tags=None):
        measurement = self._measurement(measurement)
        if (datetime.now(timezone.utc) - self._utc(timestamp)).total_seconds() > HIST_MARGIN_S / 2:
            clear_history_cache(measurement)       # back-dated write: cached buckets may be affected
        clean = {key: value for key, value in dict(fields).items() if value is not None and not (isinstance(value, float) and not math.isfinite(value))}
        with engine.begin() as connection:
            connection.execute(
                text(f"INSERT INTO telemetry.{measurement} (time, tags, fields) "
                     "VALUES (:time, CAST(:tags AS jsonb), CAST(:fields AS jsonb))"),
                {"time": self._utc(timestamp), "tags": json.dumps(tags or {}), "fields": json.dumps(clean)},
            )

    def write_dataframe(self, frame, measurement_name, tag_columns=None):
        tags_set = set(tag_columns or [])
        for timestamp, row in frame.iterrows():
            values = row.to_dict()
            tags = {key: values.pop(key) for key in list(values) if key in tags_set}
            self.write_values(measurement_name, timestamp, values, tags)
