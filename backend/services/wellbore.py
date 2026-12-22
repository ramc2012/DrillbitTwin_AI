"""Wellbore page analytics: hydraulics, ECD / mud-weight window, hole cleaning, rule-based indicators.

Inputs are taken only from: measured telemetry, manual mud checks, bit/BHA records, accepted
surveys (or the planned trajectory, labelled as such), and the active well programme (planned
pore pressure / fracture gradient, casing). Planned values are never used as measurements.
Indicator levels are rule-based against configured limits; no probabilities are produced.
"""
from __future__ import annotations

import statistics
from typing import Any, Dict, List, Optional

from services import hydraulics as hy
from services import well_mgmt as wm

GRAD_TO_SG = {"sg": 1.0, "ppg": 1 / 8.33, "psi/ft": 1 / 0.433, "g/cc": 1.0, "kg/m3": 0.001}


def _num(v):
    return hy._num(v)


def to_sg(v) -> Optional[float]:
    if isinstance(v, dict):
        val, unit = _num(v.get("value")), v.get("unit")
        return val * GRAD_TO_SG[unit] if val is not None and unit in GRAD_TO_SG else None
    return None


def _latest(records: List[Dict[str, Any]], kind: str, t: float) -> Optional[Dict[str, Any]]:
    best = None
    for r in records:
        if r.get("kind") == kind and r.get("event_time") is not None and r["event_time"] <= t:
            if best is None or r["event_time"] > best["event_time"]:
                best = r
    return best


def active_bit_record(records: List[Dict[str, Any]], t: float) -> Optional[Dict[str, Any]]:
    """Latest bit/BHA record with geometry effective at t. None when that bit has since been pulled (a later record of the
    same bit run / serial carrying an IADC dull grade) - the string is then out of hole, not 'the last known string'."""
    eqs = sorted((r for r in records if r.get("kind") == "equipment" and r.get("event_time") is not None and r["event_time"] <= t),
                 key=lambda r: r["event_time"])
    bit = next((r for r in reversed(eqs) if _num((r.get("payload") or {}).get("bit_size_in")) or _num((r.get("payload") or {}).get("dp_od_in"))), None)
    if not bit:
        return None
    p = bit.get("payload") or {}
    key = (p.get("bit_run"), p.get("serial"))
    for r in eqs:
        q = r.get("payload") or {}
        if r["event_time"] >= bit["event_time"] and r is not bit and q.get("dull_grade") and (q.get("bit_run"), q.get("serial")) == key:
            return None
    return bit


def _casing_above(programme: Optional[Dict[str, Any]], hole_md: Optional[float], records=None, t=None):
    """Casing ID and shoe for hydraulics: installed casing record (actual) when present, else the programme (planned)."""
    if records is not None and t is not None:
        cid, shoe = wm.installed_casing_at(records, t, hole_md)
        if cid:
            return cid, shoe
    if not programme or hole_md is None:
        return None, None
    best = None
    for s in programme.get("sections") or []:
        shoe = _num(s.get("casing_shoe_md"))
        cid = _num(s.get("casing_id_in"))
        if shoe is not None and cid and shoe <= hole_md + 0.5:
            if best is None or shoe > best[1]:
                best = (cid, shoe)
    return best if best else (None, None)


def _formation_at(programme, md):
    for f in (programme or {}).get("formations") or []:
        a, b = _num(f.get("top_md")), _num(f.get("base_md"))
        if a is not None and b is not None and a <= md <= b:
            return f
    return None


def _hole_size(records, programme, t, md):
    eq = active_bit_record(records, t)
    if eq and _num(eq["payload"].get("bit_size_in")):
        return _num(eq["payload"]["bit_size_in"]), "bit record"
    for s in (programme or {}).get("sections") or []:
        a, b = _num(s.get("md_from")), _num(s.get("md_to"))
        if a is not None and b is not None and md is not None and a <= md <= b and _num(s.get("hole_size_in")):
            return _num(s["hole_size_in"]), "programme (planned)"
    return None, None


def _surveys(records, programme):
    by_md = {}
    for r in sorted((r for r in records if r.get("kind") == "survey" and r.get("md") is not None), key=lambda r: r.get("event_time") or 0):
        inc, azi = _num(r["payload"].get("inc")), _num(r["payload"].get("azi"))
        if inc is not None and azi is not None and 0 <= inc <= 180 and 0 <= azi < 360:
            by_md[float(r["md"])] = {"md": float(r["md"]), "inc": inc, "azi": azi}   # latest record wins at a repeated MD
    sv = [by_md[k] for k in sorted(by_md)]
    if sv:
        return sv, "accepted surveys"
    plan = [p for p in (programme or {}).get("deviation_plan") or [] if _num(p.get("md")) is not None]
    return plan, "planned trajectory (no accepted surveys)" if plan else "none"


