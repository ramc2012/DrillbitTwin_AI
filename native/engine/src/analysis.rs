//! The drilling analysis of a period: data quality, operations, footage and ROP, mud volume, events and chart lines.
//! Reads nothing by itself and decides nothing about the rig; every limit comes from the settings.

use crate::py::{g, max, mean, median, num, number, opt, pct, r, r2, round, sorted, sum, Config, Opt};
use crate::samples::{Counts, Row, Sig, SIGNALS};
use crate::states::{classify, current, label, runs, spans, Op, Operations, State};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

pub struct Gap {
    pub start: f64,
    pub end: f64,
}

impl Gap {
    fn seconds(&self) -> f64 {
        self.end - self.start
    }
}

/// Stretches of [start, stop] without a sample for longer than `gap_s`.
pub fn gaps(times: &[f64], gap_s: f64, start: f64, stop: f64) -> Vec<Gap> {
    let mut prev = start;
    let mut out = Vec::new();
    for t in times.iter().copied().chain([stop]) {
        if t - prev > gap_s {
            out.push(Gap { start: prev, end: t });
        }
        prev = prev.max(t);
    }
    out
}

pub struct Footage {
    pub drilling_m: f64,
    pub other_m: f64,
    pub gap_m: f64,
    pub rejected: usize,
    pub resets: Vec<Value>,
    /// Sample before, sample, metres drilled between them.
    pub steps: Vec<(usize, usize, f64)>,
}

/// Footage from the deepest hole depth so far.
///
/// * A depth that drops and comes back is never counted twice.
/// * A rise between two samples without a gap and no faster than the ROP limit counts as drilling when the rig was drilling.
/// * A rise across a data gap is reported apart and not attributed.
/// * A faster rise is rejected and becomes the new reference; a large drop restarts the reference.
pub fn footage(rows: &[Row], ops: &[Op], cfg: &Config) -> Footage {
    let (rate, gap, reset) = (cfg.f("max_rop_mph") / 3600.0, cfg.f("gap_s"), cfg.f("depth_reset_m"));
    let mut out = Footage { drilling_m: 0.0, other_m: 0.0, gap_m: 0.0, rejected: 0, resets: Vec::new(), steps: Vec::new() };
    let mut mark: Option<(f64, usize)> = None;
    for (i, row) in rows.iter().enumerate() {
        let Some(d) = row.get(Sig::Depth) else { continue };
        let Some((deepest, prev)) = mark else {
            mark = Some((d, i));
            continue;
        };
        let dt = row.t - rows[prev].t;
        let mut now = deepest;
        if deepest - d > reset {
            out.resets.push(json!({"t": row.t, "from": r2(Some(deepest)), "to": r2(Some(d)), "duration_s": 0}));
            now = d;
        } else if d > deepest {
            let step = d - deepest;
            if dt > gap {
                out.gap_m += step;
            } else if dt > 0.0 && step <= rate * dt + 0.05 {
                if ops[prev].drilling() {
                    out.drilling_m += step;
                    out.steps.push((prev, i, step));
                } else {
                    out.other_m += step;
                }
            } else {
                out.rejected += 1;
            }
            now = d;
        }
        mark = Some((now, i));
    }
    out
}

/// Time the samples stand for: intervals no longer than `gap_s`.
pub fn covered(times: &[f64], gap_s: f64) -> f64 {
    sum(spans(times, gap_s))
}

/// Bit size in the hole at time `t` from the bit record, else the size in the settings.
pub fn bit_size(t: Opt, cfg: &Config) -> Opt {
    let run = t.and_then(|t| {
        cfg.raw("bit_sizes").as_array()?.iter().filter_map(|p| Some((number(p.get(0)?)?, p.get(1).and_then(number)))).filter(|p| p.0 <= t).last()?.1
    });
    run.filter(|d| *d != 0.0).or_else(|| cfg.opt("bit_diameter_in")).filter(|d| *d != 0.0)
}

pub struct Drilled {
    pub t: Opt,
    pub wob: Opt,
    pub rpm: Opt,
    pub torque: Opt,
    pub rop: Opt,
}

/// Teale: 4 WOB / (pi d2) + 480 T RPM / (d2 ROP), in psi. Only when every input is known and its unit confirmed.
pub fn mse(e: &Drilled, cfg: &Config) -> Opt {
    let d = bit_size(e.t, cfg)?;
    let ftlbf = match cfg.text("torque_unit")? {
        "kNm" => 737.562,
        "daNm" => 7.37562,
        "Nm" => 0.737562,
        "ft-lbf" => 1.0,
        _ => return None,
    };
    let (wob, rpm, torque, rop) = (e.wob?, e.rpm?, e.torque?, e.rop.filter(|r| *r > 0.0)?);
    if cfg.raw("_mse_units_ok") == &Value::Bool(false) {
        return None;
    }
    let feet = rop / 0.3048;
    Some(round(4.0 * (wob * 2204.62) / (std::f64::consts::PI * d * d) + 480.0 * (ftlbf * torque) * rpm / (d * d * feet), 0))
}

