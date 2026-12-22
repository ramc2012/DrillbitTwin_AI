//! The drillstring page: connections, trips, string speed, torque and drag, BHA.
//!
//! * Measured: pick-up, slack-off and rotating weights come from the hook load at connections.
//! * Modelled: soft-string torque and drag (Johancsik), buoyed weights, friction factors as entered. No factor, no model.
//! * Nothing is assumed: every panel names the inputs it lacks. No probabilities, no condition scores.

use crate::analysis::join;
use crate::py::{g, max, median, min, newest_first, num, number, opt, r, r2, round, say, shown, sum, words, Config, Opt};
use crate::records::{active_bit, latest, list, planned_shoe, positive, sorted, time, Station, NONE};
use crate::samples::{Row, Sig};
use crate::states::Op;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::f64::consts::PI;

const G: f64 = 9.80665;
const STEEL: f64 = 7850.0;

fn kind_name(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "bit" => "Bit",
        "bha" => "BHA tools",
        "dc" => "Drill collars",
        "hwdp" => "HWDP",
        "dp" => "Drill pipe",
        _ => return None,
    })
}

pub fn torque_factor(cfg: &Config) -> Opt {
    Some(match cfg.text("torque_unit")? {
        "kNm" => 1.0,
        "daNm" => 0.01,
        "Nm" => 0.001,
        "ft-lbf" => 0.0013558179,
        _ => return None,
    })
}

pub fn steel_kgpm(od: Opt, id: Opt) -> Opt {
    od.zip(id).filter(|(od, id)| id < od).map(|(od, id)| STEEL * PI / 4.0 * ((od * 0.0254).powi(2) - (id * 0.0254).powi(2)))
}

#[derive(Clone, Debug)]
pub struct Part {
    pub name: String,
    pub kind: String,
    pub od: Opt,
    pub id: Opt,
    pub length: Opt,
    pub weight: Opt,
    pub basis: Option<&'static str>,
    /// Blade size, only for parts from an entered list.
    pub blade: Option<Opt>,
    /// Top and bottom depth, when the bit depth is known.
    pub depth: Option<(f64, f64)>,
}

impl Part {
    fn new(name: String, kind: &str, od: Opt, id: Opt, length: Opt) -> Self {
        Part { name, kind: kind.into(), od, id, length, weight: None, basis: None, blade: None, depth: None }
    }
    fn describe(&self) -> Value {
        let mut v = json!({"name": self.name, "kind": self.kind, "od_in": opt(self.od), "id_in": opt(self.id), "length_m": opt(self.length), "weight_kgpm": opt(self.weight), "weight_basis": self.basis});
        if let Some(b) = self.blade {
            v["blade_od_in"] = opt(b);
        }
        if let Some((top, bottom)) = self.depth {
            v["top_md"] = num(top);
            v["bottom_md"] = num(bottom);
        }
        v
    }
}

/// The string from the bit upward at a bit depth. Uses the entered component list, else BHA length and collar size; drill
/// pipe fills the rest to surface. Also says what is missing.
pub fn string_parts(eq: &Value, bit_md: Opt) -> (Vec<Part>, Vec<String>) {
    let mut notes = Vec::new();
    let mut parts = Vec::new();
    let entered = list(&eq["components"]);
    for c in entered {
        let kind = words(&c["kind"], usize::MAX);
        let name = words(&c["name"], usize::MAX);
        let mut p = Part::new(if name.is_empty() { kind_name(&kind).unwrap_or("Component").into() } else { name }, if kind.is_empty() { "bha" } else { &kind },
            number(&c["od_in"]), number(&c["id_in"]), number(&c["length_m"]));
        p.weight = number(&c["weight_kgpm"]);
        p.basis = p.weight.map(|_| "entered");
        p.blade = Some(number(&c["blade_od_in"]));
        parts.push(p);
    }
    if entered.is_empty() {
        if let Some(size) = positive(&eq["bit_size_in"]) {
            parts.push(Part::new("Bit".into(), "bit", Some(size), None, None));
        }
        if let Some(length) = positive(&eq["bha_length_m"]) {
            parts.push(Part::new("BHA / collars".into(), "dc", number(&eq["dc_od_in"]), number(&eq["dc_id_in"]), Some(length)));
        }
        notes.push("Component list not entered; using BHA length and collar OD/ID from the bit/BHA record.".to_string());
    }
    let below = sum(parts.iter().map(|p| p.length.unwrap_or(0.0)));
    let dp_od = positive(&eq["dp_od_in"]);
    match (bit_md, dp_od) {
        (Some(md), Some(od)) => parts.push(Part::new(format!("Drill pipe {}\"", g(od)), "dp", Some(od), number(&eq["dp_id_in"]), Some(round((md - below).max(0.0), 1)))),
        (_, None) => notes.push("Drill pipe OD/ID not entered.".into()),
        _ => {}
    }
    for p in parts.iter_mut().filter(|p| p.weight.is_none()) {
        p.weight = steel_kgpm(p.od, p.id).filter(|w| *w != 0.0).map(|w| round(w, 1));
        p.basis = p.weight.map(|_| "steel, plain-end (calc.)");
    }
    if let Some(mut bottom) = bit_md {
        for p in &mut parts {
            let top = (bottom - p.length.unwrap_or(0.0)).max(0.0);
            p.depth = Some((round(top, 1), round(bottom, 1)));
            bottom = top;
        }
    }
    let unknown: Vec<&str> = parts.iter().filter(|p| p.length.is_none()).map(|p| p.name.as_str()).collect();
    if !unknown.is_empty() {
        notes.push(format!("Length missing for: {}.", unknown.join(", ")));
    }
    (parts, notes)
}

/// The path from surface to far below the bit.
fn path(mut st: Vec<Station>) -> Vec<Station> {
    if st.is_empty() {
        return vec![Station { md: 0.0, inc: 0.0, azi: 0.0 }, Station { md: 1e6, inc: 0.0, azi: 0.0 }];
    }
    if st[0].md > 0.0 {
        st.insert(0, Station { md: 0.0, inc: 0.0, azi: st[0].azi });
    }
    st.push(Station { md: 1e6, ..st[st.len() - 1] });
    st
}

