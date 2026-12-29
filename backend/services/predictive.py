"""Predictive Intelligence (page 6): anomaly detection, risk / dysfunction indicator scores,
statistical parameter extrapolation, offset-well comparison and envelope-based optimisation.

Nothing here is a validated predictive model. Every output carries its method and status:

* MEASURED     - sensor values and their statistics.
* INDICATOR    - rule-based scores 0-100 from measured / calculated indicators vs approved limits.
                 Scores are NOT probabilities.
* EXTRAPOLATION- robust linear trend (Theil-Sen) of recent same-operation data with a residual band.
                 Not validated as a forecast.
* SCENARIO     - arithmetic with stated assumptions (e.g. constant ROP); not a forecast.
* BENCHMARK    - observed data from this well or imported offset wells.

Anomaly detection (method "ROBUST-Z v1"):
  baseline = median and MAD of the same signal, same operation group, in the preceding
  ``anomaly_baseline_min`` minutes (samples already flagged are excluded); scale =
  max(1.4826*MAD, absolute floor, 2 % of |median|); z = (value - median) / scale.
  Watch at |z| >= anomaly_z_watch, Critical at |z| >= anomaly_z_crit, held for
  anomaly_persist_s to open, cleared when |z| < anomaly_z_clear for anomaly_persist_s.
  The first anomaly_guard_s after an operation change and samples after a data gap are not
  evaluated; a gap or operation change closes an open event.
Advisory only: nothing here writes to the PLC or rig control systems.
"""
from __future__ import annotations

import bisect
import math
import statistics
from typing import Any, Dict, List, Optional, Tuple

from services.programme_schema import range_in, section_at

METHOD = "ROBUST-Z v1"
SIG = [("torque", "Torque", "kNm"), ("rpm", "RPM", "rpm"), ("flow_in", "Flow In", "gpm"), ("spp", "SPP", "psi"),
       ("hookload", "Hook load", "t"), ("wob", "WOB", "t"), ("flow_out_pct", "Return flow", "%")]
NO_SENSOR = [("mud_temp", "Mud Temp", "°C"), ("vibration", "Vibration", "g")]
GROUP = {"DRILLING_ROTARY": "rotary drilling", "DRILLING_SLIDE": "slide drilling", "DRILLING_UNKNOWN": "drilling (mode unknown)", "CIRCULATING": "circulating", "REAMING": "reaming",
         "TRIP_IN": "tripping", "TRIP_OUT": "tripping"}
APPLIES = {"torque": {"rotary drilling", "reaming"}, "rpm": {"rotary drilling", "reaming"},
           "flow_in": {"rotary drilling", "slide drilling", "circulating", "reaming"}, "spp": {"rotary drilling", "slide drilling", "circulating", "reaming"},
           "hookload": {"tripping"}, "wob": {"rotary drilling", "slide drilling"}, "flow_out_pct": {"rotary drilling", "slide drilling", "circulating", "reaming"}}
FLOOR = {"torque": 0.5, "rpm": 3.0, "flow_in": 15.0, "spp": 50.0, "hookload": 2.0, "wob": 0.5, "flow_out_pct": 2.0}
TQ = {"kNm": 1.0, "daNm": 0.01, "Nm": 0.001, "ft-lbf": 0.0013558179}
UNIT_TABLES = {"wob": {"t": 1.0, "klbf": 0.45359237, "kN": 0.1019716}, "rpm": {"rpm": 1.0},
               "discharge": {"gpm": 1.0, "lpm": 0.2641720524, "m3/min": 264.1720524, "bbl/min": 42.0},
               "spp": {"psi": 1.0, "bar": 14.5037738, "kg/cm2": 14.2233433, "kPa": 0.1450377, "MPa": 145.0377377}}
LEVEL_PTS = {"Normal": 0.0, "Watch": 50.0, "Alert": 100.0}


def _r(v, d=2):
    return None if v is None else round(v, d)


def _num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _mean(v):
    v = [x for x in v if x is not None]
    return sum(v) / len(v) if v else None


# ================================================================== anomaly detection