pub fn rop(rows: &[Row], ops: &[Op], cfg: &Config) -> Value {
    let times: Vec<f64> = rows.iter().map(|r| r.t).collect();
    let gap = cfg.f("gap_s");
    let drilling_s: f64 = spans(&times, gap).iter().zip(ops).filter(|(_, o)| o.drilling()).map(|(d, _)| d).sum();
    let fp = footage(rows, ops, cfg);
    let total = fp.drilling_m + fp.other_m;
    struct Bin {
        m: f64,
        s: f64,
        t: f64,
        rows: Vec<usize>,
    }
    let size = cfg.or("rop_bin_m", 1.0);
    let mut bins: BTreeMap<i64, Bin> = BTreeMap::new();
    for &(i0, i1, step) in &fp.steps {
        let b = (rows[i1].get(Sig::Depth).unwrap_or(0.0) / size).floor() as i64;
        let bin = bins.entry(b).or_insert(Bin { m: 0.0, s: 0.0, t: times[i1], rows: Vec::new() });
        bin.m += step;
        bin.s += times[i1] - times[i0];
        bin.rows.push(i0);
    }
    let sensor: Vec<f64> = rows.iter().zip(ops).filter(|(_, o)| o.drilling()).filter_map(|(r, _)| r.get(Sig::Rop)).collect();
    let mut note = Value::Null;
    let on_bottom = if drilling_s < 60.0 {
        None
    } else if fp.drilling_m > 0.0 {
        Some(fp.drilling_m / (drilling_s / 3600.0))
    } else if median(&sensor).unwrap_or(0.0) > 0.5 {
        note = "Insufficient data: hole depth did not increase during drilling time while the ROP sensor shows progress - check the hole-depth signal.".into();
        None
    } else {
        Some(0.0)
    };
    let mut by_depth = Vec::new();
    for (b, bin) in &bins {
        if bin.s <= 0.0 || bin.m < 0.2 * size {
            continue;
        }
        let avg = |s: Sig| mean(&bin.rows.iter().filter_map(|&i| rows[i].get(s)).collect::<Vec<_>>()).map(|v| round(v, 2));
        let rotary = bin.rows.iter().filter(|&&i| ops[i] == Op::DrillingRotary).count();
        let e = Drilled { t: Some(bin.t), wob: avg(Sig::Wob), rpm: avg(Sig::Rpm), torque: avg(Sig::Torque), rop: Some(round(bin.m / (bin.s / 3600.0), 2)) };
        by_depth.push(json!({
            "depth": round((*b as f64 + 0.5) * size, 1), "t": bin.t, "rop": opt(e.rop),
            "mode": if rotary as f64 >= bin.rows.len() as f64 / 2.0 { "rotary" } else { "slide" },
            "wob": opt(e.wob), "rpm": opt(e.rpm), "torque": opt(e.torque), "spp": opt(avg(Sig::Spp)), "flow_in": opt(avg(Sig::FlowIn)),
            "sensor_rop": opt(avg(Sig::Rop)), "mse_psi": opt(mse(&e, cfg)),
        }));
    }
    let covered = covered(&times, gap);
    let ranked = sorted(&sensor);
    json!({
        "footage_m": r2(Some(total)), "footage_drilling_m": r2(Some(fp.drilling_m)), "footage_other_m": r2(Some(fp.other_m)),
        "footage_gap_m": r2(Some(fp.gap_m)), "drilling_s": r(Some(drilling_s), 0),
        "on_bottom_rop_mph": r2(on_bottom), "on_bottom_rop_note": note,
        "interval_rop_mph": r2((covered >= 60.0).then(|| total / (covered / 3600.0))),
        "rop_definitions": {
            "on_bottom_rop_mph": "validated footage while drilling ÷ on-bottom drilling time",
            "interval_rop_mph": "validated footage ÷ time covered by samples (data gaps excluded, all operations)",
            "footage_m": "increase of the hole-depth high-water mark; rises across data gaps are reported separately (footage_gap_m) and not counted",
        },
        "sensor_rop_median_mph": r2(median(&sensor)),
        "sensor_rop_p90_mph": r2(ranked.len().checked_sub(1).map(|n| ranked[(0.9 * n as f64) as usize])),
        "depth_resets": fp.resets, "rejected_depth_steps": fp.rejected, "by_depth": by_depth,
    })
}

const TANKS: [Sig; 4] = [Sig::Tank1, Sig::Tank2, Sig::Tank3, Sig::TripTank];