/// Inclination and azimuth (radians) at a depth.
fn direction(st: &[Station], md: f64) -> (f64, f64) {
    for w in st.windows(2) {
        let (a, b) = (w[0], w[1]);
        if a.md <= md && md <= b.md {
            let f = if b.md == a.md { 0.0 } else { (md - a.md) / (b.md - a.md) };
            let turn = (b.azi - a.azi + 180.0).rem_euclid(360.0) - 180.0;
            return ((a.inc + (b.inc - a.inc) * f).to_radians(), (a.azi + turn * f).to_radians());
        }
    }
    let l = st[st.len() - 1];
    (l.inc.to_radians(), l.azi.to_radians())
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Mode {
    Hoist,
    Lower,
    Rotate,
}

#[derive(Clone)]
struct Share {
    kind: String,
    drag_t: f64,
    torque_knm: f64,
}

#[derive(Clone)]
pub struct Loads {
    pub tension_t: f64,
    pub torque_knm: f64,
    by: Vec<Share>,
    bf: f64,
}

pub struct Model<'a> {
    eq: &'a Value,
    path: Vec<Station>,
    mud_sg: f64,
    cased: f64,
    open: f64,
    shoe: Opt,
    seen: HashMap<(i64, Mode, i64), Loads>,
}

impl Model<'_> {
    /// Surface tension, string torque and share of each part. Depth is taken to the nearest 10 m, weight on bit to 1 t.
    pub fn run(&mut self, bit_md: f64, mode: Mode, wob_t: f64) -> Loads {
        let key = ((bit_md / 10.0).round_ties_even() as i64, mode, wob_t.round_ties_even() as i64);
        if let Some(hit) = self.seen.get(&key) {
            return hit.clone();
        }
        let out = self.soft_string(key.0 as f64 * 10.0, mode, key.2 as f64);
        self.seen.insert(key, out.clone());
        out
    }

    fn soft_string(&self, bit_md: f64, mode: Mode, wob_t: f64) -> Loads {
        let (parts, _) = string_parts(self.eq, Some(bit_md));
        let bf = 1.0 - self.mud_sg * 1000.0 / STEEL;
        let (mut tension, mut torque, mut md) = (-wob_t * 1000.0 * G, 0.0, bit_md);
        let mut by: Vec<Share> = Vec::new();
        let edges: Vec<f64> = parts.iter().filter_map(|p| p.depth).flat_map(|d| [d.0, d.1]).collect();
        while md > 1e-6 {
            let mut top = (md - 30.0).max(0.0);
            // an element never spans two parts
            top = max(edges.iter().copied().filter(|e| top + 1e-6 < *e && *e < md - 1e-6)).unwrap_or(top);
            let mid = (md + top) / 2.0;
            let ds = md - top;
            let part = parts.iter().find(|p| p.depth.is_some_and(|(a, b)| a - 1e-6 <= mid && mid <= b + 1e-6));
            let Some((part, weight)) = part.and_then(|p| Some((p, p.weight?))) else {
                md = top;
                continue;
            };
            let w = weight * G * bf * ds;
            let ((ib, ab), (it, at)) = (direction(&self.path, md), direction(&self.path, top));
            let im = (ib + it) / 2.0;
            let (dinc, dazi) = (ib - it, (ab - at + PI).rem_euclid(2.0 * PI) - PI);
            let normal = ((tension * dazi * im.sin()).powi(2) + (tension * dinc + w * im.sin()).powi(2)).sqrt();
            let friction = normal * if self.shoe.is_some_and(|s| mid <= s) { self.cased } else { self.open };
            tension += w * im.cos() + match mode {
                Mode::Hoist => friction,
                Mode::Lower => -friction,
                Mode::Rotate => 0.0,
            };
            let turn = if mode == Mode::Rotate { friction * (part.od.filter(|v| *v != 0.0).unwrap_or(5.0) * 0.0254 / 2.0) } else { 0.0 };
            torque += turn;
            let at = by.iter().position(|s| s.kind == part.kind).unwrap_or_else(|| {
                by.push(Share { kind: part.kind.clone(), drag_t: 0.0, torque_knm: 0.0 });
                by.len() - 1
            });
            by[at].drag_t += friction / G / 1000.0;
            by[at].torque_knm += turn / 1000.0;
            md = top;
        }
        Loads { tension_t: tension / G / 1000.0, torque_knm: torque / 1000.0, by, bf }
    }
}

/// String speed (+ = pulling out) and block speed (+ = up) at every sample, and whether the string is in the slips.
pub fn kinematics(rows: &[Row], cfg: &Config) -> (Vec<Opt>, Vec<Opt>, Vec<Option<bool>>) {
    let gap = cfg.or("gap_s", 30.0);
    let (codes, limit) = (cfg.list("slips_in_codes"), cfg.opt("slips_hookload_t"));
    let (mut string, mut block, mut slips) = (Vec::new(), Vec::new(), Vec::new());
    for (i, row) in rows.iter().enumerate() {
        let (a, b) = (&rows[i.saturating_sub(1)], &rows[(i + 1).min(rows.len() - 1)]);
        let dt = b.t - a.t;
        let ok = 0.0 < dt && dt <= 2.0 * gap;
        let step = |s: Sig| a.get(s).zip(b.get(s)).filter(|_| ok).map(|(x, y)| y - x);
        string.push(step(Sig::BitDepth).filter(|d| d.abs() < 60.0).map(|d| -d / dt)); // a larger jump is a depth reset
        block.push(step(Sig::Block).map(|d| d / dt));
        slips.push(if codes.is_empty() { limit.and_then(|l| row.get(Sig::Hookload).map(|h| h < l)) } else { row.get(Sig::Slips).map(|v| codes.contains(&v)) });
    }
    (string, block, slips)
}

fn histogram(values: &[f64], bars: usize, range: Option<(f64, f64)>) -> Vec<Value> {
    let Some((lo, hi)) = range.or_else(|| min(values.iter().copied()).zip(max(values.iter().copied()))).filter(|_| !values.is_empty()) else { return Vec::new() };
    let hi = if hi <= lo { lo + 1.0 } else { hi };
    let w = (hi - lo) / bars as f64;
    let mut count = vec![0; bars];
    for v in values {
        count[(((v - lo) / w) as usize).min(bars - 1)] += 1;
    }
    count.iter().enumerate().map(|(k, c)| {
        let k = k as f64;
        json!({"x": r2(Some(lo + (k + 0.5) * w)), "from": r2(Some(lo + k * w)), "to": r2(Some(lo + (k + 1.0) * w)), "count": c})
    }).collect()
}

fn check(ok: Option<bool>, text: String, level: Option<&str>) -> Value {
    json!({"ok": ok, "text": text, "level": level.unwrap_or(if ok == Some(true) { "ok" } else { "warn" })})
}

struct Leg {
    t: f64,
    end: f64,
    md: Opt,
    up: bool,
    op: Op,
    mean: f64,
    peak: f64,
    distance: f64,
}

