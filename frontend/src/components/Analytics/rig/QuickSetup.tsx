import type { ReactNode } from 'react';
import React, { useEffect, useState } from 'react';
import { Empty } from './RigShell';
import { apiErr, apiPost, apiPut, useApiGet, useEffective } from './rigApi';
import { NPT_REASONS } from './RigNpt';
import './quick.css';

// Simple setup: short steps covering every Rig Analytics input. Each step saves through the same endpoints as the
// detailed tabs (rig profile, configuration revision, well records, well-programme revision, offset import). Empty boxes
// stay "not set": nothing is guessed and nothing is written to the PLC. History is kept: records are appended,
// configuration and programme changes become new revisions (the programme only after the user confirms the GTO check).

const num = (label, unit, hint, extra) => ({ label, unit, hint, ...extra });
const cfgF = (id, label, unit, hint, extra?: any) => ({ id, t: 'cfg', ...num(label, unit, hint, extra) });
const recF = (rec, id, label, unit, hint?: any, extra?: any) => ({ id, t: 'rec', rec, ...num(label, unit, hint, extra) });
const LINES = [['Standpipe', 'sp'], ['Rotary hose', 'hose']];
const VERIFY = ['wob', 'rpm', 'total_vol', 'gain_loss'];

const STEPS = [
    { key: 'rig', title: 'Rig', group: 'Basic', ask: 'Rig name, time and shifts', fields: [
        { id: 'rig_name', t: 'rig', label: 'Rig name', hint: 'as shown on the rig', kind: 'text' },
        { id: 'rig_id', t: 'rig', label: 'Rig ID', hint: 'unique code (can be the same as the name)', kind: 'text' },
        { id: 'timezone', t: 'rig', label: 'Time zone', hint: 'India = Asia/Kolkata', kind: 'tz' },
        { id: 'shift1', t: 'rig', label: 'Day shift starts', kind: 'time' },
        { id: 'shift2', t: 'rig', label: 'Night shift starts', kind: 'time' }] },
    { key: 'plan', title: 'Well plan', group: 'Basic', ask: 'Well plan from the approved GTO', custom: 'plan' },
    { key: 'bit', title: 'Bit', group: 'Basic', ask: 'Bit and drill string now in the hole', fields: [
        recF('equipment', 'bit_run', 'Bit run no.', '', 'e.g. 3'),
        recF('equipment', 'bit_size_in', 'Bit size', 'in', 'e.g. 12.25', { need: true }),
        recF('equipment', 'tfa_in2', 'Nozzle TFA', 'in²', 'total flow area of the nozzles'),
        recF('equipment', 'dp_od_in', 'Drill pipe OD', 'in', 'e.g. 5'),
        recF('equipment', 'dp_id_in', 'Drill pipe ID', 'in', 'e.g. 4.276'),
        recF('equipment', 'dc_od_in', 'Collar OD', 'in', 'e.g. 8'),
        recF('equipment', 'dc_id_in', 'Collar ID', 'in', 'e.g. 2.8125'),
        recF('equipment', 'bha_length_m', 'BHA length', 'm', 'bit to top of collars / HWDP'),
        { id: 'dull', t: 'pull', label: 'Bit pulled out? Dull grade', hint: 'IADC 8 codes, e.g. 1-2-WT-A-E-I-NO-TD (ends this bit run)', kind: 'text' }] },
    { key: 'mud', title: 'Mud', group: 'Basic', ask: 'Latest mud check', fields: [
        recF('mud_check', 'mud_weight_sg', 'Mud weight', 'sg', 'e.g. 1.20', { need: true }),
        recF('mud_check', 'pv_cp', 'PV', 'cP', 'from the mud report'),
        recF('mud_check', 'yp_lb100ft2', 'YP', 'lb/100ft²', 'from the mud report'),
        recF('mud_check', 'fann_600', 'Fann 600 reading', 'dial', 'better than PV/YP if you have it'),
        recF('mud_check', 'fann_300', 'Fann 300 reading', 'dial'),
        recF('mud_check', 'fann_100', 'Fann 100 reading', 'dial'),
        recF('mud_check', 'fann_6', 'Fann 6 reading', 'dial'),
        recF('mud_check', 'fann_3', 'Fann 3 reading', 'dial'),
        recF('mud_check', 'temperature_c', 'Test temperature', '°C', 'optional')] },
    { key: 'pump', title: 'Pumps & rig', group: 'Basic', ask: 'Mud pumps, surface lines and rig ratings', fields: [
        recF('rig_equipment', 'pump_count', 'Number of mud pumps', '', 'e.g. 2'),
        recF('rig_equipment', 'liner_in', 'Liner size', 'in', 'e.g. 6.5'),
        recF('rig_equipment', 'stroke_in', 'Stroke length', 'in', 'e.g. 12'),
        recF('rig_equipment', 'pump_eff_pct', 'Pump efficiency', '%', 'e.g. 95'),
        recF('rig_equipment', 'block_weight_t', 'Block + top drive weight', 't', 'from the rig data sheet'),
        ...LINES.flatMap(([n, k]) => [recF('rig_equipment', `ln_${k}_len`, `${n} length`, 'm', 'for surface pressure loss', { line: n, part: 'length_m' }),
            recF('rig_equipment', `ln_${k}_id`, `${n} inside diameter`, 'in', '', { line: n, part: 'id_in' })]),
        recF('rig_equipment', 'pump_rating_psi', 'Pump pressure rating', 'psi', 'from the data sheet'),
        recF('rig_equipment', 'hook_rating_t', 'Hook load rating', 't', 'from the data sheet'),
        recF('rig_equipment', 'top_drive_torque_knm', 'Top drive torque rating', 'kNm', 'continuous rating')] },
    { key: 'sensor', title: 'Sensors', group: 'Basic', ask: 'How your sensors are set up', fields: [
        { id: 'torque_unit', t: 'cfg', label: 'Torque reading is in', kind: 'select', opts: [['', 'not sure'], ['kNm', 'kN·m'], ['Nm', 'N·m'], ['ft-lbf', 'ft·lbf']] },
        { id: 'active_tanks', t: 'cfg', label: 'Active mud tanks', kind: 'tanks' },
        { id: 'trip_pipe_fill', t: 'cfg', label: 'Float in the string?', kind: 'select', opts: [['', 'not sure'], ['closed', 'Yes (closed-end)'], ['open', 'No (open-end)']] },
        { id: 'slips_in_codes', t: 'cfg', label: 'Slips "in" code', hint: 'the SLIPS_STAT value when slips are set (ask DAQ)', kind: 'codes' },
        cfgF('stand_length_m', 'Stand length', 'm', 'e.g. 28.5'),
        { id: 'uv_by', t: 'verif', label: 'Sensor units checked by', hint: 'WOB, RPM and tank volume scaling checked against the DAQ sheet', kind: 'text' },
        { id: 'uv_ref', t: 'verif', label: 'Check reference', hint: 'DAQ set-up sheet / calibration certificate no.', kind: 'text' },
        { id: 'uv_date', t: 'verif', label: 'Check date', kind: 'date' }] },
    { key: 'limits', title: 'Limits', group: 'Basic', ask: 'Hole cleaning and approved limits', fields: [
        cfgF('cuttings_ds_in', 'Cuttings size', 'in', 'e.g. 0.25'), cfgF('cuttings_sg', 'Cuttings density', 'sg', 'e.g. 2.6'),
        cfgF('ff_open', 'Friction factor, open hole', '', 'e.g. 0.30'), cfgF('ff_cased', 'Friction factor, cased hole', '', 'e.g. 0.25'),
        cfgF('torque_limit_knm', 'Torque limit', 'kNm', 'approved value'), cfgF('hookload_limit_t', 'Hook load limit', 't', 'approved value'),
        cfgF('spp_limit_psi', 'Pump pressure (SPP) limit', 'psi', 'approved value'), cfgF('trip_speed_limit_mps', 'Pipe speed limit (surge/swab)', 'm/s', 'approved value'),
        cfgF('av_min_mps', 'Minimum annular velocity', 'm/s', 'approved value'), cfgF('cuttings_max_pct', 'Maximum cuttings in annulus', '%', 'approved value'),
        cfgF('overbalance_min_sg', 'Minimum overbalance', 'sg', 'mud weight above pore pressure'), cfgF('frac_margin_min_sg', 'Minimum margin to fracture', 'sg', 'ECD below fracture gradient'),
        cfgF('drag_max_t', 'Maximum drag', 't', 'pick-up minus rotating weight'), cfgF('cost_per_day', 'Rig cost per day', 'per day', 'for cost scenarios only')] },
    { key: 'survey', title: 'Survey', group: 'Basic', ask: 'Add the latest survey', fields: [
        recF('survey', 'sv_md', 'Survey depth (MD)', 'm', '', { p: '_md', need: true }),
        recF('survey', 'sv_inc', 'Inclination', '°', '0 to 180', { p: 'inc', need: true, zeroOk: true }),
        recF('survey', 'sv_azi', 'Azimuth', '°', '0 to 360', { p: 'azi', need: true, zeroOk: true }),
        cfgF('vs_azimuth_deg', 'Vertical-section direction', '°', 'from the well plan (set once)', { zeroOk: true }),
        { id: 'wb_id', t: 'rec', rec: 'wellbore', p: 'wellbore_id', label: 'Wellbore ID', hint: 'set once, e.g. GGJB-OH (new one for a sidetrack)', kind: 'text', need: true },
        { id: 'wb_name', t: 'rec', rec: 'wellbore', p: 'name', label: 'Wellbore name', hint: 'e.g. Main bore', kind: 'text', need: true },
        { id: 'wb_status', t: 'rec', rec: 'wellbore', p: 'status', label: 'Wellbore status', kind: 'select', opts: [['', 'not set'], ['actual', 'actual (being drilled)'], ['planned', 'planned']], need: true }] },
    { key: 'casing', title: 'Casing', group: 'Basic', ask: 'Add a casing when it is landed', fields: [
        recF('casing', 'cs_od', 'Casing OD', 'in', 'e.g. 13.375', { p: 'od_in', need: true }),
        recF('casing', 'cs_id', 'Casing ID', 'in', 'e.g. 12.415', { p: 'id_in', need: true }),
        recF('casing', 'cs_shoe', 'Shoe depth (MD)', 'm', '', { p: '_md', need: true })] },
    { key: 'npt', title: 'NPT & transfers', group: 'Basic', ask: 'Add lost time (NPT) or a tank transfer', fields: [
        { id: 'npt_reason', t: 'rec', rec: 'event', p: 'reason', label: 'NPT reason', kind: 'select', opts: [['', '— no NPT to add —'], ...NPT_REASONS.map(r => [r, r])], need: true },
        recF('event', 'npt_hours', 'NPT duration', 'hours', 'ended just now', { p: 'duration_s', need: true }),
        { id: 'npt_text', t: 'rec', rec: 'event', p: 'text', label: 'NPT note', kind: 'text', hint: 'what happened' },
        recF('event_tr', 'tr_hours', 'Tank transfer / mud build duration', 'hours', 'ended just now (keeps it out of gain/loss checks)', { p: 'duration_s', need: true }),
        { id: 'tr_text', t: 'rec', rec: 'event_tr', p: 'text', label: 'Transfer note', kind: 'text', hint: 'e.g. tank 3 to tank 1, 12 m³' }] },
    { key: 'details', title: 'Plan details', group: 'Extras', ask: 'Planned parameters, formations and days', custom: 'details' },
    { key: 'targets', title: 'Targets', group: 'Extras', ask: 'Approved performance targets', custom: 'targets' },
    { key: 'warn', title: 'Warning levels', group: 'Extras', ask: 'Approved warning levels', fields: [
        cfgF('spp_change_max_pct', 'Pump pressure change (pack-off)', '%', 'at steady flow, 30 min'), cfgF('torque_change_max_pct', 'Torque change while rotating', '%', '30 min'),
        cfgF('flow_balance_tol_pct', 'Flow in vs out tolerance', '%', ''), cfgF('volume_change_m3', 'Pit volume change warning', 'm³', ''),
        cfgF('trip_dev_watch_m3', 'Trip sheet difference — watch', 'm³', ''), cfgF('trip_dev_alert_m3', 'Trip sheet difference — alert', 'm³', ''),
        cfgF('doc_min_mmrev', 'Depth of cut — minimum', 'mm/rev', 'per bit'), cfgF('doc_max_mmrev', 'Depth of cut — maximum', 'mm/rev', 'per bit'),
        cfgF('ssi_watch', 'Stick-slip — watch', '', 'index'), cfgF('ssi_alert', 'Stick-slip — alert', '', 'index'),
        cfgF('tqosc_watch', 'Torque swings — watch', '%', ''), cfgF('tqosc_alert', 'Torque swings — alert', '%', ''),
        cfgF('surge_watch', 'Pressure surges — watch', '', 'index'), cfgF('surge_alert', 'Pressure surges — alert', '', 'index'),
        cfgF('flowinst_watch', 'Flow unsteady — watch', '%', ''), cfgF('flowinst_alert', 'Flow unsteady — alert', '%', '')] },
    { key: 'press', title: 'PP/FG & LOT', group: 'Extras', ask: 'Pressure profile and shoe test', custom: 'press' },
    { key: 'calib', title: 'Calibration', group: 'Extras', ask: 'Flow paddle, cuttings size and sensor calibrations', custom: 'calib' },
    { key: 'risk', title: 'Risk matrix', group: 'Extras', ask: 'Approved risk matrix', custom: 'risk' },
    { key: 'offset', title: 'Offset wells', group: 'Extras', ask: 'Import offset wells (CSV)', custom: 'offset' },
];
const TANKS = [['tank1', 'Tank 1'], ['tank2', 'Tank 2'], ['tank3', 'Tank 3'], ['trip_tank', 'Trip tank']];
const DATUMS = ['', 'RT', 'KB', 'DF', 'GL', 'MSL'];
const NEW_EACH_TIME = ['survey', 'casing', 'event', 'event_tr'];
const RANGES = [['wob', 'WOB', 't'], ['rpm', 'RPM', 'rpm'], ['discharge', 'Flow', 'gpm'], ['spp', 'SPP', 'psi']];
const BENCH = [['connection_s', 'Connection time', 'min', 60], ['trip_in_mph', 'Trip in speed', 'm/hr', 1], ['trip_out_mph', 'Trip out speed', 'm/hr', 1]];
const CAL_TAGS = ['WOB / hook load', 'Hole depth', 'Block position', 'Standpipe pressure', 'Flow in', 'Return flow paddle', 'Pump strokes', 'Tank levels', 'Trip tank', 'Torque', 'RPM'];
const STG = [['av_min_mps', 'Min annular velocity (m/s)'], ['cuttings_max_pct', 'Max cuttings (%)'], ['overbalance_min_sg', 'Min overbalance (sg)'], ['frac_margin_min_sg', 'Min frac margin (sg)']];
const RISKS = [['loss', 'Mud losses'], ['influx', 'Kick / influx'], ['packoff', 'Pack-off'], ['stuck', 'Stuck pipe']];
const str = v => (v === null || v === undefined ? '' : String(v));
const latest = items => (items || []).filter(r => !r.voided).sort((a, b) => (b.event_time || 0) - (a.event_time || 0))[0];
const pkey = f => f.p || f.id;
const latestRec = (kind, items) => latest(kind === 'equipment' ? (items || []).filter(r => !r.payload?.dull_grade) : items); // a dull-grade record only closes a run
const nn = (x, label) => { if (x === '' || x === null || x === undefined) return null; const n = Number(x); if (!Number.isFinite(n)) throw new Error(`${label} must be a number.`); return n; };

