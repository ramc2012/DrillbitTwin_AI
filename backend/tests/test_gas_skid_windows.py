"""The gas skid page read five minutes whatever period was asked, and dropped every row because its time is text."""
from services import gas_skid


def rows(step_s, count, flow):
    from datetime import datetime, timedelta, timezone
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    return [{"time": (start + timedelta(seconds=step_s * i)).isoformat(), "_interval_ms": step_s * 1000 if step_s > 60 else 0,
             "skid_outlet_mass_flow_m3h": flow} for i in range(count)]


def test_flow_is_added_up_from_rows_with_text_times():
    assert gas_skid.integrated_volume(rows(1, 3601, 120.0)) == {"volume_m3": 120.0, "samples": 3601, "uncounted_gap_s": 0.0}


def test_averages_of_a_long_window_are_not_gaps():
    assert gas_skid.integrated_volume(rows(120, 31, 60.0))["volume_m3"] == 60.0


def test_a_real_gap_is_left_out_and_reported():
    late = rows(1, 2, 3600.0)
    late[1]["time"] = "2026-01-01T00:10:00+00:00"
    assert gas_skid.integrated_volume(late) == {"volume_m3": 0.0, "samples": 2, "uncounted_gap_s": 600.0}
