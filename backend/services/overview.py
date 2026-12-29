"""Page 1 - Drilling Overview (single screen).

Read-only. Composition of existing, documented calculations - nothing new is invented here:
  parameter strip    latest sample of each mapped tag in the selected period, with its age (stale > health_stale_s)
  rig state          drilling_analytics.classify_operations (hysteresis, minimum durations, Unknown when unclear)
  footage / ROP      drilling_analytics.rop_analysis (validated hole-depth advance, resets / gaps / implausible steps excluded)
  activity / ILT/NPT rig_performance time base: every second assigned once - recorded NPT > ILT (excess over approved
                     benchmark) > sensor activity; Unclassified and No data are kept, so percentages add up to 100 %
  indicator rows     wellbore_intel (balance, hole cleaning, indicator scores) and defined ratios (see DEFINITIONS)
  advisory / events  rule-based from evidence (ROBUST-Z anomalies, surface-volume indicators, configured limits)
No equipment-control output: advisories say what to review, never a set-point.
"""
from __future__ import annotations

import bisect
import statistics
from typing import Any, Dict

from services.drilling_analytics import DRILLING, OPERATION_LABELS

TQ = {"kNm": 1.0, "daNm": 0.01, "Nm": 0.001, "ft-lbf": 0.0013558179}
STATE_OF = {"DRILLING_ROTARY": "drilling", "DRILLING_SLIDE": "drilling", "DRILLING_UNKNOWN": "drilling", "CONNECTION": "connection", "CIRCULATING": "circulating",
            "REAMING": "reaming", "TRIP_IN": "trip", "TRIP_OUT": "trip", "STATIONARY": "static"}
PARAMS = [("depth", "Hole Depth", "m"), ("bit_depth", "Bit Depth", "m"), ("rop", "ROP", "m/hr"), ("wob", "WOB", "t"), ("hookload", "Hook Load", "t"),
          ("rpm", "RPM", "rpm"), ("torque", "Torque", "kNm"), ("spp", "SPP", "psi"), ("flow_in", "Flow In", "gpm"), ("spm", "SPM", "spm")]


def _r(v, d=1):
    return None if v is None else round(v, d)


def _pct(a, b, d=1):
    return None if not b else round(100.0 * a / b, d)


def blank(range_label, reason, last_t=None):
    """Page layout with every value empty, used when the period has no samples (e.g. PLC not connected).
    Nothing is filled in or carried over: all values are None and each panel says why."""
    why = reason or "No samples in the selected period."
    return {
        "strip": [{"key": k, "label": l, "unit": u, "value": None, "t": None, "age_s": None, "status": "No data", "note": why} for k, l, u in PARAMS],
        "state": {"state": None, "label": "No data", "stale": False, "since": None, "time_in_state_s": None, "confidence_pct": None, "evidence": why,
                  "t": None, "on_bottom_s": None, "off_bottom_m": None, "stand_s": None, "stand_m": None, "stand_reason": "No data"},
        "index": {"ok": None, "of": 0, "basis": "No samples - no indicator can be judged."},
        "indicators": [{"key": k, "label": l, "value": None, "unit": None, "text": "No data", "tone": "muted", "basis": "", "reason": why}
                       for k, l in (("perf", "Drilling Performance"), ("balance", "Well Balance"), ("cleaning", "Hole Cleaning"), ("wellbore", "Wellbore Health"),
                                    ("string", "Drillstring Condition"), ("rig", "Rig Efficiency"), ("data", "Data Confidence"))],
        "advisory": [{"title": "No data from the rig", "tone": "warn", "evidence": why + (" The last data received is shown at the top of the page." if last_t else " No data received in the last 30 days."),
                      "advisory": "Check the PLC / DAQ connection (Settings › Modbus Configuration) or choose an earlier period."}],
        "events": [], "rop_bins": [], "timeline": [], "series": None, "activity": {"items": [], "span_s": 0, "reconciles": True},
        "summary": {"label": range_label, "meters": None, "avg_rop": None, "on_bottom_rop": None, "rig_eff": None, "conn_eff": None, "trip_eff": None,
                    "ilt_s": None, "npt_s": None, "resets": 0, "rejected": 0, "conn_reason": "No data", "trip_reason": "No data", "ilt_reason": "No data",
                    "benchmark_sources": {}, "covered_s": 0},
        "definitions": {}, "config": {}}


