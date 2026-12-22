//! What the rig is doing at every sample: physical state, then operations (drilling, connections, trips).

use crate::py::{g, max, median, num, opt, r, r2, Config, Opt};
use crate::samples::{Row, Sig};
use serde_json::{json, Map, Value};

#[derive(Clone, Copy, PartialEq, Eq, Debug, PartialOrd, Ord, Hash)]
pub enum Op {
    Circulating,
    Connection,
    DrillingRotary,
    DrillingSlide,
    DrillingUnknown,
    Moving,
    Reaming,
    Stationary,
    TripIn,
    TripOut,
    Unknown,
}

impl Op {
    pub fn key(self) -> &'static str {
        match self {
            Op::Circulating => "CIRCULATING",
            Op::Connection => "CONNECTION",
            Op::DrillingRotary => "DRILLING_ROTARY",
            Op::DrillingSlide => "DRILLING_SLIDE",
            Op::DrillingUnknown => "DRILLING_UNKNOWN",
            Op::Moving => "MOVING",
            Op::Reaming => "REAMING",
            Op::Stationary => "STATIONARY",
            Op::TripIn => "TRIP_IN",
            Op::TripOut => "TRIP_OUT",
            Op::Unknown => "UNKNOWN",
        }
    }
    pub fn label(self) -> &'static str {
        label(self.key())
    }
    pub fn drilling(self) -> bool {
        matches!(self, Op::DrillingRotary | Op::DrillingSlide | Op::DrillingUnknown)
    }
}

pub const LABELS: &[(&str, &str)] = &[
    ("DRILLING_ROTARY", "Drilling (rotary)"),
    ("DRILLING_SLIDE", "Drilling (slide)"),
    ("DRILLING_UNKNOWN", "Drilling (rotary/slide unknown - no RPM)"),
    ("CONNECTION", "Connection"),
    ("TRIP_IN", "Trip in"),
    ("TRIP_OUT", "Trip out"),
    ("REAMING", "Reaming / washing"),
    ("CIRCULATING", "Circulating"),
    ("STATIONARY", "Stationary / other"),
    ("UNKNOWN", "Unknown"),
];

pub fn label(key: &str) -> &str {
    LABELS.iter().find(|l| l.0 == key).map_or(key, |l| l.1)
}

/// Time each sample stands for: up to the next sample, 0 across a gap.
pub fn spans(times: &[f64], gap_s: f64) -> Vec<f64> {
    (0..times.len()).map(|i| times.get(i + 1).map(|n| n - times[i]).filter(|dt| 0.0 < *dt && *dt <= gap_s).unwrap_or(0.0)).collect()
}

/// On/off with separate limits for switching on and off. A short dropout keeps the state, a longer one makes it unknown.
struct Latch {
    on: f64,
    off: f64,
    above: bool,
    hold_s: f64,
    state: Option<bool>,
    last_t: Opt,
}

impl Latch {
    fn new(on: f64, off: f64, above: bool, hold_s: f64) -> Self {
        Latch { on, off, above, hold_s, state: None, last_t: None }
    }
    fn update(&mut self, value: Opt, t: f64) -> Option<bool> {
        let Some(v) = value else {
            if !(self.state.is_some() && self.last_t.is_some_and(|l| t - l <= self.hold_s)) {
                self.state = None;
            }
            return self.state;
        };
        self.last_t = Some(t);
        let was = self.state == Some(true);
        self.state = Some(match (self.above, was) {
            (true, true) => v > self.off,
            (true, false) => v >= self.on,
            (false, true) => v < self.off,
            (false, false) => v <= self.on,
        });
        self.state
    }
}

#[derive(Clone, Debug)]
pub struct State {
    pub op: Op,
    pub off_bottom: Opt,
    pub vel: Opt,
    pub moving: Option<bool>,
    pub rotating: Option<bool>,
    pub circulating: Option<bool>,
    pub below_hole: bool,
    pub in_slips: Option<bool>,
    pub frozen: bool,
}

/// In slips, from the status codes or else the hook-load limit; None when neither is set up or the reading is missing.
fn in_slips(row: &Row, codes: &[f64], hookload_t: Opt) -> Option<bool> {
    if !codes.is_empty() {
        return row.get(Sig::Slips).map(|v| codes.iter().any(|c| (v - c).abs() < 0.5));
    }
    hookload_t.and_then(|limit| row.get(Sig::Hookload).map(|h| h < limit))
}