/// Active volume and its changes. An indicator to verify, not a kick or loss alarm.
fn mud(rows: &[Row], ops: &[Op], cfg: &Config) -> (Value, Vec<Opt>) {
    let tanks: Vec<Sig> = cfg.names("active_tanks").into_iter().filter_map(Sig::of).collect();
    let active: Vec<Opt> = rows.iter().map(|r| {
        let vals: Vec<f64> = tanks.iter().filter_map(|t| r.get(*t)).collect();
        (!tanks.is_empty() && vals.len() == tanks.len()).then(|| sum(vals))
    }).collect();
    let (window, limit, gap) = (cfg.f("volume_window_min") * 60.0, cfg.f("volume_change_m3"), cfg.f("gap_s"));
    let n = rows.len();
    let mut gaps_before = vec![0usize; n.max(1)];
    for k in 1..n {
        gaps_before[k] = gaps_before[k - 1] + usize::from(rows[k].t - rows[k - 1].t > gap);
    }
    let mut events = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < n {
        let Some(now) = active[i] else {
            i += 1;
            continue;
        };
        while j < i && (rows[i].t - rows[j].t > window || active[j].is_none()) {
            j += 1;
        }
        let change = active[j].map_or(0.0, |v| now - v);
        if j == i || active[j].is_none() || gaps_before[i] > gaps_before[j] || change.abs() < limit {
            i += 1;
            continue;
        }
        // another tank that moved the other way by a similar amount means a transfer
        let against = |t: &Sig, share: f64| {
            rows[i].get(*t).zip(rows[j].get(*t)).map(|(b, a)| b - a).is_some_and(|d| d * change < 0.0 && d.abs() >= share * change.abs())
        };
        let mut moved: Vec<&str> = tanks.iter().filter(|t| against(t, 0.5)).map(|t| t.key()).collect();
        moved.extend(TANKS.iter().filter(|t| !tanks.contains(t) && against(t, 0.7)).map(|t| t.key()));
        let step = max((j..i).filter_map(|k| Some((active[k + 1]? - active[k]?).abs())));
        let minutes = (rows[i].t - rows[j].t) / 60.0;
        let mut evidence = vec![format!("active volume {change:+.2} m3 in {minutes:.0} min")];
        let mut status = "Indicator - verify";
        if !moved.is_empty() {
            status = "Possible transfer";
            evidence.push(format!("opposite change in {}", moved.join(", ")));
        } else if step.is_some_and(|s| s >= 0.8 * change.abs()) {
            status = "Possible sensor step";
            evidence.push("change happened in a single sample".into());
        }
        let mut seen = ops[j..=i].to_vec();
        seen.sort();
        seen.dedup();
        if seen.iter().any(|o| matches!(o, Op::TripIn | Op::TripOut)) {
            evidence.push("during tripping (pipe displacement expected)".into());
        }
        if seen.contains(&Op::Connection) {
            evidence.push("during connection (pumps off)".into());
        }
        events.push(json!({
            "start": rows[j].t, "end": rows[i].t, "duration_s": rows[i].t - rows[j].t, "change_m3": r2(Some(change)), "status": status,
            "kind": if change > 0.0 { "Surface volume increase" } else { "Surface volume decrease" },
            "evidence": evidence.join("; "), "operations": seen.iter().map(|o| o.label()).collect::<Vec<_>>(),
        }));
        // one excursion gives one event
        let from = rows[i].t;
        while i + 1 < n && rows[i + 1].t - from < window {
            i += 1;
        }
        i += 1;
        j = i;
    }
    let first = active.iter().find_map(|v| *v);
    let last = active.iter().rev().find_map(|v| *v);
    let out = json!({"active_tanks": cfg.raw("active_tanks").as_array().cloned().unwrap_or_default(), "active_start_m3": r2(first), "active_end_m3": r2(last),
        "active_change_m3": r2(first.zip(last).map(|(a, b)| b - a)), "events": events});
    (out, active)
}