function Grid({ cols, rows, setRows, dis, add, ph }: { cols?: any; rows?: any; setRows?: any; dis?: any; add?: any; ph?: any }) {
    return <div className="qs-sect">
        <table><thead><tr>{cols.map(c => <th key={c[0]}>{c[1]}</th>)}{add && <th />}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}>{cols.map(([k, , ty, ro]) => <td key={k}>{ro ? <span className="qs-cell">{r[k] || '—'}</span>
                : <input type={ty || 'number'} step="any" disabled={dis} value={r[k] ?? ''} placeholder={ph?.(k, i) || ''} onChange={e => setRows(rows.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />}</td>)}
                {add && <td>{!dis && <button type="button" className="qs-x" title="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>}</td>}</tr>)}</tbody></table>
        {add && !dis && <button type="button" className="qs-link" onClick={() => setRows([...rows, add(rows)])}>+ add row</button>}
    </div>;
}
const Line = ({ label, hint, children, changed }: { label?: any; hint?: any; children?: ReactNode; changed?: any }) => <div className={`qs-line${changed ? ' is-changed' : ''}`}><label><b>{label}</b>{hint && <small>{hint}</small>}</label>{children}</div>;

export default function QuickSetup({ go }: { go?: any }) {
    const { sel, role, mode } = useEffective();
    const isAdmin = role === 'admin';
    const canRec = ['admin', 'operator'].includes(role);
    const wq = { well: sel.well || undefined };
    const rq = sel.rig ? { rig: sel.rig } : {};
    const prof = useApiGet('/analytics/rig-profile', rq, [sel.rig]);
    const cfg = useApiGet('/analytics/config', rq, [sel.rig]);
    const prg = useApiGet('/analytics/programme', wq, [sel.well]);
    const offs = useApiGet('/analytics/offsets', wq, [sel.well]);
    const R = k => useApiGet('/analytics/records', { ...wq, kind: k }, [sel.well]); // eslint-disable-line react-hooks/rules-of-hooks
    const recs = { equipment: R('equipment'), mud_check: R('mud_check'), rig_equipment: R('rig_equipment'), survey: R('survey'), casing: R('casing'),
        benchmark: R('benchmark'), ppfg: R('ppfg'), fit: R('fit'), calibration: R('calibration'), wellbore: R('wellbore') };
    const [step, setStep] = useState(0);
    const [v, setV] = useState(null);
    const [base, setBase] = useState(null);
    const [c, setC] = useState(null);      // custom-step state
    const [cBase, setCBase] = useState(null);
    const [reviewed, setReviewed] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [saved, setSaved] = useState([]);
    const ready = prof.data && cfg.data && prg.data && offs.data && Object.values(recs).every(q => q.data);

    useEffect(() => {
        if (!ready || v) return;
        const p = prof.data.profile || {}; const e = cfg.data.effective || {};
        const uv = (e.unit_verification || {}).wob || {};
        const refName = String(cfg.data.rig || '').replace(/^rig:/, '');
        const out = { rig_name: p.name || refName, rig_id: p.rig_id || p.name || refName, timezone: p.timezone || '', shift1: p.shifts?.[0]?.start || '', shift2: p.shifts?.[1]?.start || '',
            uv_by: uv.by || '', uv_ref: uv.reference || '', uv_date: uv.date || '', dull: '' };
        const lastRig = latest(recs.rig_equipment.data.items)?.payload || {};
        STEPS.forEach(s => (s.fields || []).forEach(f => {
            if (f.t === 'cfg') out[f.id] = f.kind === 'tanks' ? (e[f.id] || []) : f.kind === 'codes' ? (e[f.id] || []).join(', ') : str(e[f.id]);
            else if (f.t === 'rec' && f.line) out[f.id] = str((lastRig.surface_lines || []).find(l => l.name === f.line)?.[f.part]);
            else if (f.t === 'rec') out[f.id] = NEW_EACH_TIME.includes(f.rec) ? '' : str(latestRec(f.rec, recs[f.rec].data.items)?.payload?.[pkey(f)]);
        }));
        setV(out); setBase({ ...out, rig_name: p.name || '', rig_id: p.rig_id || '' });
        const src = prg.data.active || (prg.data.revisions || []).filter(r => r.status === 'draft').sort((a, b) => b.revision - a.revision)[0];
        const pl = src?.payload || prg.data.template || {};
        const rows = (pl.sections || []).map(x => {
            const r: any = { name: x.name || '', md_from: str(x.md_from), md_to: str(x.md_to), hole_size_in: str(x.hole_size_in), casing_size_in: str(x.casing_size_in), casing_id_in: str(x.casing_id_in), casing_shoe_md: str(x.casing_shoe_md) };
            RANGES.forEach(([k, , u]) => { r[`${k}_min`] = str(x[k]?.min); r[`${k}_max`] = str(x[k]?.max); r[`${k}_unit`] = x[k]?.unit || u; });
            const mw = x.mud?.mud_weight || {};
            r.mw_min = str(mw.min); r.mw_max = str(mw.max); r.mw_unit = mw.unit || 'sp.gr';
            return r;
        });
        const g = x => (x && typeof x === 'object' ? x : {});
        const ppl = latest(recs.ppfg.data.items)?.payload || {};
        const fp = e.flow_out_cal || [];
        const rm = e.risk_matrix || {};
        const approved = (recs.benchmark.data.items || []).filter(r => !r.voided && r.payload?.approval === 'approved').sort((a, b) => b.event_time - a.event_time);
        const bench = Object.fromEntries(BENCH.map(([m, , , f]: any) => { const b = approved.find(r => r.payload.metric === m); return [m, b ? str(+(b.payload.value / f).toFixed(2)) : '']; }));
        const lb = approved[0]?.payload || {};
        const cs = {
            wname: pl.identity?.well_name || '', wtz: pl.identity?.timezone || '',
            dev: (pl.deviation_plan || []).map(d => ({ md: str(d.md), inc: str(d.inc), azi: str(d.azi), tvd: str(d.tvd) })),
            trate: str(e.trip_rate_target_mph),
            gto: pl.identity?.gto_revision || '', datum: pl.depth_reference?.datum || '', elev: str(pl.depth_reference?.datum_elevation_m),
            rows: rows.length ? rows : [{ name: '', md_from: '0', ...Object.fromEntries(RANGES.map(([k, , u]) => [`${k}_unit`, u])) }],
            forms: (pl.formations || []).map(f => ({ name: f.name || '', top_md: str(f.top_md), base_md: str(f.base_md), pp: str(g(f.pore_pressure).value), fg: str(g(f.frac_gradient).value), unit: g(f.pore_pressure).unit || g(f.frac_gradient).unit || 'sg' })),
            day0: pl.milestones?.day_zero_date || '', miles: (pl.milestones?.items || []).map(m => ({ label: m.label || '', day: str(m.day), md: str(m.md) })),
            bench, b_by: lb.approved_by || '', b_src: lb.source || '',
            pp_rows: (ppl.points || []).map(x => ({ md: str(x.md), pp: str(x.pp_sg), fg: str(x.fg_sg) })), pp_src: ppl.source || '', pp_by: ppl.approved_by || '',
            fit_type: 'FIT', fit_emw: '', fit_md: '',
            cal_pairs: fp.map(([a, b]) => ({ pct: str(a), gpm: str(b) })), cal_ref: e.flow_out_cal_ref || '',
            sc_tag: '', sc_result: 'Pass', sc_days: '', sc_cert: '',
            bands: (rm.likelihood_bands || []).map(str).concat(['', '', '']).slice(0, 3), cons: { ...(rm.consequence || {}) }, rm_ref: rm.reference || '',
            off_name: '', off_csv: '', off_msg: '',
            stg: Object.entries(e.section_targets || {}).map(([size, t]) => ({ size, ...Object.fromEntries(STG.map(([k]) => [k, str(t[k])])) })),
            psd: [{}, {}, {}],
        };
        if (!cs.forms.length) cs.forms = [{ name: '', unit: 'sg' }];
        if (!cs.miles.length) cs.miles = [{ label: '', day: '', md: '' }];
        if (!cs.pp_rows.length) cs.pp_rows = [{}, {}];
        if (!cs.cal_pairs.length) cs.cal_pairs = [{ pct: '0', gpm: '0' }, {}];
        if (!cs.dev.length) cs.dev = [{}];
        if (!cs.stg.length) cs.stg = [{ size: '' }];
        const cb = JSON.parse(JSON.stringify(cs));
        if (!cs.wtz) cs.wtz = p.timezone || ''; // the well is at the rig: offer the rig time zone (shown as changed, confirmed with the GTO check)
        setC(cs); setCBase(cb);
    }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!v || !c) return <Empty>{prof.error || cfg.error || prg.error || 'Loading…'}</Empty>;
    const done = step >= STEPS.length;
    const s = STEPS[Math.min(step, STEPS.length - 1)];
    const changed = f => JSON.stringify(v[f.id]) !== JSON.stringify(base[f.id]);
    const cChanged = (...keys) => keys.some(k => JSON.stringify(c[k]) !== JSON.stringify(cBase[k]));
    const locked = f => (f.t === 'rig' ? !isAdmin || mode === 'demo' : f.t === 'cfg' || f.t === 'verif' ? !isAdmin : !canRec);
    const planLocked = !isAdmin || mode === 'demo' || !String(sel.well || '').startsWith('well:');
    const setc = patch => setC(x => ({ ...x, ...patch }));
    const savedCfg = (cfg.data.revisions || []).find(r => r.status === 'active')?.payload || cfg.data.active_revision?.payload || {};
    const putCfg = async patch => { await apiPut('/analytics/config', { ...savedCfg, ...patch }, rq); cfg.reload(); };
    const isDefault = f => f.t === 'cfg' && !(f.id in savedCfg) && JSON.stringify(v[f.id]) === JSON.stringify(base[f.id]) && v[f.id] !== '' && !(Array.isArray(v[f.id]) && !v[f.id].length);
    const addRec = async (kind, payload, md = null, t = Date.now() / 1000) => { await apiPost('/analytics/records', { kind, well: sel.well, event_time: t, md, payload }); recs[kind]?.reload(); };
    const PLAN_KEYS = ['wname', 'wtz', 'gto', 'datum', 'elev', 'rows', 'forms', 'day0', 'miles', 'dev'];

    // ---------------------------------------------------------------- save: well programme (steps "Well plan" + "Plan details")
    const savePlan = async () => {
        if (!reviewed) throw new Error('Tick the box to confirm the values match the approved GTO.');
        if (!c.wname.trim()) throw new Error('Enter the well name (step 2).');
        if (!c.wtz.trim()) throw new Error('Enter the well time zone (step 2).');
        if (!c.gto.trim()) throw new Error('Enter the GTO number / revision (step 2).');
        if (!c.rows.some(r => r.md_from !== '' && r.md_to !== '' && Number(r.md_from) < Number(r.md_to))) throw new Error('Enter at least one hole section with From MD below To MD (step 2).');
        const src = prg.data.active || (prg.data.revisions || []).filter(r => r.status === 'draft').sort((a, b) => b.revision - a.revision)[0];
        const p = JSON.parse(JSON.stringify(src?.payload || prg.data.template));
        p.identity = { ...(p.identity || {}), well_name: c.wname.trim(), timezone: c.wtz.trim(), gto_revision: c.gto.trim() };
        p.depth_reference = { ...(p.depth_reference || {}), datum: c.datum, datum_elevation_m: nn(c.elev, 'Datum elevation') };
        const old = p.sections || [];
        p.sections = c.rows.filter(r => r.name || r.md_to !== '').map((r, i) => {
            const keep = old.find(o => (o.name || '') === r.name) || old[i] || {};
            const sct = { ...keep, depth_basis: keep.depth_basis || 'MD', name: r.name || `Section ${i + 1}`,
                md_from: nn(r.md_from, 'From MD'), md_to: nn(r.md_to, 'To MD'), hole_size_in: nn(r.hole_size_in, 'Hole size'),
                bit_size_in: keep.bit_size_in ?? nn(r.hole_size_in, 'Hole size'), casing_size_in: nn(r.casing_size_in, 'Casing OD'),
                casing_id_in: nn(r.casing_id_in, 'Casing ID'), casing_shoe_md: nn(r.casing_shoe_md, 'Shoe MD'), mud: keep.mud || { system: '' }, flags: keep.flags || [] };
            RANGES.forEach(([k, l]) => {
                const lo = nn(r[`${k}_min`], `${l} min`), hi = nn(r[`${k}_max`], `${l} max`);
                if (lo !== null && hi !== null && lo > hi) throw new Error(`${sct.name}: ${l} min is above max.`);
                sct[k] = { ...(keep[k] || { text: '', source: '', flag: null }), min: lo, max: hi, unit: lo === null && hi === null ? (keep[k]?.unit || null) : r[`${k}_unit`] };
            });
            const mlo = nn(r.mw_min, 'Mud weight min'), mhi = nn(r.mw_max, 'Mud weight max');
            if (mlo !== null && mhi !== null && mlo > mhi) throw new Error(`${sct.name}: mud weight min is above max.`);
            const omw = keep.mud?.mud_weight || { text: '', source: '', flag: null };
            sct.mud = { ...(keep.mud || { system: '' }), mud_weight: { ...omw, min: mlo, max: mhi, unit: mlo === null && mhi === null ? (omw.unit || null) : (r.mw_unit || 'sp.gr') } };
            return sct;
        });
        const oldF = p.formations || [];
        p.formations = c.forms.filter(f => f.name || (f.top_md !== undefined && f.top_md !== '')).map((f, i) => {
            const pp = nn(f.pp, 'Pore pressure'), fg = nn(f.fg, 'Fracture gradient');
            if (pp !== null && fg !== null && pp >= fg) throw new Error(`${f.name || 'Formation'}: pore pressure must be below fracture gradient.`);
            return { ...(oldF[i] || {}), name: f.name || `Formation ${i + 1}`, top_md: nn(f.top_md, 'Top MD'), base_md: nn(f.base_md, 'Base MD'),
                pore_pressure: pp === null ? null : { value: pp, unit: f.unit || 'sg' }, frac_gradient: fg === null ? null : { value: fg, unit: f.unit || 'sg' } };
        });
        const oldD = p.deviation_plan || [];
        p.deviation_plan = c.dev.filter(d => d.md !== undefined && d.md !== '').map((d, i) => {
            const o = { ...(oldD[i] || { label: '' }), md: nn(d.md, 'Plan MD'), inc: nn(d.inc, 'Plan inclination'), azi: nn(d.azi, 'Plan azimuth'), tvd: nn(d.tvd, 'Plan TVD') };
            if (o.inc !== null && !(o.inc >= 0 && o.inc <= 180)) throw new Error('Planned inclination must be 0 to 180°.');
            if (o.azi !== null && !(o.azi >= 0 && o.azi < 360)) throw new Error('Planned azimuth must be 0 to <360°.');
            return o;
        });
        p.milestones = { ...(p.milestones || {}), depth_basis: p.milestones?.depth_basis || 'MD', day_zero_date: c.day0,
            items: c.miles.filter(m => m.label || (m.day !== undefined && m.day !== '')).map(m => ({ label: m.label, day: nn(m.day, 'Milestone day'), md: nn(m.md, 'Milestone MD') })) };
        const draft = await apiPost('/analytics/programme/draft', { well: sel.well, copy_from: null, payload: p, source: 'simple setup' });
        const errs = (draft.issues || []).filter(i => i.level === 'error');
        if (errs.length) throw new Error(`Saved as a draft but not activated: ${errs.map(i => i.message || i.text).join(' ')}`);
        await apiPost(`/analytics/programme/${draft.id}/activate`, { reviewed: true, effective_from: null });
        prg.reload(); setReviewed(false);
        setCBase(b => ({ ...b, ...Object.fromEntries(PLAN_KEYS.map(k => [k, JSON.parse(JSON.stringify(c[k]))])) }));
    };

    // ---------------------------------------------------------------- save: custom steps (returns true when something was saved)
    const saveCustom = async () => {
        const k = s.custom;
        if (k === 'plan') { if (planLocked || !cChanged(...PLAN_KEYS)) return false; await savePlan(); return true; }
        if (k === 'details') {
            let did = false;
            if (!planLocked && cChanged(...PLAN_KEYS)) { await savePlan(); did = true; }
            if (isAdmin && cChanged('stg')) {
                const st = {};
                for (const r of c.stg) {
                    const size = nn(r.size, 'Hole size'); if (size === null) continue;
                    if (!(size > 0)) throw new Error('Hole size must be greater than 0.');
                    st[String(size)] = Object.fromEntries(STG.filter(([kk]) => r[kk] !== undefined && r[kk] !== '').map(([kk, l]) => { const n = nn(r[kk], l); if (!(n > 0)) throw new Error(`${l} must be greater than 0.`); return [kk, n]; }));
                }
                await putCfg({ section_targets: st }); setCBase(b => ({ ...b, stg: JSON.parse(JSON.stringify(c.stg)) })); did = true;
            }
            return did;
        }
        if (k === 'targets') {
            const filled = BENCH.filter(([m]) => c.bench[m] !== '' && c.bench[m] !== cBase.bench[m]);
            const cfgPatch: any = {};
            if (isAdmin && c.trate !== cBase.trate) { const n = nn(c.trate, 'Trip rate target'); if (n !== null && n <= 0) throw new Error('Trip rate target must be greater than 0.'); cfgPatch.trip_rate_target_mph = n; }
            if (isAdmin && filled.some(([m]) => m === 'connection_s')) cfgPatch.connection_target_min = nn(c.bench.connection_s, 'Connection time');
            if (!filled.length) { if (!Object.keys(cfgPatch).length) return false; await putCfg(cfgPatch); setCBase(b => ({ ...b, trate: c.trate })); return true; }
            if (!canRec) return false;
            if (!c.b_by.trim() || !c.b_src.trim()) throw new Error('Enter who approved the targets and the approval reference.');
            for (const [m, l, , f] of (filled) as any[]) {
                const n = nn(c.bench[m], l); if (!(n > 0)) throw new Error(`${l} must be greater than 0.`);
                await addRec('benchmark', { metric: m, value: n * f, hole: 'any', approval: 'approved', approved_by: c.b_by.trim(), source: c.b_src.trim() });
            }
            if (Object.keys(cfgPatch).length) await putCfg(cfgPatch);
            setCBase(b => ({ ...b, bench: { ...c.bench }, b_by: c.b_by, b_src: c.b_src, trate: c.trate })); return true;
        }
        if (k === 'press') {
            let did = false;
            if (cChanged('pp_rows', 'pp_src', 'pp_by') && c.pp_rows.some(r => r.md !== undefined && r.md !== '')) {
                if (!canRec) throw new Error('Operators and administrators can add records.');
                const pts = c.pp_rows.filter(r => r.md !== undefined && r.md !== '').map((r, i) => {
                    const o = { md: nn(r.md, `Row ${i + 1} MD`), pp_sg: nn(r.pp, `Row ${i + 1} pore pressure`), fg_sg: nn(r.fg, `Row ${i + 1} fracture gradient`) };
                    if (o.pp_sg === null || o.fg_sg === null) throw new Error(`Row ${i + 1}: enter pore pressure and fracture gradient.`);
                    if (o.pp_sg >= o.fg_sg) throw new Error(`Row ${i + 1}: pore pressure must be below fracture gradient.`);
                    return o;
                });
                if (pts.length < 2) throw new Error('The pressure profile needs at least 2 depths.');
                if (!c.pp_src.trim() || !c.pp_by.trim()) throw new Error('Enter the source document and who approved the profile.');
                await addRec('ppfg', { points: pts, source: c.pp_src.trim(), approved_by: c.pp_by.trim() });
                setCBase(b => ({ ...b, pp_rows: c.pp_rows, pp_src: c.pp_src, pp_by: c.pp_by })); did = true;
            }
            if (c.fit_emw !== '' || c.fit_md !== '') {
                const emw = nn(c.fit_emw, 'EMW'), md = nn(c.fit_md, 'Shoe depth');
                if (!(emw > 0) || md === null) throw new Error('For the shoe test enter both the result (EMW) and the shoe depth.');
                await addRec('fit', { test_type: c.fit_type, emw_sg: emw }, md);
                setc({ fit_emw: '', fit_md: '' }); did = true;
            }
            return did;
        }
        if (k === 'calib') {
            let did = false;
            if (cChanged('cal_pairs', 'cal_ref') && isAdmin) {
                const pairs = c.cal_pairs.filter(r => r.pct !== undefined && r.pct !== '' && r.gpm !== undefined && r.gpm !== '').map(r => [nn(r.pct, 'Paddle %'), nn(r.gpm, 'Flow gpm')]);
                if (pairs.length === 1) throw new Error('Paddle calibration needs at least 2 points.');
                if (pairs.some((p, i) => i && !(p[0] > pairs[i - 1][0]))) throw new Error('Paddle % must increase from row to row.');
                if (pairs.length && !c.cal_ref.trim()) throw new Error('Enter the calibration reference (certificate, date, by).');
                if (pairs.length >= 2 || (cBase.cal_pairs || []).some(r => r.gpm)) {
                    await putCfg({ flow_out_cal: pairs.length ? pairs : null, flow_out_cal_ref: c.cal_ref.trim() || null });
                    setCBase(b => ({ ...b, cal_pairs: c.cal_pairs, cal_ref: c.cal_ref })); did = true;
                }
            }
            const bins = c.psd.filter(r => r.size !== undefined && r.size !== '');
            if (bins.length) {
                if (!canRec) throw new Error('Operators and administrators can add records.');
                if (bins.length < 3) throw new Error('Cuttings size measurement needs at least 3 size rows.');
                const b = bins.map((r, i) => { const o = { size_um: nn(r.size, `Row ${i + 1} size`), pct: nn(r.pct, `Row ${i + 1} %`) }; if (!(o.size_um > 0) || o.pct === null || o.pct < 0) throw new Error(`Cuttings row ${i + 1}: enter size and %.`); return o; });
                await addRec('psd', { bins: b, sample_point: c.psd_point || null, method: c.psd_method || null });
                setc({ psd: [{}, {}, {}] }); did = true;
            }
            if (c.sc_tag) {
                if (!canRec) throw new Error('Operators and administrators can add records.');
                await addRec('calibration', { tag: c.sc_tag, result: c.sc_result, interval_days: nn(c.sc_days, 'Interval'), certificate: c.sc_cert || null });
                setc({ sc_tag: '', sc_days: '', sc_cert: '' }); did = true;
            }
            return did;
        }
        if (k === 'risk') {
            if (!isAdmin || !cChanged('bands', 'cons', 'rm_ref')) return false;
            const b = c.bands.filter(x => x !== '').map(x => nn(x, 'Score limit'));
            if (!b.length) { await putCfg({ risk_matrix: null }); return true; }
            if (b.length !== 3 || !(b[0] < b[1] && b[1] < b[2])) throw new Error('Enter three increasing score limits, e.g. 25, 50, 75.');
            const cons = Object.fromEntries(Object.entries(c.cons).filter(([, x]) => x));
            if (!Object.keys(cons).length) throw new Error('Choose the consequence for at least one risk.');
            await putCfg({ risk_matrix: { likelihood_bands: b, consequence: cons, reference: c.rm_ref.trim() || null } });
            setCBase(x => ({ ...x, bands: c.bands, cons: c.cons, rm_ref: c.rm_ref })); return true;
        }
        if (k === 'offset') {
            if (!c.off_csv) return false;
            if (!canRec || mode === 'demo') throw new Error('Offset wells are imported by operators / administrators in real mode.');
            if (!c.off_name.trim()) throw new Error('Enter the offset well name.');
            const r = await apiPost('/analytics/offsets/import', { well: sel.well, name: c.off_name.trim(), csv: c.off_csv });
            setc({ off_name: '', off_csv: '', off_msg: `Imported ${r.rows} rows (${r.rejected} rejected).` }); offs.reload(); return true;
        }
        return false;
    };

    // ---------------------------------------------------------------- save: field steps
    const saveFields = async () => {
        const ch = s.fields.filter(f => (changed(f) || isDefault(f)) && !locked(f));
        if (!ch.length) return false;
        if (ch.some(f => f.t === 'rig')) {
            const p = prof.data.profile || {};
            if (!v.rig_name.trim()) throw new Error('Enter the rig name.');
            await apiPut('/analytics/rig-profile', { ...p, name: v.rig_name.trim(), rig_id: (v.rig_id || v.rig_name).trim(), timezone: v.timezone.trim(),
                shifts: [v.shift1 && { name: 'Shift 1', start: v.shift1 }, v.shift2 && { name: 'Shift 2', start: v.shift2 }].filter(Boolean) });
            prof.reload();
        }
        const patch: any = {};
        ch.filter(f => f.t === 'cfg').forEach(f => {
            if (f.kind === 'tanks') patch[f.id] = v[f.id];
            else if (f.kind === 'select') patch[f.id] = v[f.id] || null;
            else if (f.kind === 'codes') { const cc = String(v[f.id]).split(',').map(x => x.trim()).filter(Boolean).map(Number); if (cc.some(x => !Number.isFinite(x))) throw new Error('Slips code must be a number.'); patch[f.id] = cc.length ? cc : null; }
            else { const n = nn(v[f.id], f.label); if (n !== null && (n < 0 || (n === 0 && !f.zeroOk))) throw new Error(`${f.label} must be greater than 0.`); patch[f.id] = n; }
        });
        if (ch.some(f => f.t === 'verif')) {
            if (!v.uv_by.trim() || !v.uv_ref.trim()) throw new Error('For the sensor unit check enter who checked it and the reference.');
            const rec = { by: v.uv_by.trim(), reference: v.uv_ref.trim(), date: v.uv_date || null };
            patch.unit_verification = { ...(cfg.data.effective.unit_verification || {}), ...Object.fromEntries(VERIFY.map(k => [k, rec])) };
        }
        if (Object.keys(patch).length) await putCfg(patch);
        if (ch.some(f => f.t === 'pull') && v.dull.trim()) {
            // dull grade at pull-out ends the bit run that was in the hole (the values saved before this step)
            const l = latest(recs.equipment.data.items)?.payload || {};
            if (!l.bit_size_in && base.bit_size_in === '') throw new Error('There is no bit run to close yet.');
            await addRec('equipment', { bit_run: nn(base.bit_run, 'Bit run no.') ?? l.bit_run ?? null, bit_size_in: nn(base.bit_size_in, 'Bit size') ?? l.bit_size_in ?? null, serial: l.serial || null, dull_grade: v.dull.trim() });
        }
        for (const kind of [...new Set(ch.filter(f => f.t === 'rec').map(f => f.rec))]) {
            const fs = s.fields.filter(f => f.rec === kind);
            if (!fs.some(f => v[f.id] !== '')) continue;
            const miss = fs.filter(f => f.need && v[f.id] === '');
            if (miss.length) throw new Error(`Please also enter: ${miss.map(f => f.label.toLowerCase()).join(', ')}.`);
            const payload: any = {}; let md = null; const lines = {};
            for (const f of fs) {
                if (v[f.id] === '') continue;
                if (f.kind === 'select' || f.kind === 'text') { payload[pkey(f)] = v[f.id]; continue; }
                const n = nn(v[f.id], f.label);
                if (pkey(f) === '_md') { if (n < 0) throw new Error(`${f.label} cannot be negative.`); md = n; continue; }
                if (n < 0 || (n === 0 && !f.zeroOk)) throw new Error(`${f.label} must be greater than 0.`);
                if (f.line) { lines[f.line] = { ...(lines[f.line] || { name: f.line }), [f.part]: n }; continue; }
                payload[pkey(f)] = n;
            }
            let t = Date.now() / 1000;
            if (kind === 'event') { payload.category = 'NPT'; payload.text = payload.text || payload.reason; payload.duration_s = Math.round(payload.duration_s * 3600); t -= payload.duration_s; }
            if (kind === 'event_tr') { payload.category = 'Tank transfer'; payload.text = payload.text || 'Tank transfer / mud build'; payload.duration_s = Math.round(payload.duration_s * 3600); t -= payload.duration_s; }
            if (kind === 'casing') Object.assign(payload, { status: 'installed', string_type: 'casing', name: `${payload.od_in}" casing` });
            if (kind === 'mud_check') { const fz = ['fann_600', 'fann_300', 'fann_100', 'fann_6', 'fann_3'].map(x => payload[x]).filter(x => x !== undefined); if (fz.some((x, i) => i && !(x < fz[i - 1]))) throw new Error('Fann readings must go down: 600 > 300 > 100 > 6 > 3.'); }
            const prev = ['equipment', 'rig_equipment'].includes(kind) ? { ...(latestRec(kind, recs[kind].data.items)?.payload || {}) } : {};
            delete prev.dull_grade;
            if (kind === 'equipment' && changed(fs[0])) ['bit_run', 'bit_type', 'manufacturer', 'serial', 'iadc_code'].forEach(x => delete prev[x]);
            if (kind === 'rig_equipment') {
                const ls = Object.values(lines);
                if (ls.some((l: any) => !(l.length_m > 0) || !(l.id_in > 0))) throw new Error('For each surface line enter both length and inside diameter.');
                const others = (prev.surface_lines || []).filter(l => !LINES.some(([n]) => n === l.name));
                payload.surface_lines = [...others, ...ls];
                if (!payload.surface_lines.length) { delete payload.surface_lines; delete prev.surface_lines; }
            }
            await addRec(kind === 'event_tr' ? 'event' : kind, { ...prev, ...payload }, md, t);
        }

        const fresh = Object.fromEntries(s.fields.map(f => [f.id, (f.t === 'rec' && NEW_EACH_TIME.includes(f.rec)) || f.t === 'pull' ? '' : v[f.id]]));
        setV(x => ({ ...x, ...fresh })); setBase(b => ({ ...b, ...fresh }));
        return true;
    };

    const next = async () => {
        setErr(''); setBusy(true);
        try { const did = s.custom ? await saveCustom() : await saveFields(); if (did) setSaved(x => [...new Set([...x, s.title])]); setStep(step + 1); }
        catch (e) { setErr(e.response ? apiErr(e) : e.message); }
        finally { setBusy(false); }
    };

    const input = f => {
        const dis = locked(f);
        const set = x => setV({ ...v, [f.id]: x });
        if (f.kind === 'tz') return <div className="qs-tz"><input disabled={dis} value={v[f.id]} placeholder="not set" onChange={e => set(e.target.value)} />
            {!dis && v[f.id] !== 'Asia/Kolkata' && <button type="button" onClick={() => set('Asia/Kolkata')}>Use Asia/Kolkata</button>}</div>;
        if (f.kind === 'time' || f.kind === 'date') return <input type={f.kind} disabled={dis} value={v[f.id]} onChange={e => set(e.target.value)} />;
        if (f.kind === 'select') return <select disabled={dis} value={v[f.id]} onChange={e => set(e.target.value)}>{f.opts.map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>;
        if (f.kind === 'tanks') return <div className="qs-tankpick">{TANKS.map(([k, l]) => <button type="button" key={k} disabled={dis} aria-pressed={v[f.id].includes(k)}
            onClick={() => set(v[f.id].includes(k) ? v[f.id].filter(x => x !== k) : [...v[f.id], k])}>{l}</button>)}</div>;
        if (f.kind === 'text' || f.kind === 'codes') return <input disabled={dis} value={v[f.id]} placeholder={f.kind === 'codes' ? 'e.g. 1' : 'optional'} onChange={e => set(e.target.value)} />;
        return <div className="qs-num"><input type="number" step="any" inputMode="decimal" disabled={dis} value={v[f.id]} placeholder="not set" onChange={e => set(e.target.value)} /><span>{f.unit}</span></div>;
    };
    const tx = (k, ph = '', dis = false) => <input disabled={dis} value={c[k]} placeholder={ph} onChange={e => setc({ [k]: e.target.value })} />;
    const nx = (k, unit, dis = false) => <div className="qs-num"><input type="number" step="any" disabled={dis} value={c[k]} placeholder="not set" onChange={e => setc({ [k]: e.target.value })} /><span>{unit}</span></div>;
    const reviewBox = !planLocked && cChanged(...PLAN_KEYS) && <label className="qs-confirm"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} /> I have checked these values against the approved GTO. Save them as the new active well plan.</label>;
    const lockNote = msg => <p className="qs-warn">{msg}</p>;

    const custom = () => {
        const k = s.custom;
        if (k === 'plan') return <>
            {planLocked && lockNote(mode === 'demo' ? 'Demo mode uses a fixed sample plan.' : !isAdmin ? 'Only an administrator can change the well plan.' : 'Select a real well first.')}
            <Line label="Well name" hint="as written in the GTO" changed={c.wname !== cBase.wname}>{tx('wname', 'e.g. GGJB', planLocked)}</Line>
            <Line label="Well time zone" hint="same as the rig: Asia/Kolkata in India" changed={c.wtz !== cBase.wtz}>{tx('wtz', 'Asia/Kolkata', planLocked)}</Line>
            <Line label="GTO number / revision" hint="as printed on the approved GTO">{tx('gto', 'e.g. GTO-123 rev 0', planLocked)}</Line>
            <Line label="Depth measured from" hint="RT = rotary table, KB = kelly bushing, GL = ground"><select disabled={planLocked} value={c.datum} onChange={e => setc({ datum: e.target.value })}>{DATUMS.map(d => <option key={d} value={d}>{d || 'not set'}</option>)}</select></Line>
            <Line label="Height of that point above ground" hint="optional">{nx('elev', 'm', planLocked)}</Line>
            <p className="qs-h4">Hole sections <small>one row per hole size, depths from the GTO</small></p>
            <Grid cols={[['name', 'Section', 'text'], ['md_from', 'From MD (m)'], ['md_to', 'To MD (m)'], ['hole_size_in', 'Hole size (in)'], ['casing_size_in', 'Casing OD (in)'], ['casing_id_in', 'Casing ID (in)'], ['casing_shoe_md', 'Shoe MD (m)']]}
                rows={c.rows} setRows={rows => setc({ rows })} dis={planLocked} ph={(kk, i) => (kk === 'name' ? `e.g. ${['17½" surface', '12¼" intermediate', '8½" production'][i] || 'section'}` : '')}
                add={rows => ({ name: '', md_from: rows.length ? rows[rows.length - 1].md_to : '0', ...Object.fromEntries(RANGES.map(([kk, , u]) => [`${kk}_unit`, u])) })} />
            {reviewBox}</>;
        if (k === 'details') return <>
            {planLocked && lockNote('Only an administrator can change the well plan (real mode).')}
            <p className="qs-h4">Planned drilling parameters per section <small>min – max from the GTO (sections come from step 2)</small></p>
            <Grid cols={[['name', 'Section', 'text', true], ...RANGES.flatMap(([kk, l]) => [[`${kk}_min`, `${l} min (${c.rows[0]?.[`${kk}_unit`] || ''})`], [`${kk}_max`, `${l} max`]]), ['mw_min', `Mud wt min (${c.rows[0]?.mw_unit || 'sp.gr'})`], ['mw_max', 'Mud wt max']]} rows={c.rows} setRows={rows => setc({ rows })} dis={planLocked} />
            <p className="qs-h4">Approved limits per hole size <small>optional: override the general limits of step 7 for one section (administrator)</small></p>
            <Grid cols={[['size', 'Hole size (in)'], ...STG]} rows={c.stg} setRows={stg => setc({ stg })} dis={!isAdmin} add={() => ({})} />
            <p className="qs-h4">Planned well path <small>stations from the GTO directional plan (vertical well: leave empty)</small></p>
            <Grid cols={[['md', 'MD (m)'], ['inc', 'Inclination (°)'], ['azi', 'Azimuth (°)'], ['tvd', 'TVD (m)']]} rows={c.dev} setRows={dev => setc({ dev })} dis={planLocked} add={() => ({})} />
            <p className="qs-h4">Formation tops <small>pore pressure and fracture gradient in sg</small></p>
            <Grid cols={[['name', 'Formation', 'text'], ['top_md', 'Top MD (m)'], ['base_md', 'Base MD (m)'], ['pp', 'Pore pressure'], ['fg', 'Fracture gradient']]} rows={c.forms} setRows={forms => setc({ forms })} dis={planLocked} add={() => ({ name: '', unit: 'sg' })} />
            <p className="qs-h4">Planned depth vs days</p>
            <Line label="Day zero (spud date)"><input type="date" disabled={planLocked} value={c.day0} onChange={e => setc({ day0: e.target.value })} /></Line>
            <Grid cols={[['label', 'Milestone', 'text'], ['day', 'Day'], ['md', 'Depth MD (m)']]} rows={c.miles} setRows={miles => setc({ miles })} dis={planLocked} add={() => ({ label: '', day: '', md: '' })} />
            {reviewBox}</>;
        if (k === 'targets') return <>
            {BENCH.map(([m, l, u]) => <Line key={m} label={l} hint="approved value" changed={c.bench[m] !== cBase.bench[m]}><div className="qs-num"><input type="number" step="any" disabled={!canRec} value={c.bench[m]} placeholder="not set" onChange={e => setc({ bench: { ...c.bench, [m]: e.target.value } })} /><span>{u}</span></div></Line>)}
            <Line label="Trip rate target incl. connections" hint="approved value (administrator)" changed={c.trate !== cBase.trate}>{nx('trate', 'm/hr', !isAdmin)}</Line>
            <Line label="Approved by">{tx('b_by', 'name / position', !canRec)}</Line>
            <Line label="Approval reference" hint="letter, circular or meeting no.">{tx('b_src', 'required', !canRec)}</Line></>;
        if (k === 'press') return <>
            <p className="qs-h4">Pore pressure / fracture gradient profile <small>approved profile, sg, one row per depth</small></p>
            <Grid cols={[['md', 'MD (m)'], ['pp', 'Pore pressure (sg)'], ['fg', 'Fracture gradient (sg)']]} rows={c.pp_rows} setRows={pp_rows => setc({ pp_rows })} dis={!canRec} add={() => ({})} />
            <Line label="Source document">{tx('pp_src', 'required', !canRec)}</Line>
            <Line label="Approved by">{tx('pp_by', 'required', !canRec)}</Line>
            <p className="qs-h4">Shoe test (LOT / FIT) <small>add after each test</small></p>
            <Line label="Test type"><select disabled={!canRec} value={c.fit_type} onChange={e => setc({ fit_type: e.target.value })}><option>FIT</option><option>LOT</option></select></Line>
            <Line label="Result (equivalent mud weight)">{nx('fit_emw', 'sg', !canRec)}</Line>
            <Line label="Casing shoe depth (MD)">{nx('fit_md', 'm', !canRec)}</Line>
            {(recs.fit.data.items || []).length > 0 && <p className="qs-sub">Last test: {(() => { const l = latest(recs.fit.data.items); return `${l.payload.test_type} ${l.payload.emw_sg} sg at ${l.md} m`; })()}</p>}</>;
        if (k === 'calib') return <>
            <p className="qs-h4">Return-flow paddle calibration <small>paddle % → actual flow (gpm), from the calibration sheet</small></p>
            {!isAdmin && lockNote('Administrator only.')}
            <Grid cols={[['pct', 'Paddle %'], ['gpm', 'Flow (gpm)']]} rows={c.cal_pairs} setRows={cal_pairs => setc({ cal_pairs })} dis={!isAdmin} add={() => ({})} />
            <Line label="Calibration reference" hint="certificate, date, by">{tx('cal_ref', 'required with points', !isAdmin)}</Line>
            <p className="qs-h4">Cuttings size measurement (PSD) <small>optional: sieve / laser result, used instead of the single cuttings size</small></p>
            <Grid cols={[['size', 'Size (µm)'], ['pct', '% by mass']]} rows={c.psd} setRows={psd => setc({ psd })} dis={!canRec} add={() => ({})} />
            <p className="qs-h4">Sensor calibration done on the rig <small>record only — nothing is sent to the sensor</small></p>
            <Line label="Sensor"><select disabled={!canRec} value={c.sc_tag} onChange={e => setc({ sc_tag: e.target.value })}><option value="">— none to add —</option>{CAL_TAGS.map(t => <option key={t}>{t}</option>)}</select></Line>
            <Line label="Result"><select disabled={!canRec} value={c.sc_result} onChange={e => setc({ sc_result: e.target.value })}>{['Pass', 'Adjusted', 'Fail'].map(o => <option key={o}>{o}</option>)}</select></Line>
            <Line label="Next calibration due in">{nx('sc_days', 'days', !canRec)}</Line>
            <Line label="Certificate / reference">{tx('sc_cert', 'optional', !canRec)}</Line></>;
        if (k === 'risk') return <>
            {!isAdmin && lockNote('Administrator only.')}
            <Line label="Score limits: Low | Moderate | High | Very high" hint="three increasing numbers from your approved method, e.g. 25, 50, 75">
                <div className="qs-three">{[0, 1, 2].map(i => <input key={i} type="number" step="any" disabled={!isAdmin} value={c.bands[i]} placeholder="—" onChange={e => setc({ bands: c.bands.map((x, j) => (j === i ? e.target.value : x)) })} />)}</div></Line>
            {RISKS.map(([kk, l]) => <Line key={kk} label={`Consequence — ${l}`}><select disabled={!isAdmin} value={c.cons[kk] || ''} onChange={e => setc({ cons: { ...c.cons, [kk]: e.target.value || undefined } })}>
                <option value="">not set</option>{['Low', 'Moderate', 'High', 'Critical'].map(o => <option key={o}>{o}</option>)}</select></Line>)}
            <Line label="Method reference" hint="document / approval">{tx('rm_ref', 'optional', !isAdmin)}</Line></>;
        if (k === 'offset') {
            const items = offs.data.items || [];
            const file = e => { const f = e.target.files?.[0]; if (!f) return; const r = new FileReader(); r.onload = () => setc({ off_csv: String(r.result || ''), off_name: c.off_name || f.name.replace(/\.csv$/i, '') }); r.readAsText(f); };
            const tmpl = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([(offs.data.columns || []).join(',') + '\n'], { type: 'text/csv' })); a.download = 'offset_well_template.csv'; a.click(); };
            return <>
                <p className="qs-sub">{items.length ? `Already imported: ${items.map(o => o.name).join(', ')}.` : 'No offset wells imported yet.'} {c.off_msg}</p>
                <Line label="Offset well name">{tx('off_name', 'e.g. GGJB-12', !canRec)}</Line>
                <Line label="CSV file" hint="one row per depth; use the template"><input type="file" accept=".csv,text/csv" disabled={!canRec} onChange={file} /></Line>
                {c.off_csv && <p className="qs-sub">File ready: {c.off_csv.split(/\n/).filter(Boolean).length - 1} data rows.</p>}
                <button type="button" className="qs-link" onClick={tmpl}>Download CSV template</button></>;
        }
        return null;
    };
    const lastNote = { survey: 'Last survey', casing: 'Last casing' };
    const lastKind = s.fields && s.fields[0].t === 'rec' && lastNote[s.fields[0].rec] ? s.fields[0].rec : null;
    const lastRec = lastKind && latest(recs[lastKind].data.items);

    return <div className="qs">
        <div className="qs-steps">{['Basic', 'Extras'].map(g => <div className="qs-steprow" key={g}><span className="qs-group">{g === 'Basic' ? 'Main' : 'Extras'}</span>
            {STEPS.map((x, i) => x.group === g && <button type="button" key={x.key} className={i === step ? 'is-on' : saved.includes(x.title) ? 'is-done' : ''} onClick={() => { setErr(''); setStep(i); }}>
                <i>{saved.includes(x.title) ? '✓' : i + 1}</i>{x.title}</button>)}
            {g === 'Extras' && <button type="button" className={done ? 'is-on' : ''} onClick={() => setStep(STEPS.length)}><i>★</i>Done</button>}</div>)}</div>
        <div className={`qs-box${!done && ['plan', 'details', 'press'].includes(s.custom) ? ' is-wide' : ''}`}>
            {!done ? <>
                <h3>Step {step + 1} of {STEPS.length}: {s.ask}</h3>
                <p className="qs-sub">Fill what you know. Leave a box empty if you don't know it.{mode === 'demo' ? ' (Demo mode: entries go to the demo data only.)' : ''}</p>
                {lastKind && <p className="qs-sub">{lastRec ? `${lastNote[lastKind]}: ${lastKind === 'survey' ? `${lastRec.md} m · inc ${lastRec.payload.inc}° · azi ${lastRec.payload.azi}°` : `${lastRec.payload.od_in}" × ${lastRec.payload.id_in}" · shoe ${lastRec.md} m`}. ` : 'None entered yet. '}Fill the depth boxes only when there is a new one.</p>}
                {s.custom ? custom() : s.fields.map(f => <div className={`qs-line${changed(f) ? ' is-changed' : ''}`} key={f.id}>
                    <label><b>{f.label}</b>{f.hint && <small>{f.hint}</small>}{locked(f) && <small className="qs-lock">administrator only</small>}{!locked(f) && isDefault(f) && <small className="qs-lock">factory default — check it; Save confirms it</small>}</label>{input(f)}</div>)}
                {err && <div className="qs-err">{err}</div>}
                <div className="qs-nav">
                    <button type="button" disabled={step === 0 || busy} onClick={() => { setErr(''); setStep(step - 1); }}>Back</button>
                    <span />
                    <button type="button" className="qs-skip" disabled={busy} onClick={() => { setErr(''); setStep(step + 1); }}>Skip</button>
                    <button type="button" className="qs-go" disabled={busy} onClick={next}>{busy ? 'Saving…' : step === STEPS.length - 1 ? 'Save & finish' : 'Save & next'}</button>
                </div>
            </> : <>
                <h3>{saved.length ? 'Saved ✓' : 'Nothing saved yet'}</h3>
                <p className="qs-sub">{saved.length ? `Saved: ${saved.join(', ')}. The analytics pages use these values from now on.` : 'Go back to any step to enter values.'}</p>
                <ul className="qs-list">
                    <li>Hole depth, WOB, RPM, pressure, flow and tanks come <b>automatically from the PLC</b> - you don't type them.</li>
                    <li>Come back to update: <b>Bit</b> at every bit run, <b>Mud</b> after every mud check, <b>Survey</b> after every survey, <b>Casing</b> and <b>LOT/FIT</b> when done, <b>NPT</b> when it happens.</li>
                    <li>Check what is still missing:{go && <button type="button" className="qs-link" onClick={() => go('Requirements')}>Open full checklist</button>}</li>
                </ul>
                <div className="qs-nav"><button type="button" onClick={() => setStep(0)}>Start again</button></div>
            </>}
        </div>
    </div>;
}