/// Bit depth exactly constant for a long time while the block travels and the string is out of slips.
fn frozen_bit(rows: &[Row], slips: &[Option<bool>], cfg: &Config) -> Vec<bool> {
    let n = rows.len();
    let mut out = vec![false; n];
    let (limit, gap) = (cfg.or("bit_stuck_s", 300.0), cfg.f("gap_s"));
    let mut i = 0;
    while i < n {
        let b0 = rows[i].get(Sig::BitDepth);
        if b0.is_none() || slips[i] != Some(false) {
            i += 1;
            continue;
        }
        let (mut j, mut travel, mut last) = (i, 0.0, rows[i].get(Sig::Block));
        while j + 1 < n && rows[j + 1].get(Sig::BitDepth) == b0 && slips[j + 1] == Some(false) && rows[j + 1].t - rows[j].t <= gap {
            j += 1;
            let block = rows[j].get(Sig::Block);
            if let (Some(a), Some(b)) = (last, block) {
                travel += (b - a).abs();
            }
            last = block.or(last);
        }
        if rows[j].t - rows[i].t >= limit && travel >= 3.0 {
            out[i..=j].fill(true);
        }
        i = j + 1;
    }
    out
}

pub fn states(rows: &[Row], cfg: &Config) -> Vec<State> {
    let hold = cfg.f("state_hold_s");
    let latch = |on: &str, off: &str| Latch::new(cfg.f(on), cfg.f(off), true, hold);
    let mut on_bottom = Latch::new(cfg.f("on_bottom_enter_m"), cfg.f("on_bottom_exit_m"), false, hold);
    let (mut rpm, mut spm, mut flow) = (latch("rpm_on", "rpm_off"), latch("spm_on", "spm_off"), latch("flow_on", "flow_off"));
    let (mut spp, mut wob) = (latch("spp_on", "spp_off"), latch("wob_on", "wob_off"));
    let move_on = cfg.f("bit_move_mpm");
    let mut mover = Latch::new(move_on / 60.0, cfg.or("bit_move_off_mpm", move_on) / 60.0, true, hold);
    let (codes, slips_t) = (cfg.list("slips_in_codes"), cfg.opt("slips_hookload_t"));
    let slips: Vec<_> = rows.iter().map(|r| in_slips(r, &codes, slips_t)).collect();
    let frozen = frozen_bit(rows, &slips, cfg);
    let (tolerance, gap) = (cfg.or("bit_below_hole_tol_m", 0.5), cfg.f("gap_s"));
    rows.iter().enumerate().map(|(i, row)| {
        let t = row.t;
        let bit = if frozen[i] { None } else { row.get(Sig::BitDepth) };
        let off_bottom = row.get(Sig::Depth).zip(bit).map(|(d, b)| d - b);
        let below = off_bottom.is_some_and(|o| o < -tolerance);
        let bottom = on_bottom.update(if below { None } else { off_bottom }, t);
        let turning = rpm.update(row.get(Sig::Rpm), t);
        let pumps = [spm.update(row.get(Sig::Spm), t), flow.update(row.get(Sig::FlowIn), t), spp.update(row.get(Sig::Spp), t)];
        let circ = pumps.iter().any(Option::is_some).then(|| pumps.contains(&Some(true)));
        let weight = wob.update(row.get(Sig::Wob), t);
        // bit speed from the samples on either side (m/s, + = down)
        let (j0, j1) = (i.saturating_sub(1), (i + 1).min(rows.len() - 1));
        let dt = rows[j1].t - rows[j0].t;
        let vel = if j1 > j0 && !frozen[i] && 0.0 < dt && dt <= 2.0 * gap {
            rows[j0].get(Sig::BitDepth).zip(rows[j1].get(Sig::BitDepth)).map(|(a, b)| (b - a) / dt)
        } else {
            None
        };
        let moving = mover.update(vel.map(f64::abs), t);
        let (yes, turns, moves) = (circ == Some(true), turning == Some(true), moving == Some(true));
        let op = match bottom {
            None => Op::Unknown,
            // string set in the slips: whatever the WOB reading says, the bit is not drilling
            Some(true) if slips[i] == Some(true) => if yes { Op::Circulating } else { Op::Stationary },
            // no pump reading: neither drilling nor standing still can be told
            Some(true) if circ.is_none() && weight != Some(false) => Op::Unknown,
            Some(true) if weight == Some(true) && yes => match turning {
                Some(true) => Op::DrillingRotary,
                Some(false) => Op::DrillingSlide,
                None => Op::DrillingUnknown,
            },
            Some(true) if yes => if turns || moves { Op::Reaming } else { Op::Circulating },
            Some(true) => if moves { Op::Moving } else { Op::Stationary },
            Some(false) if moving.is_none() => Op::Unknown,
            Some(false) if moves => if turns || yes { Op::Reaming } else { Op::Moving },
            Some(false) => if yes { Op::Circulating } else if turns { Op::Reaming } else { Op::Stationary },
        };
        State { op, off_bottom, vel, moving, rotating: turning, circulating: circ, below_hole: below, in_slips: slips[i], frozen: frozen[i] }
    }).collect()
}