def parameter_strip(rows, cfg, now, simulated):
    """Latest non-null value of each parameter in the period, with timestamp and age. Valid zeros are kept as 0."""
    stale_s = cfg.get("health_stale_s") or 60.0
    tqf = TQ.get(cfg.get("torque_unit"))
    out = []
    for key, label, unit in PARAMS:
        t = v = None
        for r in reversed(rows):
            if r.get(key) is not None:
                t, v = r["t"], r[key]
                break
        note = None
        if key == "torque" and v is not None:
            if tqf:
                v = v * tqf
            else:
                unit, note = "raw", "Torque tag unit not verified - shown unconverted"
        if key == "spm" and v is None:
            s1, s2 = rows[-1].get("spm1"), rows[-1].get("spm2")
            if s1 is not None or s2 is not None:
                t, v, note = rows[-1]["t"], (s1 or 0) + (s2 or 0), "sum of pump SPMs"
        age = None if t is None or simulated else max(0.0, now - t)
        out.append({"key": key, "label": label, "unit": unit, "value": _r(v, 2), "t": t, "age_s": _r(age, 0),
                    "status": "No data" if v is None else ("Stale" if age is not None and age > stale_s else "Live"), "note": note})
    return out


def rig_state(rows, ops, analysis, cfg, now, simulated, window_start):
    cur = analysis.get("current") or {}
    if not rows or not ops:
        return {"op": None, "state": None, "label": "No data"}
    times = [r["t"] for r in rows]
    last = rows[-1]
    stale = (not simulated) and (now - last["t"]) > (cfg.get("health_stale_s") or 60.0)
    op = ops[-1]
    since = cur.get("since")
    out = {"op": op, "state": STATE_OF.get(op), "label": OPERATION_LABELS.get(op, op), "since": since, "t": last["t"], "stale": stale,
           "confidence_pct": cur.get("confidence_pct"), "evidence": cur.get("evidence"),
           "time_in_state_s": _r(last["t"] - since, 0) if since is not None else None, "since_clipped": since is not None and since <= window_start + 1}
    # on bottom: continuous time with (hole depth - bit depth) <= on-bottom exit distance, back from the latest sample
    lim = cfg.get("on_bottom_exit_m") or 1.5
    off = (last.get("depth") - last.get("bit_depth")) if last.get("depth") is not None and last.get("bit_depth") is not None else None
    out["off_bottom_m"] = _r(off, 1)
    if off is not None and off <= lim:
        i = len(rows) - 1
        gap = cfg.get("gap_s") or 30.0
        while i > 0:
            a, b = rows[i - 1], rows[i]
            if b["t"] - a["t"] > gap or a.get("depth") is None or a.get("bit_depth") is None or a["depth"] - a["bit_depth"] > lim:
                break
            i -= 1
        out["on_bottom_s"] = _r(last["t"] - rows[i]["t"], 0)
        out["on_bottom_clipped"] = i == 0
    else:
        out["on_bottom_s"] = None
    # current stand: since the end of the last connection (hole depth at that moment)
    conns = (analysis.get("connections") or {}).get("items") or []
    lastc = max((c for c in conns if c.get("end") is not None and c["end"] <= last["t"]), key=lambda c: c["end"], default=None)
    if lastc and op not in ("CONNECTION", "TRIP_IN", "TRIP_OUT"):
        j = bisect.bisect_left(times, lastc["end"])
        d0 = next((rows[k]["depth"] for k in range(j, len(rows)) if rows[k].get("depth") is not None), None)
        out["stand_s"] = _r(last["t"] - lastc["end"], 0)
        out["stand_m"] = _r(last["depth"] - d0, 1) if (d0 is not None and last.get("depth") is not None and last["depth"] >= d0) else None
        out["stand_from"] = lastc["end"]
    else:
        out["stand_s"] = out["stand_m"] = None
        out["stand_reason"] = "In a connection or trip" if op in ("CONNECTION", "TRIP_IN", "TRIP_OUT") else "No completed connection in the selected period"
    return out