def detect(rows, ops, cfg, start, stop, latest_age_s=None):
    zw, zc, zclr = cfg.get("anomaly_z_watch") or 3.0, cfg.get("anomaly_z_crit") or 5.0, cfg.get("anomaly_z_clear") or 2.0
    persist = cfg.get("anomaly_persist_s") or 60.0
    base_s = (cfg.get("anomaly_baseline_min") or 30.0) * 60
    guard = cfg.get("anomaly_guard_s") or 90.0
    gap = max(cfg.get("gap_s") or 30.0, 2.5 * (cfg.get("_sample_s") or 5.0))
    tqf = TQ.get(cfg.get("torque_unit"))
    n = len(rows)
    times = [r["t"] for r in rows]
    codes, hl_thr = cfg.get("slips_in_codes"), cfg.get("slips_hookload_t")
    def in_slips(r):
        if codes:
            return r.get("slips") in codes
        return hl_thr is not None and r.get("hookload") is not None and r["hookload"] < hl_thr
    # tripping hook load is only comparable out of slips; without a slips source it is not evaluated
    groups = [("tripping" if (codes or hl_thr is not None) and not in_slips(r) else None) if GROUP.get(o) == "tripping" else GROUP.get(o)
              for o, r in zip(ops, rows)]
    since = [0.0] * n   # time since the operation group changed / data resumed
    for i in range(n):
        if i == 0 or groups[i] != groups[i - 1] or times[i] - times[i - 1] > gap:
            since[i] = 0.0
        else:
            since[i] = since[i - 1] + (times[i] - times[i - 1])
    nb = 96
    bw = max(1.0, (stop - start) / nb)
    out: Dict[str, Any] = {"events": [], "status": [], "score_series": {}, "method": METHOD,
                           "settings": {"z_watch": zw, "z_crit": zc, "z_clear": zclr, "persist_s": persist, "baseline_min": base_s / 60, "guard_s": guard}}
    for key, label, unit in SIG:
        if key == "torque" and not tqf:
            out["status"].append({"key": key, "label": label, "unit": unit, "status": "Not evaluated", "reason": "Torque unit not verified"})
            continue
        val = (lambda r: None if r.get("torque") is None else r["torque"] * tqf) if key == "torque" else (lambda r, k=key: r.get(k))
        hist: Dict[str, List[Tuple[float, float]]] = {}
        level, cand, cand_since, clear_since, crit_since = 0, 0, None, None, None
        ev = None
        last_eval = None
        bsum = [0.0] * nb
        bcnt = [0] * nb
        cache: Dict[str, Tuple[float, Optional[float], Optional[float], int]] = {}
        for i in range(n):
            g, v, t = groups[i], val(rows[i]), times[i]
            applicable = g in APPLIES[key]
            if ev and (not applicable or since[i] == 0.0 or v is None):
                ev["end"] = times[i - 1] if i else t
                ev["status"] = "Ended (operation change / gap)"
                out["events"].append(ev)
                ev, level, cand, cand_since, clear_since, crit_since = None, 0, 0, None, None, None
            if not applicable or v is None:
                continue
            h = hist.setdefault(g, [])
            # baseline (recomputed at most every 60 s)
            c = cache.get(g)
            if c is None or t - c[0] >= 60:
                lo = bisect.bisect_left([x[0] for x in h], t - base_s) if h else 0
                win = [x[1] for x in h[lo:]]
                if len(win) >= 15 and h and t - h[lo][0] >= base_s / 3:
                    med = statistics.median(win)
                    mad = statistics.median([abs(x - med) for x in win])
                    c = (t, med, max(1.4826 * mad, FLOOR[key], 0.02 * abs(med)), len(win))
                else:
                    c = (t, None, None, len(win))
                cache[g] = c
            _, med, scale, nbase = c
            if since[i] < guard or med is None:
                h.append((t, v))
                last_eval = {"t": t, "value": v, "baseline": med, "z": None, "group": g, "n": nbase,
                             "state": "Insufficient baseline" if med is None else "Settling after operation change"}
                continue
            z = (v - med) / scale
            a = abs(z)
            k = min(nb - 1, max(0, int((t - start) / bw)))
            bsum[k] += min(1.0, a / zc)
            bcnt[k] += 1
            # persistence: |z| must stay above a threshold (same sign) for persist_s before a level is entered
            sgn = 1 if z > 0 else -1
            if a >= zw and (cand_since is None or cand != sgn):
                cand, cand_since = sgn, t
            elif a < zw:
                cand, cand_since = 0, None
            if a >= zc and (crit_since is None or cand != sgn):
                crit_since = t
            elif a < zc:
                crit_since = None
            want = 0
            if cand_since is not None and t - cand_since >= persist:
                want = 2 if crit_since is not None and t - crit_since >= persist else 1
            if want > level:
                if ev is None:
                    ev = {"key": key, "label": label, "unit": unit, "start": cand_since, "end": None, "level": "Watch", "peak_z": z, "peak_value": v,
                          "baseline": med, "group": g, "direction": "high" if z > 0 else "low", "status": "Active"}
                level = want
                if level == 2:
                    ev["level"] = "Critical"
                clear_since = None
            if ev:
                if a > abs(ev["peak_z"]):
                    ev["peak_z"], ev["peak_value"] = z, v
                if a < zclr:
                    clear_since = clear_since or t
                    if t - clear_since >= persist:
                        ev["end"], ev["status"] = t, "Resolved"
                        out["events"].append(ev)
                        ev, level, clear_since = None, 0, None
                else:
                    clear_since = None
            else:
                h.append((t, v))   # only non-anomalous samples feed the baseline
            if len(h) > 5000:
                del h[:1000]
            last_eval = {"t": t, "value": v, "baseline": med, "z": z, "group": g, "n": nbase, "state": None}
        if ev:
            out["events"].append(ev)
        out["score_series"][key] = [_r(bsum[j] / bcnt[j], 3) if bcnt[j] else None for j in range(nb)]
        # current status
        st = {"key": key, "label": label, "unit": unit}
        cur_g = groups[-1] if n else None
        if not n:
            st["status"] = "No data"
        elif latest_age_s is not None and latest_age_s > 120:
            st.update(status="Stale", reason=f"last sample {int(latest_age_s)} s old")
        elif cur_g not in APPLIES[key]:
            st.update(status="Not applicable", reason=f"current operation: {cur_g or 'other / stationary'}")
        elif last_eval is None or times[-1] - last_eval["t"] > 300:
            st.update(status="No data", reason="no valid recent sample")
        elif last_eval["state"]:
            st.update(status=last_eval["state"], value=_r(last_eval["value"]), baseline=_r(last_eval["baseline"]), n=last_eval["n"])
        else:
            active = ev is not None
            lvl = ("Critical" if level == 2 else "Watch") if active else "Normal"
            dev = 100 * (last_eval["value"] - last_eval["baseline"]) / last_eval["baseline"] if last_eval["baseline"] else None
            st.update(status=lvl, value=_r(last_eval["value"]), baseline=_r(last_eval["baseline"]), z=_r(last_eval["z"]),
                      deviation_pct=_r(dev, 1), group=last_eval["group"], n=last_eval["n"])
        out["status"].append(st)
    for key, label, unit in NO_SENSOR:
        out["status"].append({"key": key, "label": label, "unit": unit, "status": "No sensor", "reason": "Not mapped in the data acquisition"})
    for e in out["events"]:
        e["peak_z"], e["peak_value"], e["baseline"] = _r(e["peak_z"]), _r(e["peak_value"]), _r(e["baseline"])
        e["duration_s"] = _r((e["end"] or times[-1]) - e["start"], 0) if times else None
    out["events"].sort(key=lambda e: -e["start"])
    span_h = max(1e-6, (stop - start) / 3600)
    out["event_rate_per_h"] = _r(len(out["events"]) / span_h, 2)
    out["active"] = [e for e in out["events"] if e["status"] == "Active"]
    out["bin_s"] = bw
    return out