/// Index of the bar a time falls into.
fn slot(t: f64, t0: f64, w: f64, n: usize) -> usize {
    (((t - t0) / w).max(0.0) as usize).min(n - 1)
}

pub fn build(rows: &[Row], ops: &[Op], records: &[Value], programme: &Value, cfg: &Config, analysis: &Value) -> Value {
    let n = rows.len();
    if n == 0 {
        return json!({"available": false, "reason": "No samples in the selected period."});
    }
    let last = &rows[n - 1];
    let end = last.t;
    let times: Vec<f64> = rows.iter().map(|r| r.t).collect();
    let (speed, block_speed, slips) = kinematics(rows, cfg);
    let get = |i: usize, s: Sig| rows[i].get(s);
    let zero = |i: usize, s: Sig| rows[i].get(s).unwrap_or(0.0);
    let free = |i: usize| slips[i] != Some(true);
    let trips_op = |o: Op| matches!(o, Op::TripIn | Op::TripOut);
    let factor = torque_factor(cfg);
    let torque = |i: usize| get(i, Sig::Torque).zip(factor).map(|(v, f)| v * f);
    let (rpm_on, wob_on, flow_on) = (cfg.or("rpm_on", 10.0), cfg.or("wob_on", 1.0), cfg.or("flow_on", 50.0));

    // inputs of the model
    let bit = active_bit(records, end);
    let eq = bit.map_or(NONE, |b| &b["payload"]);
    let mud_rec = latest(records, "mud_check", end);
    let mud = mud_rec.map_or(NONE, |m| &m["payload"]);
    let mw = positive(&mud["mud_weight_sg"]).or_else(|| number(&mud["mud_weight_ppg"]).map(|v| v / 8.33));
    let mut surveys: Vec<&Value> = Vec::new();
    let mut source = "accepted surveys";
    let taken: Vec<Value> = records.iter().filter(|r| r["kind"] == "survey" && !r["md"].is_null()).map(|r| json!({"md": r["md"], "inc": r["payload"]["inc"], "azi": r["payload"]["azi"]})).collect();
    surveys.extend(&taken);
    if surveys.is_empty() {
        surveys = list(&programme["deviation_plan"]).iter().filter(|p| number(&p["md"]).is_some()).collect();
        source = if surveys.is_empty() { "vertical assumed (no surveys)" } else { "planned trajectory (no accepted surveys)" };
    }
    let stations = sorted(surveys.iter().filter_map(|s| Some(Station { md: number(&s["md"])?, inc: number(&s["inc"])?, azi: number(&s["azi"]).unwrap_or(0.0) })));
    let shoe = last.get(Sig::Depth).and_then(|d| planned_shoe(programme, f64::INFINITY, |s| number(&s["casing_shoe_md"]).is_some_and(|v| v < d - 5.0))).map(|s| s.1);
    let (open, cased) = (cfg.opt("ff_open"), cfg.opt("ff_cased"));
    let block_t = cfg.opt("block_weight_t");
    let bit_now = last.get(Sig::BitDepth);
    let (parts, notes) = string_parts(eq, bit_now);
    let pipe = parts.iter().any(|p| p.kind == "dp");
    let missing: Vec<&str> = [(bit.is_some(), "bit/BHA record"), (mw.is_some(), "mud weight (mud check)"), (open.is_some(), "open-hole friction factor (Configure › Thresholds)"),
        (pipe, "drill pipe OD/ID"), (factor.is_some(), "torque unit")].iter().filter(|m| !m.0).map(|m| m.1).collect();
    let mut model = mw.zip(open).filter(|_| pipe).map(|(mud_sg, open)| Model { eq, path: path(stations), mud_sg, cased: cased.unwrap_or(open), open, shoe, seen: HashMap::new() });
    let mut model_notes = notes.clone();
    if cased.is_none() && open.is_some() {
        model_notes.push("Cased-hole friction factor not set; open-hole value used.".into());
    }
    let model_info = json!({"available": model.is_some(), "missing": missing, "trajectory": source, "ff_open": opt(open), "ff_cased": opt(cased.or(open)), "casing_shoe_md": opt(shoe),
        "mud_weight_sg": r2(mw), "block_weight_t": opt(block_t), "method": "Soft-string torque & drag (Johancsik), buoyed plain-end weights", "notes": model_notes});

    // connections: measured weights and phases
    let first_at = |t: f64| times.partition_point(|x| *x < t);
    let after = |t: f64| times.partition_point(|x| *x <= t);
    let mut conns: Vec<Value> = Vec::new();
    for c in list(&analysis["connections"]["items"]) {
        let (from, to) = (c["start"].as_f64().unwrap_or(0.0), c["end"].as_f64().unwrap_or(0.0));
        let span = first_at(from)..after(to);
        let hook = |keep: &dyn Fn(f64) -> bool| median(&span.clone().filter(|&i| speed[i].is_some_and(keep) && free(i) && zero(i, Sig::Rpm) < rpm_on).filter_map(|i| get(i, Sig::Hookload)).collect::<Vec<_>>());
        let (pu, so) = (hook(&|v| v > 0.03), hook(&|v| v < -0.03));
        let turning: Vec<usize> = span.clone().filter(|&i| zero(i, Sig::Rpm) >= rpm_on && get(i, Sig::Depth).zip(get(i, Sig::BitDepth)).is_some_and(|(d, b)| d - b > cfg.or("on_bottom_exit_m", 1.5))
            && speed[i].is_some_and(|v| v.abs() < 0.02) && free(i)).collect();
        let rob = median(&turning.iter().filter_map(|&i| get(i, Sig::Hookload)).collect::<Vec<_>>());
        let rob_torque = median(&turning.iter().filter_map(|&i| torque(i)).collect::<Vec<_>>());
        let (drag, method) = match (pu, rob, so) {
            (Some(p), Some(b), _) => (Some(p - b), Some("PU − ROB")),
            (Some(p), None, Some(s)) => (Some((p - s) / 2.0), Some("(PU − SO) / 2")),
            _ => (None, None),
        };
        let phase = &c["phases"];
        let mut breakdown = Value::Null;
        if let (Some(a), Some(b), Some(d)) = (phase["bottom_to_slips_s"].as_f64(), phase["in_slips_s"].as_f64(), phase["slips_to_bottom_s"].as_f64()) {
            let out = to - d;
            let item = |key: &str, label: &str, s: f64| json!({"key": key, "label": label, "s": r(Some(s), 0)});
            let mut steps = vec![item("bottom_to_slips", "Off bottom → slips in", a), item("in_slips", "In slips (slips-to-slips)", b)];
            match (first_at(out)..after(to).saturating_sub(1)).find(|&i| zero(i, Sig::FlowIn) > flow_on) {
                Some(i) => steps.extend([item("slips_to_pumps", "Slips out → pumps on", times[i] - out), item("pumps_to_bottom", "Pumps on → on bottom", to - times[i])]),
                None => steps.push(item("slips_to_bottom", "Slips out → on bottom", d)),
            }
            breakdown = steps.into();
        }
        conns.push(json!({"start": from, "end": to, "duration_s": c["duration_s"], "depth": r(c["depth"].as_f64(), 1), "status": c["status"], "pu_t": r(pu, 1), "so_t": r(so, 1), "rob_t": r(rob, 1),
            "rob_torque_knm": r(rob_torque, 1), "drag_t": r(drag, 1), "drag_method": method, "breakdown": breakdown}));
    }
    let durs: Vec<f64> = conns.iter().filter_map(|c| c["duration_s"].as_f64()).collect();
    let target = cfg.opt("connection_target_min").filter(|t| *t != 0.0).map(|t| t * 60.0);
    let above = target.map(|t| durs.iter().filter(|d| **d > t).count());
    let stats = json!({"count": durs.len(), "mean_s": r(crate::py::mean(&durs), 0), "min_s": r(min(durs.iter().copied()), 0), "max_s": r(max(durs.iter().copied()), 0), "last_s": r(durs.last().copied(), 0),
        "target_s": opt(target), "within": above.map(|a| durs.len() - a), "above": above});
    let phase_source = &analysis["connections"]["phase_source"];

    // the connection in progress, or else the last one
    let mut steps = Value::Null;
    if let Some(d) = (0..n).rfind(|&i| ops[i].drilling()).filter(|&d| d < n - 1) {
        let off = max((d + 1..n).filter_map(|i| Some(get(i, Sig::Depth)? - get(i, Sig::BitDepth)?)));
        if off.is_some_and(|o| o <= cfg.f("connection_max_offbottom_m")) && end - times[d] <= cfg.f("connection_max_s") {
            let into = (d + 1..n).find(|&i| slips[i] == Some(true));
            let out = into.and_then(|s| (s + 1..n).find(|&i| slips[i] == Some(false)));
            let pumps = out.and_then(|s| (s..n).find(|&i| zero(i, Sig::FlowIn) > flow_on));
            steps = json!({"in_progress": true, "start": times[d], "elapsed_s": r(Some(end - times[d]), 0), "done": [true, into.is_some(), out.is_some(), pumps.is_some(), false], "slips_known": !phase_source.is_null()});
        }
    }
    if let Some(c) = conns.last().filter(|_| steps.is_null()) {
        steps = json!({"in_progress": false, "start": c["start"], "elapsed_s": c["duration_s"], "done": [true, true, true, true, true], "slips_known": !phase_source.is_null(), "last": true});
    }
    let latest_breakdown = conns.iter().rev().map(|c| &c["breakdown"]).find(|b| !b.is_null()).cloned();
    let connections = json!({"items": conns[conns.len().saturating_sub(60)..], "stats": stats, "phase_source": phase_source, "steps": steps, "latest_breakdown": latest_breakdown});

    // string speed
    let (t0, t1) = (analysis["start"].as_f64().unwrap_or(0.0), analysis["stop"].as_f64().unwrap_or(0.0));
    const BARS: usize = 200;
    let w = ((t1 - t0) / BARS as f64).max(1.0);
    #[derive(Clone, Default)]
    struct Bar {
        sum: f64,
        n: f64,
        up: Opt,
        down: Opt,
        moving: f64,
        moves: f64,
    }
    let mut bars = vec![Bar::default(); BARS];
    let (mut ups, mut downs): (Vec<(Opt, f64)>, Vec<(Opt, f64)>) = (Vec::new(), Vec::new());
    for (i, v) in speed.iter().enumerate().filter_map(|(i, v)| v.map(|v| (i, v))) {
        let b = &mut bars[slot(times[i], t0, w, BARS)];
        b.sum += v;
        b.n += 1.0;
        if v.abs() > 0.03 {
            b.moving += v;
            b.moves += 1.0;
        }
        if v > 0.03 {
            b.up = Some(b.up.map_or(v, |u| u.max(v)));
            ups.push((get(i, Sig::BitDepth), v));
        } else if v < -0.03 {
            b.down = Some(b.down.map_or(v, |u| u.min(v)));
            downs.push((get(i, Sig::BitDepth), v));
        }
    }
    let speed_series: Vec<Value> = bars.iter().enumerate().map(|(k, b)| json!({"t": t0 + (k as f64 + 0.5) * w, "speed": r((b.n > 0.0).then(|| b.sum / b.n), 3), "up": r(b.up, 3), "down": r(b.down, 3),
        "moving": r(if b.moves > 0.0 { Some(b.moving / b.moves) } else { (b.n > 0.0).then_some(0.0) }, 3)})).collect();
    let all: Vec<f64> = ups.iter().chain(&downs).map(|p| p.1).collect();
    let fastest = max(all.iter().map(|v| v.abs()));
    let reach = (fastest.unwrap_or(1.0).max(0.2) * 10.0).ceil() / 10.0;
    let mut hist = histogram(&all, 20, Some((-reach, reach)));
    for h in &mut hist {
        let x = h["x"].as_f64().unwrap_or(0.0);
        let count = h["count"].clone();
        h["up"] = if x > 0.0 { count.clone() } else { 0.into() };
        h["down"] = if x < 0.0 { count } else { 0.into() };
    }
    let deepest = max(rows.iter().map(|r| r.get(Sig::BitDepth).unwrap_or(0.0))).unwrap_or(0.0);
    let step = ((deepest.max(1.0) / 20.0 / 25.0).ceil() * 25.0).max(25.0);
    let mut by_md: BTreeMap<i64, (Vec<f64>, Vec<f64>)> = BTreeMap::new();
    for (d, v) in ups.iter().chain(&downs) {
        if let Some(d) = d {
            let s = by_md.entry((d / step).floor() as i64).or_default();
            if *v > 0.0 { s.0.push(*v) } else { s.1.push(*v) }
        }
    }
    let vs_depth: Vec<Value> = by_md.iter().map(|(k, s)| json!({"md": r(Some((*k as f64 + 0.5) * step), 0), "up": r(median(&s.0), 3), "down": r(median(&s.1), 3)})).collect();
    let mut legs: Vec<Leg> = Vec::new();
    let mut i = 0;
    while i < n {
        let Some(v) = speed[i].filter(|v| v.abs() > 0.05) else {
            i += 1;
            continue;
        };
        let sign = v.signum();
        let mut j = i;
        while j + 1 < n && speed[j + 1].is_some_and(|s| s * sign > 0.03) && times[j + 1] - times[j] <= 3.0 * cfg.or("gap_s", 30.0) {
            j += 1;
        }
        let distance = get(i, Sig::BitDepth).zip(get(j, Sig::BitDepth)).map_or(0.0, |(a, b)| (b - a).abs());
        if distance >= 3.0 {
            let seg: Vec<f64> = speed[i..=j].iter().filter_map(|s| *s).collect();
            let peak = if v > 0.0 { max(seg.iter().copied()) } else { min(seg.iter().copied()) };
            legs.push(Leg { t: times[i], end: times[j], md: get(j, Sig::BitDepth).map(|v| round(v, 1)), up: v > 0.0, op: ops[(i + j) / 2], mean: round(sum(seg.iter().copied()) / seg.len() as f64, 3),
                peak: round(peak.unwrap_or(v), 3), distance: round(distance, 1) });
        }
        i = j + 1;
    }
    let (limit, wanted) = (cfg.opt("trip_speed_limit_mps"), cfg.opt("trip_speed_target_mps"));
    let over: Vec<&Leg> = legs.iter().filter(|l| limit.is_some_and(|m| l.peak.abs() > m)).collect();
    let recent = |up: bool| opt(legs.iter().rev().find(|l| l.up == up).map(|l| l.mean));
    let now_speed = r(speed.iter().rev().find_map(|s| *s), 3);
    let leg_list: Vec<Value> = legs[legs.len().saturating_sub(40)..].iter().map(|l| json!({"t": l.t, "end": l.end, "md": opt(l.md), "dir": if l.up { "up" } else { "down" }, "op": l.op.key(),
        "mean_mps": l.mean, "peak_mps": l.peak, "distance_m": l.distance})).collect();
    let string_speed = json!({"series": speed_series, "hist": hist, "vs_depth": vs_depth, "legs": leg_list, "current_mps": now_speed, "up_mps": recent(true), "down_mps": recent(false),
        "max_up_mps": r(max(ups.iter().map(|p| p.1)), 3), "max_down_mps": r(min(downs.iter().map(|p| p.1)), 3), "max_abs_mps": r(fastest, 3), "limit_mps": opt(limit), "target_mps": opt(wanted),
        "over_limit": limit.map(|_| over.len()), "basis": "d(bit depth)/dt, + = upward (pulling out), − = downward"});

    // trips
    let trips = list(&analysis["trips"]["items"]);
    const STROKES: usize = 12;
    let w = ((t1 - t0) / STROKES as f64).max(1.0);
    let mut strokes = vec![(0, 0); STROKES];
    let mut i = 0;
    while i < n {
        let Some((v, from)) = block_speed[i].filter(|v| v.abs() >= 0.02).zip(get(i, Sig::Block)) else {
            i += 1;
            continue;
        };
        let mut j = i;
        while j + 1 < n && block_speed[j + 1].is_some_and(|s| s * v.signum() > 0.005) && get(j + 1, Sig::Block).is_some() {
            j += 1;
        }
        if get(j, Sig::Block).is_some_and(|b| (b - from).abs() >= 10.0) {
            let s = &mut strokes[slot(times[i], t0, w, STROKES)];
            if v > 0.0 { s.0 += 1 } else { s.1 += 1 }
        }
        i = j + 1;
    }
    let strokes: Vec<Value> = strokes.iter().enumerate().map(|(k, s)| json!({"t": t0 + (k as f64 + 0.5) * w, "up": s.0, "down": s.1})).collect();
    let trip_hooks: Vec<f64> = (0..n).filter(|&i| trips_op(ops[i]) && free(i)).filter_map(|i| get(i, Sig::Hookload)).collect();
    let mut events: Vec<Value> = Vec::new();
    let or_dash = |v: &Value| if positive(v).is_some() { say(Some(v), "--") } else { "--".into() };
    for tr in trips {
        let name = if tr["direction"] == "TRIP_OUT" { "Trip out" } else { "Trip in" };
        events.push(json!({"t": tr["start"], "md": tr["bit_start"], "event": format!("{name} started"), "remarks": ""}));
        events.push(json!({"t": tr["end"], "md": tr["bit_end"], "event": format!("{name} ended"), "remarks": format!("{} stands, {} m/hr", or_dash(&tr["stands"]), or_dash(&tr["trip_speed_mph"]))}));
    }
    let still = |i: usize| speed[i].is_some_and(|v| v.abs() < 0.01) && free(i);
    let mut i = 0;
    while i < n {
        if !((trips_op(ops[i]) || (ops[i] == Op::Stationary && i > 0 && trips_op(ops[i - 1]))) && still(i)) {
            i += 1;
            continue;
        }
        let mut j = i;
        while j + 1 < n && still(j + 1) {
            j += 1;
        }
        if times[j] - times[i] >= 300.0 {
            events.push(json!({"t": times[i], "md": r(get(i, Sig::BitDepth), 1), "event": "Stop", "remarks": format!("{} min, not in slips", ((times[j] - times[i]) / 60.0).round_ties_even())}));
            events.push(json!({"t": times[j], "md": r(get(j, Sig::BitDepth), 1), "event": "Resume tripping", "remarks": ""}));
        }
        i = j + 1;
    }
    let fast: Vec<&&Leg> = over.iter().filter(|l| trips_op(l.op)).collect();
    for l in &fast {
        events.push(json!({"t": l.t, "md": opt(l.md), "event": "Speed above limit", "remarks": format!("peak {:.2} m/s > {} m/s", l.peak.abs(), shown(limit))}));
    }
    newest_first(&mut events);
    events.truncate(30);
    let summary = trips.last().map(|tr| {
        let (from, to) = (tr["start"].as_f64().unwrap_or(0.0), tr["end"].as_f64().unwrap_or(0.0));
        let ongoing = trips_op(ops[n - 1]) && (to - end).abs() < 120.0;
        let mut v = tr.clone();
        join(&mut v, json!({"ongoing": ongoing, "elapsed_s": r(Some(if ongoing { end } else { to } - from), 0), "current_bit": r(bit_now, 1), "avg_speed_mps": r(positive(&tr["trip_speed_mph"]).map(|s| s / 3600.0), 3)}));
        v
    });
    let trip = json!({"summary": summary, "count": trips.len(), "strokes": strokes, "hookload_hist": histogram(&trip_hooks, 14, None), "events": events, "block_speed_mps": r(block_speed[n - 1], 3)});

    // torque and drag
    let rotary = |i: usize| ops[i] == Op::DrillingRotary;
    let mut downhole = Value::Null;
    let mut downhole_series: Vec<Value> = Vec::new();
    if let Some(m) = model.as_mut().filter(|_| factor.is_some()) {
        let turning = |i: usize| rotary(i) && zero(i, Sig::BitDepth) != 0.0 && get(i, Sig::Torque).is_some() && zero(i, Sig::Rpm) >= rpm_on;
        for i in (0..n).step_by((n / 400).max(1)).filter(|&i| turning(i)) {
            let string = m.run(zero(i, Sig::BitDepth), Mode::Rotate, zero(i, Sig::Wob)).torque_knm;
            let bit = torque(i).unwrap_or(0.0) - string;
            if bit >= 0.0 && zero(i, Sig::Wob) >= wob_on {
                downhole_series.push(json!({"t": times[i], "dh": r2(Some(bit)), "loss": r2(Some(string))}));
            }
        }
        let good: Vec<usize> = (0..n).filter(|&i| turning(i) && zero(i, Sig::Wob) >= wob_on).collect();
        let good = &good[good.len().saturating_sub(20)..];
        if let Some(&i) = good.last() {
            let surface = median(&good.iter().filter_map(|&i| torque(i)).collect::<Vec<_>>()).unwrap_or(0.0);
            let string = m.run(zero(i, Sig::BitDepth), Mode::Rotate, median(&good.iter().map(|&i| zero(i, Sig::Wob)).collect::<Vec<_>>()).unwrap_or(0.0)).torque_knm;
            let bit = surface - string;
            downhole = json!({"t": times[i], "surface_knm": r(Some(surface), 1), "string_loss_knm": r(Some(string), 1), "downhole_knm": r(Some(bit).filter(|b| *b >= 0.0), 1),
                "note": if bit >= 0.0 { Value::Null } else { "Model string torque exceeds measured surface torque; check friction factors and torque calibration.".into() },
                "basis": "median of the last 20 rotary on-bottom samples minus modelled string torque"});
        }
    }
    let with_drag: Vec<&Value> = conns.iter().filter(|c| !c["drag_t"].is_null()).collect();
    let mut drag_series: Vec<Value> = with_drag.iter().map(|c| json!({"t": c["start"], "md": c["depth"], "drag_t": c["drag_t"], "pu_t": c["pu_t"], "so_t": c["so_t"], "rob_t": c["rob_t"],
        "rob_torque_knm": c["rob_torque_knm"], "method": c["drag_method"]})).collect();
    let drag_now = with_drag.last().and_then(|c| c["drag_t"].as_f64());
    let rob = conns.iter().rev().find(|c| !c["rob_torque_knm"].is_null());
    let (torque_limit, drag_limit) = (cfg.opt("torque_limit_knm"), cfg.opt("drag_max_t"));
    let (mut by_component, mut model_now, mut model_depth) = (Value::Null, Value::Null, Vec::new());
    if let Some((m, md)) = model.as_mut().zip(bit_now.filter(|v| *v != 0.0)) {
        let (hoist, lower, turn) = (m.run(md, Mode::Hoist, 0.0), m.run(md, Mode::Lower, 0.0), m.run(md, Mode::Rotate, 0.0));
        let share: Vec<(&str, f64, Opt)> = turn.by.iter().map(|s| (s.kind.as_str(), round(s.torque_knm, 2), hoist.by.iter().find(|h| h.kind == s.kind).map(|h| round(h.drag_t, 2)))).collect();
        // in a near-vertical string the shares mean nothing
        let total_torque = Some(sum(share.iter().map(|s| s.1))).filter(|t| *t >= 0.1);
        let total_drag = Some(sum(share.iter().map(|s| s.2.unwrap_or(0.0)))).filter(|t| *t >= 0.1);
        by_component = ["bit", "bha", "dc", "hwdp", "dp"].iter().filter_map(|k| share.iter().find(|s| s.0 == *k)).map(|(k, tq, dr)| json!({"kind": k, "name": kind_name(k).unwrap_or(k), "torque_knm": tq, "drag_t": opt(*dr),
            "torque_pct": r(total_torque.map(|t| 100.0 * tq / t), 0), "drag_pct": r(total_drag.map(|t| 100.0 * dr.unwrap_or(0.0) / t), 0)})).collect();
        let hung = |l: &Loads| r(block_t.map(|b| l.tension_t + b), 1);
        model_now = json!({"pu_t": hung(&hoist), "so_t": hung(&lower), "rot_t": hung(&turn), "drag_t": r(Some(hoist.tension_t - turn.tension_t), 1), "rob_torque_knm": r(Some(turn.torque_knm), 1),
            "string_tension_rot_t": r(Some(turn.tension_t), 1), "buoyancy_factor": r(Some(turn.bf), 3)});
        if block_t.is_some() {
            for d in &mut drag_series {
                if let Some(at) = positive(&d["md"]) {
                    d["model_rob_t"] = hung(&m.run(at, Mode::Rotate, 0.0));
                }
            }
        }
        let top = Some(deepest).filter(|d| *d != 0.0).unwrap_or(md);
        let every = ((top / 25.0 / 50.0).ceil() * 50.0).max(50.0);
        let mut at = every;
        while at <= top + 1e-6 {
            let (h, t) = (m.run(at, Mode::Hoist, 0.0), m.run(at, Mode::Rotate, 0.0));
            model_depth.push(json!({"md": r(Some(at), 0), "drag_t": r2(Some(h.tension_t - t.tension_t)), "torque_knm": r2(Some(t.torque_knm))}));
            at += every;
        }
    }
    let mut points: Vec<(f64, f64)> = (0..n).filter(|&i| rotary(i)).filter_map(|i| get(i, Sig::Wob).zip(torque(i))).collect();
    points = points.iter().copied().step_by((points.len() / 300).max(1)).collect();
    let fit = line_fit(&points);
    let mut found: Vec<Value> = Vec::new();
    if factor.is_some() {
        let turning: Vec<usize> = (0..n).filter(|&i| rotary(i) && torque(i).is_some()).collect();
        let tq = |i: usize| torque(i).unwrap_or(0.0);
        if let Some(pct) = cfg.opt("torque_change_max_pct").filter(|_| turning.len() > 20) {
            let limit = median(&turning.iter().map(|&i| tq(i)).collect::<Vec<_>>()).unwrap_or(0.0) * (1.0 + pct / 100.0);
            for run in turning.chunk_by(|a, b| (tq(*a) > limit) == (tq(*b) > limit)).filter(|run| tq(run[0]) > limit) {
                let peak = max(run.iter().map(|&i| tq(i))).unwrap_or(0.0);
                found.push(json!({"t": times[run[0]], "md": r(get(run[0], Sig::BitDepth), 1), "event": "Torque spike", "remarks": format!("{peak:.1} kNm (> {limit:.1} = median +{}%)", g(pct))}));
            }
        }
        if let Some((i, v, limit)) = torque_limit.and_then(|l| (0..n).find_map(|i| torque(i).filter(|v| *v > l).map(|v| (i, v, l)))) {
            found.push(json!({"t": times[i], "md": r(get(i, Sig::BitDepth), 1), "event": "Torque above limit", "remarks": format!("{v:.1} > {} kNm", g(limit))}));
        }
    }
    for pair in with_drag.windows(2) {
        let (a, b) = (pair[0]["drag_t"].as_f64().unwrap_or(0.0), pair[1]["drag_t"].as_f64().unwrap_or(0.0));
        let mut add = |event: &str, remarks: String| found.push(json!({"t": pair[1]["start"], "md": pair[1]["depth"], "event": event, "remarks": remarks}));
        if let Some(l) = drag_limit.filter(|l| b > *l) {
            add("Drag above limit", format!("{b:.1} t > {} t", g(l)));
        } else if (b - a).abs() >= 3.0 {
            add(if b > a { "Drag increase" } else { "Drag decrease" }, format!("{:+.1} t vs previous connection", b - a));
        }
    }
    newest_first(&mut found);
    found.truncate(30);
    let torque_drag = json!({
        "model": model_info, "surface_torque_knm": r(torque(n - 1), 1), "torque_unit_ok": factor.is_some(), "downhole_est": downhole, "downhole_series": downhole_series,
        "drag_series": drag_series, "drag_t": opt(drag_now), "drag_method": with_drag.last().map(|c| &c["drag_method"]), "rob_torque_knm": rob.map(|c| &c["rob_torque_knm"]),
        "torque_per_1000m": r2(rob.and_then(|c| positive(&c["depth"]).zip(c["rob_torque_knm"].as_f64())).map(|(d, t)| t / d * 1000.0)),
        "torque_limit_knm": opt(torque_limit), "drag_limit_t": opt(drag_limit), "by_component": by_component, "model_now": model_now, "vs_depth_model": model_depth,
        "torque_vs_wob": {"points": points.iter().map(|p| json!({"wob": r2(Some(p.0)), "torque": r2(Some(p.1))})).collect::<Vec<_>>(), "fit": fit}, "events": found, "wob_t": r(last.get(Sig::Wob), 1),
    });

    // BHA
    let mut bha_events: Vec<Value> = Vec::new();
    for rec in records.iter().filter(|r| r["kind"] == "equipment") {
        let Some(t) = time(rec).filter(|t| t0 - 7.0 * 86400.0 <= *t && *t <= end) else { continue };
        let p = &rec["payload"];
        bha_events.push(json!({"t": t, "md": rec["md"], "event": format!("Bit run {} / BHA in", say(p.get("bit_run"), "")).trim(),
            "remarks": format!("{}\" {}", say(p.get("bit_size_in"), "--"), words(&p["bit_type"], usize::MAX)).trim()}));
    }
    let mut prev = "";
    for s in list(&analysis["segments"]) {
        let op = s["op"].as_str().unwrap_or("");
        let name = match op {
            "DRILLING_SLIDE" => "Slide drilling",
            "REAMING" => "Ream / wash",
            "TRIP_IN" => "Trip in",
            "TRIP_OUT" => "Trip out",
            "DRILLING_ROTARY" => "On bottom (rotary)",
            _ => "",
        };
        if !name.is_empty() && op != prev && !(op == "DRILLING_ROTARY" && matches!(prev, "CONNECTION" | "DRILLING_SLIDE")) {
            let k = first_at(s["start"].as_f64().unwrap_or(0.0)).min(n - 1);
            bha_events.push(json!({"t": s["start"], "md": r(get(k, Sig::BitDepth), 1), "event": name, "remarks": format!("{} min", (s["duration_s"].as_f64().unwrap_or(0.0) / 60.0).round_ties_even())}));
        }
        if op != "CONNECTION" {
            prev = op;
        }
    }
    newest_first(&mut bha_events);
    bha_events.truncate(20);
    let length = |p: &Part| p.length.unwrap_or(0.0);
    let air = sum(parts.iter().map(|p| length(p) * p.weight.unwrap_or(0.0))) / 1000.0;
    let air = Some(air).filter(|a| *a != 0.0 && parts.iter().all(|p| p.weight.is_some_and(|w| w != 0.0) || length(p) <= 0.0));
    let bf = mw.filter(|m| *m != 0.0).map(|m| 1.0 - m * 1000.0 / STEEL);
    let mut by_kind: Vec<(&str, f64)> = Vec::new();
    for p in &parts {
        match by_kind.iter_mut().find(|k| k.0 == p.kind) {
            Some(k) => k.1 += length(p),
            None => by_kind.push((&p.kind, length(p))),
        }
    }
    let of = |kind: &str| by_kind.iter().find(|k| k.0 == kind).map(|k| k.1);
    let in_hole = bit.and_then(time);
    let drilled_h = in_hole.map(|from| sum((0..n - 1).filter(|&i| ops[i].drilling() && times[i] >= from).map(|i| times[i + 1] - times[i]).filter(|d| *d <= 3.0 * cfg.or("gap_s", 30.0))) / 3600.0);
    let listed = !list(&eq["components"]).is_empty();
    let record = bit.map(|b| {
        let mut v = json!({"t": opt(time(b)), "md": b["md"]});
        for k in ["bit_run", "bit_size_in", "bit_type", "serial", "bha", "dull_grade"] {
            v[k] = eq[k].clone();
        }
        v
    });
    let too_much = |v: Option<bool>, high: &str| v.map_or("No limit set".to_string(), |h| if h { "Detected".into() } else { high.to_string() });
    let tone = |v: Option<bool>| v.map_or("muted", |h| if h { "bad" } else { "ok" });
    let torque_high = torque_limit.zip(factor).map(|(l, _)| (n - (n / 10).max(1)..n).any(|i| torque(i).unwrap_or(0.0) > l));
    let drag_high = drag_now.zip(drag_limit).map(|(d, l)| d > l);
    let grade = Some(words(&eq["dull_grade"], usize::MAX)).filter(|g| !g.is_empty());
    let condition = json!([
        {"name": "Bit condition", "value": grade.as_deref().unwrap_or("Not assessed"), "tone": if grade.is_some() { "info" } else { "muted" },
            "basis": if grade.is_some() { "IADC dull grade from the bit record" } else { "No dull grade recorded (graded after pull-out)" }},
        {"name": "Stabilizer wear", "value": "Not measured", "tone": "muted", "basis": "Needs gauge measurement after pull-out"},
        {"name": "Vibration level", "value": "No sensor", "tone": "muted", "basis": "No downhole or high-frequency vibration data"},
        {"name": "Torque high", "value": too_much(torque_high, "Not detected"), "tone": tone(torque_high),
            "basis": torque_limit.filter(|l| *l != 0.0).map_or("Set torque limit in Configure".to_string(), |l| format!("Surface torque vs limit {l:?} kNm (latest 10% of period)"))},
        {"name": "Drag high", "value": too_much(drag_high, "Not detected"), "tone": tone(drag_high),
            "basis": drag_limit.filter(|l| *l != 0.0).map_or("Set drag limit in Configure".to_string(), |l| format!("Last connection drag vs limit {l:?} t"))},
    ]);
    let composition: Vec<Value> = by_kind.iter().filter(|k| k.1 != 0.0).map(|(k, v)| json!({"kind": k, "name": kind_name(k).unwrap_or(k), "length_m": r(Some(*v), 1)})).collect();
    let bha = json!({
        "record": record, "components": parts.iter().map(Part::describe).collect::<Vec<_>>(), "notes": notes, "components_entered": listed,
        "params": {"total_length_m": r(Some(sum(parts.iter().map(length))), 1), "dp_m": r(of("dp"), 1), "hwdp_m": r(of("hwdp"), 1), "dc_m": r(of("dc"), 1),
            "bha_m": r(Some(of("bha").unwrap_or(0.0) + of("bit").unwrap_or(0.0)), 1), "weight_air_t": r(air, 1), "buoyancy_factor": r(bf, 3), "weight_buoyed_t": r(air.zip(bf.filter(|b| *b != 0.0)).map(|(a, b)| a * b), 1),
            "stabilizers": listed.then(|| parts.iter().filter(|p| p.name.to_lowercase().contains("stab")).count()), "run_hours": r(in_hole.map(|t| (end - t) / 3600.0), 1), "drilling_hours_in_period": r(drilled_h, 1)},
        "composition": composition, "events": bha_events, "mud_weight_sg": r2(mw), "mud_check_t": mud_rec.and_then(time), "condition": condition,
    });

    // rule-based checks
    let muted = |known: bool| if known { None } else { Some("muted") };
    let pick = |v: Option<bool>, low: &str, high: &str, none: &str| v.map_or(none, |h| if h { high } else { low }).to_string();
    let source_text = phase_source.as_str().filter(|s| !s.is_empty());
    let trip_first = check(limit.map(|_| fast.is_empty()), match limit {
        Some(l) if fast.is_empty() => format!("Trip speed peaks within limit {l:?} m/s"),
        Some(l) => format!("{} trip leg(s) above {l:?} m/s", fast.len()),
        None => "Trip speed limit not configured".into(),
    }, muted(limit.is_some()));
    let last_trip = trips.last().map(|t| format!("; last {}", t["direction"].as_str().unwrap_or("").replace("TRIP_", "trip ").to_lowercase())).unwrap_or_default();
    let torque_checks = vec![
        check(torque_high.map(|h| !h), pick(torque_high, "Torque below limit", "Torque above limit in recent data", "Torque limit not configured"), muted(torque_high.is_some())),
        check(drag_high.map(|h| !h), pick(drag_high, "Drag below limit", "Drag above limit at last connection", "Drag limit not configured or no PU/SO data"), muted(drag_high.is_some())),
        check(Some(model.is_some()), if model.is_some() { "Torque & drag model active".into() } else { format!("Model inputs missing: {}", missing.join(", ")) }, muted(model.is_some())),
    ];
    let mut bha_checks = torque_checks[..2].to_vec();
    bha_checks.push(check(Some(listed), if listed { "BHA component list entered" } else { "Enter BHA components for a detailed schematic" }.into(), muted(listed)));
    let checks = json!({
        "connection": [
            check(above.map(|a| a == 0), above.map_or("Connection target not configured".into(), |a| format!("Connections above target: {a} of {}", durs.len())), muted(above.is_some())),
            check(Some(source_text.is_some()), format!("Connection phases measured from {}", source_text.unwrap_or("— configure slips status codes or hook-load threshold")), muted(source_text.is_some())),
        ],
        "trip": [
            trip_first.clone(),
            check(Some(true), format!("Trips in period: {}{last_trip}", trips.len()), Some("info")),
            check(None, "Compare trip-tank volume with steel displacement on the Wellbore page".into(), Some("info")),
        ],
        "torque": torque_checks, "bha": bha_checks,
        "speed": [trip_first, check(wanted.map(|_| true), wanted.map_or("Target trip speed not configured".into(), |w| format!("Target trip speed {w:?} m/s")), Some(if wanted.is_some() { "info" } else { "muted" }))],
    });
    let latest = json!({"t": end, "string_speed_mps": now_speed, "block_speed_mps": trip["block_speed_mps"], "op": ops[n - 1].key(), "off_bottom_m": r(last.get(Sig::Depth).zip(bit_now).map(|(d, b)| d - b), 1)});
    json!({"available": true, "connections": connections, "string_speed": string_speed, "trip": trip, "torque_drag": torque_drag, "bha": bha, "checks": checks, "latest": latest})
}

/// Straight line through the points, with the share of the variation it explains.
fn line_fit(p: &[(f64, f64)]) -> Value {
    if p.len() < 10 {
        return Value::Null;
    }
    let n = p.len() as f64;
    let (mx, my) = (sum(p.iter().map(|p| p.0)) / n, sum(p.iter().map(|p| p.1)) / n);
    let sxx = sum(p.iter().map(|p| (p.0 - mx).powi(2)));
    if sxx <= 1e-9 {
        return Value::Null;
    }
    let slope = sum(p.iter().map(|p| (p.0 - mx) * (p.1 - my))) / sxx;
    let all = sum(p.iter().map(|p| (p.1 - my).powi(2)));
    let rest = sum(p.iter().map(|p| (p.1 - (my + slope * (p.0 - mx))).powi(2)));
    json!({"slope": r(Some(slope), 3), "intercept": r2(Some(my - slope * mx)), "r2": r2((all > 0.0).then(|| 1.0 - rest / all))})
}