def build(rows, ops, analysis, perf, wbi, anomaly, extrap, records, cfg, now, simulated, range_label) -> Dict[str, Any]:
    if not rows:
        return {"available": False, "reason": "No samples in the selected period."}
    start, stop = analysis["start"], analysis["stop"]
    rop = analysis.get("rop") or {}
    q = analysis.get("quality") or {}
    covered = q.get("covered_s")
    kpi = (perf or {}).get("kpi") or {}
    tqf = TQ.get(cfg.get("torque_unit"))
    strip = parameter_strip(rows, cfg, now, simulated)
    state = rig_state(rows, ops, analysis, cfg, now, simulated, start)
    stale = state.get("stale")

    # ---------------- summary ribbon
    summary = {"label": range_label, "meters": rop.get("footage_m"), "meters_drilling": rop.get("footage_drilling_m"),
               "avg_rop": _r(rop["footage_m"] / (covered / 3600), 1) if (covered and rop.get("footage_m") is not None) else None,
               "on_bottom_rop": rop.get("on_bottom_rop_mph"), "drilling_s": rop.get("drilling_s"),
               "rig_eff": kpi.get("rig_efficiency_pct"), "conn_eff": kpi.get("connection_efficiency_pct"), "trip_eff": kpi.get("trip_efficiency_pct"),
               "ilt_s": kpi.get("ilt_s"), "npt_s": kpi.get("npt_s"), "resets": len(rop.get("depth_resets") or []), "rejected": rop.get("rejected_depth_steps"),
               "ilt_reason": (perf or {}).get("ilt_reason"),
               "conn_reason": None if kpi.get("connection_efficiency_pct") is not None else ("Needs an approved connection target" if not cfg.get("connection_target_min") else "No connection in the period"),
               "trip_reason": None if kpi.get("trip_efficiency_pct") is not None else ("Needs an approved trip rate target" if not (cfg.get("trip_rate_target_mph") or cfg.get("trip_rate_target_in_mph")
                                                                                                                  or cfg.get("trip_rate_target_out_mph") or cfg.get("_trip_bm")) else "No completed trip in the period"),
               "benchmark_sources": cfg.get("_benchmark_sources") or {}, "covered_s": covered,
               "connection_target_min": cfg.get("connection_target_min")}

    # ---------------- activity distribution (reconciles to the window span)
    dist = kpi.get("distribution") or []
    span = kpi.get("span_s") or (stop - start)
    dist_sum = sum(x["s"] for x in dist)

    # ---------------- indicator rows (defined measures only)
    rows_ind = []
    bins = rop.get("by_depth") or []
    p75 = sorted(e["rop"] for e in bins)[int(0.75 * (len(bins) - 1))] if len(bins) >= 8 else None
    drill_recent = [i for i in range(len(rows)) if ops[i] in DRILLING and rows[i]["t"] >= stop - 1800]
    cur_rop = None
    if drill_recent:
        sub = [e for e in bins if e.get("t") and e["t"] >= stop - 1800]
        if sub:
            cur_rop = sum(e["rop"] for e in sub) / len(sub)
    rows_ind.append({"key": "perf", "label": "Drilling Performance", "value": _r(min(100.0, 100 * cur_rop / p75), 0) if (p75 and cur_rop) else None, "unit": "%",
                     "tone": "info", "text": None, "basis": "Recent 1-m on-bottom ROP (last 30 min) ÷ this period's 75th-percentile 1-m ROP, capped at 100 %",
                     "reason": None if p75 else "Needs >= 8 drilled 1-m intervals in the period" if not cur_rop else "Not drilling in the last 30 min"})
    b = (wbi or {}).get("balance") or {}
    rows_ind.append({"key": "balance", "label": "Well Balance", "value": None, "unit": None, "text": b.get("status") or "Unknown", "tone": b.get("tone") or "muted",
                     "basis": "Minimum open-hole overbalance (MW − PP) and fracture margin vs approved minimum margins (page 3)", "reason": b.get("why")})
    c = (wbi or {}).get("cleaning") or {}
    lv = [c.get("cut_level"), c.get("av_level")]
    worst = "Alert" if "Alert" in lv else "Watch" if "Watch" in lv else "Normal" if all(x == "Normal" for x in lv) else ("Unknown" if any(x in (None, "Unknown") for x in lv) else "No limit set")
    rows_ind.append({"key": "cleaning", "label": "Hole Cleaning", "value": None, "text": worst, "tone": {"Normal": "ok", "Watch": "warn", "Alert": "bad"}.get(worst, "muted"),
                     "basis": "Worst of modelled cuttings concentration and open-hole annular velocity vs section targets (page 3)",
                     "reason": None if worst != "Unknown" else "Needs drilling with mud check, string geometry and section targets"})
    rk = (wbi or {}).get("risk") or {}
    rows_ind.append({"key": "wellbore", "label": "Wellbore Health", "value": rk.get("overall"), "unit": "/100 score", "text": rk.get("overall_band"),
                     "tone": {"Low": "ok", "Elevated": "warn", "High": "bad"}.get(rk.get("overall_band"), "muted"),
                     "basis": "Highest wellbore indicator score (loss / influx / pack-off / stuck pipe), not a probability (page 3)",
                     "reason": None if rk.get("overall") is not None else "Fewer than 2 evaluable contributors"})
    tl = cfg.get("torque_limit_knm")
    rot = [rows[i]["torque"] * tqf for i in drill_recent if ops[i] == "DRILLING_ROTARY" and rows[i].get("torque") is not None] if tqf else []
    tq_used = _r(100 * statistics.median(rot) / tl, 0) if (rot and tl) else None
    rows_ind.append({"key": "string", "label": "Drillstring Condition", "value": tq_used, "unit": "% of torque limit",
                     "text": None, "tone": "muted" if tq_used is None else ("bad" if tq_used > 100 else "info"),
                     "basis": "Median rotary-drilling surface torque (last 30 min) ÷ configured torque limit; > 100 % = limit exceeded",
                     "reason": None if tq_used is not None else ("Torque unit not verified" if not tqf else "No torque limit configured" if not tl else "Not rotary drilling in the last 30 min")})
    rows_ind.append({"key": "rig", "label": "Rig Efficiency", "value": kpi.get("rig_efficiency_pct"), "unit": "%", "text": None, "tone": "info",
                     "basis": "(covered − NPT − ILT) ÷ covered time; ILT only where approved targets exist", "reason": None if kpi.get("rig_efficiency_pct") is not None else "No covered time"})
    cov = q.get("coverage_pct")
    rows_ind.append({"key": "data", "label": "Data Confidence", "value": cov, "unit": "% coverage", "text": None,
                     "tone": "muted" if cov is None else ("ok" if cov >= 95 else "warn" if cov >= 80 else "bad"),
                     "basis": "Share of the selected period covered by historian samples (gaps > gap limit excluded); ≥ 95 % ok, ≥ 80 % watch",
                     "reason": None if cov is not None else "No samples"})
    if stale:
        for r in rows_ind:
            r.update(tone="muted", text="Stale" if r["value"] is None else r["text"], reason="Telemetry is stale")
    judged = [r for r in rows_ind if r["tone"] in ("ok", "warn", "bad")]
    index = {"ok": sum(1 for r in judged if r["tone"] == "ok"), "of": len(judged),
             "basis": "Number of rule-judged indicators within their limits ÷ indicators that have an approved rule and enough inputs. Not a performance score."}

    # ---------------- events and advisory (rule-based, evidence first)
    events = []
    for e in (anomaly or {}).get("events") or []:
        events.append({"t": e["start"], "kind": "anomaly", "title": f"{e['label']} {'rise' if e['direction'] == 'high' else 'drop'} ({e['level']})",
                       "status": e["status"], "tone": "bad" if e["level"] == "Critical" else "warn", "evidence": f"peak z {e.get('peak_z')}, baseline {e.get('baseline')} {e['unit']}"})
    for e in (analysis.get("mud") or {}).get("events") or []:
        events.append({"t": e["start"], "kind": "volume", "title": f"{e['kind']} - {e['status'].lower()}", "status": "Monitoring" if stop - e["end"] < 3600 else "Closed",
                       "tone": "warn" if e["status"] == "Indicator - verify" else "muted", "evidence": e["evidence"]})
    for e in (analysis.get("rop") or {}).get("depth_resets") or []:
        events.append({"t": e["t"], "kind": "data", "title": "Depth reset excluded from footage", "status": "Info", "tone": "muted", "evidence": f"{e['from']} → {e['to']} m"})
    for g in q.get("gaps") or []:
        events.append({"t": g["start"], "kind": "data", "title": f"Data gap {round(g['duration_s'] / 60, 1)} min", "status": "Info", "tone": "muted", "evidence": "no historian samples"})
    events.sort(key=lambda e: -e["t"])

    adv = []
    if stale:
        adv.append({"title": "Telemetry stale", "tone": "bad", "evidence": f"Latest sample {int(now - rows[-1]['t'])} s old.",
                    "advisory": "Restore the data feed before relying on any analytics."})
    for e in (anomaly or {}).get("active") or []:
        adv.append({"title": f"{e['label']} {'rising' if e['direction'] == 'high' else 'falling'} (anomaly)", "tone": "bad" if e["level"] == "Critical" else "warn",
                    "evidence": f"{e['label']} deviates from its same-operation baseline (peak z {e.get('peak_z')}, baseline {e.get('baseline')} {e['unit']}) since {int((stop - e['start']) / 60)} min.",
                    "advisory": "Verify the reading and review the trend with the driller per rig procedure."})
    for x in (wbi or {}).get("recommendations") or []:
        if x["level"] in ("bad", "warn"):
            head = x["text"].split(" - ")[0].split(":")[0]
            adv.append({"title": (head.split(" at ")[0] + (" - " + head.split(" at ")[1].split(" ")[0] if " at " in head else ""))[:60], "tone": x["level"], "evidence": x["text"], "advisory": "Review per the approved programme / rig procedure (surface indicator, not a diagnosis)."})
    for it in (extrap or {}).get("items") or []:
        if it.get("key") == "torque" and it.get("trend") == "up" and it.get("slope_per_h") is not None:
            adv.append({"title": "Torque trend increasing", "tone": "warn", "evidence": f"Robust trend of rotary-drilling torque over the last 2 h: {it['slope_per_h']:+.2f} kNm/h ({it.get('method') or 'Theil-Sen'}).",
                        "advisory": "Review hole condition indicators with the driller; no set-point change is implied."})
    if not adv:
        adv.append({"title": "No indicator at Watch or Alert", "tone": "ok", "evidence": f"{len([e for e in events if e['kind'] == 'anomaly'])} anomaly event(s) in the period, none active; no surface-volume indicator to verify.",
                    "advisory": "Continue routine monitoring."})
    order = {"bad": 0, "warn": 1, "ok": 2}
    adv.sort(key=lambda a: order.get(a["tone"], 3))

    # ---------------- charts
    tb = []
    times = [r["t"] for r in rows]
    nb = 60
    dt = (stop - start) / nb
    gap = cfg.get("gap_s") or 30.0
    max_rate = (cfg.get("max_rop_mph") or 250.0) / 3600.0
    for k in range(nb):
        t0, t1 = start + k * dt, start + (k + 1) * dt
        i0, i1 = bisect.bisect_left(times, t0), bisect.bisect_left(times, t1)
        foot = secs = 0.0
        for i in range(max(i0, 1), i1):
            step = times[i] - times[i - 1]
            if ops[i - 1] in DRILLING and 0 < step <= gap:
                secs += step
                d0, d1 = rows[i - 1].get("depth"), rows[i].get("depth")
                if d0 is not None and d1 is not None and 0 < d1 - d0 <= max_rate * step + 0.05:
                    foot += d1 - d0
        sens = [rows[i]["rop"] for i in range(i0, i1) if ops[i] in DRILLING and rows[i].get("rop") is not None]
        tb.append({"t": round(t0 + dt / 2), "rop": _r(foot / (secs / 3600), 1) if secs >= 60 else None, "sensor": _r(sum(sens) / len(sens), 1) if sens else None})
    return {"available": True, "simulated": simulated, "stale": stale, "start": start, "stop": stop, "latest_t": rows[-1]["t"],
            "strip": strip, "state": state, "summary": summary, "indicators": rows_ind, "index": index,
            "advisory": adv[:3], "events": events[:12], "rop_bins": tb,
            "activity": {"items": dist, "span_s": span, "sum_s": _r(dist_sum, 0), "reconciles": abs(dist_sum - span) <= max(5.0, 0.005 * span)},
            "definitions": DEFINITIONS}


DEFINITIONS = {
    "strip": "Latest sample of each tag in the selected period; Stale when older than the configured stale limit. Torque converted only with a verified unit.",
    "meters": "Validated hole-depth advance in the period (depth resets, implausible steps and gaps excluded).",
    "avg_rop": "Interval-average ROP = meters ÷ covered time (all activities).",
    "on_bottom_rop": "On-bottom ROP = footage while drilling ÷ drilling (rotary + slide) time.",
    "activity": "Each second assigned once: recorded NPT > ILT > sensor activity; Unclassified and No data included, so the total equals the period.",
    "rig_eff": "(covered − NPT − ILT) ÷ covered.",
    "conn_eff": "Σ min(connection time, approved target) ÷ Σ connection time.",
    "trip_eff": "Σ min(trip time, benchmark from approved trip rate) ÷ Σ trip time, completed trips only.",
    "rop_bins": "Time-binned on-bottom ROP (≥ 60 s drilling per bin); sensor ROP mean shown for comparison.",
}