fn quality(rows: &[Row], start: f64, stop: f64, gap_s: f64, counts: Option<&[Counts]>, configured: &[&str]) -> (Value, Vec<Gap>) {
    let times: Vec<f64> = rows.iter().map(|r| r.t).collect();
    let gaps = gaps(&times, gap_s, start, stop);
    let span = (stop - start).max(1.0);
    let covered = (span - sum(gaps.iter().map(Gap::seconds))).max(0.0);
    let tags: Vec<Value> = SIGNALS.iter().map(|(sig, key, label, unit, kind)| {
        let (mut valid, mut zeros, mut longest, mut prev, mut one_value) = (0usize, 0usize, 0.0f64, start, true);
        let mut first = None;
        for row in rows {
            let Some(v) = row.get(*sig) else { continue };
            valid += 1;
            zeros += usize::from(v == 0.0);
            longest = longest.max(row.t - prev);
            prev = row.t;
            one_value &= *first.get_or_insert(v) == v;
        }
        longest = longest.max(stop - prev);
        let (expected, got) = match counts {
            Some(c) => (c.iter().map(|c| c.n).sum::<f64>(), c.iter().map(|c| c.v[*sig as usize]).sum::<f64>()),
            None => (rows.len() as f64, valid as f64),
        };
        let status = if valid == 0 {
            if configured.contains(key) { "MISSING" } else { "NOT CONFIGURED" }
        } else if stop - prev > gap_s.max(30.0) {
            "STALE"
        } else if expected > 0.0 && got / expected < 0.95 {
            "PARTIAL"
        } else {
            "OK"
        };
        json!({"key": key, "label": label, "unit": unit, "kind": kind,
            "availability_pct": r((expected > 0.0).then(|| 100.0 * got / expected), 1), "samples": got as i64, "zeros": zeros,
            "last_t": opt((valid > 0).then_some(prev)), "longest_gap_s": r((valid > 0).then_some(longest), 0),
            "flatline": one_value && valid > 30, "status": status})
    }).collect();
    let list: Vec<Value> = gaps.iter().map(|x| json!({"start": x.start, "end": x.end, "duration_s": r(Some(x.seconds()), 0)})).collect();
    (json!({"coverage_pct": r(Some(100.0 * covered / span), 1), "covered_s": r(Some(covered), 0), "gaps": list, "tags": tags}), gaps)
}

/// Chart lines that keep the lowest and highest value of every step, with an empty point in each data gap.
/// `lines` gives name and values, one per row.
pub fn chart(rows: &[Row], lines: &[(&str, Vec<Opt>)], start: f64, stop: f64, gap_s: f64, steps: usize) -> Value {
    let mut times: Vec<f64> = Vec::new();
    let mut out: Vec<Vec<Opt>> = vec![Vec::new(); lines.len()];
    let blank = |t: f64, times: &mut Vec<f64>, out: &mut Vec<Vec<Opt>>| {
        times.push(t);
        out.iter_mut().for_each(|c| c.push(None));
    };
    if rows.len() <= steps * 2 {
        for (i, row) in rows.iter().enumerate() {
            if i > 0 && row.t - rows[i - 1].t > gap_s {
                blank(rows[i - 1].t + 1.0, &mut times, &mut out);
            }
            times.push(row.t);
            out.iter_mut().zip(lines).for_each(|(c, l)| c.push(l.1[i]));
        }
    } else {
        let width = (stop - start).max(1.0) / steps as f64;
        let mut groups: BTreeMap<i64, Vec<usize>> = BTreeMap::new();
        for (i, row) in rows.iter().enumerate() {
            groups.entry((((row.t - start) / width) as i64).min(steps as i64 - 1)).or_default().push(i);
        }
        let mut prev: Option<i64> = None;
        for (b, members) in &groups {
            if let Some(p) = prev.filter(|p| (b - p) as f64 * width > gap_s) {
                blank(start + (p + 1) as f64 * width, &mut times, &mut out);
            }
            times.push(start + (*b as f64 + 0.25) * width);
            times.push(start + (*b as f64 + 0.75) * width);
            for (c, l) in out.iter_mut().zip(lines) {
                let mut ends: Option<((f64, f64), (f64, f64))> = None;
                for &i in members {
                    let Some(v) = l.1[i] else { continue };
                    let p = (rows[i].t, v);
                    let (lo, hi) = ends.unwrap_or((p, p));
                    ends = Some((if v < lo.1 { p } else { lo }, if v > hi.1 { p } else { hi }));
                }
                let pair = ends.map(|(lo, hi)| if lo.0 <= hi.0 { (lo.1, hi.1) } else { (hi.1, lo.1) });
                c.push(pair.map(|p| round(p.0, 3)));
                c.push(pair.map(|p| round(p.1, 3)));
            }
            prev = Some(*b);
        }
    }
    let list = |c: Vec<Opt>| Value::Array(c.into_iter().map(opt).collect());
    let mut map = Map::new();
    map.insert("t".into(), times.into_iter().map(num).collect());
    for (c, l) in out.into_iter().zip(lines) {
        map.insert(l.0.into(), list(c));
    }
    map.into()
}

pub fn line(rows: &[Row], sig: Sig) -> Vec<Opt> {
    rows.iter().map(|r| r.get(sig)).collect()
}

const CHART: [Sig; 19] = [Sig::Depth, Sig::BitDepth, Sig::Rop, Sig::Wob, Sig::Rpm, Sig::Torque, Sig::Hookload, Sig::Block, Sig::Spp, Sig::FlowIn,
    Sig::FlowOutPct, Sig::Spm, Sig::Spm1, Sig::Spm2, Sig::Tank1, Sig::Tank2, Sig::Tank3, Sig::TripTank, Sig::TotalVol];

pub struct Input {
    pub rows: Vec<Row>,
    pub counts: Option<Vec<Counts>>,
    pub start: f64,
    pub stop: f64,
    pub cfg: Config,
    pub configured: Vec<String>,
    pub sample_s: Opt,
}