def state_at(row, records, programme, cfg, surveys) -> Dict[str, Any]:
    t = row["t"]
    md = row.get("bit_depth") if row.get("bit_depth") is not None else row.get("depth")
    hole_md = row.get("depth")
    mud = _latest(records, "mud_check", t)
    eq = active_bit_record(records, t)
    hole, hole_src = _hole_size(records, programme, t, hole_md)
    cid, shoe = _casing_above(programme, hole_md, records, t)
    inst, _s = wm.installed_casing_at(records, t, hole_md)
    rig_eq = wm.rig_equipment_at(records, t) or {}
    tvd, _m = hy.tvd_at(md, surveys[0]) if md is not None else (None, None)
    return {"md": md, "q_gpm": row.get("flow_in"), "spp_psi": row.get("spp"), "rop_mph": row.get("rop"),
            "hole_in": hole, "casing_id_in": cid, "casing_shoe_md": shoe, "tvd_m": tvd,
            "mud": (mud or {}).get("payload") or {}, "string": _with_pumps((eq or {}).get("payload") or {}, rig_eq),
            "surface_lines": rig_eq.get("surface_lines") or [], "_casing_src": "installed casing record" if inst else ("programme (planned)" if cid else None),
            "cuttings": {"ds_in": cfg.get("cuttings_ds_in"), "sg": cfg.get("cuttings_sg")},
            "_mud": mud, "_eq": eq, "_hole_src": hole_src}


def _with_pumps(eq_payload: Dict[str, Any], rig_eq: Dict[str, Any]) -> Dict[str, Any]:
    """Pump specifications from the rig-equipment record take precedence over legacy pump fields in the bit record."""
    if not rig_eq:
        return eq_payload
    out = dict(eq_payload)
    for k in ("liner_in", "stroke_in", "pump_eff_pct"):
        if _num(rig_eq.get(k)) is not None:
            out[k] = _num(rig_eq[k])
    return out


def _pump_output(eq_payload, spm):
    liner, stroke, eff = _num(eq_payload.get("liner_in")), _num(eq_payload.get("stroke_in")), _num(eq_payload.get("pump_eff_pct"))
    if None in (liner, stroke, eff) or spm is None:
        return None
    return spm * 0.0102 * liner ** 2 * stroke * eff / 100.0


def _change(rows, key, recent_s, cond):
    if not rows:
        return None, 0, 0
    t_end = rows[-1]["t"]
    rec = [r[key] for r in rows if cond(r) and r.get(key) is not None and t_end - r["t"] <= recent_s]
    base = [r[key] for r in rows if cond(r) and r.get(key) is not None and t_end - r["t"] > recent_s]
    if len(rec) < 5 or len(base) < 5:
        return None, len(rec), len(base)
    b = statistics.median(base)
    return (100 * (statistics.median(rec) - b) / abs(b) if abs(b) > 1e-9 else None), len(rec), len(base)


def _level(value, limit, lower_is_worse=True, watch_factor=1.5):
    if value is None:
        return "Unknown"
    if limit is None:
        return "No limit set"
    if lower_is_worse:
        return "Alert" if value < limit else "Watch" if value < limit * watch_factor else "Normal"
    return "Alert" if value > limit else "Watch" if value > limit / watch_factor else "Normal"


