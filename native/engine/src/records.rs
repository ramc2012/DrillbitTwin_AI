//! What people entered about the well: mud checks, bit and BHA, surveys, casing, rig equipment.

use crate::py::{g, num, number, r, say, words, Config, Opt};
use serde_json::{json, Map, Value};

pub const NONE: &Value = &Value::Null;

pub fn time(r: &Value) -> Opt {
    r["event_time"].as_f64()
}

/// The latest record of a kind at or before `t`.
pub fn latest<'a>(records: &'a [Value], kind: &str, t: f64) -> Option<&'a Value> {
    records.iter().filter(|r| r["kind"] == kind && time(r).is_some_and(|e| e <= t)).reduce(|best, r| if time(r) > time(best) { r } else { best })
}

/// Records of a kind in effect at `t`, oldest first; one without a time counts from the beginning.
pub fn active<'a>(records: &'a [Value], kind: &str, t: Opt) -> Vec<&'a Value> {
    let at = |r: &Value| time(r).unwrap_or(0.0);
    let mut out: Vec<&Value> = records.iter().filter(|r| r["kind"] == kind && t.is_none_or(|t| at(r) <= t)).collect();
    out.sort_by(|a, b| at(a).total_cmp(&at(b)));
    out
}

pub fn positive(v: &Value) -> Opt {
    number(v).filter(|n| *n != 0.0)
}

/// The bit in the hole at `t`; None once a later record of the same run carries a dull grade, because it was pulled.
pub fn active_bit(records: &[Value], t: f64) -> Option<&Value> {
    let mut list: Vec<&Value> = records.iter().filter(|r| r["kind"] == "equipment" && time(r).is_some_and(|e| e <= t)).collect();
    list.sort_by(|a, b| time(a).unwrap_or(0.0).total_cmp(&time(b).unwrap_or(0.0)));
    let at = list.iter().rposition(|r| positive(&r["payload"]["bit_size_in"]).is_some() || positive(&r["payload"]["dp_od_in"]).is_some())?;
    let bit = list[at];
    let same = |a: &Value, b: &Value| a["payload"]["bit_run"] == b["payload"]["bit_run"] && a["payload"]["serial"] == b["payload"]["serial"];
    let pulled = list.iter().enumerate().any(|(i, r)| i != at && time(r) >= time(bit) && !words(&r["payload"]["dull_grade"], 9).is_empty() && same(r, bit));
    (!pulled).then_some(bit)
}

/// Shoe depth of a casing record.
pub fn shoe(rec: &Value) -> Opt {
    number(if rec["md"].is_null() { &rec["payload"]["shoe_md"] } else { &rec["md"] })
}

/// Inner diameter and shoe of the deepest installed casing at or above the hole depth.
pub fn installed_casing(records: &[Value], t: f64, hole_md: Opt) -> Option<(f64, f64)> {
    let hole = hole_md?;
    let mut best: Option<(f64, f64)> = None;
    for rec in active(records, "casing", Some(t)) {
        let p = &rec["payload"];
        if !matches!(words(&p["status"], 20).as_str(), "" | "installed") {
            continue;
        }
        if let (Some(shoe), Some(id)) = (shoe(rec), positive(&p["id_in"])) {
            if shoe <= hole + 0.5 && best.is_none_or(|b| shoe > b.1) {
                best = Some((id, shoe));
            }
        }
    }
    best
}

pub fn rig_equipment(records: &[Value], t: f64) -> &Value {
    active(records, "rig_equipment", Some(t)).last().map_or(NONE, |r| &r["payload"])
}

/// Power-law numbers of the mud: from measured Fann readings, else from PV and YP.
pub struct Rheology {
    pub n: f64,
    pub k: f64,
    pub source: &'static str,
    pub n_ann: f64,
    pub k_ann: f64,
    pub ann_source: &'static str,
    pub theta600: f64,
    pub theta300: f64,
}

pub fn rheology(mud: &Value) -> Option<Rheology> {
    let f = |k: &str| positive(&mud[k]);
    let measured = f("fann_600").zip(f("fann_300")).filter(|(a, b)| a > b && *b > 0.0);
    let (t600, t300, source) = match measured {
        Some((a, b)) => (a, b, "measured Fann 600/300"),
        None => {
            let (pv, yp) = (number(&mud["pv_cp"]).filter(|v| *v > 0.0)?, number(&mud["yp_lb100ft2"]).filter(|v| *v >= 0.0)?);
            (2.0 * pv + yp, pv + yp, "PV/YP (Bingham → θ600/θ300)")
        }
    };
    let n = 3.32 * (t600 / t300).log10();
    let k = 5.11 * t300 / 511f64.powf(n);
    let (n_ann, k_ann, ann_source) = match f("fann_100").zip(f("fann_3")).filter(|(a, b)| a > b && *b > 0.0) {
        Some((a, b)) => {
            let na = 0.657 * (a / b).log10();
            (na, 5.11 * a / 170.2f64.powf(na), "measured Fann 100/3 (API RP 13D annulus)")
        }
        None => (n, k, "pipe parameters (no θ100/θ3)"),
    };
    Some(Rheology { n, k, source, n_ann, k_ann, ann_source, theta600: t600, theta300: t300 })
}

