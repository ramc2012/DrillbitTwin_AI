//! Hydraulics, ECD and hole cleaning in field units (Q gpm, D in, rho ppg, v ft/s, P psi).
//!
//! * Rheology: power law from Fann readings (theta600 = 2 PV + YP, theta300 = PV + YP when not measured).
//! * Losses: API RP 13D with a Reynolds-dependent Fanning factor (laminar 16/Re pipe, 24/Re annulus; turbulent a/Re^b).
//! * Bit: Q2 rho / (10858 TFA2), nozzle factor 0.95. ECD = MW + annular loss / (0.052 TVD ft).
//! * Slip: Moore. Cuttings share = qs / (qs + Q Rt), qs = ROP[ft/h] Dh2 / 1471.
//!
//! An input that is missing is named in `missing`; nothing is put in its place.

use crate::py::{min, number, opt, r, round, words, Opt};
use crate::records::{positive, rheology};
use serde_json::{json, Value};
use std::f64::consts::PI;

pub const PPG: f64 = 8.33;
pub const FT: f64 = 0.3048;

pub fn mud_ppg(mud: &Value) -> Opt {
    number(&mud["mud_weight_sg"]).map(|v| v * PPG).or_else(|| number(&mud["mud_weight_ppg"]))
}

fn friction(re: f64, n: f64, laminar: f64) -> (f64, &'static str) {
    let (a, b) = ((n.log10() + 3.93) / 50.0, (1.75 - n.log10()) / 7.0);
    if re < 3470.0 - 1370.0 * n { (laminar / re, "laminar") } else { (a / re.powf(b), "turbulent") }
}

struct Loss {
    psi: f64,
    v: f64,
    regime: &'static str,
}

fn pipe(q: f64, rho: f64, n: f64, k: f64, d: f64, feet: f64) -> Loss {
    let v = 0.408 * q / (d * d);
    let mu = 100.0 * k * (96.0 * v / d).powf(n - 1.0) * ((3.0 * n + 1.0) / (4.0 * n)).powf(n);
    let (f, regime) = friction(928.0 * rho * v * d / mu, n, 16.0);
    Loss { psi: f * v * v * rho / (25.81 * d) * feet, v, regime }
}

fn annulus(q: f64, rho: f64, n: f64, k: f64, hole: f64, od: f64, feet: f64) -> Loss {
    let gap = hole - od;
    let v = 0.408 * q / (hole * hole - od * od);
    let mu = 100.0 * k * (144.0 * v / gap).powf(n - 1.0) * ((2.0 * n + 1.0) / (3.0 * n)).powf(n);
    let (f, regime) = friction(928.0 * rho * v * gap / mu, n, 24.0);
    Loss { psi: f * v * v * rho / (25.81 * gap) * feet, v, regime }
}

/// Moore slip velocity (ft/s) and the apparent viscosity it used (cP).
fn slip(va: f64, rho: f64, n: f64, k: f64, gap: f64, ds: f64, rho_s: f64) -> (f64, f64) {
    let mu = ((k * 100.0 / 144.0) * (gap / va.max(1e-6)).powf(1.0 - n) * ((2.0 + 1.0 / n) / 0.0208).powf(n)).max(1.0);
    let turbulent = 1.54 * (ds * (rho_s - rho) / rho).sqrt();
    let mut vs = turbulent;
    for _ in 0..3 {
        let re = 928.0 * rho * vs * ds / mu;
        vs = if re > 300.0 {
            turbulent
        } else if re > 3.0 {
            2.90 * ds * (rho_s - rho).powf(0.667) / (rho.powf(0.333) * mu.powf(0.333))
        } else {
            82.87 * ds * ds * (rho_s - rho) / mu
        };
    }
    (vs, mu)
}

pub struct State {
    pub md: Opt,
    pub q: Opt,
    pub spp: Opt,
    pub rop: Opt,
    pub hole: Opt,
    pub casing_id: Opt,
    pub shoe: Opt,
    pub tvd: Opt,
    pub mud: Value,
    pub string: Value,
    pub surface_lines: Value,
    pub cuttings_in: Opt,
    pub cuttings_sg: Opt,
}