def hints(events, now):
    """Rule-based hypotheses from co-occurring recent events (last 2 h). Not diagnoses."""
    rec = [e for e in events if (e["end"] or now) >= now - 7200]
    by = {}
    for e in rec:
        by.setdefault((e["key"], e["direction"]), []).append(e)

    def near(a, b):
        return any(abs(x["start"] - y["start"]) <= 900 for x in a for y in b)
    out = []
    if ("spp", "high") in by and ("torque", "high") in by and near(by[("spp", "high")], by[("torque", "high")]):
        out.append(("Possible pack-off / cuttings loading", "SPP and torque rose above their baselines within 15 min of each other.", "Check hole cleaning: circulation, cuttings at shakers, drag on the next connection."))
    if ("spp", "low") in by and ("flow_in", "low") not in by and ("flow_in", "high") not in by:
        out.append(("Possible washout or pump / flow-meter issue", "SPP fell below baseline while flow in stayed at its baseline.", "Check pump output (stroke counter vs flow meter) and surface lines; consider a pressure test."))
    if ("spp", "high") in by and ("torque", "high") not in by and ("flow_in", "high") not in by:
        out.append(("Possible restriction (nozzle / BHA) or mud property change", "SPP rose above baseline without a matching flow or torque change.", "Compare with the latest mud check and the hydraulics model on the Wellbore page."))
    if ("torque", "high") in by and ("spp", "high") not in by:
        out.append(("Possible hole-condition, bit or formation change", "Rotary torque rose above its drilling baseline without an SPP change.", "Watch drag and torque trend; compare with formation tops and the bit record."))
    if ("hookload", "high") in by or ("hookload", "low") in by:
        out.append(("Possible drag / tight spot while tripping", "Hook load departed from its tripping baseline.", "Note depth, compare pick-up / slack-off with the torque & drag model."))
    if ("flow_out_pct", "high") in by and ("flow_in", "high") not in by:
        out.append(("Return flow above baseline (indicator only)", "Return-flow paddle rose without a flow-in change. Not a kick diagnosis.", "Verify with a flow check and pit volume per the rig's well-control procedure."))
    return [{"title": t, "evidence": e, "action": a, "events": len(rec)} for t, e, a in out]


# ================================================================== extrapolation

def theil_sen(xs, ys):
    pts = list(zip(xs, ys))
    if len(pts) > 60:
        step = len(pts) / 60.0
        pts = [pts[int(k * step)] for k in range(60)]
    sl = [(y2 - y1) / (x2 - x1) for i, (x1, y1) in enumerate(pts) for (x2, y2) in pts[i + 1:] if x2 != x1]
    if not sl:
        return None
    m = statistics.median(sl)
    b = statistics.median([y - m * x for x, y in pts])
    return m, b


def extrapolate(rows, ops, cfg, horizon_min):
    tqf = TQ.get(cfg.get("torque_unit"))
    drill = ("DRILLING_ROTARY", "DRILLING_SLIDE", "DRILLING_UNKNOWN")
    if not rows or ops[-1] not in drill:
        return {"available": False, "reason": "Not drilling now - extrapolation is only made for the current drilling operation."}
    t_end = rows[-1]["t"]
    idx = [i for i in range(len(rows)) if rows[i]["t"] >= t_end - 7200 and ops[i] in drill]
    items = []
    for key, label, unit, f in (("rop", "ROP (sensor)", "m/hr", 1.0), ("wob", "WOB", "t", 1.0), ("torque", "Torque", "kNm", tqf), ("spp", "SPP", "psi", 1.0), ("flow_in", "Flow", "gpm", 1.0)):
        if f is None:
            items.append({"key": key, "label": label, "unit": unit, "reason": "Torque unit not verified"})
            continue
        pts = [((rows[i]["t"] - t_end) / 60.0, rows[i][key] * f) for i in idx if rows[i].get(key) is not None]
        if len(pts) < 20 or pts[-1][0] - pts[0][0] < 30:
            items.append({"key": key, "label": label, "unit": unit, "reason": "Needs >= 30 min of drilling data"})
            continue
        fit = theil_sen([p[0] for p in pts], [p[1] for p in pts])
        cur = _mean([p[1] for p in pts if p[0] >= -10])
        if not fit or cur is None:
            items.append({"key": key, "label": label, "unit": unit, "reason": "No trend"})
            continue
        m, b = fit
        res = [p[1] - (m * p[0] + b) for p in pts]
        sd = statistics.pstdev(res) if len(res) > 2 else 0.0
        pred = m * horizon_min + b
        band = 1.28 * sd * math.sqrt(1 + (horizon_min / max(1.0, abs(pts[0][0]))) ** 2)
        change = pred - cur
        trend = "up" if change > max(band * 0.5, 0.02 * abs(cur)) else "down" if change < -max(band * 0.5, 0.02 * abs(cur)) else "flat"
        items.append({"key": key, "label": label, "unit": unit, "current": _r(cur), "predicted": _r(pred), "band": _r(band), "trend": trend,
                      "slope_per_h": _r(m * 60, 3), "n": len(pts)})
    return {"available": True, "horizon_min": horizon_min, "items": items,
            "method": "Theil-Sen linear trend of the last 2 h of drilling samples; band = ±1.28 × residual SD (≈80 %) widened with horizon",
            "status": "EXTRAPOLATION - NOT VALIDATED"}


