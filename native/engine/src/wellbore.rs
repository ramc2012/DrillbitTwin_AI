//! The wellbore page: hydraulics now and over time, mud-weight window, pump output and rule-based indicators.
//! Planned pore pressure, fracture gradient and casing come from the programme and are labelled so; they are never
//! used as measurements. An indicator has a level only against a limit someone entered.

use crate::analysis::join;
use crate::hydraulics::{compute, mud_ppg, State, FT, PPG};
use crate::py::{median, num, number, opt, r, round, shown, sum, Config, Opt};
use crate::records::{active_bit, formation, installed_casing, latest, list, planned_shoe, positive, rig_equipment, stations, time, to_sg, tvd, Station, NONE};
use crate::samples::{Row, Sig};
use crate::states::Op;
use serde_json::{json, Value};

/// Hole size at a depth: from the bit record, else as planned.
pub fn hole_size(records: &[Value], programme: &Value, t: f64, md: Opt) -> (Opt, Option<&'static str>) {
    if let Some(size) = active_bit(records, t).and_then(|b| positive(&b["payload"]["bit_size_in"])) {
        return (Some(size), Some("bit record"));
    }
    let planned = md.and_then(|md| {
        list(&programme["sections"]).iter()
            .find(|s| number(&s["md_from"]).is_some_and(|a| a <= md) && number(&s["md_to"]).is_some_and(|b| md <= b) && positive(&s["hole_size_in"]).is_some())
            .and_then(|s| positive(&s["hole_size_in"]))
    });
    (planned, planned.map(|_| "programme (planned)"))
}

/// Casing above the hole depth: installed when recorded, else planned. ID, shoe, where from.
pub fn casing(records: &[Value], programme: &Value, t: f64, hole_md: Opt) -> (Opt, Opt, Option<&'static str>) {
    if let Some((id, shoe)) = installed_casing(records, t, hole_md) {
        return (Some(id), Some(shoe), Some("installed casing record"));
    }
    match hole_md.and_then(|md| planned_shoe(programme, md + 0.5, |s| positive(&s["casing_id_in"]).is_some())) {
        Some((s, shoe)) => (positive(&s["casing_id_in"]), Some(shoe), Some("programme (planned)")),
        None => (None, None, None),
    }
}

pub struct At<'a> {
    pub state: State,
    pub mud: Option<&'a Value>,
    pub bit: Option<&'a Value>,
    pub hole_src: Option<&'static str>,
    pub casing_src: Option<&'static str>,
}

/// Everything the hydraulics need at one sample.
pub fn state_at<'a>(row: &Row, records: &'a [Value], programme: &Value, cfg: &Config, path: &[Station]) -> At<'a> {
    let t = row.t;
    let hole_md = row.get(Sig::Depth);
    let md = row.get(Sig::BitDepth).or(hole_md);
    let mud = latest(records, "mud_check", t);
    let bit = active_bit(records, t);
    let (hole, hole_src) = hole_size(records, programme, t, hole_md);
    let (casing_id, shoe, casing_src) = casing(records, programme, t, hole_md);
    let rig = rig_equipment(records, t);
    // pump specifications of the rig come before older ones in the bit record
    let mut string = bit.map_or(json!({}), |b| b["payload"].clone());
    for k in ["liner_in", "stroke_in", "pump_eff_pct"] {
        if let Some(v) = number(&rig[k]) {
            string[k] = num(v);
        }
    }
    let state = State {
        md, q: row.get(Sig::FlowIn), spp: row.get(Sig::Spp), rop: row.get(Sig::Rop), hole, casing_id, shoe, tvd: md.map(|m| tvd(m, path)),
        mud: mud.map_or(json!({}), |m| m["payload"].clone()), string, surface_lines: rig["surface_lines"].clone(),
        cuttings_in: cfg.opt("cuttings_ds_in"), cuttings_sg: cfg.opt("cuttings_sg"),
    };
    At { state, mud, bit, hole_src, casing_src }
}

