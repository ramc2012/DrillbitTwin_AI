//! Reads the saved settings of a rig over the defaults. Anything that is not a sensible value is left at its default;
//! limits and targets without a default stay empty until someone enters them.

use crate::py::{number, round, text_or_null, words, Config};
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

fn defaults() -> &'static Map<String, Value> {
    static ONCE: OnceLock<Map<String, Value>> = OnceLock::new();
    ONCE.get_or_init(|| {
        let text: String = include_str!("defaults.jsonc").lines().map(|l| l.split("//").next().unwrap_or("").to_string() + "\n").collect();
        serde_json::from_str(&text).expect("defaults.jsonc")
    })
}

pub fn merged(saved: &Value) -> Config {
    let base = defaults();
    let mut cfg = base.clone();
    for (key, value) in saved.as_object().into_iter().flatten() {
        let Some(default) = base.get(key) else { continue };
        let set = match key.as_str() {
            "flow_out_cal" => Some(calibration(value)),
            "section_targets" => Some(section_targets(value)),
            "risk_matrix" => Some(risk_matrix(value)),
            "unit_verification" => Some(unit_verification(value)),
            "trip_pipe_fill" => Some(if matches!(value.as_str(), Some("open" | "closed")) { value.clone() } else { Value::Null }),
            "flow_out_cal_ref" => Some(match value {
                Value::Null => Value::Null,
                Value::String(s) => text_or_null(&s.trim().into(), 120),
                other => text_or_null(&other.to_string().into(), 120),
            }),
            "alert_rules" => value.as_object().map(alert_rules),
            "targets" => value.as_object().map(|m| m.iter().filter(|(_, v)| number(v).is_some()).map(|(k, v)| (k.clone(), v.clone())).collect::<Map<_, _>>().into()),
            "active_tanks" => value.as_array().map(|a| a.iter().filter(|v| matches!(v.as_str(), Some("tank1" | "tank2" | "tank3" | "trip_tank"))).cloned().collect()),
            "slips_in_codes" if value.is_null() => Some(Value::Null),
            "slips_in_codes" => value.as_array().map(|a| {
                let codes: Vec<f64> = a.iter().filter_map(number).collect();
                if codes.is_empty() { Value::Null } else { json!(codes) }
            }),
            "torque_unit" => (value.is_null() || matches!(value.as_str(), Some("kNm" | "daNm" | "Nm" | "ft-lbf"))).then(|| value.clone()),
            "cost_currency" | "optimization_goal" => match value {
                Value::Null => Some(Value::Null),
                Value::String(s) => Some(text_or_null(&s.trim().into(), 40)),
                _ => None,
            },
            _ if value.is_null() => default.is_null().then_some(Value::Null),
            _ => number(value).filter(|n| *n >= 0.0).map(|n| json!(n)),
        };
        if let Some(v) = set {
            cfg.insert(key.clone(), v);
        }
    }
    Config(cfg)
}

/// Paddle calibration: at least 2 points, paddle % 0-100 strictly increasing, flow non-negative and not falling.
fn calibration(value: &Value) -> Value {
    let mut pts: Vec<[f64; 2]> = value.as_array().into_iter().flatten()
        .filter_map(|p| p.as_array().filter(|p| p.len() == 2).and_then(|p| Some([number(&p[0])?, number(&p[1])?])))
        .collect();
    pts.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let good = pts.len() >= 2 && pts.iter().all(|p| (0.0..=100.0).contains(&p[0]) && p[1] >= 0.0) && pts.windows(2).all(|w| w[1][0] > w[0][0] && w[1][1] >= w[0][1]);
    if good { json!(pts) } else { Value::Null }
}

fn section_targets(value: &Value) -> Value {
    let mut out = Map::new();
    for (size, vals) in value.as_object().into_iter().flatten() {
        let (Some(inch), Some(vals)) = (size.trim().parse::<f64>().ok().filter(|v| v.is_finite() && *v > 0.0), vals.as_object()) else { continue };
        let clean: Map<String, Value> = ["av_min_mps", "cuttings_max_pct", "overbalance_min_sg", "frac_margin_min_sg"].iter()
            .filter_map(|k| vals.get(*k).and_then(number).filter(|n| *n >= 0.0).map(|n| (k.to_string(), json!(n)))).collect();
        if !clean.is_empty() {
            out.insert(size_key(inch), clean.into());
        }
    }
    out.into()
}

/// 8.5 -> "8.5", 12.0 -> "12".
pub fn size_key(inch: f64) -> String {
    format!("{:?}", round(inch, 3)).trim_end_matches('0').trim_end_matches('.').to_string()
}

fn risk_matrix(value: &Value) -> Value {
    let Some(m) = value.as_object() else { return Value::Null };
    let bands: Vec<Option<f64>> = m.get("likelihood_bands").and_then(Value::as_array).map(|a| a.iter().map(number).collect()).unwrap_or_default();
    let [Some(a), Some(b), Some(c)] = bands[..] else { return Value::Null };
    if !(0.0 < a && a < b && b < c && c < 100.0) {
        return Value::Null;
    }
    let cons: Map<String, Value> = m.get("consequence").and_then(Value::as_object).into_iter().flatten()
        .filter(|(k, v)| matches!(k.as_str(), "loss" | "influx" | "packoff" | "stuck") && matches!(v.as_str(), Some("Low" | "Moderate" | "High" | "Critical")))
        .map(|(k, v)| (k.clone(), v.clone())).collect();
    if cons.is_empty() {
        return Value::Null;
    }
    let reference = words(m.get("reference").unwrap_or(&Value::Null), usize::MAX);
    json!({"likelihood_bands": [a, b, c], "consequence": cons, "reference": text_or_null(&reference.trim().into(), 120)})
}

fn unit_verification(value: &Value) -> Value {
    let mut out = Map::new();
    for (k, v) in value.as_object().into_iter().flatten() {
        let field = |f: &str| words(v.get(f).unwrap_or(&Value::Null), 120);
        if v.is_object() && !field("by").trim().is_empty() && !field("reference").trim().is_empty() {
            out.insert(k.clone(), json!({"by": field("by"), "reference": field("reference"), "date": field("date")}));
        }
    }
    out.into()
}

fn alert_rules(value: &Map<String, Value>) -> Value {
    let mut out = Map::new();
    for (id, rule) in value.iter().filter(|(_, r)| r.is_object()) {
        let get = |k: &str| rule.get(k).unwrap_or(&Value::Null);
        let on = match get("enabled") {
            Value::Null | Value::Bool(false) => false,
            Value::Number(n) => n.as_f64() != Some(0.0),
            Value::String(s) => !s.is_empty(),
            _ => true,
        };
        out.insert(id.chars().take(40).collect(), json!({
            "enabled": on, "approved_by": text_or_null(get("approved_by"), 80), "reference": text_or_null(get("reference"), 160),
            "instruction": text_or_null(get("instruction"), 240), "escalate_after_s": number(get("escalate_after_s")).filter(|n| *n > 0.0),
        }));
    }
    out.into()
}
