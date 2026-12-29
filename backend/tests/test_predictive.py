"""Unit tests for services/predictive.py (run: python tests/test_predictive.py)."""
import math
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from services import predictive as pv  # noqa: E402

T0 = 1_700_000_000.0
CFG = {"gap_s": 30, "torque_unit": "kNm", "flow_on": 50}


def _rows(n=1080, step_at=None, step_len=600, spike_at=None, gap_at=None):
    rows, ops = [], []
    for i in range(n):
        t = T0 + 5 * i
        if gap_at and gap_at[0] <= i < gap_at[1]:
            continue
        noise = 20 * math.sin(i * 1.7) + 10 * math.cos(i * 0.9)
        spp = 2000 + noise
        if step_at is not None and step_at <= (i * 5) < step_at + step_len:
            spp += 400
        if spike_at is not None and spike_at <= i * 5 < spike_at + 30:
            spp += 600
        rows.append({"t": t, "spp": spp, "flow_in": 600 + noise / 10, "rpm": 100 + noise / 20, "torque": 12 + noise / 100, "wob": 10, "depth": 1000 + i * 0.01,
                     "bit_depth": 1000 + i * 0.01, "hookload": 80, "flow_out_pct": 45, "rop": 20})
        ops.append("DRILLING_ROTARY")
    return rows, ops


def _detect(rows, ops, **cfg):
    return pv.detect(rows, ops, {**CFG, **cfg}, rows[0]["t"], rows[-1]["t"])


def test_step_opens_and_resolves_event():
    rows, ops = _rows(step_at=3000)
    an = _detect(rows, ops)
    ev = [e for e in an["events"] if e["key"] == "spp"]
    assert len(ev) == 1 and ev[0]["direction"] == "high" and ev[0]["status"] == "Resolved"
    assert abs(ev[0]["start"] - (T0 + 3000)) <= 30
    assert not [e for e in an["events"] if e["key"] != "spp"]


def test_short_spike_is_not_an_event():
    rows, ops = _rows(spike_at=3000)
    assert not _detect(rows, ops)["events"]


def test_needs_baseline_and_reports_missing_sensors():
    rows, ops = _rows(n=60)        # 5 min of data: no baseline yet
    st = {s["key"]: s["status"] for s in _detect(rows, ops)["status"]}
    assert st["spp"] == "Insufficient baseline"
    assert st["vibration"] == "No sensor" and st["mud_temp"] == "No sensor"
    st2 = {s["key"]: s["status"] for s in pv.detect(rows, ops, {"gap_s": 30}, rows[0]["t"], rows[-1]["t"])["status"]}
    assert st2["torque"] == "Not evaluated"      # torque unit not verified
    assert st["hookload"] == "Not applicable"     # not tripping


def test_gap_closes_event():
    rows, ops = _rows(step_at=3000, step_len=2000, gap_at=(700, 720))
    ev = [e for e in _detect(rows, ops)["events"] if e["key"] == "spp"]
    assert ev and ev[-1]["status"].startswith("Ended")


def test_similarity_counts_only_evaluable_criteria():
    off = {"name": "X", "rows": [{"md": 1000, "rop": 20, "hole_in": 8.5}]}
    score, crit, _ = pv.similarity(off, {"md": 1010, "hole_in": 8.5})
    assert score == 100 and sum(1 for c in crit if c["ok"] is None) == 4
    score2, _, _ = pv.similarity(off, {"md": 2000, "hole_in": 12.25})
    assert score2 == 0


def test_build_without_offsets_or_inputs_does_not_invent():
    rows, ops = _rows()
    analysis = {"start": rows[0]["t"], "stop": rows[-1]["t"], "latest_t": rows[-1]["t"], "latest": rows[-1], "sample_s": 5,
                "rop": {"on_bottom_rop_mph": 20.0, "by_depth": []}, "connections": {"items": []}}
    out = pv.build(rows, ops, analysis, CFG, None, [], [], [], None, None, rows[-1]["t"], False)
    assert out["stuck"]["score"] is None                       # fewer than 2 inputs
    assert out["offsets"]["count"] == 0 and out["offsets"]["best"] is None and out["offsets"]["gap_pct"] is None
    assert out["optimisation"]["gain_pct"] is None and out["optimisation"]["scenario"] is None
    assert all(c["status"] in ("No limit set", "No data") for c in out["optimisation"]["constraints"])
    assert out["optimisation"]["confidence"] is None


def test_extrapolation_only_while_drilling():
    rows, ops = _rows()
    ops[-1] = "CIRCULATING"
    assert pv.extrapolate(rows, ops, CFG, 60)["available"] is False
    ops[-1] = "DRILLING_ROTARY"
    ex = pv.extrapolate(rows, ops, CFG, 60)
    assert ex["available"] and all("trend" in i or "reason" in i for i in ex["items"])


def test_average_rop_ends_where_the_well_ends():
    series = [{"md": 100, "current": 10.0, "best": 20.0, "avg": None}, {"md": 125, "current": None, "best": 30.0, "avg": None},
              {"md": 150, "current": 20.0, "best": None, "avg": None}, {"md": 175, "current": None, "best": 40.0, "avg": None}]
    rows = pv.running_average(series)
    assert [r["current"] for r in rows] == [10.0, 10.0, 15.0, None]                       # carried over a gap, not below the last metre drilled
    assert [r["best"] for r in rows] == [20.0, 25.0, 25.0, 30.0]
    assert [r["avg"] for r in rows] == [None] * 4


if __name__ == "__main__":
    n = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("PASS", name)
            n += 1
    print(f"{n} tests passed")
