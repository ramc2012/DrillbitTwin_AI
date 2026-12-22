//! The readings a calculation works on. A missing reading is None; 0.0 is a valid reading.

use crate::py::{number, Opt};
use serde_json::{json, Map, Value};

macro_rules! signals {
    ($($name:ident $key:literal $label:literal $unit:literal $kind:literal;)*) => {
        #[allow(non_camel_case_types, dead_code, clippy::upper_case_acronyms)]
        #[derive(Clone, Copy, PartialEq, Eq, Debug)]
        #[repr(usize)]
        pub enum Sig { $($name),* }
        /// Signal, key, label, unit, kind.
        pub const SIGNALS: &[(Sig, &str, &str, &str, &str)] = &[$((Sig::$name, $key, $label, $unit, $kind)),*];
    };
}

signals! {
    Depth "depth" "Hole depth" "m" "analog";
    BitDepth "bit_depth" "Bit depth" "m" "analog";
    Rop "rop" "ROP (sensor)" "m/hr" "analog";
    Wob "wob" "WOB" "t" "analog";
    Rpm "rpm" "RPM" "rpm" "analog";
    Torque "torque" "Torque" "raw" "analog";
    Hookload "hookload" "Hook load" "t" "analog";
    Block "block" "Block position" "m" "analog";
    Spp "spp" "Standpipe pressure" "psi" "analog";
    FlowIn "flow_in" "Flow in" "gpm" "analog";
    FlowOutPct "flow_out_pct" "Flow out" "%" "analog";
    Spm1 "spm1" "Pump 1" "spm" "analog";
    Spm2 "spm2" "Pump 2" "spm" "analog";
    Spm "spm" "Total SPM" "spm" "analog";
    TotalVol "total_vol" "Reported total volume" "m3" "analog";
    GainLoss "gain_loss" "Gain/Loss (unverified)" "raw" "analog";
    Tank1 "tank1" "Tank 1" "m3" "analog";
    Tank2 "tank2" "Tank 2" "m3" "analog";
    Tank3 "tank3" "Tank 3" "m3" "analog";
    TripTank "trip_tank" "Trip tank" "m3" "analog";
    Activity "activity" "Rig activity code" "code" "state";
    Slips "slips" "Slips status code" "code" "state";
}

pub const COUNT: usize = 22;

impl Sig {
    pub fn key(self) -> &'static str {
        SIGNALS[self as usize].1
    }
    pub fn of(key: &str) -> Option<Sig> {
        SIGNALS.iter().find(|s| s.1 == key).map(|s| s.0)
    }
}

#[derive(Clone, Debug)]
pub struct Row {
    pub t: f64,
    pub v: [Opt; COUNT],
}

impl Row {
    pub fn get(&self, s: Sig) -> Opt {
        self.v[s as usize]
    }
}

/// How many recorded samples stand behind a row.
#[derive(Clone, Debug, Default)]
pub struct Counts {
    pub n: f64,
    pub dup: f64,
    pub v: [f64; COUNT],
}

fn column(input: &Value, key: &str, n: usize) -> Result<Option<Vec<Opt>>, String> {
    match input.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(a)) if a.len() == n => Ok(Some(a.iter().map(number).collect())),
        _ => Err(format!("readings: \"{key}\" does not have {n} values")),
    }
}

/// Reads {"t": [...], "depth": [...], ...}: one list per signal, all of the same length.
pub fn rows(input: &Value) -> Result<Vec<Row>, String> {
    let n = input.get("t").and_then(Value::as_array).map_or(0, Vec::len);
    let times = column(input, "t", n)?.unwrap_or_default();
    let mut out = Vec::with_capacity(n);
    for t in times {
        out.push(Row { t: t.ok_or("readings: a time is missing")?, v: [None; COUNT] });
    }
    for (sig, key, ..) in SIGNALS {
        if let Some(col) = column(input, key, n)? {
            out.iter_mut().zip(col).for_each(|(row, v)| row.v[*sig as usize] = v);
        }
    }
    Ok(out)
}

/// Reads the counts, in the same form with "_n" and "_dup". None when they do not match the rows.
pub fn counts(input: &Value, n: usize) -> Option<Vec<Counts>> {
    let col = |key: &str| column(input, key, n).ok().flatten();
    let mut out: Vec<Counts> = col("_n")?.into_iter().map(|c| Counts { n: c.unwrap_or(0.0), ..Default::default() }).collect();
    if let Some(dup) = col("_dup") {
        out.iter_mut().zip(dup).for_each(|(c, v)| c.dup = v.unwrap_or(0.0));
    }
    for (sig, key, ..) in SIGNALS {
        if let Some(c) = col(key) {
            out.iter_mut().zip(c).for_each(|(row, v)| row.v[*sig as usize] = v.unwrap_or(0.0));
        }
    }
    (!out.is_empty()).then_some(out)
}

pub fn describe() -> Value {
    SIGNALS.iter().map(|s| (s.1.to_string(), json!({"label": s.2, "unit": s.3, "kind": s.4}))).collect::<Map<_, _>>().into()
}