pub struct Analysis {
    pub result: Value,
    /// The samples of the period exactly as classified, with one operation and one state each.
    pub rows: Vec<Row>,
    pub ops: Vec<Op>,
    pub states: Vec<State>,
    pub cfg: Config,
}

/// Limits that suit the time between samples.
fn stretch(cfg: &mut Config, sample_s: Opt) {
    if let Some(s) = sample_s.filter(|s| *s != 0.0) {
        cfg.set("gap_s", cfg.f("gap_s").max(3.0 * s));
        cfg.set("min_state_s", cfg.f("min_state_s").max(2.0 * s));
    }
}

/// Keeps the samples of the period plus the history needed to recognise what began before it; returns where the period starts.
fn window(rows: &mut Vec<Row>, counts: &mut Option<Vec<Counts>>, start: f64, stop: f64, cfg: &Config) -> usize {
    let from = start - cfg.f("classify_lookback_s");
    let mut order: Vec<usize> = (0..rows.len()).filter(|&i| from <= rows[i].t && rows[i].t <= stop).collect();
    order.sort_by(|&a, &b| rows[a].t.total_cmp(&rows[b].t));
    if order.len() != rows.len() || order.iter().enumerate().any(|(i, o)| i != *o) {
        if let Some(c) = counts.as_mut().filter(|c| c.len() == rows.len()) {
            *c = order.iter().map(|&i| c[i].clone()).collect();
        }
        *rows = order.iter().map(|&i| rows[i].clone()).collect();
    }
    rows.iter().position(|r| r.t >= start).unwrap_or(rows.len())
}

pub fn current_only(mut input: Input) -> Value {
    stretch(&mut input.cfg, input.sample_s);
    let k0 = window(&mut input.rows, &mut None, input.start, input.stop, &input.cfg);
    if k0 >= input.rows.len() {
        return Value::Null;
    }
    let full = classify(&input.rows, &input.cfg);
    let times: Vec<f64> = input.rows[k0..].iter().map(|r| r.t).collect();
    let since = runs(&times, &full.ops[k0..], input.cfg.f("gap_s")).last().map_or(0.0, |r| r.start);
    current(&input.rows[k0..], &full.ops[k0..], &full.states[k0..], full.provisional.as_ref(), since, input.stop)
}

fn between(list: Vec<Value>, key: &str, start: f64, stop: f64) -> Vec<Value> {
    list.into_iter().filter(|v| v[key].as_f64().is_some_and(|t| start <= t && t <= stop)).collect()
}