#[derive(Clone, Copy, Debug)]
pub struct Run {
    pub op: Op,
    pub start: f64,
    pub end: f64,
    pub i0: usize,
    pub i1: usize,
}

pub fn runs(times: &[f64], ops: &[Op], gap_s: f64) -> Vec<Run> {
    let mut out: Vec<Run> = Vec::new();
    for (i, (&t, &op)) in times.iter().zip(ops).enumerate() {
        let next = times.get(i + 1).copied().unwrap_or(t);
        let end = if 0.0 < next - t && next - t <= gap_s { next } else { t };
        match out.last_mut() {
            Some(last) if last.op == op && t - last.end <= gap_s => {
                last.end = end;
                last.i1 = i;
            }
            _ => out.push(Run { op, start: t, end, i0: i, i1: i }),
        }
    }
    out
}

/// Joins runs shorter than `min_s` to the longer neighbour.
fn smooth(times: &[f64], mut ops: Vec<Op>, min_s: f64, gap_s: f64) -> Vec<Op> {
    for _ in 0..3 {
        let list = runs(times, &ops, gap_s);
        let mut changed = false;
        if list.len() < 2 {
            break;
        }
        for (k, run) in list.iter().enumerate() {
            if run.end - run.start >= min_s || run.op == Op::Unknown {
                continue;
            }
            let before = k.checked_sub(1).map(|p| list[p]).filter(|p| p.op != Op::Unknown && run.start - p.end <= gap_s);
            let after = list.get(k + 1).copied().filter(|n| n.op != Op::Unknown && n.start - run.end <= gap_s);
            let best = match (before, after) {
                (Some(p), Some(n)) => if n.end - n.start > p.end - p.start { n } else { p },
                (Some(one), None) | (None, Some(one)) => one,
                (None, None) => continue,
            };
            ops[run.i0..=run.i1].fill(best.op);
            changed = true;
        }
        if !changed {
            break;
        }
    }
    ops
}

pub struct Operations {
    pub states: Vec<State>,
    pub ops: Vec<Op>,
    pub connections: Vec<Value>,
    pub trips: Vec<Value>,
    /// Off-bottom stretches between drilling that were not counted as connections, with the reason.
    pub excluded: Vec<Value>,
    pub provisional: Option<Value>,
}

/// Moving on its own is not an operation.
fn settled(op: Op) -> Op {
    if op == Op::Moving { Op::Stationary } else { op }
}

