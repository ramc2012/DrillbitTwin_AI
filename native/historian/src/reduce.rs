//! Bucket averages and min/max envelopes over recorded samples.
//! Nothing is interpolated. A missing field stays absent.

use std::collections::BTreeMap;

#[derive(Clone, Debug)]
pub struct Sample {
    pub t: f64,
    pub field: String,
    pub value: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct BucketValue {
    pub bucket: i64,
    pub field: String,
    pub value: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Envelope {
    pub bucket: i64,
    pub field: String,
    pub vmin: f64,
    pub tmin: f64,
    pub vmax: f64,
    pub tmax: f64,
    pub vlast: f64,
    pub n: i64,
}

fn bucket_of(t: f64, bucket: i64) -> i64 {
    if bucket <= 0 {
        return t.floor() as i64;
    }
    let step = bucket as f64;
    ((t / step).floor() * step) as i64
}

pub fn averages(samples: &[Sample], bucket: i64, discrete: &[String]) -> Vec<BucketValue> {
    let mut groups: BTreeMap<(i64, String), Vec<(f64, f64)>> = BTreeMap::new();
    for sample in samples {
        if !sample.value.is_finite() {
            continue;
        }
        let key = (bucket_of(sample.t, bucket), sample.field.clone());
        groups.entry(key).or_default().push((sample.t, sample.value));
    }
    let mut out = Vec::new();
    for ((bucket_epoch, field), mut rows) in groups {
        rows.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let value = if discrete.iter().any(|name| name == &field) {
            rows.last().map(|row| row.1).unwrap_or(f64::NAN)
        } else {
            let sum: f64 = rows.iter().map(|row| row.1).sum();
            sum / rows.len() as f64
        };
        if value.is_finite() {
            out.push(BucketValue {
                bucket: bucket_epoch,
                field,
                value: (value * 100.0).round() / 100.0,
            });
        }
    }
    out
}

pub fn envelopes(samples: &[Sample], bucket: i64) -> Vec<Envelope> {
    let mut groups: BTreeMap<(i64, String), Vec<(f64, f64)>> = BTreeMap::new();
    for sample in samples {
        if !sample.value.is_finite() {
            continue;
        }
        let key = (bucket_of(sample.t, bucket), sample.field.clone());
        groups.entry(key).or_default().push((sample.t, sample.value));
    }
    let mut out = Vec::new();
    for ((bucket_epoch, field), rows) in groups {
        let mut vmin = rows[0].1;
        let mut tmin = rows[0].0;
        let mut vmax = rows[0].1;
        let mut tmax = rows[0].0;
        let mut vlast = rows[0].1;
        let mut vlast_t = rows[0].0;
        for (t, value) in &rows {
            if *value < vmin {
                vmin = *value;
                tmin = *t;
            }
            if *value > vmax {
                vmax = *value;
                tmax = *t;
            }
            if *t >= vlast_t {
                vlast = *value;
                vlast_t = *t;
            }
        }
        out.push(Envelope {
            bucket: bucket_epoch,
            field,
            vmin,
            tmin,
            vmax,
            tmax,
            vlast,
            n: rows.len() as i64,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(t: f64, field: &str, value: f64) -> Sample {
        Sample { t, field: field.to_string(), value }
    }

    #[test]
    fn average_keeps_the_bucket_mean() {
        let rows = averages(
            &[sample(0.0, "WOB", 10.0), sample(10.0, "WOB", 14.0), sample(40.0, "WOB", 8.0)],
            30,
            &[],
        );
        assert_eq!(rows[0].value, 12.0);
        assert_eq!(rows[1].value, 8.0);
    }

    #[test]
    fn discrete_fields_keep_the_last_sample() {
        let rows = averages(
            &[sample(1.0, "SLIPS_STAT", 0.0), sample(2.0, "SLIPS_STAT", 1.0)],
            30,
            &["SLIPS_STAT".to_string()],
        );
        assert_eq!(rows[0].value, 1.0);
    }

    #[test]
    fn envelope_keeps_a_spike() {
        let rows = envelopes(
            &[sample(100.0, "SPP", 2000.0), sample(110.0, "SPP", 3400.0), sample(120.0, "SPP", 2100.0)],
            60,
        );
        assert_eq!(rows[0].vmin, 2000.0);
        assert_eq!(rows[0].vmax, 3400.0);
        assert_eq!(rows[0].tmax, 110.0);
    }
}