pub fn analyse(input: Input) -> Analysis {
    let Input { mut rows, mut counts, start, stop, mut cfg, configured, sample_s } = input;
    stretch(&mut cfg, sample_s);
    let gap = cfg.f("gap_s");
    let k0 = window(&mut rows, &mut counts, start, stop, &cfg);
    let full = if k0 < rows.len() { Some(classify(&rows, &cfg)) } else { None };
    rows.drain(..k0);
    let counts = counts.map(|mut c| { c.drain(..k0.min(c.len())); c }).filter(|c| c.len() == rows.len() && !c.is_empty());
    let known: Vec<&str> = configured.iter().map(String::as_str).collect();
    let (mut quality, gaps) = quality(&rows, start, stop, gap, counts.as_deref(), &known);
    let head = json!({"start": start, "stop": stop, "sample_s": opt(sample_s), "config": cfg.0});
    let Some(Operations { mut states, mut ops, connections, trips, excluded, provisional }) = full else {
        let mut result = head;
        let rest = json!({"quality": quality, "segments": [], "operation_totals": [], "current": null, "rop": null, "connections": {"items": []},
            "trips": {"items": []}, "mud": null, "events": [], "series": {"t": []}});
        join(&mut result, rest);
        return Analysis { result, rows, ops: Vec::new(), states: Vec::new(), cfg };
    };
    states.drain(..k0);
    ops.drain(..k0);
    // a connection belongs to the period in which it starts
    let mut conns = between(connections, "start", start, stop);
    let trips = between(trips, "end", start, f64::INFINITY);
    let excluded = between(excluded, "end", start, f64::INFINITY);
    let times: Vec<f64> = rows.iter().map(|r| r.t).collect();
    let parts = runs(&times, &ops, gap);
    let segments: Vec<Value> = parts.iter().map(|p| json!({"op": p.op.key(), "label": p.op.label(), "start": p.start, "end": p.end, "duration_s": round(p.end - p.start, 1)})).collect();
    let mut totals: Vec<(&str, f64)> = Vec::new();
    for p in &parts {
        let d = round(p.end - p.start, 1);
        match totals.iter_mut().find(|t| t.0 == p.op.key()) {
            Some(t) => t.1 += d,
            None => totals.push((p.op.key(), d)),
        }
    }
    let missing = sum(quality["gaps"].as_array().into_iter().flatten().filter_map(|x| x["duration_s"].as_f64()));
    if missing != 0.0 {
        totals.push(("NO_DATA", missing));
    }
    totals.iter_mut().for_each(|t| t.1 = round(t.1, 0));
    totals.sort_by(|a, b| b.1.total_cmp(&a.1));
    let totals: Vec<Value> = totals.iter().map(|(k, v)| json!({"op": k, "label": if *k == "NO_DATA" { "No data" } else { label(k) }, "duration_s": v})).collect();

    let rop = rop(&rows, &ops, &cfg);
    let (mud, active) = mud(&rows, &ops, &cfg);

    let durations: Vec<f64> = conns.iter().filter_map(|c| c["duration_s"].as_f64()).collect();
    let target = cfg.opt("connection_target_min").filter(|t| *t != 0.0);
    for (c, d) in conns.iter_mut().zip(&durations) {
        c["status"] = target.map_or(Value::Null, |t| if *d > t * 60.0 { "Above target" } else { "Within target" }.into());
    }
    let mut events = Vec::new();
    for c in &conns {
        let at = c["depth"].as_f64().map(|d| format!(" at {d:.1} m")).unwrap_or_default();
        events.push(json!({"t": c["start"], "duration_s": c["duration_s"], "type": "Connection",
            "evidence": format!("{}{at}", c["evidence"].as_str().unwrap_or("")), "status": c["status"].as_str().unwrap_or("No target set")}));
    }
    let shown = |v: &Value| v.as_f64().map_or("None".to_string(), |f| format!("{f:?}"));
    for tr in &trips {
        let speed = tr["trip_speed_mph"].as_f64().filter(|s| *s != 0.0).map(|s| format!(", {s:?} m/hr")).unwrap_or_default();
        events.push(json!({"t": tr["start"], "duration_s": tr["duration_s"], "type": label(tr["direction"].as_str().unwrap_or("")),
            "evidence": format!("bit {} -> {} m{speed}", shown(&tr["bit_start"]), shown(&tr["bit_end"])), "status": "Detected"}));
    }
    for e in mud["events"].as_array().into_iter().flatten() {
        events.push(json!({"t": e["start"], "duration_s": e["duration_s"], "type": e["kind"], "evidence": e["evidence"], "status": e["status"]}));
    }
    for x in rop["depth_resets"].as_array().into_iter().flatten() {
        events.push(json!({"t": x["t"], "duration_s": 0, "type": "Depth reset",
            "evidence": format!("hole depth {} -> {} m; excluded from footage", shown(&x["from"]), shown(&x["to"])), "status": "Excluded"}));
    }
    let mut checks = Vec::new();
    let mut check = |key: &str, label: &str, samples: usize, rule: String| {
        if samples > 0 {
            checks.push(json!({"key": key, "label": label, "samples": samples, "rule": rule}));
        }
    };
    let twice = counts.iter().flatten().map(|c| c.dup).sum::<f64>() as usize;
    let frozen = states.iter().filter(|s| s.frozen).count();
    let below = states.iter().filter(|s| s.below_hole).count();
    check("duplicate_samples", "Records with the same time stamp", twice, "more than one historian record at the same time - merged, the last record wins per signal".into());
    check("bit_depth_frozen", "Bit depth not changing while the block moves (out of slips)", frozen,
        format!("bit depth constant for at least {} s while the block travelled 3 m or more - bit depth ignored there", g(cfg.or("bit_stuck_s", 300.0))));
    check("bit_below_hole", "Bit depth deeper than hole depth", below,
        format!("bit depth > hole depth + {} m - samples classified Unknown", g(cfg.or("bit_below_hole_tol_m", 0.5))));
    quality["checks"] = checks.into();
    if let Some(first) = states.iter().position(|s| s.below_hole) {
        events.push(json!({"t": times[first], "duration_s": 0, "type": "Data check",
            "evidence": format!("bit depth deeper than hole depth in {below} samples (hole-depth or bit-depth signal suspect); classified Unknown"), "status": "Check signal"}));
    }
    for x in gaps.iter().filter(|x| round(x.seconds(), 0) >= 60.0) {
        events.push(json!({"t": x.start, "duration_s": round(x.seconds(), 0), "type": "Data gap", "evidence": "no samples received", "status": "No data"}));
    }
    events.sort_by(|a, b| b["t"].as_f64().unwrap_or(0.0).total_cmp(&a["t"].as_f64().unwrap_or(0.0)));
    events.truncate(200);

    let mut lines: Vec<(&str, Vec<Opt>)> = CHART.iter().map(|s| (s.key(), line(&rows, *s))).collect();
    lines.push(("active_vol", active));
    let since = parts.last().map_or(0.0, |p| p.start);
    let source = if !cfg.list("slips_in_codes").is_empty() { "SLIPS_STAT codes".into() } else if cfg.opt("slips_hookload_t").is_some() { "hook load threshold".into() } else { Value::Null };
    let connections = json!({
        "count": conns.len(), "median_s": r(median(&durations), 0), "mean_s": r(mean(&durations), 0), "total_s": r(Some(sum(durations.iter().copied())), 0),
        "target_min": cfg.raw("connection_target_min"),
        "above_target": target.map_or(Value::Null, |_| conns.iter().filter(|c| c["status"] == "Above target").count().into()),
        "phases_available": conns.iter().any(|c| c["phases"].is_object()), "phase_source": source, "excluded": excluded,
        "p10_s": r(pct(&durations, 0.1), 0), "p90_s": r(pct(&durations, 0.9), 0),
        "rule": format!("Connection = off-bottom interval between two drilling periods with the bit within {} m of bottom, {}–{} s long, no data gap > {} s at either boundary; \
            leading circulation/reaming longer than the split time is excluded. Boundaries: last drilling sample before / first drilling sample after.",
            g(cfg.f("connection_max_offbottom_m")), g(cfg.f("connection_min_s")), g(cfg.f("connection_max_s")), g(gap)),
        "items": conns,
    });
    let last = &rows[rows.len() - 1];
    let latest: Map<String, Value> = SIGNALS.iter().map(|s| (s.1.to_string(), opt(last.get(s.0)))).collect();
    let mut result = head;
    join(&mut result, json!({
        "quality": quality, "segments": segments, "operation_totals": totals,
        "current": current(&rows, &ops, &states, provisional.as_ref(), since, stop), "rop": rop, "connections": connections,
        "trips": {"items": trips}, "mud": mud, "events": events, "series": chart(&rows, &lines, start, stop, gap, 600),
        "latest": latest, "latest_t": last.t,
    }));
    Analysis { result, rows, ops, states, cfg }
}

