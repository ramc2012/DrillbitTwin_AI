//! The calculations by name.

use crate::analysis::{self, join, Input};
use crate::py::{number, Config};
use crate::samples::{self, Sig};
use crate::{config, drillstring, records, states, wellbore};
use serde_json::{json, Map, Value};

fn input(v: &Value) -> Result<Input, String> {
    let rows = samples::rows(&v["rows"])?;
    let need = |key: &str| number(&v[key]).ok_or(format!("no \"{key}\""));
    Ok(Input {
        counts: samples::counts(&v["counts"], rows.len()),
        rows,
        start: need("start")?,
        stop: need("stop")?,
        cfg: Config(v["config"].as_object().cloned().ok_or("no settings")?),
        configured: v["configured"].as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).collect(),
        sample_s: number(&v["sample_s"]),
    })
}

const TRENDS: [Sig; 8] = [Sig::Rop, Sig::Wob, Sig::Rpm, Sig::Torque, Sig::Spp, Sig::Hookload, Sig::FlowIn, Sig::Spm];

fn drilling(v: &Value) -> Result<Value, String> {
    let a = analysis::analyse(input(v)?);
    let mut out = a.result;
    let none = a.rows.is_empty();
    let sections = &v["programme"]["sections"];
    let compared = if none || !v["programme"].is_object() { json!([]) } else { analysis::section_comparison(&out["rop"]["by_depth"], sections) };
    let labels: Map<String, Value> = states::LABELS.iter().map(|(k, l)| (k.to_string(), (*l).into())).collect();
    join(&mut out, json!({
        "signals": samples::describe(), "operation_labels": labels, "section_comparison": compared,
        "equipment_usage": if none { Value::Null } else { analysis::equipment_usage(&a.rows, &a.cfg) },
        "stats": if none { json!({}) } else { analysis::signal_stats(&a.rows) },
        "trend_deviations": analysis::trend_deviations(&a.rows, &a.ops, &TRENDS),
    }));
    let known = v["records"].as_array().map_or(&[][..], Vec::as_slice);
    out["wellbore"] = wellbore::build(&a.rows, &a.ops, known, &v["programme"], &a.cfg, &out);
    out["drillstring"] = drillstring::build(&a.rows, &a.ops, known, &v["programme"], &a.cfg, &out);
    Ok(out)
}

pub fn call(name: &str, v: Value) -> Result<Value, String> {
    match name {
        "echo" => Ok(v),
        "config" => Ok(config::merged(&v).0.into()),
        "targets" => {
            let cfg = Config(v["config"].as_object().cloned().ok_or("no settings")?);
            Ok(records::targets(cfg, records::list(&v["records"]), number(&v["t"]).ok_or("no time")?).0.into())
        }
        "current" => Ok(analysis::current_only(input(&v)?)),
        "drilling" => drilling(&v),
        "rheology" => Ok(records::rheology(&v).map_or(json!({"available": false}), |r| r.describe())),
        "daily_depth" => Ok(analysis::daily_depth(&samples::rows(&v["rows"])?, number(&v["offset_s"]).unwrap_or(0.0))),
        _ => Err(format!("no calculation named {name}")),
    }
}