# ================================================================== offsets

def offset_bins(rows: List[Dict[str, Any]], step=25.0):
    b: Dict[int, Dict[str, List[float]]] = {}
    for r in rows:
        md = _num(r.get("md"))
        if md is None:
            continue
        slot = b.setdefault(int(md // step), {})
        for k in ("rop", "wob", "rpm", "flow", "spp", "torque"):
            v = _num(r.get(k))
            if v is not None:
                slot.setdefault(k, []).append(v)
    return {k: {kk: sum(vv) / len(vv) for kk, vv in s.items()} for k, s in b.items()}


def current_bins(by_depth, tqf, step=25.0):
    b: Dict[int, Dict[str, List[float]]] = {}
    for e in by_depth:
        k = int(e["depth"] // step)
        slot = b.setdefault(k, {})
        for src, dst, f in (("rop", "rop", 1), ("wob", "wob", 1), ("rpm", "rpm", 1), ("flow_in", "flow", 1), ("spp", "spp", 1), ("torque", "torque", tqf)):
            v = e.get(src)
            if v is not None and f:
                slot.setdefault(dst, []).append(v * f)
    return {k: {kk: sum(vv) / len(vv) for kk, vv in s.items()} for k, s in b.items()}


def running_average(series, keys=("current", "best", "avg")):
    """Average ROP from the first bin down to each bin. A well's line ends at its last bin with data:
    below that depth nothing was drilled, so there is no average to show."""
    last = {k: max((i for i, row in enumerate(series) if row.get(k) is not None), default=-1) for k in keys}
    acc = {k: [0.0, 0] for k in keys}
    out = []
    for i, row in enumerate(series):
        point = {"md": row["md"]}
        for k in keys:
            if row.get(k) is not None:
                acc[k][0] += row[k]
                acc[k][1] += 1
            point[k] = _r(acc[k][0] / acc[k][1], 1) if acc[k][1] and i <= last[k] else None
        out.append(point)
    return out


def _interval_mean(bins, a, b, key, step=25.0):
    v = [s[key] for k, s in bins.items() if a <= (k + 0.5) * step <= b and key in s]
    return sum(v) / len(v) if v else None


def similarity(off, ctx):
    """Weighted share of matched comparability criteria (only criteria with data on both sides count)."""
    crit = []
    md = ctx.get("md")
    near = [r for r in off["rows"] if md is not None and _num(r.get("md")) is not None and abs(_num(r["md"]) - md) <= 100]
    def add(name, w, ok, detail):
        crit.append({"name": name, "weight": w, "ok": ok, "detail": detail})
    add("Depth coverage (± 100 m of current depth)", 20, bool(near), f"{len(near)} offset rows" if near else "no offset data at this depth")
    oh = _num(near[0].get("hole_in")) if near else None
    add("Hole / bit size", 25, None if oh is None or ctx.get("hole_in") is None else abs(oh - ctx["hole_in"]) <= 0.25,
        f"offset {oh}\" vs current {ctx.get('hole_in')}\"" if oh is not None else "not in offset data")
    of = (near[0].get("formation") or "").strip().lower() if near else ""
    cf = (ctx.get("formation") or "").strip().lower()
    add("Formation", 20, None if not of or not cf else of == cf, f"offset '{of or '-'}' vs current '{cf or '-'}'")
    om = _num(near[0].get("mw_sg")) if near else None
    add("Mud weight (± 0.05 sg)", 15, None if om is None or ctx.get("mw_sg") is None else abs(om - ctx["mw_sg"]) <= 0.05,
        f"offset {om} vs current {ctx.get('mw_sg')} sg" if om is not None else "not in offset data")
    oi = _num(near[0].get("inc_deg")) if near else None
    add("Inclination (± 5°)", 10, None if oi is None or ctx.get("inc_deg") is None else abs(oi - ctx["inc_deg"]) <= 5,
        f"offset {oi}° vs current {ctx.get('inc_deg')}°" if oi is not None else "not in offset data")
    ob = (near[0].get("bit_type") or "").strip().lower() if near else ""
    cb = (ctx.get("bit_type") or "").strip().lower()
    add("Bit type", 10, None if not ob or not cb else ob == cb, f"offset '{ob or '-'}' vs current '{cb or '-'}'")
    ev = [c for c in crit if c["ok"] is not None]
    w = sum(c["weight"] for c in ev)
    score = 100.0 * sum(c["weight"] for c in ev if c["ok"]) / w if w else None
    return _r(score, 0), crit, sum(c["weight"] for c in crit)


# ================================================================== main

def build(rows, ops, analysis, cfg, programme, records, offsets, history_by_depth, wellbore, drillstring, now, simulated):
    tqf = TQ.get(cfg.get("torque_unit"))
    start, stop = analysis["start"], analysis["stop"]
    latest_age = (now - analysis["latest_t"]) if analysis.get("latest_t") else None
    cfg = {**cfg, "_sample_s": analysis.get("sample_s")}
    an = detect(rows, ops, cfg, start, stop, None if simulated else latest_age)
    hint = hints(an["events"], rows[-1]["t"] if rows else now)
    latest = analysis.get("latest") or {}
    cur_md = latest.get("depth")
    sec = section_at(programme, cur_md) if programme else None
    wb = wellbore if wellbore and wellbore.get("available") else None
    dsb = drillstring if drillstring and drillstring.get("available") else None
    ind = {i["name"]: i for i in (wb or {}).get("indicators") or []}
    level_of = lambda prefix: next((v["level"] for k, v in ind.items() if k.startswith(prefix)), None)  # noqa: E731

    # ---------------- stuck-pipe indicator score
    act = {(e["key"], e["direction"]) for e in an["active"]}
    contrib = []

    def c_add(name, level, basis):
        contrib.append({"name": name, "level": level, "points": LEVEL_PTS.get(level), "basis": basis})
    pk = level_of("SPP change") or level_of("Pack")
    if ("spp", "high") in act and ("torque", "high") in act:
        pk = "Alert"
    c_add("Pack-off indicator", pk if pk in LEVEL_PTS else None, "SPP / torque change vs limits and active anomalies")
    hc = level_of("Cuttings")
    c_add("Hole cleaning (cuttings)", hc if hc in LEVEL_PTS else None, "cuttings concentration vs approved limit")
    td = (dsb or {}).get("torque_drag") or {}
    dl, dv = td.get("drag_limit_t"), td.get("drag_t")
    c_add("Drag", None if dl is None or dv is None else ("Alert" if dv > dl else "Watch" if dv > 0.8 * dl else "Normal"), "measured drag at connections vs limit")
    fm = level_of("Fracture margin")
    c_add("ECD margin (losses → differential sticking)", fm if fm in LEVEL_PTS else None, "ECD vs planned fracture gradient")
    tc = level_of("Torque change")
    c_add("Torque trend", tc if tc in LEVEL_PTS else ("Watch" if ("torque", "high") in act else None), "torque change vs limit / anomaly")
    avail = [c for c in contrib if c["points"] is not None]
    raised = sorted((c["points"] for c in avail if c["points"] > 0), reverse=True)
    sp_score = _r(min(100.0, (raised[0] if raised else 0.0) + 10.0 * max(0, len(raised) - 1)), 0) if len(avail) >= 2 else None
    stuck = {"score": sp_score, "inputs": len(avail), "of": len(contrib), "contributors": contrib,
             "band": None if sp_score is None else ("High" if sp_score >= 60 else "Elevated" if sp_score >= 25 else "Low"),
             "method": "Highest contributor level (Normal 0, Watch 50, Alert 100) + 10 per additional raised contributor, max 100; needs ≥ 2 inputs",
             "status": "INDICATOR SCORE - not a probability"}

    # ---------------- dysfunction indicators
    bd = (analysis.get("rop") or {}).get("by_depth") or []
    recent = [e for e in bd if e.get("t") and e["t"] >= stop - 1800 and e.get("mse_psi")]
    mse_all = [e["mse_psi"] for e in bd if e.get("mse_psi")]
    dys = []
    if recent and len(mse_all) >= 10:
        ratio = _mean([e["mse_psi"] for e in recent]) / statistics.median(mse_all)
        dys.append({"name": "High MSE", "score": _r(max(0.0, min(100.0, (ratio - 1) * 100)), 0), "basis": f"recent MSE / period median = {ratio:.2f}"})
    else:
        dys.append({"name": "High MSE", "score": None, "reason": "MSE needs torque unit, bit size and drilling data"})
    dys.append({"name": "Bit Balling", "score": None, "reason": "Needs downhole / bit data and an approved detection method"})
    dys.append({"name": "Stick-Slip", "score": None, "reason": "Needs ≥ 1 Hz torque/RPM or downhole vibration"})
    dys.append({"name": "Poor WOB Transfer", "score": None, "reason": "Needs downhole WOB"})
    fl = [r["flow_in"] for r in rows if r["t"] >= stop - 1800 and (r.get("flow_in") or 0) > (cfg.get("flow_on") or 50)]
    if len(fl) >= 10:
        cv = 100 * statistics.pstdev(fl) / statistics.mean(fl)
        dys.append({"name": "Flow Instability", "score": _r(min(100.0, cv * 10), 0), "basis": f"flow-in CV {cv:.1f} % (last 30 min pumping)"})
    else:
        dys.append({"name": "Flow Instability", "score": None, "reason": "Needs ≥ 10 pumping samples in the last 30 min"})

    # ---------------- risk trend (anomaly-based indicator scores)
    ss = an["score_series"]
    nb = len(next(iter(ss.values()))) if ss else 0
    def mx(keys, k):
        v = [ss[x][k] for x in keys if x in ss and ss[x][k] is not None]
        return _r(100 * max(v), 0) if v else None
    trend = []
    for k in range(nb):
        a, b, c = mx(["torque", "spp", "hookload"], k), mx(["flow_out_pct"], k), mx(["rpm", "flow_in"], k)
        allv = [x for x in (a, b, c) if x is not None]
        trend.append({"t": _r(start + (k + 0.5) * an["bin_s"], 0), "stuck": a, "well": b, "equip": c, "overall": max(allv) if allv else None})

    # ---------------- offsets
    step = 25.0
    cbins = current_bins(history_by_depth or [], tqf, step)
    mud = next((r for r in sorted(records, key=lambda r: -(r.get("event_time") or 0)) if r.get("kind") == "mud_check"), None)
    eq = next((r for r in sorted(records, key=lambda r: -(r.get("event_time") or 0)) if r.get("kind") == "equipment"), None)
    form = None
    for f in (programme or {}).get("formations") or []:
        if cur_md is not None and _num(f.get("top_md")) is not None and _num(f.get("base_md")) is not None and f["top_md"] <= cur_md < f["base_md"]:
            form = f.get("name")
    inc = ((wb or {}).get("inputs") or {}).get("inc_deg")
    if inc is None:
        sv = [r for r in records if r.get("kind") == "survey" and _num((r.get("payload") or {}).get("inc")) is not None]
        inc = _num(max(sv, key=lambda r: r.get("event_time") or 0)["payload"]["inc"]) if sv else None
    ctx = {"md": cur_md, "hole_in": _num((sec or {}).get("hole_size_in")) or _num(((eq or {}).get("payload") or {}).get("bit_size_in")),
           "formation": form, "mw_sg": _num(((mud or {}).get("payload") or {}).get("mud_weight_sg")), "inc_deg": inc,
           "bit_type": ((eq or {}).get("payload") or {}).get("bit_type")}
    offs = []
    for o in offsets or []:
        sc, crit, _w = similarity(o, ctx)
        offs.append({"name": o["name"], "simulated": o.get("simulated", False), "similarity": sc, "criteria": crit, "bins": offset_bins(o["rows"], step), "id": o.get("id")})
    offs.sort(key=lambda x: -(x["similarity"] or -1))
    # interval drilled in the selected period
    per = [e["depth"] for e in bd]
    ia, ib = (min(per), max(per)) if per else ((cur_md - 50, cur_md) if cur_md else (None, None))
    if ia is not None and ib - ia < 50:
        ia = ib - 50
    cur_rop = (analysis.get("rop") or {}).get("on_bottom_rop_mph")
    for o in offs:
        o["rop_interval"] = _r(_interval_mean(o["bins"], ia, ib, "rop", step), 1) if ia is not None else None
    usable = [o for o in offs if (o["similarity"] or 0) >= 50 and o["rop_interval"] is not None]
    best = max(usable, key=lambda o: o["rop_interval"], default=None)
    avg = _mean([o["rop_interval"] for o in usable])
    depth_keys = sorted(set(cbins) | {k for o in offs for k in o["bins"]})
    series = []
    for k in depth_keys:
        row = {"md": (k + 0.5) * step, "current": _r(cbins.get(k, {}).get("rop"), 1)}
        if best:
            row["best"] = _r(best["bins"].get(k, {}).get("rop"), 1)
        vals = [o["bins"][k]["rop"] for o in usable if k in o["bins"] and "rop" in o["bins"][k]]
        row["avg"] = _r(sum(vals) / len(vals), 1) if vals else None
        series.append(row)
    cum = running_average(series)
    sections = []
    for s in (programme or {}).get("sections") or []:
        a, b = _num(s.get("md_from")), _num(s.get("md_to"))
        if a is None or b is None:
            continue
        cr = _interval_mean(cbins, a, b, "rop", step)
        br = _interval_mean(best["bins"], a, b, "rop", step) if best else None
        sections.append({"name": s.get("name") or f"{a:g}-{b:g} m", "from": a, "to": b, "current": _r(cr, 1), "best": _r(br, 1),
                         "gap_pct": _r(100 * (cr - br) / br, 0) if cr is not None and br else None})
    bench = []
    if sec and best:
        a, b = _num(sec.get("md_from")), min(_num(sec.get("md_to")) or 1e9, (cur_md or 0) + 1)
        for k, lab, unit in (("wob", "WOB", "t"), ("rpm", "RPM", "rpm"), ("spp", "SPP", "psi"), ("flow", "Flow", "gpm"), ("torque", "Torque", "kNm")):
            cv, bv = _interval_mean(cbins, a, b, k, step), _interval_mean(best["bins"], a, b, k, step)
            bench.append({"key": k, "label": lab, "unit": unit, "current": _r(cv, 1), "best": _r(bv, 1),
                          "gap_pct": _r(100 * (cv - bv) / bv, 0) if cv is not None and bv else None})
    offset_block = {
        "count": len(offs), "context": ctx, "interval": [ia, ib], "current_rop": cur_rop,
        "wells": [{k: o[k] for k in ("name", "simulated", "similarity", "criteria", "rop_interval", "id")} for o in offs],
        "best": {"name": best["name"], "rop": best["rop_interval"], "similarity": best["similarity"], "criteria": best["criteria"], "simulated": best["simulated"]} if best else None,
        "average_rop": _r(avg, 1), "gap_pct": _r(100 * (cur_rop - best["rop_interval"]) / best["rop_interval"], 0) if best and cur_rop is not None else None,
        "gap_mph": _r(cur_rop - best["rop_interval"], 1) if best and cur_rop is not None else None,
        "eff_gap_pct": _r(100 * (cur_rop - avg) / avg, 0) if avg and cur_rop is not None else None,
        "series": series, "cumulative": cum, "sections": sections, "benchmark": bench,
        "target_rop": (cfg.get("targets") or {}).get("target_rop"),
        "methods": {"similarity": "Weighted share of matched criteria (depth coverage 20, hole size 25, formation 20, mud weight 15, inclination 10, bit type 10); only criteria with data on both sides count; offsets below 50 % are not used",
                    "gap": "(current on-bottom ROP - best matched offset mean ROP over the same depth interval) / offset ROP",
                    "efficiency_gap": "(current - mean of matched offsets) / mean of matched offsets"},
    }

    # ---------------- optimisation (approved envelope, constraints, scenario)
    env = {}
    if sec:
        for key, tbl, mkey in (("wob", "wob", "wob"), ("rpm", "rpm", "rpm"), ("discharge", "discharge", "flow_in"), ("spp", "spp", "spp")):
            env[mkey] = range_in(sec.get(key), UNIT_TABLES[tbl])
    drill_idx = [i for i in range(len(rows)) if ops[i] in ("DRILLING_ROTARY", "DRILLING_SLIDE", "DRILLING_UNKNOWN")]
    recent_d = [i for i in drill_idx if rows[i]["t"] >= (rows[drill_idx[-1]]["t"] - 1800 if drill_idx else 0)]
    # rotary quantities (RPM, torque) only from rotary-drilling samples; slide samples would pull the average to ~0
    recent_rot = [i for i in recent_d if ops[i] == "DRILLING_ROTARY"]
    # the approved envelope is compared only while the rig is drilling (or stopped drilling < 15 min ago)
    drilling_recent = bool(drill_idx) and bool(rows) and (rows[-1]["t"] - rows[drill_idx[-1]]["t"]) <= 900
    def cur_of(k, f=1.0):
        idx = recent_rot if k in ("rpm", "torque") else recent_d
        return _mean([rows[i][k] * f for i in idx if rows[i].get(k) is not None])
    # a % change is shown only when the current value is a real working value (never against ~0)
    PCT_FLOOR = {"wob": 0.5, "rpm": 5.0, "flow_in": 50.0, "spp": 50.0, "torque": 0.5}
    targets = []
    for key, lab, unit, f in (("wob", "WOB", "t", 1.0), ("rpm", "RPM", "rpm", 1.0), ("flow_in", "Flow", "gpm", 1.0), ("spp", "SPP", "psi", 1.0), ("torque", "Torque", "kNm", tqf)):
        if f is None:
            targets.append({"key": key, "label": lab, "unit": unit, "reason": "Torque unit not verified"})
            continue
        cur = cur_of(key, f)
        r = env.get(key)
        if key == "torque":
            lim = _num(cfg.get("torque_limit_knm"))
            r = {"min": None, "max": lim} if lim is not None else None
        status, opt = None, None
        if not drilling_recent:
            status = "Not drilling - not evaluated"
        elif cur is not None and r and (r.get("min") is not None or r.get("max") is not None):
            lo, hi = r.get("min"), r.get("max")
            status = "Below range" if lo is not None and cur < lo else "Above range" if hi is not None and cur > hi else "In range"
            opt = min(max(cur, lo if lo is not None else cur), hi if hi is not None else cur)
        # share of drilling time outside the envelope
        out_share = None
        if r and drill_idx:
            vals = [rows[i][key] * f for i in drill_idx if rows[i].get(key) is not None]
            if vals:
                lo, hi = r.get("min"), r.get("max")
                out_share = 100.0 * sum(1 for v in vals if (lo is not None and v < lo) or (hi is not None and v > hi)) / len(vals)
        targets.append({"key": key, "label": lab, "unit": unit, "current": _r(cur, 1), "range": r, "status": status, "optimized": _r(opt, 1),
                        "change_pct": _r(100 * (opt - cur) / cur, 0) if opt is not None and cur is not None and abs(cur) >= PCT_FLOOR.get(key, 1.0) else None, "outside_pct": _r(out_share, 0),
                        "source": "approved programme range" if key != "torque" else "configured torque limit"})
    opps = []
    for t in targets:
        if t.get("outside_pct"):
            opps.append({"text": f"{t['label']} outside approved range", "evidence_pct": t["outside_pct"], "basis": "% of drilling samples in period"})
    conn = analysis.get("connections") or {}
    tgt = cfg.get("connection_target_min")
    if tgt and conn.get("items"):
        tot = sum(c["duration_s"] for c in conn["items"])
        ex = sum(max(0.0, c["duration_s"] - tgt * 60) for c in conn["items"])
        if ex > 0:
            opps.append({"text": "Connections above target time", "evidence_pct": _r(100 * ex / tot, 0), "basis": "% of connection time above target"})
    for h in hint:
        opps.append({"text": f"Investigate: {h['title'].lower()}", "evidence_pct": None, "basis": "active anomaly hypothesis"})
    opps.sort(key=lambda o: -(o["evidence_pct"] or 0))
    # benchmark ROP: matched offset, else this well's 75th percentile in the current section
    bench_rop, bench_src = None, None
    if best:
        bench_rop, bench_src = best["rop_interval"], f"best matched offset ({best['name']})"
    elif sec and cbins:
        a, b = _num(sec.get("md_from")), _num(sec.get("md_to"))
        v = sorted(s["rop"] for k, s in cbins.items() if "rop" in s and a <= (k + 0.5) * step <= b)
        if len(v) >= 8:
            bench_rop, bench_src = v[int(0.75 * (len(v) - 1))], "this well's 75th-percentile ROP in the current section"
    gain = _r(100 * (bench_rop - cur_rop) / cur_rop, 0) if bench_rop and cur_rop else None
    remaining = (_num(sec.get("md_to")) - cur_md) if sec and cur_md is not None and _num(sec.get("md_to")) else None
    scen = None
    if remaining and cur_rop and bench_rop and cur_rop > 0:
        h_cur, h_b = remaining / cur_rop, remaining / max(bench_rop, 1e-6)
        cpd, fpd = _num(cfg.get("cost_per_day")), _num(cfg.get("fuel_l_per_day"))
        scen = {"remaining_m": _r(remaining, 0), "hours_current": _r(h_cur, 1), "hours_benchmark": _r(h_b, 1), "days_saved": _r((h_cur - h_b) / 24, 2),
                "cost_current": _r(h_cur / 24 * cpd, 0) if cpd else None, "cost_benchmark": _r(h_b / 24 * cpd, 0) if cpd else None,
                "fuel_current": _r(h_cur / 24 * fpd, 0) if fpd else None, "fuel_benchmark": _r(h_b / 24 * fpd, 0) if fpd else None,
                "currency": cfg.get("cost_currency") or "", "assumptions": ["Constant ROP over the remaining section", "On-bottom drilling time only (connections, trips and NPT excluded)",
                                                                             f"Cost = days × configured cost per day ({cpd if cpd else 'not set'})", f"Fuel = days × configured fuel per day ({fpd if fpd else 'not set'})"]}
    curve = []
    if cur_rop:
        for hh in range(0, 25, 2):
            curve.append({"h": hh, "current": _r(cur_md + cur_rop * hh if cur_md is not None else cur_rop * hh, 0),
                          "benchmark": _r(cur_md + bench_rop * hh if (cur_md is not None and bench_rop) else None, 0)})
    cons = []
    w_cur = (wb or {}).get("current") or {}
    w_win = (wb or {}).get("window") or {}
    fg, fmn = w_win.get("fg_sg"), _num(cfg.get("frac_margin_min_sg"))
    cons.append({"label": "ECD", "unit": "sg", "current": w_cur.get("ecd_sg"), "limit": _r(fg - fmn, 2) if fg is not None and fmn is not None else None, "rule": "≤ FG − margin"})
    # only an APPROVED limit is a limit; the programme's planned maximum is shown for reference, never judged as "Exceeded"
    spl = _num(cfg.get("spp_limit_psi"))
    spp_plan = (env.get("spp") or {}).get("max")
    cons.append({"label": "SPP", "unit": "psi", "current": _r(latest.get("spp"), 0), "limit": spl, "rule": "≤ limit",
                 "planned_max": _r(spp_plan, 0), "note": None if spl is not None else ("planned max (GTO), not an approved limit" if spp_plan is not None else None)})
    cons.append({"label": "Torque", "unit": "kNm", "current": _r(latest["torque"] * tqf, 1) if tqf and latest.get("torque") is not None else None, "limit": _num(cfg.get("torque_limit_knm")), "rule": "≤ limit"})
    cons.append({"label": "Hook load", "unit": "t", "current": _r(latest.get("hookload"), 1), "limit": _num(cfg.get("hookload_limit_t")), "rule": "≤ limit"})
    cons.append({"label": "Drag", "unit": "t", "current": td.get("drag_t"), "limit": dl, "rule": "≤ limit"})
    rat = cfg.get("_ratings") or {}
    for c, rk in zip(cons, (None, "spp_psi", "torque_knm", "hookload_t", None)):
        c["rating"] = rat.get(rk) if rk else None
        if c["limit"] is None and c["rating"] is not None:
            c["limit"], c["rule"] = c["rating"], "≤ equipment rating (no approved limit set)"
    for c in cons:
        c["status"] = "No data" if c["current"] is None else "No limit set" if c["limit"] is None else ("OK" if c["current"] <= c["limit"] else "Exceeded")
    eff_gain = None
    if tgt and conn.get("items"):
        ex = sum(max(0.0, c["duration_s"] - tgt * 60) for c in conn["items"])
        span = stop - start
        eff_gain = _r(100 * ex / span, 1) if span else None
    optimisation = {"targets": targets, "opportunities": opps[:6], "benchmark_rop": _r(bench_rop, 1), "benchmark_source": bench_src, "current_rop": cur_rop,
                    "gain_pct": gain, "gain_mph": _r(bench_rop - cur_rop, 1) if bench_rop and cur_rop else None, "scenario": scen, "curve": curve,
                    "constraints": cons, "efficiency_gain_pct": eff_gain, "section": (sec or {}).get("name"),
                    "goal": cfg.get("optimization_goal") or "Max ROP within approved envelope",
                    "confidence": None, "confidence_reason": "No validated optimisation model - recommendations are envelope and benchmark based"}

    # ---------------- actions & insights (rule-based)
    actions = []
    for h in hint:
        actions.append(h["action"])
    for c in contrib:
        if c["level"] in ("Watch", "Alert"):
            actions.append(f"{c['name']}: {c['level'].lower()} - review per rig procedure ({c['basis']}).")
    for t in targets:
        if t.get("status") in ("Below range", "Above range"):
            actions.append(f"{t['label']} {t['current']} {t['unit']} is {t['status'].lower()} ({_fmt_range(t['range'])} {t['unit']}); confirm with the driller against the approved programme.")
    for c in cons:
        if c["status"] == "Exceeded":
            actions.append(f"{c['label']} above its configured limit ({c['current']} > {c['limit']} {c['unit']}).")
    insights = []
    if offset_block["gap_pct"] is not None:
        insights.append(f"Current on-bottom ROP is {abs(offset_block['gap_pct']):.0f} % {'above' if offset_block['gap_pct'] >= 0 else 'below'} the best matched offset ({best['name']}) over {ia:.0f}–{ib:.0f} m.")
    insights.append(f"{len(an['active'])} active anomaly(ies), {len(an['events'])} event(s) in the period ({an['method']}).")
    tq_item = None
    ex = extrapolate(rows, ops, cfg, int(cfg.get("forecast_horizon_min") or 60))
    for it in ex.get("items") or []:
        if it["key"] == "torque" and it.get("trend"):
            tq_item = it
    if tq_item:
        insights.append(f"Torque trend over the last 2 h is {tq_item['trend']} ({tq_item['slope_per_h']:+.2f} kNm/h).")
    insights.append("Model confidence: not validated - no labelled outcomes are available.")
    return {"anomaly": {**an, "hints": hint}, "stuck": stuck, "dysfunction": dys, "risk_trend": trend, "forecast": ex,
            "offsets": offset_block, "optimisation": optimisation, "actions": actions[:6] or ["No indicator at Watch or Alert; continue routine monitoring."],
            "insights": insights, "simulated": simulated,
            "status_note": "SIMULATED EXAMPLE - NOT VALIDATED" if simulated else "Indicators and extrapolations - not validated predictive models"}


def _fmt_range(r):
    if not r:
        return "no range"
    lo, hi = r.get("min"), r.get("max")
    return f"{lo if lo is not None else '…'}–{hi if hi is not None else '…'}"
