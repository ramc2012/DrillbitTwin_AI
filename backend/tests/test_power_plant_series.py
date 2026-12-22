"""One generator's recorded trend: the last range, or exactly the period asked for."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from services import power_plant, timescale

START = datetime(2026, 12, 1, 6, 0, tzinfo=timezone.utc)
FIELD, PAGE_KEY = next(iter(power_plant.CHANNEL_MAP.items()))


@pytest.fixture
def calls(monkeypatch):
    seen = []

    class Store:
        def query_device_range(self, name, span, measurement):
            seen.append(("range", name, span))
            return []

        def query_device_window(self, name, start, stop):
            seen.append(("window", name, start, stop))
            return [{"time": START, "_interval_ms": 500, FIELD: 7.5}, {"time": START + timedelta(seconds=1), FIELD: None}]

    monkeypatch.setattr(timescale, "TimescaleWrapper", Store)
    monkeypatch.setattr(power_plant, "_slot_devices", lambda db: {"gs1": SimpleNamespace(name="Power Pack 1")})
    return seen


def read(**period):
    return power_plant.get_slot_series("gs1", db=None, _=None, **period)


def test_a_range_reads_the_last_part_of_the_history(calls):
    read(range="-24h")
    assert calls == [("range", "Power Pack 1", "-24h")]


def test_a_period_is_read_exactly_and_missing_values_stay_missing(calls):
    rows = read(start=START, stop=START + timedelta(hours=3))["rows"]
    assert calls == [("window", "Power Pack 1", START, START + timedelta(hours=3))]
    assert rows[0][PAGE_KEY] == 7.5 and rows[0]["_interval_ms"] == 500
    assert PAGE_KEY not in rows[1]


@pytest.mark.parametrize("period", [
    {"start": START},
    {"stop": START},
    {"start": START, "stop": START},
    {"start": START, "stop": START - timedelta(hours=1)},
    {"start": START, "stop": START + timedelta(days=32)},
])
def test_an_incomplete_backward_or_huge_period_is_refused(calls, period):
    with pytest.raises(HTTPException) as refused:
        read(**period)
    assert refused.value.status_code == 422 and calls == []


def test_the_sampling_interval_survives_the_json_encoder(calls):
    """FastAPI silently drops keys that start with `_sa`; without the interval a browser takes every coarse step for a gap."""
    from fastapi.encoders import jsonable_encoder
    sent = jsonable_encoder(power_plant.get_slot_series("gs1", start=START, stop=START + timedelta(hours=1), db=None, _=None))
    assert sent["rows"][0]["_interval_ms"] == 500


def test_the_load_profile_reads_the_whole_window_not_five_minutes(calls):
    start, end = START, START + timedelta(hours=24)
    power_plant._generator_rows(None, SimpleNamespace(name="Power Pack 1"), start, end)
    assert calls == [("window", "Power Pack 1", start, end)]


def test_the_load_profile_counts_averaged_samples_for_as_long_as_they_stand():
    rows = [{"t": START + timedelta(seconds=120 * i), "load": 55.0, "power": 700.0, "step_s": 120.0} for i in range(10)]
    profile = power_plant.load_profile(rows, 5.0)
    assert profile["average_pct"] == 55.0 and profile["observed_s"] == 9 * 120 + 5