pub fn compute(s: &State) -> Value {
    let st = |k: &str| number(&s.string[k]);
    let both = |a: &str, b: &str| positive(&s.string[a]).zip(positive(&s.string[b]));
    let (rho, rh) = (mud_ppg(&s.mud), rheology(&s.mud));
    let (dp, dc, bha) = (both("dp_od_in", "dp_id_in"), both("dc_od_in", "dc_id_in"), st("bha_length_m"));
    let mut missing: Vec<&str> = [
        ("mud weight (mud check)", rho.is_some()), ("rheology: PV/YP or Fann 600/300 (mud check)", rh.is_some()), ("flow in", s.q.is_some()), ("measured depth", s.md.is_some()),
        ("hole / bit size", s.hole.is_some()), ("drill pipe OD/ID (bit/BHA record)", dp.is_some()), ("collar OD/ID (bit/BHA record)", dc.is_some()), ("BHA length (bit/BHA record)", bha.is_some()),
    ].iter().filter(|m| !m.1).map(|m| m.0).collect();
    let mut out = json!({"missing": missing, "method": "API RP 13D power law (pipe θ600/θ300, annulus θ100/θ3 when measured); Moore slip velocity; ECD at TVD; surface lines when configured"});
    let (Some(rho), Some(rh), Some(q), Some(md), Some(hole), Some((dp_od, dp_id)), Some((dc_od, dc_id)), Some(bha)) = (rho, rh, s.q, s.md, s.hole, dp, dc, bha) else { return out };
    if q <= 0.0 {
        out["note"] = "Pumps off: no circulating losses.".into();
        return out;
    }
    if md <= 0.0 {
        return out;
    }
    let bha_ft = (bha / FT).min(md / FT);
    let dp_ft = md / FT - bha_ft;
    let casing = s.casing_id.filter(|c| *c != 0.0);
    let shoe_ft = casing.and(s.shoe).unwrap_or(0.0) / FT;
    let mut parts: Vec<(f64, f64, f64)> = Vec::new(); // feet, hole or casing ID, pipe OD
    let mut top = 0.0;
    for (feet, od) in [(dp_ft, dp_od), (bha_ft, dc_od)] {
        let bottom = top + feet;
        match casing.filter(|_| shoe_ft > top) {
            Some(id) => {
                let cased = bottom.min(shoe_ft) - top;
                if cased > 0.0 {
                    parts.push((cased, id, od));
                }
                if bottom > shoe_ft {
                    parts.push((bottom - shoe_ft, hole, od));
                }
            }
            None => parts.push((feet, hole, od)),
        }
        top = bottom;
    }
    let pipe_part = (dp_ft > 0.0).then(|| pipe(q, rho, rh.n, rh.k, dp_id, dp_ft));
    let p_dp = pipe_part.as_ref().map_or(0.0, |p| p.psi);
    let collars = pipe(q, rho, rh.n, rh.k, dc_id, bha_ft);
    let (mut p_ann, mut detail, mut speeds) = (0.0, Vec::new(), Vec::new());
    for (feet, id, od) in &parts {
        if id <= od {
            out["note"] = "Annulus geometry invalid (pipe OD >= hole ID).".into();
            return out;
        }
        let a = annulus(q, rho, rh.n_ann, rh.k_ann, *id, *od, *feet);
        p_ann += a.psi;
        let va = round(a.v * FT, 3);
        speeds.push((va, *od, *id == hole));
        detail.push(json!({"length_m": r(Some(feet * FT), 1), "d_hole_in": id, "d_pipe_in": od, "va_mps": va, "regime": a.regime, "loss_psi": r(Some(a.psi), 1)}));
    }
    let tfa = positive(&s.string["tfa_in2"]);
    let p_bit = tfa.map(|a| q * q * rho / (10858.0 * a * a));
    let jet = tfa.map(|a| 0.32 * q / a);
    let mut surface = Vec::new();
    let lines = crate::records::list(&s.surface_lines);
    let mut p_surf = (!lines.is_empty()).then_some(0.0);
    for line in lines {
        let (Some(len), Some(id)) = (positive(&line["length_m"]), positive(&line["id_in"])) else { continue };
        let psi = pipe(q, rho, rh.n, rh.k, id, len / FT).psi;
        p_surf = p_surf.map(|p| p + psi);
        let name = words(&line["name"], usize::MAX);
        surface.push(json!({"name": if name.is_empty() { "line".into() } else { name }, "length_m": len, "id_in": id, "loss_psi": r(Some(psi), 1)}));
    }
    let model = p_dp + collars.psi + p_ann + p_bit.unwrap_or(0.0) + p_surf.unwrap_or(0.0);
    let tvd = s.tvd.filter(|v| *v != 0.0).unwrap_or(md);
    let ecd = rho + p_ann / (0.052 * tvd / FT);
    // hole cleaning looks at the slowest open-hole part; cased parts count only when there is no other
    let open: Vec<_> = speeds.iter().filter(|x| x.2).collect();
    let pool = if open.is_empty() { speeds.iter().collect() } else { open };
    let slowest = pool.into_iter().map(|x| (x.0 / FT, x.1)).reduce(|a, b| if b < a { b } else { a }).filter(|x| x.0 != 0.0);
    let hhp = p_bit.map(|p| p * q / 1714.0);
    let spp = s.spp;
    if p_bit.is_none() {
        missing.push("nozzle TFA (bit/BHA record) for bit loss and model SPP");
        out["missing"] = json!(missing);
    }
    crate::analysis::join(&mut out, json!({
        "n": r(Some(rh.n), 3), "k": r(Some(rh.k), 4), "n_ann": r(Some(rh.n_ann), 3), "k_ann": r(Some(rh.k_ann), 4), "rheology_source": rh.source, "ann_rheology_source": rh.ann_source,
        "surface_loss_psi": r(p_surf, 0), "surface_lines": surface, "mw_ppg": r(Some(rho), 2), "mw_sg": r(Some(rho / PPG), 3),
        "string_loss_psi": r(Some(p_dp + collars.psi), 0), "dp_loss_psi": r(Some(p_dp), 0), "bha_loss_psi": r(Some(collars.psi), 0),
        "annulus_loss_psi": r(Some(p_ann), 0), "bit_loss_psi": r(p_bit, 0), "model_spp_psi": r(p_bit.map(|_| model), 0),
        "measured_spp_psi": opt(spp), "unaccounted_psi": r(p_bit.and(spp).map(|v| v - model), 0),
        "jet_velocity_fts": r(jet, 0), "hhp_bit": r(hhp, 0), "hhp_total": r(spp.map(|v| v * q / 1714.0), 0),
        "bit_hhp_pct": r(p_bit.zip(spp.filter(|v| *v != 0.0)).map(|(b, v)| 100.0 * b / v), 1),
        "hsi": r(hhp.map(|h| h / (PI / 4.0 * hole * hole)), 2),
    }));
    crate::analysis::join(&mut out, json!({
        "ecd_ppg": r(Some(ecd), 2), "ecd_sg": r(Some(ecd / PPG), 3), "tvd_m": r(Some(tvd), 1), "apl_gradient_ppg": r(Some(ecd - rho), 3),
        "va_openhole_mps": r(slowest.map(|x| x.0 * FT), 3), "va_min_mps": opt(min(speeds.iter().map(|x| x.0))), "annulus": detail,
        "pipe_velocity_mps": r(pipe_part.as_ref().map(|p| p.v * FT), 2),
        "regimes": {"drill_pipe": pipe_part.as_ref().map(|p| p.regime), "bha": collars.regime},
    }));
    let grain = s.cuttings_in.filter(|v| *v != 0.0).zip(s.cuttings_sg.filter(|v| *v != 0.0));
    if let (Some((ds, sg)), Some((va, od))) = (grain, slowest) {
        let (vs, mu) = slip(va, rho, rh.n_ann, rh.k_ann, hole - od, ds, sg * PPG);
        let rt = (1.0 - vs / va).max(0.0);
        crate::analysis::join(&mut out, json!({"slip_velocity_mps": r(Some(vs * FT), 3), "transport_ratio": r(Some(rt), 3), "apparent_viscosity_cp": r(Some(mu), 1)}));
        if let Some(rop) = s.rop {
            let qs = (rop / FT) * hole * hole / 1471.0;
            let share = if rt > 0.0 { qs / (qs + q * rt) } else { 1.0 };
            crate::analysis::join(&mut out, json!({"cuttings_rate_gpm": r(Some(qs), 2), "cuttings_conc_pct": r(Some(100.0 * share), 2)}));
        }
    } else {
        out["cleaning_missing"] = "cuttings size and density (Configure > Thresholds > Hole cleaning)".into();
    }
    out
}