/// Adds the entries of `more` to `into`.
pub fn join(into: &mut Value, more: Value) {
    if let (Some(a), Value::Object(b)) = (into.as_object_mut(), more) {
        a.extend(b);
    }
}

/// Drilled parameters per section of the programme next to the planned ranges. Nothing is judged.
pub fn section_comparison(by_depth: &Value, sections: &Value) -> Value {
    let bins = by_depth.as_array().map_or(&[][..], Vec::as_slice);
    let stats = |v: Vec<f64>| json!({"p10": r2(pct(&v, 0.1)), "median": r2(pct(&v, 0.5)), "p90": r2(pct(&v, 0.9)), "n": v.len()});
    sections.as_array().into_iter().flatten().filter_map(|sec| {
        let (lo, hi) = (number(&sec["md_from"])?, number(&sec["md_to"])?);
        let inside: Vec<&Value> = bins.iter().filter(|b| b["depth"].as_f64().is_some_and(|d| lo <= d && d < hi)).collect();
        let vals = |key: &str| inside.iter().filter_map(|b| b[key].as_f64()).collect::<Vec<f64>>();
        let mut actual: Map<String, Value> = ["wob", "rpm", "spp", "flow_in", "rop"].iter().map(|k| (k.to_string(), stats(vals(k)))).collect();
        actual.insert("spp_kgcm2".into(), stats(vals("spp").into_iter().map(|v| v * 0.0703070).collect()));
        let planned: Map<String, Value> = ["wob", "rpm", "spp", "discharge"].iter().map(|k| (k.to_string(), sec[*k].clone())).collect();
        Some(json!({"section": sec["name"], "md_from": sec["md_from"], "md_to": sec["md_to"], "intervals": inside.len(), "actual": actual, "planned": planned}))
    }).collect()
}

/// Median of the last half hour against the earlier median of the same operation. No forecast, no score.
pub fn trend_deviations(rows: &[Row], ops: &[Op], keys: &[Sig]) -> Value {
    let Some(end) = rows.last().map(|r| r.t) else { return json!([]) };
    let recent = |r: &Row| end - r.t <= 1800.0;
    let mut seen: Vec<(Op, usize)> = Vec::new();
    for (_, op) in rows.iter().zip(ops).filter(|(r, _)| recent(r)) {
        match seen.iter_mut().find(|s| s.0 == *op) {
            Some(s) => s.1 += 1,
            None => seen.push((*op, 1)),
        }
    }
    let Some(main) = seen.iter().copied().reduce(|a, b| if b.1 > a.1 { b } else { a }).map(|s| s.0) else { return json!([]) };
    keys.iter().map(|sig| {
        let (mut now, mut base) = (Vec::new(), Vec::new());
        for (row, _) in rows.iter().zip(ops).filter(|(_, o)| **o == main) {
            if let Some(v) = row.get(*sig) {
                if recent(row) { now.push(v) } else { base.push(v) }
            }
        }
        let (a, b) = (median(&now), median(&base));
        let change = a.zip(b).filter(|(_, b)| b.abs() > 1e-9).map(|(a, b)| 100.0 * (a - b) / b.abs());
        json!({"key": sig.key(), "operation": main.key(), "recent_median": r2(a), "baseline_median": r2(b), "change_pct": r(change, 1),
            "recent_n": now.len(), "baseline_n": base.len(), "baseline_spread": r2(pct(&base, 0.9).zip(pct(&base, 0.1)).map(|(h, l)| h - l))})
    }).collect()
}

