//! Number rules shared by every calculation, so that a value reads the same wherever it is worked out.

use serde_json::{Map, Value};

pub type Opt = Option<f64>;

/// Rounds the exact binary value, ties to even.
pub fn round(v: f64, digits: usize) -> f64 {
    if !v.is_finite() {
        return v;
    }
    format!("{v:.digits$}").parse().unwrap_or(v)
}

/// A rounded number as JSON, null when missing.
pub fn r(v: Opt, digits: usize) -> Value {
    v.map_or(Value::Null, |v| num(round(v, digits)))
}

pub fn r2(v: Opt) -> Value {
    r(v, 2)
}

/// JSON has no infinity or NaN: such a value is missing.
pub fn num(v: f64) -> Value {
    serde_json::Number::from_f64(v).map_or(Value::Null, Value::Number)
}

pub fn opt(v: Opt) -> Value {
    v.map_or(Value::Null, num)
}

/// Sum with the rounding error carried along.
pub fn sum(values: impl IntoIterator<Item = f64>) -> f64 {
    let (mut total, mut carry) = (0.0f64, 0.0f64);
    for x in values {
        let t = total + x;
        carry += if total.abs() >= x.abs() { (total - t) + x } else { (x - t) + total };
        total = t;
    }
    if carry.is_finite() { total + carry } else { total }
}

pub fn mean(values: &[f64]) -> Opt {
    (!values.is_empty()).then(|| sum(values.iter().copied()) / values.len() as f64)
}

pub fn sorted(values: &[f64]) -> Vec<f64> {
    let mut v = values.to_vec();
    v.sort_by(f64::total_cmp);
    v
}

pub fn median(values: &[f64]) -> Opt {
    let v = sorted(values);
    let n = v.len();
    match n {
        0 => None,
        _ if n % 2 == 1 => Some(v[n / 2]),
        _ => Some((v[n / 2 - 1] + v[n / 2]) / 2.0),
    }
}

/// Value at the nearest rank.
pub fn pct(values: &[f64], q: f64) -> Opt {
    if values.is_empty() {
        return None;
    }
    let v = sorted(values);
    let i = (q * (v.len() - 1) as f64).round_ties_even().max(0.0) as usize;
    Some(v[i.min(v.len() - 1)])
}

pub fn max(values: impl IntoIterator<Item = f64>) -> Opt {
    values.into_iter().reduce(|a, b| if b > a { b } else { a })
}

pub fn min(values: impl IntoIterator<Item = f64>) -> Opt {
    values.into_iter().reduce(|a, b| if b < a { b } else { a })
}

/// Up to six significant digits without trailing zeros, as in "0.5" or "2700".
pub fn g(v: f64) -> String {
    if v == 0.0 || !v.is_finite() {
        return if v == 0.0 { "0".into() } else { v.to_string() };
    }
    let text = format!("{v:.5e}");
    let (digits, exp) = text.split_once('e').unwrap_or((&text, "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let trim = |s: &str| if s.contains('.') { s.trim_end_matches('0').trim_end_matches('.').to_string() } else { s.to_string() };
    if (-4..6).contains(&exp) {
        trim(&format!("{v:.*}", (5 - exp).max(0) as usize))
    } else {
        format!("{}e{}{:02}", trim(digits), if exp < 0 { '-' } else { '+' }, exp.abs())
    }
}

/// A finite number, also from text such as "12.5"; never from true or false.
pub fn number(v: &Value) -> Opt {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
    .filter(|n: &f64| n.is_finite())
}

/// Text of a value as it is stored in free-text settings; empty for null, false and 0.
pub fn words(v: &Value, limit: usize) -> String {
    let text = match v {
        Value::String(s) => s.clone(),
        Value::Null | Value::Bool(false) => String::new(),
        Value::Number(n) if n.as_f64() == Some(0.0) => String::new(),
        other => other.to_string(),
    };
    text.chars().take(limit).collect()
}

pub fn text_or_null(v: &Value, limit: usize) -> Value {
    let t = words(v, limit);
    if t.is_empty() { Value::Null } else { t.into() }
}

/// A number as text with at least one decimal, "None" when missing.
pub fn shown(v: Opt) -> String {
    v.map_or("None".into(), |v| format!("{v:?}"))
}

/// A recorded value as text; a missing one gives `missing`.
pub fn say(v: Option<&Value>, missing: &str) -> String {
    match v {
        None => missing.into(),
        Some(Value::Null) => "None".into(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
    }
}

/// Newest first; entries of the same time keep their order.
pub fn newest_first(list: &mut [Value]) {
    list.sort_by(|a, b| b["t"].as_f64().unwrap_or(0.0).total_cmp(&a["t"].as_f64().unwrap_or(0.0)));
}

/// The analysis settings.
#[derive(Clone)]
pub struct Config(pub Map<String, Value>);

impl Config {
    pub fn raw(&self, key: &str) -> &Value {
        self.0.get(key).unwrap_or(&Value::Null)
    }
    pub fn opt(&self, key: &str) -> Opt {
        number(self.raw(key))
    }
    pub fn f(&self, key: &str) -> f64 {
        self.opt(key).unwrap_or(0.0)
    }
    /// The setting, or `fallback` when it is empty or 0.
    pub fn or(&self, key: &str, fallback: f64) -> f64 {
        self.opt(key).filter(|v| *v != 0.0).unwrap_or(fallback)
    }
    pub fn text(&self, key: &str) -> Option<&str> {
        self.raw(key).as_str().filter(|s| !s.is_empty())
    }
    pub fn list(&self, key: &str) -> Vec<f64> {
        self.raw(key).as_array().map(|a| a.iter().filter_map(number).collect()).unwrap_or_default()
    }
    pub fn names(&self, key: &str) -> Vec<&str> {
        self.raw(key).as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
    }
    pub fn set(&mut self, key: &str, v: f64) {
        self.0.insert(key.into(), num(v));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_read_the_same_as_before() {
        for (v, d, want) in [(0.125, 2, 0.12), (0.375, 2, 0.38), (2.5, 0, 2.0), (0.5, 0, 0.0), (2.675, 2, 2.67), (1e300, 2, 1e300), (-1.005, 2, -1.0)] {
            assert_eq!(round(v, d), want, "{v}");
        }
        for (v, want) in [(0.5, "0.5"), (2700.0, "2700"), (45.0, "45"), (1234567.0, "1.23457e+06"), (0.00001, "1e-05"), (0.1 + 0.2, "0.3"), (999999.6, "1e+06"), (100000.0, "100000")] {
            assert_eq!(g(v), want);
        }
        assert_eq!(sum([1e16, 1.0, -1e16]), 1.0);
        assert_eq!(median(&[3.0, 1.0, 2.0, 10.0]), Some(2.5));
        assert_eq!(pct(&[1.0, 2.0, 3.0, 4.0], 0.5), Some(3.0));
        assert_eq!(number(&Value::Bool(true)), None);
    }
}
