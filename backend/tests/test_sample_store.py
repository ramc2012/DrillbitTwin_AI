"""Sample-store reads must match the JSON historian queries they replace."""
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

DATABASE_URL = os.getenv("DATABASE_URL", "")


@unittest.skipUnless(DATABASE_URL.startswith("postgresql"), "PostgreSQL historian required")
class SampleStoreTests(unittest.TestCase):
    def test_bucket_and_envelope_match_json_queries(self):
        os.environ.setdefault("TIMESCALE_REQUIRED", "false")
        os.environ.setdefault("JWT_SECRET", "sample-store-test")
        from sqlalchemy import text
        from database import engine, ensure_timescale_schema
        from services import sample_store
        from services.timescale import TimescaleWrapper

        ensure_timescale_schema(require_extension=False)
        sample_store.ensure_sample_store()
        device = "sample-store-test"
        start = datetime(2002, 1, 1, tzinfo=timezone.utc)
        stop = start + timedelta(minutes=10)
        with engine.begin() as connection:
            connection.execute(text(
                "DELETE FROM telemetry.modbus WHERE tags->>'device_name' = :device"
            ), {"device": device})
            for offset, wob, rpm in ((0, 10.0, 80.0), (70, 14.0, 90.0), (90, 8.0, 70.0)):
                connection.execute(text(
                    "INSERT INTO telemetry.modbus (time, tags, fields) "
                    "VALUES (:time, CAST(:tags AS jsonb), CAST(:fields AS jsonb))"
                ), {
                    "time": start + timedelta(seconds=offset),
                    "tags": '{"device_name":"%s"}' % device,
                    "fields": '{"WOB": %s, "RPM": %s}' % (wob, rpm),
                })
        sample_store._backfill()
        self.assertTrue(sample_store.samples_ready())

        wrapper = TimescaleWrapper()
        sampled = sample_store.bucket_rows(start, stop, "modbus", ["WOB", "RPM"], device, 60, [])
        self.assertIsNotNone(sampled)
        # 10, then 14 and 8 share the later minute: average 11
        values = [row["WOB"] for row in sampled.values()]
        self.assertEqual(values[0], 10.0)
        self.assertEqual(values[1], 11.0)

        env = sample_store.envelope_rows(start, stop, "modbus", ["WOB"], 60, device)
        later = [item for (bucket, field), item in env.items() if field == "WOB"]
        lows = sorted(item["vmin"] for item in later)
        highs = sorted(item["vmax"] for item in later)
        self.assertEqual(lows[0], 8.0)
        self.assertEqual(highs[-1], 14.0)

        # JSON fallback path still answers when asked directly through the wrapper cache miss.
        rows = wrapper._bucket_rows(start, stop, "modbus", ["WOB"], device, 60)
        self.assertEqual([row["WOB"] for row in rows.values()], values)

        with engine.begin() as connection:
            connection.execute(text(
                "DELETE FROM telemetry.modbus WHERE tags->>'device_name' = :device"
            ), {"device": device})


if __name__ == "__main__":
    unittest.main()