/// Recent median against the earlier one in percent, with the number of samples behind each.
fn change(rows: &[Row], sig: Sig, recent_s: f64, keep: impl Fn(&Row) -> bool) -> (Opt, usize, usize) {
    let Some(end) = rows.last().map(|r| r.t) else { return (None, 0, 0) };
    let (mut now, mut base) = (Vec::new(), Vec::new());
    for row in rows.iter().filter(|r| keep(r)) {
        if let Some(v) = row.get(sig) {
            if end - row.t <= recent_s { now.push(v) } else { base.push(v) }
        }
    }
    let pct = if now.len() < 5 || base.len() < 5 { None } else {
        median(&now).zip(median(&base)).filter(|(_, b)| b.abs() > 1e-9).map(|(a, b)| 100.0 * (a - b) / b.abs())
    };
    (pct, now.len(), base.len())
}

fn level(value: Opt, limit: Opt, low_is_bad: bool) -> &'static str {
    let Some(v) = value else { return "Unknown" };
    let Some(l) = limit else { return "No limit set" };
    let (alert, watch) = if low_is_bad { (v < l, v < l * 1.5) } else { (v > l, v > l / 1.5) };
    if alert { "Alert" } else if watch { "Watch" } else { "Normal" }
}

pub fn build(rows: &[Row], ops: &[Op], records: &[Value], programme: &Value, cfg: &Config, analysis: &Value) -> Value {
    let Some(last) = rows.last() else { return json!({"available": false, "reason": "No samples in the selected period."}) };
    let (path, path_src) = stations(records, programme);
    let flow_on = cfg.or("flow_on", 50.0);
    let pumping = |r: &Row| r.get(Sig::FlowIn).unwrap_or(0.0) > flow_on;
    let at = rows.iter().rposition(pumping);
    let reference = &rows[at.unwrap_or(rows.len() - 1)];
    let now = state_at(reference, records, programme, cfg, &path);
    let st = &now.state;
    let mut cur = compute(st);
    cur["at_t"] = reference.t.into();
    cur["pumping_now"] = (at == Some(rows.len() - 1)).into();

    let hole_md = last.get(Sig::Depth);
    let form = hole_md.map_or(NONE, |md| formation(programme, md));
    let (pp, fg) = (to_sg(&form["pore_pressure"]), to_sg(&form["frac_gradient"]));
    let mw = positive(&cur["mw_sg"]).or_else(|| now.mud.and_then(|m| mud_ppg(&m["payload"])).filter(|v| *v != 0.0).map(|v| v / PPG));
    let ecd = cur["ecd_sg"].as_f64();
    let balance = mw.zip(pp).map(|(m, p)| round(m - p, 3));
    let margin = fg.zip(ecd).map(|(f, e)| round(f - e, 3));
    let window = json!({"formation": form["name"], "pp_sg": opt(pp), "fg_sg": opt(fg), "mw_sg": opt(mw), "ecd_sg": opt(ecd), "overbalance_sg": opt(balance), "fracture_margin_sg": opt(margin),
        "source": "PP/FG: well programme (planned). MW: latest mud check. ECD: calculated."});

    // planned pressures by depth; annular loss spread evenly along the string
    let mut profile = Vec::new();
    if let Some(deep) = hole_md.filter(|d| *d != 0.0 && programme.as_object().is_some_and(|p| !p.is_empty())) {
        let step = (deep / 40.0).max(25.0);
        let bit_md = st.md.filter(|v| *v != 0.0).unwrap_or(deep);
        let mut d = 0.0;
        while d <= deep + 1e-6 {
            let f = formation(programme, d);
            let v = tvd(d, &path);
            let e = mw.zip(cur["annulus_loss_psi"].as_f64()).filter(|_| v != 0.0 && d > 0.0).map(|(m, apl)| m + (apl * (d / bit_md).min(1.0)) / (0.052 * v / FT) / 8.33);
            profile.push(json!({"md": r(Some(d), 1), "tvd": r(Some(v).filter(|v| *v != 0.0), 1), "pp_sg": opt(to_sg(&f["pore_pressure"])), "fg_sg": opt(to_sg(&f["frac_gradient"])),
                "mw_sg": opt(mw), "ecd_sg": r(e, 3)}));
            d += step;
        }
    }

    let series: Vec<Value> = rows.iter().step_by((rows.len() / 180).max(1)).map(|row| {
        let mut item = json!({"t": row.t, "spp": opt(row.get(Sig::Spp)), "flow_in": opt(row.get(Sig::FlowIn)), "flow_out_pct": opt(row.get(Sig::FlowOutPct)), "spm": opt(row.get(Sig::Spm))});
        if pumping(row) {
            let res = compute(&state_at(row, records, programme, cfg, &path).state);
            for k in ["ecd_sg", "annulus_loss_psi", "va_openhole_mps", "cuttings_conc_pct", "model_spp_psi", "transport_ratio", "mw_sg"] {
                item[k] = res.get(k).cloned().unwrap_or(Value::Null);
            }
        }
        item
    }).collect();

    let eq = &st.string;
    let size = (|| Some(0.0102 * number(&eq["liner_in"])?.powi(2) * number(&eq["stroke_in"])? * number(&eq["pump_eff_pct"])? / 100.0))();
    let mut outputs = Vec::new();
    let pumps: Vec<Value> = [(Sig::Spm1, "Pump 1"), (Sig::Spm2, "Pump 2")].iter().map(|(sig, name)| {
        let spm = last.get(*sig);
        let out = spm.zip(size).map(|(s, k)| round(s * k, 0));
        outputs.extend(out);
        json!({"name": name, "spm": opt(spm), "output_gpm": opt(out), "running": spm.is_some_and(|s| s >= cfg.or("spm_on", 10.0) / 2.0)})
    }).collect();
    let total = (!outputs.is_empty()).then(|| sum(outputs));
    let meter = last.get(Sig::FlowIn);
    let pump_check = json!({"calculated_gpm": r(total, 0), "flow_meter_gpm": opt(meter),
        "difference_pct": r(total.filter(|t| *t != 0.0).zip(meter).map(|(t, m)| 100.0 * (m - t) / t), 1),
        "basis": if total.is_some() { "SPM x 0.0102 x liner^2 x stroke x efficiency (rig equipment or bit/BHA record)" } else { "liner size, stroke and efficiency not recorded" }});

    let (spp, n1, n2) = change(rows, Sig::Spp, 1800.0, pumping);
    let (torque, ..) = change(rows, Sig::Torque, 1800.0, |r| r.get(Sig::Rpm).unwrap_or(0.0) >= cfg.or("rpm_on", 10.0));
    let volume: Vec<&Value> = list(&analysis["mud"]["events"]).iter().filter(|e| last.t - e["end"].as_f64().unwrap_or(0.0) <= 3600.0).collect();
    let hook = |op: Op| rows.iter().zip(ops).filter(|(_, o)| **o == op).filter_map(|(r, _)| r.get(Sig::Hookload)).collect::<Vec<f64>>();
    let (out, into) = (hook(Op::TripOut), hook(Op::TripIn));
    let drag = if out.len() > 10 && into.len() > 10 { median(&out).zip(median(&into)).map(|(a, b)| a - b) } else { None };
    let some = |v: Opt| v.filter(|v| *v != 0.0);
    let ind = |name: &str, value: Value, unit: &str, limit: &str, level: &str, about: &str, evidence: String| {
        json!({"name": name, "value": value, "unit": unit, "limit": cfg.raw(limit), "level": level, "relates_to": about, "evidence": evidence})
    };
    let lvl = |v: Opt, limit: &str, low: bool| level(v, cfg.opt(limit), low);
    let (cuttings, av) = (cur["cuttings_conc_pct"].as_f64(), cur["va_openhole_mps"].as_f64());
    let unexplained: Vec<&str> = volume.iter().take(2).filter_map(|e| e["evidence"].as_str()).collect();
    let indicators = json!([
        ind("Fracture margin (ECD)", opt(margin), "sg", "frac_margin_min_sg", lvl(margin, "frac_margin_min_sg", true), "Losses",
            if some(fg).is_some() { format!("FG {} (planned) - ECD {}", shown(fg), shown(ecd)) } else { "Planned fracture gradient not in programme".into() }),
        ind("Overbalance (MW - PP)", opt(balance), "sg", "overbalance_min_sg", lvl(balance, "overbalance_min_sg", true), "Influx",
            if some(pp).is_some() { format!("MW {} - PP {} (planned)", shown(mw), shown(pp)) } else { "Planned pore pressure not in programme".into() }),
        ind("Surface volume indicators (1 h)", volume.len().into(), "events", "", if volume.iter().any(|e| e["status"] == "Indicator - verify") { "Watch" } else { "Normal" }, "Influx / losses",
            if unexplained.is_empty() { "No unexplained active-volume change".into() } else { unexplained.join("; ") }),
        ind("SPP change at steady flow (30 min)", r(spp, 1), "%", "spp_change_max_pct", lvl(spp.map(f64::abs), "spp_change_max_pct", false), "Pack-off / washout",
            format!("{n1} recent vs {n2} earlier pumping samples")),
        ind("Torque change while rotating (30 min)", r(torque, 1), "%", "torque_change_max_pct", lvl(torque.map(f64::abs), "torque_change_max_pct", false), "Stuck pipe / hole condition",
            if cfg.text("torque_unit").is_none() { "Torque units unverified".into() } else { "Recent vs earlier median".into() }),
        ind("Drag (trip-out minus trip-in hook load)", r(drag, 1), "t", "drag_max_t", lvl(drag, "drag_max_t", false), "Stuck pipe / hole condition",
            if drag.is_some() { "Median moving hook load in this period's trips".into() } else { "Needs trip-in and trip-out in the period".into() }),
        ind("Cuttings concentration", opt(cuttings), "%", "cuttings_max_pct", lvl(cuttings, "cuttings_max_pct", false), "Pack-off / hole cleaning",
            format!("ROP {} m/hr, transport ratio {}", shown(st.rop), shown(cur["transport_ratio"].as_f64()))),
        ind("Open-hole annular velocity", opt(av), "m/s", "av_min_mps", lvl(av, "av_min_mps", true), "Hole cleaning",
            format!("Flow {} gpm, hole {} in", st.q.map_or("unknown".into(), |q| format!("{q:.0}")), shown(st.hole))),
    ]);
    let entered = |rec: Option<&Value>| rec.map_or(Value::Null, |rec| {
        let mut v = json!({"t": opt(time(rec))});
        join(&mut v, rec["payload"].clone());
        v["simulated"] = (rec["source"] == "demo").into();
        v
    });
    let inputs = json!({
        "mud_check": entered(now.mud), "equipment": entered(now.bit), "hole_in": opt(st.hole), "hole_source": now.hole_src,
        "casing_id_in": opt(st.casing_id), "casing_shoe_md": opt(st.shoe), "casing_source": now.casing_src, "trajectory": path_src,
        "tvd_m": cur.get("tvd_m"), "bit_md": opt(st.md), "hole_md": opt(hole_md), "cuttings": {"ds_in": opt(st.cuttings_in), "sg": opt(st.cuttings_sg)},
    });
    json!({"available": true, "current": cur, "inputs": inputs, "window": window, "profile": profile, "series": series, "pumps": pumps, "pump_check": pump_check, "indicators": indicators})
}