impl Rheology {
    pub fn describe(&self) -> Value {
        json!({"available": true, "n_pipe": self.n, "k_pipe": self.k, "source": self.source, "theta600": self.theta600, "theta300": self.theta300,
            "pv_calc": r(Some(self.theta600 - self.theta300), 1), "yp_calc": r(Some(2.0 * self.theta300 - self.theta600), 1),
            "n_ann": self.n_ann, "k_ann": self.k_ann, "ann_source": self.ann_source})
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Station {
    pub md: f64,
    pub inc: f64,
    pub azi: f64,
}

/// Accepted survey stations (the latest at a depth wins), else the planned ones; and which of the two.
pub fn stations(records: &[Value], programme: &Value) -> (Vec<Station>, &'static str) {
    let mut list: Vec<&Value> = records.iter().filter(|r| r["kind"] == "survey" && number(&r["md"]).is_some()).collect();
    list.sort_by(|a, b| time(a).unwrap_or(0.0).total_cmp(&time(b).unwrap_or(0.0)));
    let mut out: Vec<Station> = Vec::new();
    for rec in list {
        let p = &rec["payload"];
        if let (Some(md), Some(inc), Some(azi)) = (number(&rec["md"]), number(&p["inc"]), number(&p["azi"])) {
            if (0.0..=180.0).contains(&inc) && (0.0..360.0).contains(&azi) {
                out.retain(|s| s.md != md);
                out.push(Station { md, inc, azi });
            }
        }
    }
    if !out.is_empty() {
        out.sort_by(|a, b| a.md.total_cmp(&b.md));
        return (out, "accepted surveys");
    }
    let plan: Vec<&Value> = programme["deviation_plan"].as_array().into_iter().flatten().filter(|p| number(&p["md"]).is_some()).collect();
    if plan.is_empty() {
        return (out, "none");
    }
    (sorted(plan.iter().filter_map(|p| Some(Station { md: number(&p["md"])?, inc: number(&p["inc"])?, azi: number(&p["azi"]).unwrap_or(0.0) }))), "planned trajectory (no accepted surveys)")
}

pub fn sorted(list: impl Iterator<Item = Station>) -> Vec<Station> {
    let mut out: Vec<Station> = list.collect();
    out.sort_by(|a, b| a.md.total_cmp(&b.md).then(a.inc.total_cmp(&b.inc)).then(a.azi.total_cmp(&b.azi)));
    out
}

/// True vertical depth by minimum curvature; vertical when there are no stations.
pub fn tvd(md: f64, stations: &[Station]) -> f64 {
    if stations.is_empty() {
        return md;
    }
    let mut prev = Station { md: 0.0, inc: 0.0, azi: 0.0 };
    let mut out = 0.0;
    for next in stations.iter().map(|s| Some(*s)).chain([None]) {
        let mut s = next.unwrap_or(Station { md, ..prev });
        s.md = s.md.min(md);
        let d = s.md - prev.md;
        if d > 0.0 {
            let (i1, i2, a1, a2) = (prev.inc.to_radians(), s.inc.to_radians(), prev.azi.to_radians(), s.azi.to_radians());
            let bend = ((i2 - i1).cos() - i1.sin() * i2.sin() * (1.0 - (a2 - a1).cos())).clamp(-1.0, 1.0).acos();
            let rf = if bend < 1e-9 { 1.0 } else { 2.0 / bend * (bend / 2.0).tan() };
            out += d / 2.0 * (i1.cos() + i2.cos()) * rf;
            if s.md >= md {
                break;
            }
        }
        prev = s;
    }
    out
}

/// A planned gradient in sg, from a value with its unit.
pub fn to_sg(v: &Value) -> Opt {
    let f = match v["unit"].as_str()? {
        "sg" | "g/cc" => 1.0,
        "ppg" => 1.0 / 8.33,
        "psi/ft" => 1.0 / 0.433,
        "kg/m3" => 0.001,
        _ => return None,
    };
    number(&v["value"]).map(|n| n * f)
}

pub fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

/// Planned formation at a depth.
pub fn formation(programme: &Value, md: f64) -> &Value {
    list(&programme["formations"]).iter()
        .find(|f| number(&f["top_md"]).is_some_and(|a| a <= md) && number(&f["base_md"]).is_some_and(|b| md <= b)).unwrap_or(NONE)
}

/// Deepest planned shoe above the hole depth, for sections that pass `keep`.
pub fn planned_shoe(programme: &Value, limit: f64, keep: impl Fn(&Value) -> bool) -> Option<(&Value, f64)> {
    let mut best: Option<(&Value, f64)> = None;
    for s in list(&programme["sections"]) {
        if let Some(shoe) = number(&s["casing_shoe_md"]).filter(|v| *v <= limit && keep(s)) {
            if best.is_none_or(|b| shoe > b.1) {
                best = Some((s, shoe));
            }
        }
    }
    best
}

const METRICS: [(&str, &str); 9] = [
    ("connection_s", "Connection (slips-to-slips / bottom-to-bottom)"),
    ("pre_connection_s", "Pre-connection (off bottom → in slips)"),
    ("post_connection_s", "Post-connection (out of slips → on bottom)"),
    ("w2w_s", "Weight-to-weight (off bottom → back on bottom)"),
    ("stand_time_s", "Stand time (connection end → next connection start)"),
    ("trip_in_mph", "Trip-in rate (net)"),
    ("trip_out_mph", "Trip-out rate (net)"),
    ("trip_in_stand_s", "Trip-in stand cycle"),
    ("trip_out_stand_s", "Trip-out stand cycle"),
];

struct Benchmark {
    metric: &'static str,
    label: &'static str,
    hole: String,
    size: Opt,
    value: f64,
    source: String,
}

/// Approved benchmarks in effect at `t`; the latest for each metric, hole type and size counts.
fn benchmarks(records: &[Value], t: f64) -> Vec<Benchmark> {
    let mut out: Vec<Benchmark> = Vec::new();
    for rec in active(records, "benchmark", Some(t)) {
        let p = &rec["payload"];
        let (Some((metric, label)), Some(value)) = (METRICS.iter().find(|m| p["metric"] == m.0), number(&p["value"])) else { continue };
        if p["approval"] != "approved" {
            continue;
        }
        let hole = Some(words(&p["hole"], 20)).filter(|h| !h.is_empty()).unwrap_or("any".into());
        let new = Benchmark { metric, label, hole, size: number(&p["hole_size_in"]), value, source: if words(&p["source"], 9).is_empty() { "no source".into() } else { say(p.get("source"), "") } };
        match out.iter_mut().find(|b| b.metric == new.metric && b.hole == new.hole && b.size == new.size) {
            Some(old) => *old = new,
            None => out.push(new),
        }
    }
    out
}

/// The benchmark that fits best without a known hole size: the one for this hole type, else the general one.
fn pick<'a>(list: &'a [Benchmark], metric: &str, scope: Option<&str>) -> Option<&'a Benchmark> {
    let fit = |b: &&Benchmark| b.metric == metric && b.size.is_none() && (b.hole == "any" || Some(b.hole.as_str()) == scope);
    list.iter().filter(fit).reduce(|a, b| if a.hole == "any" && b.hole != "any" { b } else { a })
}