pub fn classify(rows: &[Row], cfg: &Config) -> Operations {
    let n = rows.len();
    let times: Vec<f64> = rows.iter().map(|r| r.t).collect();
    let gap = cfg.f("gap_s");
    let states = states(rows, cfg);
    let labels = smooth(&times, states.iter().map(|s| s.op).collect(), cfg.f("min_state_s"), gap);
    let mut ops = labels.clone();
    let (mut connections, mut trips, mut excluded, mut provisional) = (Vec::new(), Vec::new(), Vec::new(), None);
    let mut stretches = Vec::new();
    let mut i = 0;
    while i < n {
        let drilling = labels[i].drilling();
        let mut j = i;
        while j + 1 < n && labels[j + 1].drilling() == drilling && times[j + 1] - times[j] <= gap {
            j += 1;
        }
        stretches.push((i, j, drilling));
        i = j + 1;
    }
    let (reach, conn_min, conn_max) = (cfg.f("connection_max_offbottom_m"), cfg.f("connection_min_s"), cfg.f("connection_max_s"));
    let still = |op: Op| matches!(op, Op::Stationary | Op::Moving);
    for (k, &(a, b, drilling)) in stretches.iter().enumerate() {
        if drilling {
            continue;
        }
        let mut t0 = if a > 0 && times[a] - times[a - 1] <= gap { times[a - 1] } else { times[a] };
        let t1 = if b + 1 < n && times[b + 1] - times[b] <= gap { times[b + 1] } else { times[b] };
        let dur = t1 - t0;
        let depth = opt(rows[a].get(Sig::Depth));
        let left_out = |kind: &str, reason: String| json!({"start": t0, "end": t1, "duration_s": dur, "depth": depth, "kind": kind, "reason": reason});
        let unknown = labels[a..=b].iter().filter(|l| **l == Op::Unknown).count() as f64 / (b + 1 - a) as f64;
        let max_off = max(states[a..=b].iter().filter_map(|s| s.off_bottom));
        let after_drilling = k > 0 && stretches[k - 1].2 && times[a] - times[a - 1] <= gap;
        let bounded = after_drilling && k + 1 < stretches.len() && stretches[k + 1].2 && times[b + 1] - times[b] <= gap;
        let Some(max_off) = max_off.filter(|_| unknown <= 0.5) else {
            ops[a..=b].fill(Op::Unknown);
            if bounded {
                excluded.push(left_out("excluded", "state unknown for most of the interval (missing / invalid bit depth or hole depth)".into()));
            }
            continue;
        };
        let near = max_off <= reach;
        if !bounded && after_drilling && b == n - 1 && near && dur <= conn_max && still(labels[b]) {
            // Off bottom after drilling and still going at the end of the data: counted only once drilling resumes.
            for x in a..=b {
                ops[x] = if still(labels[x]) { Op::Connection } else { labels[x] };
            }
            provisional = Some(json!({"start": t0, "duration_s": dur, "depth": depth,
                "evidence": format!("Off bottom after drilling, bit within {} m of bottom, pumps off - in progress", g(reach))}));
            excluded.push(left_out("in progress", "connection still in progress at the end of the period - shown as provisional, counted when drilling resumes".into()));
            continue;
        }
        if near && dur >= conn_min && !bounded {
            let edge = a == 0 || b == n - 1;
            excluded.push(left_out("incomplete", if edge { "starts or ends at the edge of the selected period" } else { "a data gap interrupts the drilling before or after it" }.into()));
        } else if near && bounded && dur > conn_max {
            excluded.push(left_out("excluded", format!("longer than the connection maximum ({} min) - counted as other off-bottom time", g(conn_max / 60.0))));
        } else if bounded && !near && max_off < cfg.f("trip_offbottom_m") {
            excluded.push(left_out("excluded", format!("bit lifted {max_off:.1} m off bottom (> {} m connection limit) - reaming / back-reaming / wiper", g(reach))));
        }
        if bounded && near && conn_min <= dur && dur <= conn_max {
            // long circulation or reaming before the connection (e.g. bottoms-up) is not connection time
            let lead = (a..=b).find(|&x| !matches!(labels[x], Op::Circulating | Op::Reaming)).unwrap_or(b + 1);
            let split = cfg.f("connection_circ_split_s");
            let mut from = a;
            if a < lead && lead <= b && split != 0.0 && times[lead] - t0 >= split && t1 - times[lead] >= conn_min {
                (from, t0) = (lead, times[lead]);
            }
            ops[from..=b].fill(Op::Connection);
            connections.push(connection(rows, from, b, t0, t1, cfg));
            continue;
        }
        if max_off >= cfg.f("trip_offbottom_m") && dur >= cfg.f("trip_min_s") {
            trips.extend(trip_parts(rows, &states, &labels, &mut ops, a, b, cfg));
            continue;
        }
        for x in a..=b {
            ops[x] = settled(labels[x]);
        }
    }
    ops.iter_mut().for_each(|o| *o = settled(*o));
    Operations { states, ops, connections, trips, excluded, provisional }
}

fn connection(rows: &[Row], a: usize, b: usize, t0: f64, t1: f64, cfg: &Config) -> Value {
    let mut phases = Value::Null;
    let mut evidence = format!("Off bottom between two drilling periods; bit stayed within {} m of bottom", g(cfg.f("connection_max_offbottom_m")));
    let codes = cfg.list("slips_in_codes");
    let limit = cfg.opt("slips_hookload_t");
    let set = |r: &Row| if codes.is_empty() { limit.is_some_and(|l| r.get(Sig::Hookload).is_some_and(|h| h < l)) } else { r.get(Sig::Slips).is_some_and(|v| codes.contains(&v)) };
    let part = &rows[a..=b];
    if let (Some(first), Some(last)) = (part.iter().position(set), part.iter().rposition(set)) {
        let (into, out) = (part[first].t, part[last].t);
        phases = json!({"bottom_to_slips_s": into - t0, "in_slips_s": out - into, "slips_to_bottom_s": t1 - out});
        evidence += if codes.is_empty() { "; slips from hook load threshold" } else { "; slips from SLIPS_STAT codes" };
    }
    json!({"start": t0, "end": t1, "duration_s": t1 - t0, "depth": opt(rows[a].get(Sig::Depth)), "phases": phases, "evidence": evidence})
}