def build(rows: List[Dict[str, Any]], ops: List[str], records: List[Dict[str, Any]], programme: Optional[Dict[str, Any]],
          cfg: Dict[str, Any], analysis: Dict[str, Any]) -> Dict[str, Any]:
    if not rows:
        return {"available": False, "reason": "No samples in the selected period."}
    surveys = _surveys(records, programme)
    pumping = [r for r in rows if (r.get("flow_in") or 0) > (cfg.get("flow_on") or 50)]
    ref = pumping[-1] if pumping else rows[-1]
    st = state_at(ref, records, programme, cfg, surveys)
    cur = hy.compute(st)
    cur["at_t"] = ref["t"]
    cur["pumping_now"] = bool(pumping) and pumping[-1] is rows[-1]
    mud = st["_mud"]
    eq = st["_eq"]
    # ---- window at current depth (planned PP/FG from the programme)
    hole_md = rows[-1].get("depth")
    form = _formation_at(programme, hole_md) if hole_md is not None else None
    pp, fg = (to_sg(form.get("pore_pressure")), to_sg(form.get("frac_gradient"))) if form else (None, None)
    mw = cur.get("mw_sg") or (hy.mud_ppg(mud["payload"]) / 8.33 if mud and hy.mud_ppg(mud["payload"]) else None)
    ecd = cur.get("ecd_sg")
    window = {"formation": (form or {}).get("name"), "pp_sg": pp, "fg_sg": fg, "mw_sg": mw, "ecd_sg": ecd,
              "overbalance_sg": round(mw - pp, 3) if (mw is not None and pp is not None) else None,
              "fracture_margin_sg": round(fg - ecd, 3) if (fg is not None and ecd is not None) else None,
              "source": "PP/FG: well programme (planned). MW: latest mud check. ECD: calculated."}
    # ---- depth profile (planned PP/FG per formation; MW constant; ECD scaled with annular loss)
    profile = []
    if hole_md and programme:
        step = max(25.0, hole_md / 40)
        d = 0.0
        apl = cur.get("annulus_loss_psi")
        bit_md = st["md"] or hole_md
        while d <= hole_md + 1e-6:
            f = _formation_at(programme, d)
            tvd_d, _m = hy.tvd_at(d, surveys[0])
            e = None
            if mw is not None and apl is not None and tvd_d and d > 0:
                e = mw + (apl * min(1.0, d / bit_md)) / (0.052 * tvd_d / hy.FT) / 8.33
            profile.append({"md": round(d, 1), "tvd": round(tvd_d, 1) if tvd_d else None, "pp_sg": to_sg((f or {}).get("pore_pressure")),
                            "fg_sg": to_sg((f or {}).get("frac_gradient")), "mw_sg": mw, "ecd_sg": round(e, 3) if e else None})
            d += step
    # ---- time series (pumping samples only; None when pumps off)
    step_n = max(1, len(rows) // 180)
    series = []
    for r in rows[::step_n]:
        item = {"t": r["t"], "spp": r.get("spp"), "flow_in": r.get("flow_in"), "flow_out_pct": r.get("flow_out_pct"), "spm": r.get("spm")}
        if (r.get("flow_in") or 0) > (cfg.get("flow_on") or 50):
            res = hy.compute(state_at(r, records, programme, cfg, surveys))
            item.update({k: res.get(k) for k in ("ecd_sg", "annulus_loss_psi", "va_openhole_mps", "cuttings_conc_pct", "model_spp_psi", "transport_ratio", "mw_sg")})
        series.append(item)
    # ---- pumps
    pumps = []
    eqp = st["string"]   # rig-equipment pump specifications first, then those in the bit record
    for key, name in (("spm1", "Pump 1"), ("spm2", "Pump 2")):
        spm = rows[-1].get(key)
        out = _pump_output(eqp, spm)
        pumps.append({"name": name, "spm": spm, "output_gpm": round(out, 0) if out is not None else None,
                      "running": spm is not None and spm >= (cfg.get("spm_on") or 10) / 2})
    total_out = sum(p["output_gpm"] for p in pumps if p["output_gpm"] is not None) if any(p["output_gpm"] is not None for p in pumps) else None
    flow_meter = rows[-1].get("flow_in")
    pump_check = {"calculated_gpm": round(total_out, 0) if total_out is not None else None, "flow_meter_gpm": flow_meter,
                  "difference_pct": round(100 * (flow_meter - total_out) / total_out, 1) if (total_out and flow_meter is not None) else None,
                  "basis": "SPM x 0.0102 x liner^2 x stroke x efficiency (rig equipment or bit/BHA record)" if total_out is not None else "liner size, stroke and efficiency not recorded"}
    # ---- rule-based indicators
    steady = lambda r: (r.get("flow_in") or 0) > (cfg.get("flow_on") or 50)  # noqa: E731
    spp_chg, n1, n2 = _change(rows, "spp", 1800, steady)
    rot = lambda r: (r.get("rpm") or 0) >= (cfg.get("rpm_on") or 10)  # noqa: E731
    tq_chg, _a, _b = _change(rows, "torque", 1800, rot)
    vol_events = [e for e in (analysis.get("mud") or {}).get("events", []) if rows[-1]["t"] - e["end"] <= 3600]
    hl_out = [rows[i]["hookload"] for i in range(len(rows)) if ops[i] == "TRIP_OUT" and rows[i].get("hookload") is not None]
    hl_in = [rows[i]["hookload"] for i in range(len(rows)) if ops[i] == "TRIP_IN" and rows[i].get("hookload") is not None]
    drag = statistics.median(hl_out) - statistics.median(hl_in) if len(hl_out) > 10 and len(hl_in) > 10 else None
    lim = cfg
    ind = [
        {"name": "Fracture margin (ECD)", "value": window["fracture_margin_sg"], "unit": "sg", "limit": lim.get("frac_margin_min_sg"),
         "level": _level(window["fracture_margin_sg"], lim.get("frac_margin_min_sg")), "relates_to": "Losses",
         "evidence": f"FG {window['fg_sg']} (planned) - ECD {window['ecd_sg']}" if window["fg_sg"] else "Planned fracture gradient not in programme"},
        {"name": "Overbalance (MW - PP)", "value": window["overbalance_sg"], "unit": "sg", "limit": lim.get("overbalance_min_sg"),
         "level": _level(window["overbalance_sg"], lim.get("overbalance_min_sg")), "relates_to": "Influx",
         "evidence": f"MW {window['mw_sg']} - PP {window['pp_sg']} (planned)" if window["pp_sg"] else "Planned pore pressure not in programme"},
        {"name": "Surface volume indicators (1 h)", "value": len(vol_events), "unit": "events", "limit": None,
         "level": "Watch" if any(e["status"] == "Indicator - verify" for e in vol_events) else "Normal", "relates_to": "Influx / losses",
         "evidence": "; ".join(e["evidence"] for e in vol_events[:2]) or "No unexplained active-volume change"},
        {"name": "SPP change at steady flow (30 min)", "value": round(spp_chg, 1) if spp_chg is not None else None, "unit": "%", "limit": lim.get("spp_change_max_pct"),
         "level": _level(abs(spp_chg) if spp_chg is not None else None, lim.get("spp_change_max_pct"), lower_is_worse=False), "relates_to": "Pack-off / washout",
         "evidence": f"{n1} recent vs {n2} earlier pumping samples"},
        {"name": "Torque change while rotating (30 min)", "value": round(tq_chg, 1) if tq_chg is not None else None, "unit": "%", "limit": lim.get("torque_change_max_pct"),
         "level": _level(abs(tq_chg) if tq_chg is not None else None, lim.get("torque_change_max_pct"), lower_is_worse=False), "relates_to": "Stuck pipe / hole condition",
         "evidence": "Torque units unverified" if not cfg.get("torque_unit") else "Recent vs earlier median"},
        {"name": "Drag (trip-out minus trip-in hook load)", "value": round(drag, 1) if drag is not None else None, "unit": "t", "limit": lim.get("drag_max_t"),
         "level": _level(drag, lim.get("drag_max_t"), lower_is_worse=False), "relates_to": "Stuck pipe / hole condition",
         "evidence": "Median moving hook load in this period's trips" if drag is not None else "Needs trip-in and trip-out in the period"},
        {"name": "Cuttings concentration", "value": cur.get("cuttings_conc_pct"), "unit": "%", "limit": lim.get("cuttings_max_pct"),
         "level": _level(cur.get("cuttings_conc_pct"), lim.get("cuttings_max_pct"), lower_is_worse=False), "relates_to": "Pack-off / hole cleaning",
         "evidence": f"ROP {st['rop_mph']} m/hr, transport ratio {cur.get('transport_ratio')}"},
        {"name": "Open-hole annular velocity", "value": cur.get("va_openhole_mps"), "unit": "m/s", "limit": lim.get("av_min_mps"),
         "level": _level(cur.get("va_openhole_mps"), lim.get("av_min_mps")), "relates_to": "Hole cleaning",
         "evidence": f"Flow {'unknown' if st['q_gpm'] is None else format(st['q_gpm'], '.0f')} gpm, hole {st['hole_in']} in"},
    ]
    inputs = {
        "mud_check": {"t": mud["event_time"], **mud["payload"], "simulated": mud.get("source") == "demo"} if mud else None,
        "equipment": {"t": eq["event_time"], **eq["payload"], "simulated": eq.get("source") == "demo"} if eq else None,
        "hole_in": st["hole_in"], "hole_source": st["_hole_src"], "casing_id_in": st["casing_id_in"], "casing_shoe_md": st["casing_shoe_md"], "casing_source": st.get("_casing_src"),
        "trajectory": surveys[1], "tvd_m": cur.get("tvd_m"), "bit_md": st["md"], "hole_md": hole_md,
        "cuttings": st["cuttings"],
    }
    return {"available": True, "current": cur, "inputs": inputs, "window": window, "profile": profile, "series": series,
            "pumps": pumps, "pump_check": pump_check, "indicators": ind}