/// Approved benchmark records replace the single targets of the settings; also notes the deepest installed shoe.
pub fn targets(mut cfg: Config, records: &[Value], t: f64) -> Config {
    let list = benchmarks(records, t);
    let (mut sources, mut values) = (Map::new(), Map::new());
    let named = |b: &Benchmark| format!("benchmark record ({}, {})", b.label, b.source);
    if let Some(b) = pick(&list, "connection_s", None).or_else(|| pick(&list, "w2w_s", None)) {
        cfg.set("connection_target_min", b.value / 60.0);
        sources.insert("connection_target_min".into(), named(b).into());
    }
    for way in ["in", "out"] {
        let (metric, key) = (format!("trip_{way}_mph"), format!("trip_rate_target_{way}_mph"));
        if let Some(b) = pick(&list, &metric, None) {
            cfg.set(&key, b.value);
            sources.insert(key.clone(), format!("benchmark record ({})", b.source).into());
        }
        let of = |scope: &str| pick(&list, &metric, Some(scope)).filter(|b| b.hole == scope).map(|b| b.value);
        if let Some((cased, open)) = of("cased").zip(of("open")) {
            let both = cfg.0.entry("_trip_bm").or_insert_with(|| json!({}));
            both[way] = json!({"cased": cased, "open": open});
            sources.insert(key.clone(), format!("benchmark records (cased {} / open {} m/hr, split at the installed shoe)", g(cased), g(open)).into());
            cfg.0.entry(key).or_insert(Value::Null);
        }
    }
    for metric in ["pre_connection_s", "post_connection_s", "w2w_s", "stand_time_s", "trip_in_stand_s", "trip_out_stand_s"] {
        if let Some(b) = pick(&list, metric, None) {
            values.insert(metric.into(), num(b.value));
            sources.insert(metric.into(), named(b).into());
        }
    }
    cfg.0.insert("_bm".into(), values.into());
    cfg.0.insert("_benchmark_sources".into(), sources.into());
    let shoes = active(records, "casing", Some(t)).into_iter().filter(|c| matches!(words(&c["payload"]["status"], 20).as_str(), "" | "installed")).filter_map(shoe);
    if let Some(deepest) = crate::py::max(shoes.filter(|s| *s != 0.0)) {
        cfg.set("_shoe_md", deepest);
    }
    cfg
}