/// Splits an off-bottom stretch at its shallowest point into trip out and trip in.
fn trip_parts(rows: &[Row], states: &[State], labels: &[Op], ops: &mut [Op], a: usize, b: usize, cfg: &Config) -> Vec<Value> {
    let bits: Vec<(usize, f64)> = (a..=b).filter_map(|i| rows[i].get(Sig::BitDepth).map(|d| (i, d))).collect();
    let Some(low) = crate::py::min(bits.iter().map(|p| p.1)) else { return Vec::new() };
    // the way out ends at the first arrival, the way in starts at the last departure
    let first = bits.iter().find(|p| p.1 <= low + 1.0).map_or(a, |p| p.0);
    let last = bits.iter().rfind(|p| p.1 <= low + 1.0).map_or(b, |p| p.0);
    let (start, end) = (bits[0].1, bits[bits.len() - 1].1);
    let far = cfg.f("trip_offbottom_m");
    let mut parts = Vec::new();
    if start - low >= far {
        parts.push((Op::TripOut, a, first));
    }
    if end - low >= far {
        parts.push((Op::TripIn, if parts.is_empty() { last } else { last.max(first + 1) }, b));
    }
    if parts.is_empty() {
        parts.push((if end - start > 0.0 { Op::TripIn } else { Op::TripOut }, a, b));
    }
    let mut covered = vec![false; b + 1 - a];
    let mut out = Vec::new();
    for (direction, p0, p1) in parts {
        if p1 < p0 {
            continue;
        }
        for x in p0..=p1 {
            covered[x - a] = true;
            ops[x] = if matches!(labels[x], Op::Circulating | Op::Reaming | Op::Unknown) { labels[x] } else { direction };
        }
        // long standstills inside the trip are not trip time
        let mut x = p0;
        while x <= p1 {
            if states[x].moving != Some(false) {
                x += 1;
                continue;
            }
            let mut y = x;
            while y < p1 && states[y + 1].moving == Some(false) {
                y += 1;
            }
            if rows[y].t - rows[x].t >= cfg.f("long_stationary_s") {
                ops[x..=y].iter_mut().filter(|o| matches!(o, Op::TripIn | Op::TripOut)).for_each(|o| *o = Op::Stationary);
            }
            x = y + 1;
        }
        out.push(trip(rows, states, ops, direction, p0, p1, cfg));
    }
    for x in a..=b {
        if !covered[x - a] {
            ops[x] = settled(labels[x]);
        }
    }
    out
}