/// Running time and work done, from measured signals only.
pub fn equipment_usage(rows: &[Row], cfg: &Config) -> Value {
    let times: Vec<f64> = rows.iter().map(|r| r.t).collect();
    let gap = cfg.f("gap_s");
    let dts = spans(&times, gap);
    let any = |s: Sig| rows.iter().any(|r| r.get(s).is_some());
    let running = |s: Sig, on: f64| any(s).then(|| sum(rows.iter().zip(&dts).filter(|(r, _)| r.get(s).is_some_and(|v| v >= on)).map(|(_, d)| *d)));
    let strokes = |s: Sig, on: f64| any(s).then(|| sum(rows.iter().zip(&dts).filter_map(|(r, d)| r.get(s).filter(|v| *v >= on).map(|v| v * d / 60.0))));
    let (spm, rpm) = (cfg.f("spm_on"), cfg.f("rpm_on"));
    let half = spm / 2.0;
    let uneven: Vec<f64> = rows.iter().filter_map(|r| r.get(Sig::Spm1).zip(r.get(Sig::Spm2))).filter(|(a, b)| *a >= half && *b >= half)
        .map(|(a, b)| (a - b).abs() / ((a + b) / 2.0).max(1e-9) * 100.0).collect();
    let travel: Vec<f64> = rows.windows(2).filter(|w| 0.0 < w[1].t - w[0].t && w[1].t - w[0].t <= gap)
        .filter_map(|w| Some((w[1].get(Sig::Block)? - w[0].get(Sig::Block)?).abs())).collect();
    let when = |gate: Sig, on: f64, s: Sig| rows.iter().filter(|r| r.get(gate).is_some_and(|v| v >= on)).filter_map(|r| r.get(s)).collect::<Vec<f64>>();
    let (torque, spp) = (when(Sig::Rpm, rpm, Sig::Torque), when(Sig::Spm, spm, Sig::Spp));
    json!({
        "pump1_running_s": r(running(Sig::Spm1, half), 0), "pump2_running_s": r(running(Sig::Spm2, half), 0), "pumps_running_s": r(running(Sig::Spm, spm), 0),
        "pump1_strokes": r(strokes(Sig::Spm1, half), 0), "pump2_strokes": r(strokes(Sig::Spm2, half), 0),
        "pump_imbalance_median_pct": r(median(&uneven), 1), "top_drive_rotating_s": r(running(Sig::Rpm, rpm), 0),
        "torque_rotating_p50": r2(pct(&torque, 0.5)), "torque_rotating_p95": r2(pct(&torque, 0.95)),
        "spp_pumping_p50": r2(pct(&spp, 0.5)), "spp_pumping_p95": r2(pct(&spp, 0.95)),
        "block_travel_m": r((!travel.is_empty()).then(|| sum(travel.iter().copied())), 0),
    })
}

/// Deepest hole depth of every calendar day.
pub fn daily_depth(rows: &[Row], offset_s: f64) -> Value {
    let mut days: BTreeMap<i64, f64> = BTreeMap::new();
    let mut prev: Opt = None;
    for row in rows {
        let Some(d) = row.get(Sig::Depth) else { continue };
        if prev.is_some_and(|p| d < p - 1.0) {
            continue; // reset or bad reading
        }
        prev = Some(d);
        let day = days.entry(((row.t + offset_s) / 86400.0).floor() as i64).or_insert(d);
        *day = day.max(d);
    }
    days.iter().map(|(k, v)| json!({"day_start": *k as f64 * 86400.0 - offset_s, "max_depth": r2(Some(*v))})).collect()
}

/// Statistics per signal over the samples themselves, not over the chart lines.
pub fn signal_stats(rows: &[Row]) -> Value {
    SIGNALS.iter().filter(|s| s.4 == "analog").map(|s| {
        let v = sorted(&rows.iter().filter_map(|r| r.get(s.0)).collect::<Vec<f64>>());
        let at = |q: f64| r(pct(&v, q), 3);
        let stats = if v.is_empty() { json!({"n": 0}) } else {
            json!({"n": v.len(), "min": r(v.first().copied(), 3), "max": r(v.last().copied(), 3), "mean": r(mean(&v), 3), "p10": at(0.1), "p50": at(0.5), "p90": at(0.9)})
        };
        (s.1.to_string(), stats)
    }).collect::<Map<_, _>>().into()
}
