"""Diesel used since 06:00: rig-day boundary, counter arithmetic, and honest reporting of what is missing."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from services import diesel_day as dd

UTC = timezone.utc
START = datetime(2026, 12, 22, 0, 30, tzinfo=UTC)            # 06:00 in India


def at(minutes, litres):
    return START + timedelta(minutes=minutes), litres


@pytest.mark.parametrize("now, expected", [
    (datetime(2026, 12, 22, 0, 30, tzinfo=UTC), START),                                  # 06:00 exactly
    (datetime(2026, 12, 22, 18, 40, tzinfo=UTC), START),                                 # 00:10 next calendar day, same rig day
    (datetime(2026, 12, 23, 0, 29, 59, tzinfo=UTC), START),                              # 05:59:59
    (datetime(2026, 12, 23, 0, 31, tzinfo=UTC), START + timedelta(days=1)),              # 06:01
])
def test_the_rig_day_starts_at_six_in_the_morning_rig_time(now, expected):
    assert dd.day_start(now) == expected


def test_use_is_counted_from_the_reading_at_six():
    used = dd.counter_used([at(-10, 5000), at(-1, 5010), at(60, 5110), at(120, 5200)], START)
    assert used["litres"] == 190 and used["whole_day"] and used["from"] == START.isoformat()


def test_a_stopped_engine_used_nothing_which_is_not_the_same_as_no_data():
    assert dd.counter_used([at(-1, 5000), at(60, 5000)], START)["litres"] == 0
    assert dd.counter_used([], START) is None
    assert dd.counter_used([at(-5, 5000)], START) is None


def test_dropped_zero_readings_and_spikes_do_not_become_litres():
    used = dd.counter_used([at(-1, 5000), at(10, 0), at(11, 5020), at(12, 905020), at(13, 5021), at(60, 5080)], START)
    assert used["litres"] == 79 and used["rejected"] == 1 and used["resets"] == 1        # 20 + 59; the spike adds nothing


def test_a_low_glitch_does_not_add_the_whole_counter():
    assert dd.counter_used([at(-1, 90000), at(10, 5), at(11, 90020), at(20, 90030)], START)["litres"] == 10


def test_a_counter_reset_keeps_what_was_used_before_and_after_it():
    used = dd.counter_used([at(-1, 5000), at(60, 5100), at(61, 2), at(120, 82)], START)
    assert used["litres"] == 180 and used["resets"] == 1


def test_a_gap_in_the_readings_is_still_counted_by_the_counter():
    assert dd.counter_used([at(-1, 5000), at(5, 5010), at(300, 6000)], START)["litres"] == 1000


def test_a_late_first_reading_is_reported():
    used = dd.counter_used([at(100, 5000), at(160, 5100)], START)
    assert used["litres"] == 100 and not used["whole_day"] and used["from"] == (START + timedelta(minutes=100)).isoformat()


@pytest.fixture
def rig(monkeypatch):
    state = SimpleNamespace(devices={}, fuel={}, status="ok", rows=[], queries=[])
    monkeypatch.setenv("ENERTWIN_ENABLED", "1")
    monkeypatch.setenv("ENERTWIN_QUERY_TOKEN", "test-only")
    monkeypatch.setattr(dd.power_plant, "_slot_devices", lambda db: state.devices)
    monkeypatch.setattr(dd.power_plant, "fuel_availability", lambda db, device: state.fuel.get(device.name, {"available": False}))

    def execute(query, token):
        state.queries.append(query)
        return state.status, [{"rows": state.rows}] if state.rows else []
    monkeypatch.setattr(dd.enertwin, "execute", execute)
    state.real_controller_samples = dd.controller_samples
    monkeypatch.setattr(dd, "controller_samples", lambda device, channel, start, stop: [at(-1, 100), at(60, 150)])
    dd._cache.clear()
    return state


def row(pack, minutes, litres):
    return {"_field": f"GS{pack} Fuel Consumption-Lt", "_value": litres, "_time": (START + timedelta(minutes=minutes)).isoformat().replace("+00:00", "Z")}


NOW = START + timedelta(hours=4)


def test_the_generators_are_added_up_and_a_missing_one_is_declared(rig):
    rig.rows = [r for n in (1, 2, 3) for r in (row(n, -1, 1000 * n), row(n, 230, 1000 * n + 100 * n))]
    out = dd.diesel_today(None, NOW)
    assert out["litres"] == 600 and out["reporting"] == 3 and out["expected"] == 4
    assert out["generators"]["gs4"] == {"source": None, "litres": None}
    assert "2026-12-22T00:15:00Z" in rig.queries[0] and "2026-12-22T04:30:00Z" in rig.queries[0]


def test_a_verified_controller_counter_is_used_first_and_never_added_twice(rig):
    rig.devices = {"gs1": SimpleNamespace(name="Power Pack 1")}
    rig.fuel = {"Power Pack 1": {"available": True, "rate_channel": None, "total_channel": "TotalFuelCons"}}
    rig.rows = [row(1, -1, 5000), row(1, 230, 5900), row(2, -1, 10), row(2, 230, 40)]
    out = dd.diesel_today(None, NOW)
    assert out["generators"]["gs1"]["source"] == "controller" and out["litres"] == 80


@pytest.mark.parametrize("status, enabled, words", [("unavailable", "1", "did not answer"), ("ok", "1", "no fuel counter"), ("ok", "0", "not enabled")])
def test_without_counters_there_is_no_figure_only_a_reason(rig, monkeypatch, status, enabled, words):
    monkeypatch.setenv("ENERTWIN_ENABLED", enabled)
    rig.status = status
    out = dd.diesel_today(None, NOW)
    assert out["litres"] is None and not out["available"] and words in out["reason"]


def test_open_pages_share_one_reading_and_an_error_is_not_a_zero(rig, monkeypatch):
    dd.get_diesel_today(None, None)
    dd.get_diesel_today(None, None)
    assert len(rig.queries) == 1
    dd._cache.clear()
    monkeypatch.setattr(dd, "historian_samples", lambda *a: 1 / 0)
    assert dd.get_diesel_today(None, None)["litres"] is None


def test_the_controller_counter_is_read_for_its_own_device_and_channel(rig, monkeypatch):
    from services import timescale
    asked = []

    class Store:
        def query_device_window(self, name, start, stop, fields=None):
            asked.append((name, fields))
            return [{"time": START.isoformat(), "TotalFuelCons": 10.0}, {"time": NOW.isoformat(), "_interval_ms": 1}]
    monkeypatch.setattr(timescale, "TimescaleWrapper", Store)
    assert rig.real_controller_samples(SimpleNamespace(name="Power Pack 2"), "TotalFuelCons", START, NOW) == [(START, 10.0)]
    assert asked == [("Power Pack 2", ["TotalFuelCons"])]


def test_the_historian_answer_is_read_in_its_own_format(monkeypatch):
    """A real InfluxDB CSV answer through the real parser, not the stand-in above."""
    raw = ("#datatype,string,long,string,dateTime:RFC3339,double\r\n#group,false,false,true,false,false\r\n#default,_result,,,,\r\n"
           ",result,table,_field,_time,_value\r\n,,0,GS1 Fuel Consumption-Lt,2026-12-22T00:30:00Z,5000\r\n"
           ",,0,GS1 Fuel Consumption-Lt,2026-12-22T04:30:00Z,5400\r\n\r\n")
    monkeypatch.setenv("ENERTWIN_ENABLED", "1")
    monkeypatch.setenv("ENERTWIN_QUERY_TOKEN", "test-only")
    monkeypatch.setattr(dd.enertwin, "native_query", lambda query, token: raw)
    samples, reason = dd.historian_samples(START, NOW)
    assert reason == "" and dd.counter_used(samples["gs1"], START)["litres"] == 400