fn trip(rows: &[Row], states: &[State], ops: &[Op], direction: Op, p0: usize, p1: usize, cfg: &Config) -> Value {
    let times: Vec<f64> = rows[p0..=p1].iter().map(|r| r.t).collect();
    let dts = spans(&times, cfg.f("gap_s"));
    let (mut moving_s, mut still_s) = (0.0, 0.0);
    let mut legs: Vec<(f64, f64)> = Vec::new(); // start, metres
    let mut leg: Option<(f64, f64)> = None;
    let mut other: Vec<(&str, f64)> = Vec::new();
    for (k, i) in (p0..=p1).enumerate() {
        if ops[i] != direction {
            let key = match ops[i] {
                Op::Circulating => "circulating_s",
                Op::Reaming => "reaming_s",
                Op::Stationary => "long_stationary_s",
                _ => "other_s",
            };
            match other.iter_mut().find(|o| o.0 == key) {
                Some(o) => o.1 += dts[k],
                None => other.push((key, dts[k])),
            }
            continue;
        }
        if states[i].moving == Some(true) {
            moving_s += dts[k];
            let mut now = leg.unwrap_or((rows[i].t, 0.0));
            if k + 1 < times.len() && dts[k] > 0.0 {
                if let (Some(b0), Some(b1)) = (rows[i].get(Sig::BitDepth), rows[i + 1].get(Sig::BitDepth)) {
                    now.1 += (b1 - b0).abs();
                }
            }
            leg = Some(now);
        } else {
            if states[i].moving == Some(false) {
                still_s += dts[k];
            }
            legs.extend(leg.take());
        }
    }
    legs.extend(leg);
    let stands: Vec<f64> = legs.iter().filter(|l| l.1 >= 0.6 * cfg.f("stand_length_m")).map(|l| l.0).collect();
    let cycle: Vec<f64> = stands.windows(2).map(|w| w[1] - w[0]).collect();
    let mut bits = rows[p0..=p1].iter().filter_map(|r| r.get(Sig::BitDepth));
    let b_start = bits.next();
    let b_end = bits.last().or(b_start);
    let distance = b_start.zip(b_end).map(|(a, b)| (b - a).abs());
    let trip_time = moving_s + still_s;
    let moved = crate::py::sum(legs.iter().map(|l| l.1));
    let mut breakdown = Map::new();
    breakdown.insert("moving_s".into(), r(Some(moving_s), 0));
    breakdown.insert("stand_connections_s".into(), r(Some(still_s), 0));
    breakdown.extend(other.into_iter().map(|(k, v)| (k.to_string(), r(Some(v), 0))));
    json!({
        "direction": direction.key(), "start": rows[p0].t, "end": rows[p1].t, "duration_s": rows[p1].t - rows[p0].t,
        "bit_start": r2(b_start), "bit_end": r2(b_end), "distance_m": r2(distance),
        "trip_speed_mph": r2(distance.filter(|d| *d != 0.0 && trip_time > 0.0).map(|d| d / (trip_time / 3600.0))),
        "moving_speed_mpm": r2((moving_s > 0.0).then(|| moved / (moving_s / 60.0))),
        "moving_s": r(Some(moving_s), 0), "stationary_s": r(Some(still_s), 0),
        "stands": if stands.is_empty() { Value::Null } else { stands.len().into() },
        "median_stand_cycle_s": r(median(&cycle), 0),
        "evidence": format!("Bit more than {} m off bottom; direction from bit depth change", g(cfg.f("trip_offbottom_m"))),
        "breakdown_s": breakdown,
        "definitions": {
            "trip_speed_mph": "net bit-depth change ÷ (moving + short stationary time) - excludes circulation, reaming and long stationary periods",
            "moving_speed_mpm": "distance moved ÷ moving time (pipe moving only)",
            "stand_connections_s": "short stationary periods between moving legs (making / breaking stands)",
            "long_stationary_s": format!("stationary longer than {} s inside the trip - not trip time", g(cfg.f("long_stationary_s"))),
        },
    })
}

/// The current operation, with the share of the last two minutes that agrees with it.
pub fn current(rows: &[Row], ops: &[Op], states: &[State], provisional: Option<&Value>, since: f64, stop: f64) -> Value {
    let last = &rows[rows.len() - 1];
    let op = ops[ops.len() - 1];
    let recent: Vec<Op> = rows.iter().zip(ops).filter(|(r, _)| last.t - r.t <= 120.0).map(|(_, o)| *o).collect();
    let share = recent.iter().filter(|o| **o == op).count() as f64 / recent.len() as f64;
    let mut evidence = evidence(&states[states.len() - 1], last);
    let live = provisional.filter(|_| op == Op::Connection);
    if let Some(p) = live {
        evidence = format!("{}; {evidence}", p["evidence"].as_str().unwrap_or(""));
    }
    let mut out = json!({"op": op.key(), "label": if live.is_some() { "Connection (in progress)" } else { op.label() }, "since": num(since), "t": last.t,
        "confidence_pct": r(Some(100.0 * share), 0), "age_s": r(Some(stop - last.t), 0), "activity_code": opt(last.get(Sig::Activity)), "evidence": evidence});
    if live.is_some() {
        out["provisional"] = true.into();
    }
    out
}

fn evidence(s: &State, row: &Row) -> String {
    let mut parts = Vec::new();
    let yes = |v: bool, a: &str, b: &str| if v { a.to_string() } else { b.to_string() };
    parts.extend(s.off_bottom.map(|v| format!("bit {v:.1} m off bottom")));
    parts.extend(row.get(Sig::Wob).map(|v| format!("WOB {v:.1} t")));
    parts.extend(row.get(Sig::Rpm).map(|v| format!("RPM {v:.0}")));
    parts.extend(s.circulating.map(|v| yes(v, "pumping", "pumps off")));
    parts.extend(s.in_slips.map(|v| yes(v, "in slips", "out of slips")));
    parts.extend(s.frozen.then(|| "bit depth frozen (ignored)".to_string()));
    parts.extend(s.vel.map(|v| format!("bit {:.1} m/min {}", v.abs() * 60.0, if v > 0.0 { "down" } else { "up" })));
    parts.join(", ")
}
