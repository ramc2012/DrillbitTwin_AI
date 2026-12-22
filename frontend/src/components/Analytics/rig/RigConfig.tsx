import React, { useEffect, useState } from 'react';
import RigShell, { Badge, Card, Empty } from './RigShell';
import { apiErr, apiPost, apiPut, api, changeMode, downloadTemplate, restartDemo, useApiGet, useEffective, useRigAnalytics } from './rigApi';
import { NPT_REASONS } from './RigNpt';
import { RIG_TARGET_FIELDS } from '../rigAnalyticsConfig';
import { STATUS_TONE, fmt, fmtDate, fmtTime, isNum } from './format';
import QuickSetup from './QuickSetup';

const SUBTABS = ['Quick setup', 'Data source', 'Rig profile', 'Thresholds', 'Well programme', 'Well management', 'Records', 'Offset wells', 'Requirements'];

// ------------------------------------------------------------------ data source
function DataSource() {
    const { src, mode, role } = useEffective();
    const [msg, setMsg] = useState('');
    const [ack, setAck] = useState(false);
    const s = src.data?.source;
    const isAdmin = role === 'admin';
    const act = async fn => { setMsg(''); try { await fn(); setMsg('Done.'); setAck(false); } catch (e) { setMsg(apiErr(e)); } };
    return <div className="ra-grid ra-grid-2">
        <Card title="Rig Analytics data source">
            <dl className="ra-defs">
                <dt>Current</dt><dd>{mode === 'demo' ? <Badge tone="demo">DEMO MODE — SIMULATED DATA</Badge> : <Badge tone="ok">Real data</Badge>}</dd>
                <dt>Since</dt><dd>{fmtTime(s?.since, true)} {s?.changed_by ? `by ${s.changed_by}` : ''}</dd>
                <dt>Scope</dt><dd>Rig Analytics pages only. Other monitoring pages, alarms and PLC communication always use their normal sources.</dd>
                <dt>Persistence</dt><dd>Stored on the server; survives refreshes and restarts. It never changes automatically when the PLC reconnects.</dd>
            </dl>
            {isAdmin ? <div className="ra-actions">
                <label className="ra-check"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} /> I want to change the data source</label>
                {mode === 'demo'
                    ? <button type="button" disabled={!ack} onClick={() => act(() => changeMode('real'))}>Exit demo mode → real data</button>
                    : <button type="button" disabled={!ack} onClick={() => act(() => changeMode('demo'))}>Switch to demo mode</button>}
                {mode === 'demo' && <button type="button" disabled={!ack} onClick={() => act(restartDemo)}>Restart simulated timeline</button>}
                {msg && <span>{msg}</span>}
            </div> : <p className="ra-foot">Only an administrator can change the data source.</p>}
        </Card>
        <UnitVerification />
        <LocalModelCard />
        <Card title="What demo mode contains">
            <ul className="ra-list">
                <li>A separate sample well (SAMPLE-WELL-01) and demo rig with clearly labelled sample programme values.</li>
                <li>Simulated signals for drilling, connections (with slips), circulation, trips out and in, casing, idle/NPT, tank transfers, a surface-volume increase, communication gaps and one bad depth reading.</li>
                <li>Signals are generated in memory and processed by the same calculations as real data. Nothing is written to telemetry, alarms or production records.</li>
                <li>Demo configuration and records you enter are stored separately (scope “demo”) and never appear in real mode.</li>
            </ul>
        </Card>
    </div>;
}

// ------------------------------------------------------------------ rig profile
function RigProfile() {
    const { sel, mode, role } = useEffective();
    const q = useApiGet('/analytics/rig-profile', sel.rig ? { rig: sel.rig } : {}, [sel.rig]);
    const [f, setF] = useState(null);
    const [msg, setMsg] = useState('');
    useEffect(() => { if (q.data) setF({ name: '', rig_id: '', timezone: '', rig_type: '', contractor: '', ...(q.data.profile || {}), shift1: q.data.profile?.shifts?.[0]?.start || '06:00', shift2: q.data.profile?.shifts?.[1]?.start || '18:00' }); }, [q.data]);
    if (!f) return <Empty>{q.error || 'Loading…'}</Empty>;
    const ro = mode === 'demo' || role !== 'admin';
    const save = async e => {
        e.preventDefault(); setMsg('');
        try {
            await apiPut('/analytics/rig-profile', { ...f, shifts: [{ name: 'Shift 1', start: f.shift1 }, { name: 'Shift 2', start: f.shift2 }] });
            setMsg('Saved as a new revision.'); q.reload();
        } catch (err) { setMsg(apiErr(err)); }
    };
    const field = (k, label, ph = '') => <label className="ra-field" key={k}><span>{label}</span><input disabled={ro} value={f[k] || ''} placeholder={ph} onChange={e => setF({ ...f, [k]: e.target.value })} /></label>;
    return <form onSubmit={save}><Card title="Rig profile" info="One profile per rig. Used for rig selection, report headers, the default time zone and shift boundaries.">
        {mode === 'demo' && <p className="ra-note">Demo rig profile is fixed sample data.</p>}
        <div className="ra-fields ra-fields-2">
            {field('name', 'Rig name', 'e.g. as shown on the rig')}{field('rig_id', 'Rig ID (unique)', 'e.g. rig code')}
            {field('timezone', 'Time zone (IANA)', 'e.g. Asia/Kolkata')}{field('rig_type', 'Rig type')}
            {field('contractor', 'Contractor / owner')}
            <label className="ra-field"><span>Shift 1 starts</span><input type="time" disabled={ro} value={f.shift1} onChange={e => setF({ ...f, shift1: e.target.value })} /></label>
            <label className="ra-field"><span>Shift 2 starts</span><input type="time" disabled={ro} value={f.shift2} onChange={e => setF({ ...f, shift2: e.target.value })} /></label>
        </div>
        {!ro && <div className="ra-actions"><button type="submit" className="is-primary">Save rig profile</button>{msg && <span>{msg}</span>}</div>}
        {(q.data?.revisions || []).length > 0 && <p className="ra-foot">Revisions: {q.data.revisions.map(r => `r${r.revision} (${r.status}, ${fmtDate(r.effective_from)})`).join(' · ')}</p>}
    </Card></form>;
}

// ------------------------------------------------------------------ thresholds (per rig, revisioned)
const GROUPS = [
    ['State detection', [['on_bottom_enter_m', 'On bottom when bit is within', 'm'], ['on_bottom_exit_m', 'Off bottom when bit is more than', 'm'],
        ['wob_on', 'WOB on above', 't'], ['wob_off', 'WOB off below', 't'], ['rpm_on', 'Rotating above', 'rpm'], ['rpm_off', 'Not rotating below', 'rpm'],
        ['spm_on', 'Pumping above', 'spm'], ['spm_off', 'Pumps off below', 'spm'], ['flow_on', 'Flow on above', 'gpm'], ['flow_off', 'Flow off below', 'gpm'],
        ['spp_on', 'Pressure on above', 'psi'], ['spp_off', 'Pressure off below', 'psi'], ['bit_move_mpm', 'Bit moving above', 'm/min'],
        ['bit_move_off_mpm', 'Bit stopped below', 'm/min'], ['state_hold_s', 'Hold state through a missing reading for', 's'],
        ['bit_below_hole_tol_m', 'Bit deeper than hole depth = invalid beyond', 'm'], ['bit_stuck_s', 'Bit depth frozen if constant (block moving, out of slips) for', 's'],
        ['min_state_s', 'Minimum state duration', 's'], ['gap_s', 'Data gap after', 's'], ['kpi_min_classified_pct', 'Efficiency KPIs need classified time of at least', '% of period']]],
    ['Sensor warnings (shown on Rig Analytics pages; off until approved values are entered)', [['warn_wob_over_hookload_t', 'Warn when WOB exceeds hook load by more than', 't (e.g. 2)'],
        ['warn_wob_offbottom_t', 'Warn when WOB is above', 't (e.g. 5) ...'], ['warn_wob_offbottom_m', '... with the bit off bottom more than', 'm (e.g. 3)'],
        ['warn_return_zero_flow_lpm', 'Warn when return flow is 0 % while flow in is above', 'L/min (e.g. 500)'], ['warn_return_zero_s', '... for at least', 's (e.g. 120)']]],
    ['Connections', [['connection_target_min', 'Approved connection target', 'min'], ['connection_min_s', 'Shortest connection', 's'], ['connection_max_s', 'Longest connection', 's'],
        ['connection_max_offbottom_m', 'Max bit lift during connection', 'm'], ['slips_hookload_t', 'In slips when hook load below (optional)', 't']]],
    ['Trips', [['trip_offbottom_m', 'Trip when bit more than', 'm off bottom'], ['trip_min_s', 'Minimum trip duration', 's'], ['stand_length_m', 'Stand length', 'm'], ['long_stationary_s', 'Exclude stationary periods longer than', 's']]],
    ['Depth, ROP & MSE', [['max_rop_mph', 'Reject depth steps faster than', 'm/hr'], ['depth_reset_m', 'Depth reset when it drops by', 'm'], ['rop_bin_m', 'ROP vs depth interval', 'm'], ['bit_diameter_in', 'Fallback bit diameter (if no bit record)', 'in']]],
    ['Trip sheet & pump-stop flowback', [['trip_dev_watch_m3', 'Trip sheet: cumulative deviation — watch', 'm3'], ['trip_dev_alert_m3', 'Trip sheet: cumulative deviation — alert', 'm3'],
        ['trip_tank_step_m3', 'Trip-tank step treated as refill / transfer', 'm3'], ['flowback_window_min', 'Flowback comparison window', 'min'], ['flowback_min_events', 'Comparable events needed for an envelope', 'events']]],
    ['Surveys', [['vs_azimuth_deg', 'Vertical-section azimuth (used when no wellbore record sets it)', 'deg']]],
    ['Mud volume', [['volume_window_min', 'Volume change window', 'min'], ['volume_change_m3', 'Indicator when change exceeds', 'm3']]],
    ['Hole cleaning & wellbore limits', [['cuttings_ds_in', 'Cuttings size (equivalent diameter)', 'in'], ['cuttings_sg', 'Cuttings density', 'sg'],
        ['av_min_mps', 'Minimum open-hole annular velocity', 'm/s'], ['cuttings_max_pct', 'Maximum cuttings concentration', '%'],
        ['frac_margin_min_sg', 'Minimum margin ECD to fracture gradient', 'sg'], ['overbalance_min_sg', 'Minimum overbalance MW to pore pressure', 'sg'],
        ['spp_change_max_pct', 'SPP change at steady flow (30 min)', '%'], ['torque_change_max_pct', 'Torque change while rotating (30 min)', '%'], ['drag_max_t', 'Maximum drag (pick-up minus rotating off bottom)', 't']]],
    ['Drillstring limits & torque/drag model', [['torque_limit_knm', 'Surface torque limit (make-up / rig)', 'kNm'], ['trip_speed_limit_mps', 'String speed limit (surge/swab)', 'm/s'],
        ['trip_speed_target_mps', 'Target string speed while tripping', 'm/s'], ['trip_rate_target_mph', 'Target trip rate incl. connections (ILT benchmark)', 'm/hr'], ['ff_cased', 'Friction factor, cased hole', '-'], ['ff_open', 'Friction factor, open hole', '-'],
        ['block_weight_t', 'Travelling block + top drive weight', 't']]],
    ['Predictive: anomaly detection', [['anomaly_z_watch', 'Watch threshold |z|', '-'], ['anomaly_z_crit', 'Critical threshold |z|', '-'], ['anomaly_z_clear', 'Clear below |z|', '-'],
        ['anomaly_persist_s', 'Persistence to open / clear', 's'], ['anomaly_baseline_min', 'Baseline window (same operation)', 'min'], ['anomaly_guard_s', 'Ignore after operation change', 's'],
        ['forecast_horizon_min', 'Extrapolation horizon', 'min']]],
    ['Predictive: limits & cost inputs', [['hookload_limit_t', 'Hook load limit (rig rating / derated)', 't'], ['spp_limit_psi', 'SPP limit (pump / surface rating)', 'psi'],
        ['cost_per_day', 'Spread cost per day (scenario only)', 'per day'], ['fuel_l_per_day', 'Fuel per drilling day (scenario only)', 'L/day']]],
    ['Drilling dysfunction: processing', [['dysf_window_s', 'Indicator window', 's'], ['dysf_max_interval_s', 'Required sample interval (max)', 's'], ['dysf_persist_windows', 'Persistence to open/clear an event', 'windows'],
        ['doc_min_mmrev', 'Approved minimum depth of cut', 'mm/rev'], ['doc_max_mmrev', 'Approved maximum depth of cut', 'mm/rev']]],
    ['Drilling dysfunction: approved thresholds', [['ssi_watch', 'Surface stick-slip index — watch', '-'], ['ssi_alert', 'Surface stick-slip index — alert', '-'],
        ['tqosc_watch', 'Torque oscillation — watch', '%'], ['tqosc_alert', 'Torque oscillation — alert', '%'], ['vib_watch', 'Vibration RMS — watch', 'g'], ['vib_alert', 'Vibration RMS — alert', 'g'],
        ['surge_watch', 'Pressure surge index — watch', '-'], ['surge_alert', 'Pressure surge index — alert', '-'], ['flowinst_watch', 'Flow instability — watch', '%'], ['flowinst_alert', 'Flow instability — alert', '%']]],
    ['Wellbore: flow balance', [['flow_balance_lag_s', 'Return-flow lag behind flow in', 's'], ['flow_balance_steady_s', 'Steady pump rate required for', 's'],
        ['flow_balance_tol_pct', 'Approved flow-balance tolerance', '%']]],
    ['Analytics health: data-quality rules', [['health_expected_interval_s', 'Expected sampling interval (collector)', 's'], ['health_stale_s', 'Stale after', 's'],
        ['health_stuck_s', 'Stuck: constant with driver active for', 's'], ['health_spike_z', 'Spike threshold (robust z)', '-']]],
    ['Analytics health: comparison tolerances', [['acc_tol_flow_pct', 'Flow meter vs pump strokes', '%'], ['acc_tol_block_t', 'Hook load in slips vs block weight', 't'],
        ['acc_tol_depth_m', 'Hole depth vs crew record', 'm'], ['acc_tol_rop_pct', 'ROP sensor vs depth-derived', '%'], ['acc_tol_spp_pct', 'SPP vs hydraulics model', '%'], ['acc_tol_td_pct', 'ROB hook load vs T&D model', '%']]],
];
const TANKS = [['tank1', 'Tank 1'], ['tank2', 'Tank 2'], ['tank3', 'Tank 3'], ['trip_tank', 'Trip tank']];

// Operational alerts (Drilling Overview): the configuration path. Server = values as saved on THIS PC, with their source and
// prerequisites; edits here are saved with "Save as new revision". A rule can be switched on only when everything it needs is set
// and an approver is named. Approved limits are never filled in automatically.
const ALERT_SELECT = { trip_pipe_fill: [['', 'Not set'], ['open', 'Open-end (pipe fills / drains)'], ['closed', 'Closed-end (float / wet)']] };
const ALERT_ELSEWHERE = { active_tanks: 'tick tanks under "Mud volume" (trip tank NOT ticked)', slips_in_codes: 'set under "Connections" (0 on this rig)' };
function alertValue(d, k) {
    if (k === 'active_tanks') return (d.active_tanks || []).length ? d.active_tanks.join(', ') : null;
    if (k === 'slips_in_codes') return String(d.slips_in_codes || '').trim() || null;
    return d[k] ?? null;
}
function AlertRulesCard({ d, setD, num, ro, savedAt }: { d?: any; setD?: any; num?: any; ro?: any; savedAt?: any }) {
    const q = useApiGet('/analytics/alerts/config', {}, [savedAt]);
    const rules = q.data?.rules || [];
    const rc = id => (d.alert_rules || {})[id] || {};
    const setRc = (id, patch) => setD(x => ({ ...x, alert_rules: { ...(x.alert_rules || {}), [id]: { ...((x.alert_rules || {})[id] || {}), ...patch } } }));
    const pre = q.data?.prerequisites || {};
    return <Card title="Operational alerts (Drilling Overview, beside the bit)" info="Each alert runs only when its approved settings are entered, its prerequisites are met and it is switched on with an approver named. Nothing is assumed: an empty setting keeps that alert off. Values and sources shown are this PC's saved configuration.">
        {q.error && <p className="ra-err">{q.error}</p>}
        <p className="ra-foot">Prerequisites on this PC: bit/BHA record with drill-pipe OD/ID: <b>{pre.string_record ? 'yes' : 'missing'}</b> · hook-load zero check: <b>{pre.hookload_zero || 'not checked yet'}</b>{pre.hookload_zero_detail ? ` (${pre.hookload_zero_detail})` : ''}.
            Torque, return-flow and model-based alerts stay unavailable: {(q.data?.unavailable || []).map(u => u.title).join(', ')}.</p>
        <div className="ra-table-wrap"><table className="ra-table ra-alerts-cfg"><thead><tr><th>Operational alert</th><th>Required setting (unit)</th><th>Value</th><th>Saved value / source</th><th>Missing</th><th>Ready</th><th>Switch on</th><th>Approved by / reference / operator instruction</th></tr></thead>
            <tbody>{rules.map(r => {
                const preOk = !r.missing.some(m => /record|Signal not mapped|zero check/.test(m));
                const canOn = preOk && !!(rc(r.id).approved_by || '').trim();   // the server still keeps it off until every setting is saved
                return r.settings.map((s_, i) => <tr key={r.id + s_.key}>
                    {i === 0 && <td rowSpan={r.settings.length}><b>{r.title}</b><br /><small>{r.phase} · {r.kind === 'limit' ? 'Limit exceeded' : 'Abnormal trend'}</small></td>}
                    <td>{s_.label} <small>({s_.unit})</small></td>
                    <td>{ALERT_ELSEWHERE[s_.key] ? <small>{alertValue(d, s_.key) || '—'} · {ALERT_ELSEWHERE[s_.key]}</small>
                        : ALERT_SELECT[s_.key] ? <select disabled={ro} value={d[s_.key] || ''} onChange={e => setD({ ...d, [s_.key]: e.target.value || null })}>{ALERT_SELECT[s_.key].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                            : <input type="number" step="any" min="0" disabled={ro} value={d[s_.key] ?? ''} placeholder="not set" onChange={e => num(s_.key, e.target.value)} />}</td>
                    <td><small>{s_.set ? `${Array.isArray(s_.value) ? s_.value.join(', ') : s_.value} · ${s_.source || ''}` : 'not set'}</small></td>
                    {i === 0 && <td rowSpan={r.settings.length}><small>{r.missing.length ? r.missing.join('; ') : '—'}</small></td>}
                    {i === 0 && <td rowSpan={r.settings.length}><Badge tone={r.ready ? 'ok' : 'warn'}>{r.ready ? 'Ready' : 'Not ready'}</Badge>{r.enabled && <><br /><Badge tone="ok">Enabled</Badge></>}</td>}
                    {i === 0 && <td rowSpan={r.settings.length}><input type="checkbox" disabled={ro || (!canOn && !rc(r.id).enabled)} checked={!!rc(r.id).enabled} title={canOn ? '' : 'Enter the required settings and the approver first'}
                        onChange={e => setRc(r.id, { enabled: e.target.checked })} /></td>}
                    {i === 0 && <td rowSpan={r.settings.length}><input disabled={ro} placeholder="approved by" value={rc(r.id).approved_by || ''} onChange={e => setRc(r.id, { approved_by: e.target.value })} />
                        <input disabled={ro} placeholder="reference (e.g. well programme section)" value={rc(r.id).reference || ''} onChange={e => setRc(r.id, { reference: e.target.value })} />
                        <input disabled={ro} placeholder="approved operator check (optional)" value={rc(r.id).instruction || ''} onChange={e => setRc(r.id, { instruction: e.target.value })} />
                        <input type="number" min="0" disabled={ro} placeholder="escalate to critical after (s, optional)" value={rc(r.id).escalate_after_s ?? ''} onChange={e => setRc(r.id, { escalate_after_s: e.target.value === '' ? null : Number(e.target.value) })} /></td>}
                </tr>);
            })}</tbody></table></div>
        <p className="ra-foot">"Saved value / source" and "Ready" update after "Save as new revision". Method settings (freshness {q.data?.method?.alert_fresh_s ?? '—'} s, steady pump band {q.data?.method?.alert_pump_steady_pct ?? '—'} %,
            baseline stands {q.data?.method?.alert_baseline_stands ?? '—'}, cooldown {q.data?.method?.alert_cooldown_s ?? '—'} s) are detection settings, not limits.</p>
    </Card>;
}

function Thresholds() {
    const { sel, role, mode } = useEffective();
    const q = useApiGet('/analytics/config', sel.rig ? { rig: sel.rig } : {}, [sel.rig]);
    const [d, setD] = useState(null);
    const [msg, setMsg] = useState('');
    useEffect(() => {
        if (!q.data) return;
        const e = q.data.effective;
        setD({ ...e, slips_in_codes: (e.slips_in_codes || []).join(', '), _cal: (e.flow_out_cal || []).map(([a, b]) => `${a}:${b}`).join(', '),
            _sect: Object.entries(e.section_targets || {}).map(([size, v]: any) => ({ size, ...v })), _rm: e.risk_matrix || { likelihood_bands: [], consequence: {}, reference: '' },
            _bands: (e.risk_matrix?.likelihood_bands || []).join(', ') });
    }, [q.data]);
    if (!d) return <Empty>{q.error || 'Loading…'}</Empty>;
    const ro = role !== 'admin';
    const num = (k, v) => setD(x => ({ ...x, [k]: v === '' ? null : Number(v) }));
    const save = async e => {
        e.preventDefault(); setMsg('');
        const pairs = [['on_bottom_enter_m', 'on_bottom_exit_m'], ['wob_off', 'wob_on'], ['rpm_off', 'rpm_on'], ['spm_off', 'spm_on'], ['flow_off', 'flow_on'], ['spp_off', 'spp_on'], ['connection_min_s', 'connection_max_s']];
        const bad = pairs.find(([lo, hi]) => isNum(d[lo]) && isNum(d[hi]) && d[lo] > d[hi]);
        if (bad) return setMsg(`${bad[0]} must not exceed ${bad[1]}.`);
        const codes = String(d.slips_in_codes || '').split(',').map(x => x.trim()).filter(Boolean).map(Number).filter(Number.isFinite);
        const cal = String(d._cal || '').split(/[,;\n]+/).map(x => x.trim()).filter(Boolean).map(x => x.split(':').map(Number));
        if (cal.length && (cal.length < 2 || cal.some(p => p.length !== 2 || p.some(n => !Number.isFinite(n))))) return setMsg('Paddle calibration: enter at least two pairs "paddle %:gpm", e.g. 0:0, 100:1600.');
        const sect = {};
        for (const r of d._sect || []) {
            if (!Number(r.size)) continue;
            sect[String(r.size)] = Object.fromEntries(['av_min_mps', 'cuttings_max_pct', 'overbalance_min_sg', 'frac_margin_min_sg'].filter(k => r[k] !== '' && r[k] != null).map(k => [k, Number(r[k])]));
        }
        const bands = String(d._bands || '').split(',').map(x => x.trim()).filter(Boolean).map(Number);
        const rm = bands.length ? { likelihood_bands: bands, consequence: d._rm.consequence || {}, reference: d._rm.reference || null } : null;
        if (rm && (bands.length !== 3 || !(bands[0] < bands[1] && bands[1] < bands[2]) || !Object.keys(rm.consequence).length)) return setMsg('Risk matrix: three increasing score bands (e.g. 25, 50, 75) and at least one consequence.');
        const { _cal, _sect, _rm, _bands, ...rest } = d; // eslint-disable-line no-unused-vars
        try { await apiPut('/analytics/config', { ...rest, slips_in_codes: codes.length ? codes : null, flow_out_cal: cal.length ? cal : null, section_targets: sect, risk_matrix: rm }, sel.rig ? { rig: sel.rig } : {}); setMsg('Saved as a new revision (effective now). Earlier periods keep using earlier revisions.'); q.reload(); }
        catch (err) { setMsg(apiErr(err)); }
    };
    return <form onSubmit={save}>
        <div className="ra-config-bar"><span>Rig <b>{q.data.rig.replace(/^rig:/, '')}</b> · {mode === 'demo' ? 'DEMO configuration (sample values, stored separately)' : 'real configuration'} · active revision {q.data.active_revision ? `r${q.data.active_revision.revision} from ${fmtTime(q.data.active_revision.effective_from, true)}` : 'none (defaults)'}</span>
            {!ro && <button type="submit" className="is-primary">Save as new revision</button>}{msg && <b>{msg}</b>}</div>
        <AlertRulesCard d={d} setD={setD} num={num} ro={ro} savedAt={q.data} />
        <div className="ra-grid ra-grid-3">
            {GROUPS.map(([title, fields]: any) => <Card key={title} title={title}><div className="ra-fields">
                {fields.map(([k, l, u]) => <label className="ra-field" key={k}><span>{l}<small>{u}</small></span>
                    <input type="number" step="any" min="0" disabled={ro} value={d[k] ?? ''} placeholder="not set" onChange={e => num(k, e.target.value)} /></label>)}
                {title === 'Connections' && <label className="ra-field"><span>Slips status codes meaning “in slips”<small>comma separated, confirm with DAQ</small></span>
                    <input disabled={ro} value={d.slips_in_codes ?? ''} placeholder="not set" onChange={e => setD({ ...d, slips_in_codes: e.target.value })} /></label>}
                {title === 'Predictive: limits & cost inputs' && <>{[['cost_currency', 'Cost currency label', 'e.g. USD, INR'], ['optimization_goal', 'Optimization goal (text)', 'shown on Predictive']].map(([k, l, h]) =>
                    <label className="ra-field" key={k}><span>{l}<small>{h}</small></span><input disabled={ro} maxLength={40} value={d[k] ?? ''} placeholder="not set" onChange={e => setD({ ...d, [k]: e.target.value || null })} /></label>)}</>}
                {title === 'Depth, ROP & MSE' && <label className="ra-field"><span>Torque tag unit (verified)<small>MSE stays off until set</small></span>
                    <select disabled={ro} value={d.torque_unit || ''} onChange={e => setD({ ...d, torque_unit: e.target.value || null })}><option value="">Not verified</option><option value="kNm">kN·m</option><option value="daNm">daN·m</option><option value="Nm">N·m</option><option value="ft-lbf">ft-lbf</option></select></label>}
                {title === 'Trip sheet & pump-stop flowback' && <label className="ra-field"><span>Pipe-fill assumption for expected displacement<small>open-end = steel only; closed-end = float / wet pull</small></span>
                    <select disabled={ro} value={d.trip_pipe_fill || ''} onChange={e => setD({ ...d, trip_pipe_fill: e.target.value || null })}><option value="">Not set (no deviation computed)</option><option value="open">Open-end (pipe fills / drains)</option><option value="closed">Closed-end (float / wet)</option></select></label>}
                {title === 'Mud volume' && <fieldset className="ra-checks"><legend>Active system tanks</legend>{TANKS.map(([k, l]) => <label key={k}>
                    <input type="checkbox" disabled={ro} checked={(d.active_tanks || []).includes(k)} onChange={e => setD({ ...d, active_tanks: e.target.checked ? [...(d.active_tanks || []), k] : (d.active_tanks || []).filter(x => x !== k) })} /> {l}</label>)}</fieldset>}
            </div></Card>)}
            <Card title="Wellbore: return-flow paddle calibration" info="Verified calibration of the return-flow paddle (paddle % → gpm). Without it, paddle % is shown separately and never compared with flow in."><div className="ra-fields">
                <label className="ra-field"><span>Calibration points<small>paddle %:gpm, comma separated</small></span><input disabled={ro} value={d._cal ?? ''} placeholder="not calibrated" onChange={e => setD({ ...d, _cal: e.target.value })} /></label>
                <label className="ra-field"><span>Calibration reference<small>certificate, date, by</small></span><input disabled={ro} maxLength={120} value={d.flow_out_cal_ref ?? ''} placeholder="not set" onChange={e => setD({ ...d, flow_out_cal_ref: e.target.value || null })} /></label>
            </div></Card>
            <Card title="Wellbore: section targets" info="Approved targets per hole section (keyed by hole size). They override the global limits above for that section."><div className="ra-fields">
                <table className="ra-table"><thead><tr><th>Hole (in)</th><th>Min AV (m/s)</th><th>Max cuttings (%)</th><th>Min overbalance (sg)</th><th>Min frac margin (sg)</th>{!ro && <th />}</tr></thead>
                    <tbody>{(d._sect || []).map((r, i) => <tr key={i}>{['size', 'av_min_mps', 'cuttings_max_pct', 'overbalance_min_sg', 'frac_margin_min_sg'].map(k => <td key={k}>
                        <input type="number" step="any" min="0" disabled={ro} value={r[k] ?? ''} style={{ width: '5.5em' }} onChange={e => setD({ ...d, _sect: d._sect.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)) })} /></td>)}
                        {!ro && <td><button type="button" className="ra-link" onClick={() => setD({ ...d, _sect: d._sect.filter((_, j) => j !== i) })}>remove</button></td>}</tr>)}</tbody></table>
                {!ro && <button type="button" onClick={() => setD({ ...d, _sect: [...(d._sect || []), { size: '' }] })}>Add section</button>}
            </div></Card>
            <Card title="Wellbore: risk matrix method" info="Approved likelihood / consequence method. Likelihood category comes from indicator-score bands; consequence is set per risk type. Without it the matrix shows 'not configured'."><div className="ra-fields">
                <label className="ra-field"><span>Likelihood score bands<small>3 increasing values: Low | Moderate | High | Very High</small></span><input disabled={ro} value={d._bands ?? ''} placeholder="not configured" onChange={e => setD({ ...d, _bands: e.target.value })} /></label>
                {[['loss', 'Loss'], ['influx', 'Influx'], ['packoff', 'Packoff'], ['stuck', 'Stuck pipe']].map(([k, l]) => <label className="ra-field" key={k}><span>Consequence — {l}</span>
                    <select disabled={ro} value={d._rm?.consequence?.[k] || ''} onChange={e => setD({ ...d, _rm: { ...d._rm, consequence: { ...(d._rm?.consequence || {}), [k]: e.target.value || undefined } } })}>
                        <option value="">not set</option>{['Low', 'Moderate', 'High', 'Critical'].map(o => <option key={o}>{o}</option>)}</select></label>)}
                <label className="ra-field"><span>Method reference<small>document / approval</small></span><input disabled={ro} maxLength={120} value={d._rm?.reference ?? ''} placeholder="not set" onChange={e => setD({ ...d, _rm: { ...d._rm, reference: e.target.value } })} /></label>
            </div></Card>
            <Card title="Approved targets" info="Only approved engineering values. Nothing is inferred from data or copied from GTO ranges."><div className="ra-fields">
                {RIG_TARGET_FIELDS.filter(f => ['target_rop', 'max_trip_speed'].includes(f.key)).map(f => <label className="ra-field" key={f.key}><span>{f.label}<small>{f.unit}</small></span>
                    <input type="number" step="any" min="0" disabled={ro} value={d.targets?.[f.key] ?? ''} placeholder="not set" onChange={e => setD({ ...d, targets: { ...(d.targets || {}), [f.key]: e.target.value === '' ? null : Number(e.target.value) } })} /></label>)}
            </div></Card>
        </div>
        {(q.data.revisions || []).length > 0 && <Card title="Revision history"><div className="ra-table-wrap ra-scroll-240"><table className="ra-table">
            <thead><tr><th>Rev</th><th>Status</th><th>Effective from</th><th>Until</th><th>By</th><th>Changed values</th></tr></thead>
            <tbody>{q.data.revisions.map(r => <tr key={r.id}><td>r{r.revision}</td><td><Badge tone={r.status === 'active' ? 'ok' : 'muted'}>{r.status}</Badge></td><td>{fmtTime(r.effective_from, true)}</td><td>{r.effective_to ? fmtTime(r.effective_to, true) : '—'}</td><td>{r.created_by}</td>
                <td className="ra-mono">{Object.entries(r.payload).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ')}</td></tr>)}</tbody></table></div></Card>}
    </form>;
}

// ------------------------------------------------------------------ well programme (generic GTO form)
const RANGE_KEYS = [['wob', 'WOB'], ['rpm', 'RPM'], ['discharge', 'Flow / discharge'], ['spp', 'Standpipe pressure']];
const MUD_KEYS = [['mud_weight', 'Mud weight'], ['funnel_viscosity', 'Funnel viscosity'], ['fluid_loss', 'Fluid loss'], ['pv', 'PV'], ['yp', 'YP'], ['gel_0_3', 'Gel 0/3'], ['gel_10_30', 'Gel 10/30'], ['ph', 'pH'], ['sand', 'Sand'], ['solids', 'Solids']];
const blankRange = () => ({ min: null, max: null, unit: null, text: '', source: '', flag: null });

function RangeInput({ r, units, onChange, ro }: { r?: any; units?: any; onChange?: (...args: any[]) => void; ro?: any }) {
    const v = r || blankRange();
    const set = patch => onChange({ ...v, ...patch });
    return <div className="ra-range-in">
        <input type="number" step="any" disabled={ro} value={v.min ?? ''} placeholder="min" onChange={e => set({ min: e.target.value === '' ? null : Number(e.target.value) })} />
        <input type="number" step="any" disabled={ro} value={v.max ?? ''} placeholder="max" onChange={e => set({ max: e.target.value === '' ? null : Number(e.target.value) })} />
        <select disabled={ro} value={v.unit || ''} onChange={e => set({ unit: e.target.value || null })}><option value="">unit?</option>{(units || []).map(u => <option key={u}>{u}</option>)}</select>
        {v.flag && <span className="ra-flag" title={v.flag}>⚑</span>}
    </div>;
}

function ProgrammeEditor({ rec, units, onSaved, ro }: { rec?: any; units?: any; onSaved?: (...args: any[]) => void; ro?: any }) {
    const [p, setP] = useState(rec.payload);
    const [issues, setIssues] = useState(rec.issues || []);
    const [msg, setMsg] = useState('');
    const [open, setOpen] = useState(null);
    const [eff, setEff] = useState('');
    const [reviewed, setReviewed] = useState(false);
    useEffect(() => { setP(rec.payload); setIssues(rec.issues || []); }, [rec.id]); // eslint-disable-line react-hooks/exhaustive-deps
    const draft = rec.status === 'draft' && !ro;
    const upd = (path, value) => setP(prev => {
        const next = JSON.parse(JSON.stringify(prev));
        let o = next; const parts = path.split('.');
        parts.slice(0, -1).forEach(k => { o[k] = o[k] ?? {}; o = o[k]; });
        o[parts[parts.length - 1]] = value; return next;
    });
    const save = async () => { setMsg(''); try { const r = await apiPut(`/analytics/programme/${rec.id}`, { payload: p }); setIssues(r.issues); setMsg('Draft saved.'); onSaved(); } catch (e) { setMsg(apiErr(e)); } };
    const activate = async () => {
        setMsg('');
        try { await apiPut(`/analytics/programme/${rec.id}`, { payload: p }); await apiPost(`/analytics/programme/${rec.id}/activate`, { reviewed, effective_from: eff ? new Date(eff).toISOString() : null }); setMsg('Activated.'); onSaved(); }
        catch (e) { const d = e?.response?.data?.detail; setMsg(d?.issues ? `${d.message}: ${d.issues.map(i => i.message).join(' ')}` : apiErr(e)); }
    };
    const id = p.identity || {};
    const idField = (k, label, type = 'text') => <label className="ra-field" key={k}><span>{label}</span><input type={type} step="any" disabled={!draft} value={id[k] ?? ''} onChange={e => upd(`identity.${k}`, type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)} /></label>;
    const secs = p.sections || [];
    const setSec = (i, k, v) => upd('sections', secs.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
    const errors = issues.filter(i => i.level === 'error');
    const flags = issues.filter(i => i.level === 'flag');
    const numIn = (v, on) => <input type="number" step="any" disabled={!draft} value={v ?? ''} onChange={e => on(e.target.value === '' ? null : Number(e.target.value))} />;
    return <div className="ra-prog">
        <div className="ra-config-bar">
            <span>Revision r{rec.revision} · <Badge tone={rec.status === 'active' ? 'ok' : rec.status === 'draft' ? 'warn' : 'muted'}>{rec.status}</Badge> {rec.source === 'demo' && <Badge tone="demo">SAMPLE</Badge>}
                {rec.effective_from ? ` · effective ${fmtTime(rec.effective_from, true)}` : ''}{rec.payload?.source_document?.filename ? ` · source: ${rec.payload.source_document.filename}` : ''}</span>
            {draft && <button type="button" onClick={save}>Save draft</button>}
            {msg && <b>{msg}</b>}
        </div>
        {(errors.length > 0 || flags.length > 0) && <Card title={`Review: ${errors.length} error(s), ${flags.length} flag(s)`} info="Errors block activation. Flags must be checked; uncertain values stay blank rather than guessed.">
            <ul className="ra-list">{errors.map((i, k) => <li key={`e${k}`} className="is-err"><b>{i.path}</b>: {i.message}</li>)}{flags.map((i, k) => <li key={`f${k}`}><b>{i.path}</b>: {i.message}</li>)}</ul>
        </Card>}
        <div className="ra-grid ra-grid-2">
            <Card title="Well identity & revision"><div className="ra-fields ra-fields-2">
                {idField('well_name', 'Well name')}{idField('rig_name', 'Rig (as in programme)')}{idField('field', 'Field / block')}{idField('operator', 'Operator')}
                {idField('well_type', 'Well type')}{idField('well_profile', 'Well profile')}{idField('timezone', 'Well time zone (IANA)')}{idField('gto_number', 'GTO / programme no.')}
                {idField('gto_revision', 'GTO revision')}{idField('effective_date', 'GTO effective date', 'date')}{idField('target_md_m', 'Target MD (m)', 'number')}{idField('target_tvd_m', 'Target TVD (m)', 'number')}
            </div></Card>
            <Card title="Depth reference & milestones" info="State whether depths are MD or TVD. Milestones without a confirmed day are left blank."><div className="ra-fields ra-fields-2">
                <label className="ra-field"><span>Depth datum</span><input disabled={!draft} value={p.depth_reference?.datum || ''} placeholder="e.g. KB, RT, GL" onChange={e => upd('depth_reference.datum', e.target.value)} /></label>
                <label className="ra-field"><span>Datum elevation (m)</span>{numIn(p.depth_reference?.datum_elevation_m, v => upd('depth_reference.datum_elevation_m', v))}</label>
                <label className="ra-field"><span>Milestone depth basis</span><select disabled={!draft} value={p.milestones?.depth_basis || ''} onChange={e => upd('milestones.depth_basis', e.target.value)}><option value="">choose</option><option>MD</option><option>TVD</option></select></label>
                <label className="ra-field"><span>Day zero (spud) date</span><input type="date" disabled={!draft} value={p.milestones?.day_zero_date || ''} onChange={e => upd('milestones.day_zero_date', e.target.value)} /></label>
            </div>
                <table className="ra-table"><thead><tr><th>Milestone</th><th>Day</th><th>Depth (m)</th>{draft && <th />}</tr></thead>
                    <tbody>{(p.milestones?.items || []).map((m, i) => <tr key={i}>
                        <td><input disabled={!draft} value={m.label || ''} onChange={e => upd('milestones.items', p.milestones.items.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></td>
                        <td>{numIn(m.day, v => upd('milestones.items', p.milestones.items.map((x, j) => (j === i ? { ...x, day: v } : x))))}</td>
                        <td>{numIn(m.md, v => upd('milestones.items', p.milestones.items.map((x, j) => (j === i ? { ...x, md: v } : x))))}</td>
                        {draft && <td><button type="button" className="ra-link" onClick={() => upd('milestones.items', p.milestones.items.filter((_, j) => j !== i))}>remove</button></td>}</tr>)}</tbody></table>
                {draft && <button type="button" className="ra-link" onClick={() => upd('milestones.items', [...(p.milestones?.items || []), { label: '', day: null, md: null }])}>+ milestone</button>}
            </Card>
        </div>
        <Card title="Depth sections" info="Planned ranges are planning references only — not alarm limits, targets or setpoints. Enter the unit for every value.">
            <div className="ra-table-wrap"><table className="ra-table ra-edit">
                <thead><tr><th>Section</th><th>From (m)</th><th>To (m)</th><th>Basis</th><th>Hole (in)</th><th>Bit (in)</th><th>Casing OD (in)</th><th>Casing ID (in)</th><th>Shoe (m MD)</th>{RANGE_KEYS.map(([, l]) => <th key={l}>{l}</th>)}<th /></tr></thead>
                <tbody>{secs.map((s, i) => <React.Fragment key={i}><tr>
                    <td><input disabled={!draft} value={s.name || ''} onChange={e => setSec(i, 'name', e.target.value)} /></td>
                    {['md_from', 'md_to'].map(k => <td key={k}>{numIn(s[k], v => setSec(i, k, v))}</td>)}
                    <td><select disabled={!draft} value={s.depth_basis || ''} onChange={e => setSec(i, 'depth_basis', e.target.value || null)}><option value="">?</option><option>MD</option><option>TVD</option></select></td>
                    {['hole_size_in', 'bit_size_in', 'casing_size_in', 'casing_id_in', 'casing_shoe_md'].map(k => <td key={k}>{numIn(s[k], v => setSec(i, k, v))}</td>)}
                    {RANGE_KEYS.map(([k]) => <td key={k}><RangeInput r={s[k]} units={units[k]} ro={!draft} onChange={v => setSec(i, k, v)} /></td>)}
                    <td className="ra-nowrap"><button type="button" className="ra-link" onClick={() => setOpen(open === i ? null : i)}>{open === i ? 'hide mud' : 'mud'}</button>
                        {draft && <button type="button" className="ra-link" onClick={() => upd('sections', secs.filter((_, j) => j !== i))}>remove</button>}</td>
                </tr>{open === i && <tr className="ra-sub"><td colSpan={14}><div className="ra-mud-grid">
                    <label className="ra-field"><span>Mud system</span><input disabled={!draft} value={(typeof s.mud?.system === 'object' ? s.mud.system.text : s.mud?.system) || ''} onChange={e => setSec(i, 'mud', { ...(s.mud || {}), system: e.target.value })} /></label>
                    {MUD_KEYS.map(([k, l]) => <label className="ra-field" key={k}><span>{l}</span><RangeInput r={s.mud?.[k]} units={units[k]} ro={!draft} onChange={v => setSec(i, 'mud', { ...(s.mud || {}), [k]: v })} /></label>)}
                    <label className="ra-field"><span>Source reference</span><input disabled={!draft} value={s.source || ''} placeholder="document / page / table" onChange={e => setSec(i, 'source', e.target.value)} /></label>
                    <label className="ra-field"><span>Notes</span><input disabled={!draft} value={s.notes || ''} onChange={e => setSec(i, 'notes', e.target.value)} /></label>
                </div></td></tr>}</React.Fragment>)}</tbody></table></div>
            {draft && <button type="button" className="ra-link" onClick={() => upd('sections', [...secs, { name: '', md_from: null, md_to: null, depth_basis: 'MD', wob: blankRange(), rpm: blankRange(), discharge: blankRange(), spp: blankRange(), mud: { system: '' }, flags: [] }])}>+ section</button>}
        </Card>
        <div className="ra-grid ra-grid-2">
            <Card title="Planned deviation (survey plan)"><table className="ra-table"><thead><tr><th>MD</th><th>Inc °</th><th>Azi °</th><th>TVD</th><th>Label</th>{draft && <th />}</tr></thead>
                <tbody>{(p.deviation_plan || []).map((d, i) => <tr key={i}>{['md', 'inc', 'azi', 'tvd'].map(k => <td key={k}>{numIn(d[k], v => upd('deviation_plan', p.deviation_plan.map((x, j) => (j === i ? { ...x, [k]: v } : x))))}</td>)}
                    <td><input disabled={!draft} value={d.label || ''} onChange={e => upd('deviation_plan', p.deviation_plan.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></td>
                    {draft && <td><button type="button" className="ra-link" onClick={() => upd('deviation_plan', p.deviation_plan.filter((_, j) => j !== i))}>remove</button></td>}</tr>)}</tbody></table>
                {draft && <button type="button" className="ra-link" onClick={() => upd('deviation_plan', [...(p.deviation_plan || []), { md: null, inc: null, azi: null, tvd: null, label: '' }])}>+ station</button>}</Card>
            <Card title="Formations (planned)" info="Planned pore pressure and fracture gradient as equivalent density. Used as planning references for the mud-weight window, never as measurements."><table className="ra-table"><thead><tr><th>Formation</th><th>Top (m MD)</th><th>Base (m MD)</th><th>Pore pressure</th><th>Fracture gradient</th>{draft && <th />}</tr></thead>
                <tbody>{(p.formations || []).map((f, i) => <tr key={i}><td><input disabled={!draft} value={f.name || ''} onChange={e => upd('formations', p.formations.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></td>
                    {['top_md', 'base_md'].map(k => <td key={k}>{numIn(f[k], v => upd('formations', p.formations.map((x, j) => (j === i ? { ...x, [k]: v } : x))))}</td>)}
                    {['pore_pressure', 'frac_gradient'].map(k => <td key={k} className="ra-nowrap">{numIn(f[k]?.value, v => upd('formations', p.formations.map((x, j) => (j === i ? { ...x, [k]: { ...(x[k] || {}), value: v } } : x))))}
                        <select disabled={!draft} value={f[k]?.unit || ''} onChange={e => upd('formations', p.formations.map((x, j) => (j === i ? { ...x, [k]: { ...(x[k] || {}), unit: e.target.value || null } } : x)))}><option value="">unit?</option><option>sg</option><option>ppg</option><option>psi/ft</option></select></td>)}
                    {draft && <td><button type="button" className="ra-link" onClick={() => upd('formations', p.formations.filter((_, j) => j !== i))}>remove</button></td>}</tr>)}</tbody></table>
                {draft && <button type="button" className="ra-link" onClick={() => upd('formations', [...(p.formations || []), { name: '', top_md: null, base_md: null }])}>+ formation</button>}</Card>
        </div>
        {draft && <div className="ra-config-bar">
            <label className="ra-field"><span>Effective from (blank = now)</span><input type="datetime-local" value={eff} onChange={e => setEff(e.target.value)} /></label>
            <label className="ra-check"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} /> I have reviewed every value, unit, depth basis and flag against the approved document</label>
            <button type="button" className="is-primary" disabled={!reviewed} onClick={activate}>Activate revision</button>
        </div>}
    </div>;
}

function WellProgramme() {
    const { sel, mode, role, src } = useEffective();
    const q = useApiGet('/analytics/programme', sel.well ? { well: sel.well } : {}, [sel.well]);
    const [current, setCurrent] = useState(null);
    const [msg, setMsg] = useState('');
    const well = (src.data?.wells || []).find(w => w.ref === sel.well);
    const isAdmin = role === 'admin';
    const revs = q.data?.revisions || [];
    const shown = current ? revs.find(r => r.id === current) : (q.data?.active || revs[0]);
    const newDraft = async copy => { setMsg(''); try { const r = await apiPost('/analytics/programme/draft', { well: sel.well, copy_from: copy || null }); setCurrent(r.id); q.reload(); } catch (e) { setMsg(apiErr(e)); } };
    const upload = async e => {
        const file = e.target.files?.[0]; if (!file) return;
        setMsg('Importing…');
        const fd = new FormData(); fd.append('file', file);
        try { const { data } = await api.post('/analytics/programme/import', fd, { params: { well: sel.well } }); setCurrent(data.id); setMsg(`Imported into draft r${data.revision}. ${(data.notes || []).join(' ')} Review before activation.`); q.reload(); }
        catch (err) { setMsg(apiErr(err)); }
        e.target.value = '';
    };
    if (q.loading && !q.data) return <Empty>Loading…</Empty>;
    if (q.error) return <Empty>{q.error}</Empty>;
    return <div>
        <div className="ra-config-bar">
            <span>Well <b>{well?.name || sel.well || 'none'}</b> · {mode === 'demo' ? 'DEMO sample programme (read-only, labelled SAMPLE)' : 'One programme per well, kept as revisions. Imports always create a draft; nothing is activated without review.'}</span>
            {mode !== 'demo' && isAdmin && sel.well && <>
                <button type="button" onClick={() => newDraft(null)}>New blank draft</button>
                {shown && <button type="button" onClick={() => newDraft(shown.id)}>Copy r{shown.revision} to new draft</button>}
                <label className="ra-file">Import GTO (.json / .csv / .pdf)<input type="file" accept=".json,.csv,.pdf" onChange={upload} /></label>
                <button type="button" onClick={downloadTemplate}>Section CSV template</button>
            </>}
            {msg && <b>{msg}</b>}
        </div>
        {mode !== 'demo' && !sel.well && <Empty>Create the well on the Well page first, then select it above.</Empty>}
        {revs.length > 0 && <div className="ra-chips">{revs.map(r => <button type="button" key={r.id} aria-pressed={shown?.id === r.id} onClick={() => setCurrent(r.id)}>r{r.revision} {r.status}{r.effective_from ? ` · ${fmtDate(r.effective_from)}` : ''}</button>)}</div>}
        {shown ? <ProgrammeEditor key={shown.id || 'demo'} rec={shown.id ? shown : { ...shown, id: 0, status: 'active' }} units={q.data.units || {}} ro={mode === 'demo' || !isAdmin} onSaved={() => q.reload()} />
            : mode !== 'demo' && sel.well && <Empty>No programme for this well yet. Create a blank draft or import the approved GTO.</Empty>}
    </div>;
}

// ------------------------------------------------------------------ records
const REC_FORMS = {
    equipment: { label: 'Bit / BHA / pumps', when: 'When equipment changes (new bit run, BHA, nozzles or liner change).', fields: [['bit_run', 'Bit run no.', 'number'], ['bit_size_in', 'Bit size (in)', 'number'], ['bit_type', 'Bit type (e.g. PDC, TCI roller cone)', 'text'], ['manufacturer', 'Manufacturer', 'text'], ['serial', 'Bit serial', 'text'], ['iadc_code', 'IADC classification code (e.g. M323 / 437)', 'text'],
        ['tfa_in2', 'Nozzle TFA (in²)', 'number'], ['dp_od_in', 'Drill pipe OD (in)', 'number'], ['dp_id_in', 'Drill pipe ID (in)', 'number'], ['dc_od_in', 'Collar/BHA OD (in)', 'number'], ['dc_id_in', 'Collar/BHA ID (in)', 'number'],
        ['bha_length_m', 'BHA length (m)', 'number'], ['liner_in', 'Pump liner (in)', 'number'], ['stroke_in', 'Pump stroke (in)', 'number'], ['pump_eff_pct', 'Pump volumetric efficiency (%)', 'number'], ['bha', 'BHA description', 'text'], ['dull_grade', 'IADC dull grade at pull-out (I-O-DC-L-B-G-OC-RP) — enter as a new record with the same bit run no.; ends the run', 'text'],
        ['components', 'String components below drill pipe, bit first — one per line: kind, name, OD in, ID in, length m[, weight kg/m][, blade OD in]. kind = bit, bha, dc or hwdp', 'components']] },
    mud_check: { label: 'Mud checks', when: 'Each time mud properties are measured. Date & time = when the sample was measured; it applies from that time forward only (earlier calculations are not changed). Fann dial readings at 600/300 rpm are preferred for pipe rheology and 100/3 rpm for the annulus; PV/YP is used only when Fann readings are absent.',
        fields: [['mud_weight_sg', 'Mud weight (sp.gr) — required', 'number'], ['funnel_viscosity_s', 'Funnel viscosity (s)', 'number'], ['fluid_loss_ml', 'Fluid loss (ml)', 'number'], ['pv_cp', 'PV (cP)', 'number'], ['yp_lb100ft2', 'YP (lb/100ft²)', 'number'],
            ['fann_600', 'Fann 600 rpm (dial)', 'number'], ['fann_300', 'Fann 300 rpm', 'number'], ['fann_200', 'Fann 200 rpm', 'number'], ['fann_100', 'Fann 100 rpm', 'number'], ['fann_6', 'Fann 6 rpm', 'number'], ['fann_3', 'Fann 3 rpm', 'number'],
            ['temperature_c', 'Rheology test temperature (°C)', 'number'], ['sample_location', 'Sample location (flowline, suction, pit…)', 'text'], ['fluid_system', 'Fluid system', 'text'],
            ['gel_0_3', 'Gel 0/3', 'number'], ['gel_10_30', 'Gel 10/30', 'number'], ['ph', 'pH', 'number']] },
    survey: { label: 'Surveys', when: 'After each accepted directional survey. MD is required. A station re-entered at the same MD replaces the earlier one (latest revision wins). TVD, N/S, E/W, DLS and vertical section are calculated by minimum curvature on the Well management tab — do not enter them.',
        fields: [['inc', 'Inclination (°) — 0 to 180', 'number'], ['azi', 'Azimuth (°) — 0 to <360', 'number'], ['north_ref', 'North reference', ['', 'True', 'Grid', 'Magnetic']], ['source', 'Source (MWD, gyro, multishot…)', 'text'], ['revision', 'Survey revision', 'text'], ['tool', 'Tool / run reference', 'text'], ['tvd', 'TVD reported by the survey company (m, optional — reference only)', 'number']] },
    wellbore: { label: 'Wellbore / sidetrack', when: 'Once per wellbore: the main bore at spud, and each sidetrack when it is planned or kicked off. Date & time = when the wellbore becomes effective.',
        fields: [['wellbore_id', 'Wellbore ID (unique)', 'text'], ['name', 'Wellbore name', 'text'], ['status', 'Status', ['', 'planned', 'actual']], ['parent_id', 'Parent wellbore ID (sidetracks only)', 'text'], ['kickoff_md', 'Kick-off MD (m, sidetracks)', 'number'], ['vs_azimuth_deg', 'Vertical-section azimuth (°)', 'number']] },
    casing: { label: 'Casing / liner (installed)', when: 'When a casing or liner has been run and landed. Enter the shoe MD in the MD field and the date/time it was landed. Installed casing replaces the programme (planned) casing in hydraulics, cuttings transport and torque & drag from that time.',
        fields: [['name', 'Name (e.g. 9 5/8" intermediate)', 'text'], ['string_type', 'Type', ['casing', 'liner']], ['status', 'Status', ['installed', 'planned']], ['od_in', 'OD (in)', 'number'], ['id_in', 'ID (in)', 'number'], ['drift_in', 'Drift (in)', 'number'],
            ['grade', 'Grade', 'text'], ['weight_ppf', 'Weight (lb/ft)', 'number'], ['top_md', 'Top MD (m; 0 for casing to surface, hanger depth for a liner)', 'number']] },
    rig_equipment: { label: 'Rig, pumps & surface lines', when: 'Initially and after any equipment change (liner change, new hose, top drive change). The latest record applies from its date. Liner/stroke/efficiency here override those in the bit/BHA record. Missing values stay missing — nothing is assumed as zero.',
        fields: [['drive_type', 'Rotary system (top drive / kelly)', 'text'], ['block_weight_t', 'Travelling block + top drive weight (t)', 'number'], ['hook_rating_t', 'Hook load rating (t)', 'number'], ['top_drive_torque_knm', 'Top drive continuous torque rating (kNm)', 'number'],
            ['pump_count', 'Number of mud pumps', 'number'], ['pump_type', 'Pump type', ['', 'triplex', 'duplex']], ['liner_in', 'Pump liner (in)', 'number'], ['stroke_in', 'Pump stroke (in)', 'number'], ['pump_eff_pct', 'Volumetric efficiency (%)', 'number'], ['pump_rating_psi', 'Pump pressure rating (psi)', 'number'],
            ['surface_lines', 'Surface lines from pump to top drive — one per line: name, length m, ID in', 'lines'], ['spec_source', 'Specification source (data sheet / survey)', 'text']] },
    benchmark: { label: 'Performance benchmarks', when: 'When an approved benchmark is issued or revised. Date & time = effective from. Only records marked approved are applied (rig-performance ILT, stand and trip sheets); drafts are stored but never used. Benchmarks are performance references — they are separate from safety/operating limits in Thresholds.',
        fields: [['metric', 'Metric', ['', 'connection_s', 'pre_connection_s', 'post_connection_s', 'w2w_s', 'stand_time_s', 'trip_in_mph', 'trip_out_mph', 'trip_in_stand_s', 'trip_out_stand_s']], ['value', 'Value (s for times, m/hr for trip rates)', 'number'],
            ['hole', 'Applies to', ['any', 'cased', 'open']], ['hole_size_in', 'Hole size (in, blank = all sizes)', 'number'], ['approval', 'Approval', ['draft', 'approved']], ['approved_by', 'Approved by', 'text'], ['source', 'Source / approval reference (required)', 'text']] },
    event: { label: 'Events / NPT / transfers', when: 'When an event, NPT period or tank transfer occurs.', fields: [['category', 'Category', ['NPT', 'Tank transfer', 'Operation', 'Observation', 'Other']], ['reason', 'NPT reason (for NPT)', ['', ...NPT_REASONS]], ['duration_s', 'Duration (s)', 'number'], ['text', 'Description', 'text']] },
    ppfg: { label: 'PP/FG profile', when: 'When an approved pore-pressure / fracture-gradient profile is issued. The latest record applies from its date; the GTO stays a planning reference.',
        fields: [['points', 'Profile — one line per depth: MD m, pore pressure, fracture gradient (gradient unit below)', 'table:md,pp_sg,fg_sg'], ['unit', 'Gradient unit', ['sg', 'ppg']],
            ['revision', 'Revision', 'text'], ['source', 'Source document (required)', 'text'], ['approved_by', 'Approved by (required)', 'text']] },
    fit: { label: 'LOT / FIT', when: 'After each leak-off or formation-integrity test. Enter the casing-shoe MD above.', fields: [['test_type', 'Test type', ['LOT', 'FIT']], ['emw_sg', 'Equivalent mud weight (sp.gr)', 'number'], ['notes', 'Notes', 'text']] },
    psd: { label: 'Cuttings PSD', when: 'When a particle-size distribution of cuttings is measured (sieve or laser).', fields: [['bins', 'One line per size class: size µm, % by mass', 'table:size_um,pct'], ['sample_point', 'Sample point', 'text'], ['method', 'Method', 'text']] },
    calibration: { label: 'Sensor calibrations', when: 'After a sensor is calibrated on the rig (record only - nothing is written to the PLC or sensor).', fields: [['tag', 'Sensor tag (as in Modbus configuration)', 'text'], ['result', 'Result', ['Pass', 'Adjusted', 'Fail']], ['interval_days', 'Calibration interval (days)', 'number'], ['certificate', 'Certificate / reference', 'text'], ['notes', 'Notes', 'text']] },
};

function Records() {
    const { sel, role } = useEffective();
    const [kind, setKind] = useState(() => { try { const k = window.sessionStorage.getItem('ra.records.kind'); window.sessionStorage.removeItem('ra.records.kind'); return REC_FORMS[k] ? k : 'equipment'; } catch { return 'equipment'; } });
    const q = useApiGet('/analytics/records', { well: sel.well || undefined, kind }, [sel.well, kind]);
    const [f, setF] = useState({});
    const [when, setWhen] = useState('');
    const [md, setMd] = useState('');
    const [msg, setMsg] = useState('');
    const form = REC_FORMS[kind];
    const canEdit = ['admin', 'operator'].includes(role);
    const save = async e => {
        e.preventDefault(); setMsg('');
        const t = new Date(when).getTime() / 1000;
        if (!Number.isFinite(t)) return setMsg('Enter the date and time.');
        const payload: any = {};
        let compErr = '';
        form.fields.forEach(([k, , type]) => {
            const v = f[k]; if (v === undefined || v === '') return;
            if (typeof type === 'string' && type.startsWith('table:')) {
                const keys = type.slice(6).split(',');
                const list = String(v).split(/\n+/).map(x => x.trim()).filter(Boolean).map((line, i) => {
                    const nums = line.split(/[,;\t ]+/).filter(Boolean).map(Number);
                    if (nums.length !== keys.length || nums.some(x => !Number.isFinite(x))) compErr = compErr || `Line ${i + 1}: expected ${keys.length} numbers.`;
                    return Object.fromEntries(keys.map((k2, j) => [k2, nums[j]]));
                });
                payload[k] = list;
                return;
            }
            if (type === 'components') {
                const list = String(v).split(/\n+/).map(x => x.trim()).filter(Boolean).map((line, i) => {
                    const [kd, name, od, idd, len, w, blade] = line.split(',').map(x => x.trim());
                    const n = x => (x === undefined || x === '' ? null : Number(x));
                    const c = { kind: (kd || '').toLowerCase(), name, od_in: n(od), id_in: n(idd), length_m: n(len), weight_kgpm: n(w), blade_od_in: n(blade) };
                    if (!['bit', 'bha', 'dc', 'hwdp'].includes(c.kind) || !name || !Number.isFinite(c.od_in) || !Number.isFinite(c.length_m)
                        || [c.id_in, c.weight_kgpm, c.blade_od_in].some(x => x !== null && !Number.isFinite(x))) compErr = compErr || `Component line ${i + 1} is not valid.`;
                    return c;
                });
                payload[k] = list;
                return;
            }
            if (type === 'lines') {
                payload[k] = String(v).split(/\n+/).map(x => x.trim()).filter(Boolean).map((line, i) => {
                    const [name, len, idd] = line.split(',').map(x => x.trim());
                    const c = { name, length_m: Number(len), id_in: Number(idd) };
                    if (!name || !(c.length_m > 0) || !(c.id_in > 0)) compErr = compErr || `Surface line ${i + 1}: enter name, length m, ID in.`;
                    return c;
                });
                return;
            }
            payload[k] = type === 'number' ? Number(v) : v;
        });
        if (compErr) return setMsg(compErr);
        if (kind === 'ppfg' && payload.unit === 'ppg' && Array.isArray(payload.points)) payload.points = payload.points.map(x => ({ md: x.md, pp_sg: x.pp_sg / 8.33, fg_sg: x.fg_sg / 8.33 }));
        if (kind === 'ppfg') delete payload.unit;
        try { await apiPost('/analytics/records', { kind, well: sel.well, event_time: t, md: md === '' ? null : Number(md), payload }); setF({}); setMsg('Saved.'); q.reload(); }
        catch (err) { setMsg(apiErr(err)); }
    };
    const voidIt = async id => { const reason = window.prompt('Reason for voiding this record?'); if (!reason) return; try { await apiPost(`/analytics/records/${id}/void`, { reason }); q.reload(); } catch (err) { setMsg(apiErr(err)); } };
    const items = q.data?.items || [];
    return <div>
        <div className="ra-chips">{Object.entries(REC_FORMS).map(([k, v]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setF({}); }}>{v.label}</button>)}</div>
        <div className="ra-grid ra-grid-ov">
            <Card title={`${form.label} — ${items.length} record(s)`} info={form.when}>
                {items.length ? <div className="ra-table-wrap ra-scroll-400"><table className="ra-table">
                    <thead><tr><th>Time</th><th>MD</th>{form.fields.map(([k, l]) => <th key={k}>{k === 'components' ? 'Components' : l}</th>)}<th>By</th>{canEdit && <th />}</tr></thead>
                    <tbody>{items.map((r, i) => <tr key={r.id || `s${i}`}><td>{fmtTime(r.event_time, true)}</td><td>{fmt(r.md, 1)}</td>
                        {form.fields.map(([k]) => <td key={k}>{Array.isArray(r.payload[k]) ? `${r.payload[k].length} item(s)` : typeof r.payload[k] === 'number' ? fmt(r.payload[k], 2) : r.payload[k] ?? ''}</td>)}
                        <td>{r.source === 'demo' ? <Badge tone="info">simulated</Badge> : r.created_by}</td>
                        {canEdit && <td>{r.id ? <button type="button" className="ra-link" onClick={() => voidIt(r.id)}>void</button> : ''}</td>}</tr>)}</tbody>
                </table></div> : <Empty>{q.error || 'No records for this well.'}</Empty>}
            </Card>
            <Card title={`Add ${form.label.toLowerCase()}`} info={form.when}>
                <p className="ra-foot ra-instr">{form.when}</p>
                {!canEdit ? <p className="ra-foot">Operators and administrators can add records.</p> : !sel.well ? <Empty>Select a well.</Empty> : <form onSubmit={save} className="ra-fields">
                    <label className="ra-field"><span>Date & time</span><input type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} required /></label>
                    <label className="ra-field"><span>{kind === 'benchmark' ? 'Effective from = date & time above. MD (m, not used)' : `MD (m)${kind === 'survey' ? ' — required' : kind === 'fit' || kind === 'casing' ? ' — shoe, required' : ''}`}</span><input type="number" step="any" value={md} onChange={e => setMd(e.target.value)} required={['survey', 'fit', 'casing'].includes(kind)} /></label>
                    {form.fields.map(([k, l, type]) => <label className="ra-field" key={k}><span>{l}</span>{Array.isArray(type)
                        ? <select value={f[k] ?? ''} onChange={e => setF({ ...f, [k]: e.target.value })}>{type.map(o => <option key={o} value={o}>{o || '—'}</option>)}</select>
                        : typeof type === 'string' && type.startsWith('table:') ? <textarea rows={6} placeholder={type === 'table:md,pp_sg,fg_sg' ? '0, 1.03, 1.42\n1000, 1.06, 1.51\n2000, 1.10, 1.58' : '75, 4.5\n150, 12\n425, 30\n850, 28'} value={f[k] ?? ''} onChange={e => setF({ ...f, [k]: e.target.value })} />
                        : type === 'lines' ? <textarea rows={4} placeholder={'Standpipe, 35, 3.826\nRotary hose, 20, 3.0\nGooseneck / wash pipe, 8, 3.0'} value={f[k] ?? ''} onChange={e => setF({ ...f, [k]: e.target.value })} />
                        : type === 'components' ? <textarea rows={6} placeholder={'bit, Bit 8 1/2 PDC, 8.5, , 0.3\nbha, Mud motor, 6.75, , 8.0, 160\nbha, Stabilizer, 6.5, 2.8125, 1.5, , 8.375\ndc, Drill collars, 6.5, 2.8125, 112\nhwdp, HWDP 5, 5.0, 3.0, 140, 73.5'} value={f[k] ?? ''} onChange={e => setF({ ...f, [k]: e.target.value })} />
                        : <input type={type} step="any" value={f[k] ?? ''} onChange={e => setF({ ...f, [k]: e.target.value })} />}</label>)}
                    <div className="ra-actions"><button type="submit" className="is-primary">Save record</button>{msg && <span>{msg}</span>}</div>
                </form>}
            </Card>
        </div>
    </div>;
}

// ------------------------------------------------------------------ requirements
const ST_TONE = { available: 'ok', unverified: 'warn', missing: 'bad', unmapped: 'bad', 'not implemented': 'muted' };
const FEAT_TONE = { Enabled: 'ok', 'Enabled — partial': 'info', 'Enabled — unverified inputs': 'warn', Blocked: 'bad' };
const TYPE_FILTERS = [['all', 'All inputs'], ['auto', 'A. Automatic (PLC / historian)'], ['manual', 'B. Manual measurements'], ['config', 'B. Engineering configuration']];

function Requirements() {
    const { mode } = useEffective();
    const [scope, setScope] = useState('real');
    const [typ, setTyp] = useState('all');
    const [onlyOpen, setOnlyOpen] = useState(false);
    const q = useApiGet('/analytics/requirements/detail', { scope }, [scope]);
    const d = q.data;
    const inputs = (d?.inputs || []).filter(i => (typ === 'all' || i.type === typ) && (!onlyOpen || i.status !== 'available'));
    return <div>
        <div className="ra-config-bar"><span>Evaluate:&nbsp;
            <span className="ra-chips">{[['real', 'Real configuration'], ['current', mode === 'demo' ? 'Demo (simulated)' : 'Active mode']].map(([v, l]) =>
                <button key={v} type="button" aria-pressed={scope === v} onClick={() => setScope(v)}>{l}</button>)}</span>
            {d && <> · {d.simulated ? <Badge tone="demo">DEMO MODE — SIMULATED DATA (not a real-data validation)</Badge> : <Badge tone="ok">REAL</Badge>} · well {d.well || 'none'} · rig {d.rig}
                · {Object.entries(d.counts).map(([k, v]) => `${v} ${k}`).join(' · ')}</>}</span></div>
        {!d ? <Empty>{q.error || 'Loading…'}</Empty> : <>
            {d.note && <p className="ra-note">{d.note}</p>}
            {d.db_ok === false && <div className="ra-error">Historian unavailable: tag status cannot be checked ({d.db_error}).</div>}
            <div className="ra-grid ra-grid-2">
                <Card title="Enter these first — basic analytics" info="The minimum set that turns on state detection, footage/ROP, hydraulics/ECD, hole cleaning, T&D and trip sheets. Calculated values (ROP, ECD, scores, efficiencies) are never entered.">
                    <table className="ra-table"><thead><tr><th>#</th><th>Input</th><th>Status</th><th>Where</th><th>When</th></tr></thead>
                        <tbody>{d.enter_first.map((x, i) => <tr key={x.id}><td>{i + 1}</td><td><b>{x.label}</b><div className="ra-evidence">{x.detail}</div></td>
                            <td><Badge tone={ST_TONE[x.status]}>{x.status}</Badge></td><td className="ra-evidence">{x.where}</td><td className="ra-evidence">{x.when}</td></tr>)}</tbody></table>
                </Card>
                <Card title="Readiness by page / feature" info="Blocked = a required input is missing or unmapped. Unverified = running on inputs whose unit/scaling is not engineering-confirmed or on factory defaults. Partial = optional inputs missing (some outputs shown as n/a).">
                    <div className="ra-table-wrap ra-scroll-400"><table className="ra-table"><thead><tr><th>Page › subpage</th><th>Feature</th><th>Status</th><th>Missing / to confirm</th><th>Blocked if missing</th></tr></thead>
                        <tbody>{d.features.map((f, i) => <tr key={i}><td>{f.page}{f.subpage !== '—' ? ` › ${f.subpage}` : ''}</td><td><b>{f.feature}</b></td>
                            <td><Badge tone={FEAT_TONE[f.status] || 'muted'}>{f.status}</Badge></td>
                            <td className="ra-evidence">{[...f.missing_required.map(x => `required: ${x}`), ...f.unverified_required.map(x => `confirm: ${x}`), ...f.missing_optional.map(x => `optional: ${x}`)].join('; ') || '—'}</td>
                            <td className="ra-evidence">{f.blocked_if_missing}</td></tr>)}</tbody></table></div>
                </Card>
            </div>
            <Card title="Detailed input requirements" info="Every input the calculations read: type, tag or configuration field, unit, where to enter it, when to update it, validation, effective time / revision handling and live status.">
                <div className="ra-actions"><span className="ra-chips">{TYPE_FILTERS.map(([v, l]) => <button key={v} type="button" aria-pressed={typ === v} onClick={() => setTyp(v)}>{l}</button>)}</span>
                    <label className="ra-check"><input type="checkbox" checked={onlyOpen} onChange={e => setOnlyOpen(e.target.checked)} /> only items that need action</label></div>
                <div className="ra-table-wrap ra-scroll-600"><table className="ra-table ra-req">
                    <thead><tr><th>Input</th><th>Type</th><th>Tag / configuration field</th><th>Unit</th><th>Where to enter</th><th>When</th><th>Validation · effective time</th><th>Status</th><th>Used by (blocked if missing)</th></tr></thead>
                    <tbody>{inputs.map(i => <tr key={i.id}><td><b>{i.label}</b></td><td className="ra-evidence">{i.type_label}</td>
                        <td className="ra-mono">{i.source}{i.conversion ? <div className="ra-evidence">{i.conversion}</div> : null}</td><td>{i.unit}</td>
                        <td className="ra-evidence">{i.where}</td><td className="ra-evidence">{i.when}</td><td className="ra-evidence">{i.validation}{i.effective ? ` · ${i.effective}` : ''}</td>
                        <td><Badge tone={ST_TONE[i.status]}>{i.status}</Badge><div className="ra-evidence">{i.detail}</div></td><td className="ra-evidence">{i.used_by}</td></tr>)}</tbody>
                </table></div>
            </Card>
            <div className="ra-grid ra-grid-2">
                <Card title="C. Calculated by the application — never enter these">
                    <table className="ra-table"><thead><tr><th>Result</th><th>Shown on</th><th>Calculated from</th></tr></thead>
                        <tbody>{d.groups.C_calculated.map(c => <tr key={c.name}><td><b>{c.name}</b></td><td className="ra-evidence">{c.page}</td><td className="ra-evidence">{c.from}</td></tr>)}</tbody></table>
                </Card>
                <Card title="D. Not implemented or needs model validation">
                    <table className="ra-table"><tbody>{d.groups.D_not_implemented.map(x => <tr key={x.item}><td><b>{x.item}</b></td><td className="ra-evidence">{x.detail}</td></tr>)}</tbody></table>
                </Card>
            </div>
        </>}
    </div>;
}

const VERIFY_KEYS = [['wob', 'WOB', 'WOB register: klbf × 0.453592 → t'], ['rpm', 'RPM', 'RPM register: × 1'], ['total_vol', 'Total volume', 'TOTAL_VOL: × 1.008987 → m³'],
    ['gain_loss', 'Gain/loss', 'GAIN_LSS: × 0.158987 → m³']];

function UnitVerification() {
    const { sel, mode, role } = useEffective();
    const q = useApiGet('/analytics/config', sel.rig ? { rig: sel.rig } : {}, [sel.rig]);
    const [f, setF] = useState(null);
    const [msg, setMsg] = useState('');
    useEffect(() => { if (q.data) setF({ ...(q.data.effective.unit_verification || {}) }); }, [q.data]);
    if (!q.data || !f) return <Card title="Sensor unit verification"><Empty>{q.error || 'Loading…'}</Empty></Card>;
    const ro = role !== 'admin';
    const set = (k, fld, v) => setF({ ...f, [k]: { ...(f[k] || {}), [fld]: v } });
    const save = async () => {
        setMsg('');
        try {
            const clean = Object.fromEntries(Object.entries(f).filter(([, v]: any) => v && String(v.by || '').trim() && String(v.reference || '').trim()));
            await apiPut('/analytics/config', { ...q.data.effective, unit_verification: clean }, sel.rig ? { rig: sel.rig } : undefined);
            setMsg('Saved as a new configuration revision.'); q.reload();
        } catch (e) { setMsg(apiErr(e)); }
    };
    return <Card title="Sensor unit verification" info="Engineering confirmation that a register's unit and scaling are correct (checked against the DAQ setup sheet or a calibration). Until confirmed, features using the tag show 'unverified'. Torque is confirmed by setting the torque unit in Thresholds › Depth, ROP & MSE. Nothing is written to the PLC.">
        {mode === 'demo' && <p className="ra-note">Demo mode is active: a confirmation saved here goes to the demo configuration only. Real confirmations are saved after exiting demo mode.</p>}
        <table className="ra-table"><thead><tr><th>Signal</th><th>Acquisition scaling</th><th>Verified by</th><th>Reference (certificate / setup sheet)</th><th>Date</th></tr></thead>
            <tbody>{VERIFY_KEYS.map(([k, l, sc]) => <tr key={k}><td><b>{l}</b></td><td className="ra-evidence">{sc}</td>
                {['by', 'reference', 'date'].map(fld => <td key={fld}><input disabled={ro} type={fld === 'date' ? 'date' : 'text'} maxLength={120} value={f[k]?.[fld] || ''} onChange={e => set(k, fld, e.target.value)} /></td>)}</tr>)}</tbody></table>
        {!ro ? <div className="ra-actions"><button type="button" className="is-primary" onClick={save}>Save verification</button>{msg && <span>{msg}</span>}</div>
            : <p className="ra-foot">Administrators confirm units.</p>}
    </Card>;
}

function LocalModelCard() {
    const { role } = useEffective();
    const q = useApiGet('/analytics/assistant/status', {}, []);
    const [f, setF] = useState(null);
    const [msg, setMsg] = useState('');
    useEffect(() => { if (q.data) setF({ ...q.data.config }); }, [q.data]);
    if (!q.data || !f) return <Card title="Ask DrillBit Twin — local assistant"><Empty>{q.error || 'Loading…'}</Empty></Card>;
    const ro = role !== 'admin';
    const save = async () => {
        setMsg('');
        try { const r = await apiPut('/analytics/assistant/config', { ...f, timeout_s: Number(f.timeout_s) || 90, log_retention_days: Number(f.log_retention_days) || 30 }); setMsg(r.status.available ? 'Saved — model reachable.' : `Saved — ${r.status.reason}`); q.reload(); }
        catch (e) { setMsg(apiErr(e)); }
    };
    const st = q.data.llm, dc = q.data.docs;
    const ov = !!f.override_runtime;
    return <Card title="Ask DrillBit Twin — local assistant" info="The assistant is read-only. Every number is calculated by the analytics backend. The local model (installed with the offline AI bundle and started by the launcher on 127.0.0.1) only interprets questions and words answers. Without it the assistant runs in limited mode. Public internet addresses are refused; nothing is downloaded.">
        <table className="ra-table"><tbody>
            <tr><th>Status</th><td className={st.available ? '' : 'ra-warn'}>{st.available ? `Local model running at ${st.endpoint}${st.model ? ` (${st.model})` : ''}` : st.reason}</td></tr>
            <tr><th>Model source</th><td>{f.managed ? 'Installed offline bundle, started by the launcher (data\\ai\\runtime.json)' : 'Not installed — see the offline AI bundle installation guide'}</td></tr>
            <tr><th>Approved documents</th><td>{dc.folder}{!dc.folder_exists && ' (folder not created yet)'} — {dc.documents.length} file(s){dc.pdf_supported ? '' : '; PDF support not installed'}. Built-in guide: {dc.builtin_chunks} sections.
                {dc.documents.filter(d => d.error).map(d => <div key={d.file} className="ra-warn">{d.file}: {d.error}</div>)}</td></tr>
            <tr><th>Log retention (days)</th><td><input disabled={ro} type="number" min={1} max={365} value={f.log_retention_days ?? 30} onChange={e => setF({ ...f, log_retention_days: e.target.value })} /> logs\assistant — questions and answers are redacted for passwords/tokens</td></tr>
            <tr><th>Word answers with the model</th><td><input type="checkbox" disabled={ro} checked={f.word_answers !== false} onChange={e => setF({ ...f, word_answers: e.target.checked })} /> off = faster; answers show the calculated text only</td></tr>
            <tr><th>Use a different local server</th><td><input type="checkbox" disabled={ro} checked={ov} onChange={e => setF({ ...f, override_runtime: e.target.checked })} /> only if the packaged model is not used</td></tr>
            {ov && <>
                <tr><th>Enabled</th><td><input type="checkbox" disabled={ro} checked={!!f.enabled} onChange={e => setF({ ...f, enabled: e.target.checked })} /></td></tr>
                <tr><th>Server type</th><td><select disabled={ro} value={f.api} onChange={e => setF({ ...f, api: e.target.value })}><option value="openai">llama.cpp / OpenAI-compatible</option><option value="ollama">Ollama</option></select></td></tr>
                <tr><th>Endpoint</th><td><input disabled={ro} value={f.endpoint || ''} maxLength={200} onChange={e => setF({ ...f, endpoint: e.target.value })} /></td></tr>
                <tr><th>Model name</th><td><input disabled={ro} value={f.model || ''} maxLength={120} onChange={e => setF({ ...f, model: e.target.value })} /></td></tr>
                <tr><th>Allow private-network server</th><td><input type="checkbox" disabled={ro} checked={!!f.allow_private_network} onChange={e => setF({ ...f, allow_private_network: e.target.checked })} /> (default: this PC only)</td></tr>
                <tr><th>Timeout (s)</th><td><input disabled={ro} type="number" min={5} max={180} value={f.timeout_s ?? 60} onChange={e => setF({ ...f, timeout_s: e.target.value })} /></td></tr>
            </>}
        </tbody></table>
        {!ro ? <div className="ra-actions"><button type="button" className="is-primary" onClick={save}>Save</button>{msg && <span>{msg}</span>}</div> : <p className="ra-foot">Administrators change these settings.</p>}
    </Card>;
}

export default function RigConfig() {
    const analytics = useRigAnalytics();
    const [tab, setTab] = useState(() => { try { return window.sessionStorage.getItem('ra.config.tab') || 'Quick setup'; } catch { return 'Quick setup'; } });
    const pick = t => { setTab(t); try { window.sessionStorage.setItem('ra.config.tab', t); } catch { /* optional */ } };
    return <RigShell title="Configure" data={analytics.data} loading={analytics.loading} error={analytics.error} refresh={analytics.refresh} selection={analytics.selection} hideSummary>
        <div className="ra-chips ra-subtabs">{SUBTABS.map(t => <button key={t} type="button" aria-pressed={tab === t} onClick={() => pick(t)}>{t}</button>)}</div>
        {tab === 'Quick setup' && <QuickSetup go={pick} />}
        {tab === 'Data source' && <DataSource />}
        {tab === 'Rig profile' && <RigProfile />}
        {tab === 'Thresholds' && <Thresholds />}
        {tab === 'Well programme' && <WellProgramme />}
        {tab === 'Well management' && <WellManagement go={pick} />}
        {tab === 'Records' && <Records />}
        {tab === 'Offset wells' && <OffsetWells />}
        {tab === 'Requirements' && <Requirements />}
    </RigShell>;
}

function OffsetWells() {
    const { sel, role, mode } = useEffective();
    const q = useApiGet('/analytics/offsets', { well: sel.well || undefined }, [sel.well]);
    const [name, setName] = useState('');
    const [text, setText] = useState('');
    const [msg, setMsg] = useState('');
    const canEdit = ['admin', 'operator'].includes(role);
    const file = e => { const f = e.target.files?.[0]; if (!f) return; const r = new FileReader(); r.onload = () => setText(String(r.result || '')); r.readAsText(f); if (!name) setName(f.name.replace(/\.csv$/i, '')); };
    const save = async e => {
        e.preventDefault(); setMsg('');
        try { const r = await apiPost('/analytics/offsets/import', { well: sel.well, name, csv: text }); setMsg(`Imported ${r.rows} rows (${r.rejected} rejected).`); setText(''); setName(''); q.reload(); }
        catch (err) { setMsg(apiErr(err)); }
    };
    const voidIt = async id => { const reason = window.prompt('Reason for removing this offset data set?'); if (!reason) return; try { await apiPost(`/analytics/offsets/${id}/void`, { reason }); q.reload(); } catch (err) { setMsg(apiErr(err)); } };
    const template = () => { const csv = (q.data?.columns || []).join(',') + '\n'; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'offset_well_template.csv'; a.click(); };
    const items = q.data?.items || [];
    return <div className="ra-grid ra-grid-ov">
        <Card title={`Offset wells for this well — ${items.length}`} info="Used by Predictive › Offset Comparison. Similarity is calculated against the current depth, hole size, formation, mud weight, inclination and bit type.">
            {items.length ? <div className="ra-table-wrap"><table className="ra-table"><thead><tr><th>Name</th><th>Rows</th><th>Depth (m)</th><th>Source</th><th>Imported</th>{canEdit && mode !== 'demo' && <th />}</tr></thead>
                <tbody>{items.map(o => <tr key={o.id || o.name}><td>{o.name}{o.simulated && <> <Badge tone="info">simulated</Badge></>}</td><td>{o.rows}</td><td>{fmt(o.md_from, 0)}–{fmt(o.md_to, 0)}</td>
                    <td>{o.simulated ? 'Demo generator' : o.source}</td><td>{o.imported_at ? `${fmtTime(o.imported_at, true)} · ${o.imported_by}` : '--'}</td>
                    {canEdit && mode !== 'demo' && <td>{o.id ? <button type="button" className="ra-link" onClick={() => voidIt(o.id)}>remove</button> : ''}</td>}</tr>)}</tbody></table></div>
                : <Empty>{q.error || 'No offset wells imported for this well.'}</Empty>}
            <p className="ra-foot">Units: {q.data?.help}</p>
        </Card>
        <Card title="Import offset well (CSV)">
            {mode === 'demo' ? <p className="ra-foot">Demo mode uses three clearly labelled simulated offset wells. Exit demo mode to import real offset data.</p>
                : !canEdit ? <p className="ra-foot">Operators and administrators can import offset wells.</p>
                : <form onSubmit={save} className="ra-fields">
                    <label className="ra-field"><span>Offset well name</span><input value={name} onChange={e => setName(e.target.value)} required /></label>
                    <label className="ra-field"><span>CSV file</span><input type="file" accept=".csv,text/csv" onChange={file} /></label>
                    <label className="ra-field"><span>or paste CSV</span><textarea rows={6} value={text} onChange={e => setText(e.target.value)} placeholder={(q.data?.columns || []).join(',')} /></label>
                    <div className="ra-actions"><button type="button" onClick={template}>Download template</button><button type="submit" className="is-primary" disabled={!text || !name}>Import</button>{msg && <span>{msg}</span>}</div>
                </form>}
        </Card>
    </div>;
}

// ------------------------------------------------------------------ well management (shared view of the well records)
const IMPORT_KINDS = [['survey', 'Surveys'], ['casing', 'Casing / liner'], ['mud_check', 'Mud checks'], ['benchmark', 'Benchmarks']];
const openRecords = (go, kind) => { try { window.sessionStorage.setItem('ra.records.kind', kind); } catch { /* optional */ } go('Records'); };

function WmImport({ well, canEdit }: { well?: any; canEdit?: any }) {
    const [kind, setKind] = useState('survey');
    const [text, setText] = useState('');
    const [res, setRes] = useState(null);
    const [msg, setMsg] = useState('');
    const file = e => { const f = e.target.files?.[0]; if (!f) return; const r = new FileReader(); r.onload = () => setText(String(r.result || '')); r.readAsText(f); e.target.value = ''; };
    const template = async () => {
        try { const { data } = await api.get(`/analytics/templates/${kind}.csv`, { responseType: 'blob' }); const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = `template_${kind}.csv`; a.click(); }
        catch (e) { setMsg(apiErr(e)); }
    };
    const parse = async () => { setMsg(''); try { setRes(await apiPost('/analytics/records/parse-csv', { kind, text })); } catch (e) { setRes(null); setMsg(apiErr(e)); } };
    const saveOk = async () => {
        let n = 0; const errs = [];
        for (const r of res.rows.filter(x => x.ok)) {
            const t = r.event_time ?? Date.now() / 1000;
            try { await apiPost('/analytics/records', { kind, well, event_time: t, md: r.md, payload: Object.fromEntries(Object.entries(r.payload).filter(([, v]) => v !== null && v !== '')) }); n += 1; }
            catch (e) { errs.push(`line ${r.line}: ${apiErr(e)}`); }
        }
        setMsg(`Saved ${n} record(s).${errs.length ? ` Not saved: ${errs.join('; ')}` : ''}`); setRes(null); setText('');
    };
    return <Card title="Import from file (review before saving)" info="Download the template, fill it in (one row per record), then check every row. Rows with issues are never saved; blank or unreadable values stay blank — nothing is guessed. Survey rows without a time use the import time.">
        <div className="ra-fields">
            <div className="ra-chips">{IMPORT_KINDS.map(([k, l]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setRes(null); }}>{l}</button>)}</div>
            <div className="ra-actions"><button type="button" onClick={template}>Download template</button><label className="ra-file">Choose CSV<input type="file" accept=".csv,text/csv" onChange={file} /></label></div>
            <textarea rows={5} value={text} onChange={e => setText(e.target.value)} placeholder="or paste CSV here (header row as in the template)" />
            <div className="ra-actions"><button type="button" disabled={!text} onClick={parse}>Check rows</button>
                {res && canEdit && <button type="button" className="is-primary" disabled={!res.ok} onClick={saveOk}>Save {res.ok} valid row(s)</button>}{msg && <span>{msg}</span>}</div>
            {res && <div className="ra-table-wrap ra-scroll-400"><table className="ra-table"><thead><tr><th>Line</th><th>MD</th><th>Time</th><th>Values</th><th>Check</th></tr></thead>
                <tbody>{res.rows.map(r => <tr key={r.line}><td>{r.line}</td><td>{fmt(r.md, 1)}</td><td>{r.event_time ? fmtTime(r.event_time, true) : '—'}</td>
                    <td className="ra-evidence">{Object.entries(r.payload).filter(([, v]) => v !== null && v !== '').map(([k, v]) => `${k} ${v}`).join(', ')}</td>
                    <td>{r.ok ? <Badge tone="ok">ok</Badge> : <span className="ra-evidence">{r.issues.join('; ')}</span>}</td></tr>)}</tbody></table></div>}
        </div>
    </Card>;
}

function WellManagement({ go }: { go?: any }) {
    const { sel, role, mode } = useEffective();
    const q = useApiGet('/analytics/well-management', sel.well ? { well: sel.well } : {}, [sel.well]);
    const canEdit = ['admin', 'operator'].includes(role);
    if (!q.data) return <Empty>{q.error || 'Loading…'}</Empty>;
    const d = q.data;
    const sim = d.source?.simulated;
    const sv = d.surveys || {};
    const cas = d.casing || {};
    const rq = d.rig_equipment;
    const lvl = { error: 'bad', flag: 'warn', info: 'muted' };
    const editBtn = kind => (canEdit ? <button type="button" className="ra-link" onClick={() => openRecords(go, kind)}>add / edit</button> : null);
    return <div>
        <div className="ra-config-bar"><span>{sim && <Badge tone="demo">DEMO MODE — SIMULATED DATA</Badge>} Well <b>{d.identity?.well_name || d.well || 'none'}</b>
            {d.depth_reference?.datum ? ` · depth datum ${d.depth_reference.datum}${d.depth_reference.datum_elevation_m != null ? ` (${fmt(d.depth_reference.datum_elevation_m, 2)} m)` : ''}` : ' · depth datum not set (Well programme › Depth reference)'}
            {` · programme ${d.programme_revision ? `r${d.programme_revision.revision} ${d.programme_revision.status}` : 'none'} · values as of ${fmtTime(d.at, true)}`}</span></div>
        <div className="ra-grid ra-grid-2">
            <Card title="Readiness — what the entered data supports" info="Each analysis lists the inputs it needs. 'Missing inputs' analyses still run where possible but show their gaps on the page instead of assuming values.">
                <div className="ra-table-wrap"><table className="ra-table"><thead><tr><th>Analysis</th><th>Status</th><th>Missing</th><th>Where shown</th></tr></thead>
                    <tbody>{d.readiness.map(r => <tr key={r.analysis}><td><b>{r.analysis}</b></td><td><Badge tone={r.status === 'Supported' ? 'ok' : 'warn'}>{r.status}</Badge></td>
                        <td className="ra-evidence">{r.missing.join('; ') || '—'}</td><td className="ra-evidence">{r.page}</td></tr>)}</tbody></table></div>
            </Card>
            <Card title="Entry schedule — what to enter, where and when" info="Live measurements arrive automatically. Everything else is entered once, per event or per change, and applies from its own date/time forward.">
                <div className="ra-table-wrap"><table className="ra-table"><thead><tr><th>Data</th><th>Where</th><th>When</th></tr></thead>
                    <tbody>{d.schedule.map(s => <tr key={s.what}><td><b>{s.what}</b></td><td className="ra-evidence">{s.where}</td><td className="ra-evidence">{s.when}</td></tr>)}</tbody></table></div>
            </Card>
            <Card title={`Wellbores (${d.wellbores.length})`} info="Main bore and sidetracks. The vertical-section azimuth set here is used for VS; otherwise Thresholds › Surveys.">
                {editBtn('wellbore')}
                {d.wellbores.length ? <table className="ra-table"><thead><tr><th>ID</th><th>Name</th><th>Status</th><th>Parent</th><th>KOP (m)</th><th>VS az (°)</th></tr></thead>
                    <tbody>{d.wellbores.map((w, i) => <tr key={i}><td>{w.wellbore_id}</td><td>{w.name}{w.simulated && <> <Badge tone="info">simulated</Badge></>}</td><td>{w.status}</td><td>{w.parent_id || '—'}</td><td>{fmt(w.kickoff_md, 1)}</td><td>{fmt(w.vs_azimuth_deg, 1)}</td></tr>)}</tbody></table>
                    : <Empty>No wellbore record. Add the main bore (and any sidetrack) so surveys and casing are tied to it.</Empty>}
            </Card>
            <Card title="Casing — installed (actual) vs programme (planned)" info={d.definitions.casing}>
                {editBtn('casing')}
                <table className="ra-table"><thead><tr><th>String</th><th>Status</th><th>OD × ID (in)</th><th>Top–shoe MD (m)</th><th>vs plan</th><th>Landed</th></tr></thead>
                    <tbody>{(cas.installed || []).map((c, i) => <tr key={`i${i}`}><td>{c.name}{c.simulated && <> <Badge tone="info">simulated</Badge></>}</td><td><Badge tone="ok">installed</Badge></td><td>{fmt(c.od_in, 3)} × {fmt(c.id_in, 3)}</td>
                        <td>{fmt(c.top_md, 1)}–{fmt(c.shoe_md, 1)}</td><td>{c.vs_plan_m != null ? `${c.vs_plan_m > 0 ? '+' : ''}${fmt(c.vs_plan_m, 1)} m` : '—'}</td><td>{fmtTime(c.t, true)}</td></tr>)}
                        {(cas.planned || []).map((c, i) => <tr key={`p${i}`}><td>{c.name || 'Programme casing'}</td><td><Badge tone="muted">planned</Badge></td><td>{fmt(c.od_in, 3)} × {fmt(c.id_in, 3)}</td><td>–{fmt(c.shoe_md, 1)}</td><td>—</td><td>hole {fmt(c.hole_in, 2)}"</td></tr>)}</tbody></table>
                {(cas.issues || []).map((x, i) => <div key={i} className="ra-error">{x.text}</div>)}
            </Card>
            <Card title={`Surveys — ${sv.stations?.length || 0} accepted stations (minimum curvature)`} info={`${sv.method}. North reference: ${sv.north_ref || 'not recorded'}. VS azimuth ${d.vs_azimuth_deg ?? 'not set'}°.`}>
                {editBtn('survey')}
                {(sv.issues || []).map((x, i) => <div key={i}><Badge tone={lvl[x.level] || 'muted'}>{x.level}</Badge> <span className="ra-evidence">{x.text}</span></div>)}
                {sv.stations?.length ? <div className="ra-table-wrap ra-scroll-400"><table className="ra-table"><thead><tr><th>MD</th><th>Inc</th><th>Azi</th><th>TVD</th><th>N/S</th><th>E/W</th><th>DLS °/30m</th><th>VS</th><th>Source / rev</th></tr></thead>
                    <tbody>{sv.stations.map(s => <tr key={s.md}><td>{fmt(s.md, 1)}</td><td>{fmt(s.inc, 2)}</td><td>{fmt(s.azi, 1)}</td><td>{fmt(s.tvd, 1)}</td><td>{fmt(s.ns, 1)}</td><td>{fmt(s.ew, 1)}</td>
                        <td>{fmt(s.dls, 2)}</td><td>{fmt(s.vs, 1)}</td><td className="ra-evidence">{[s.source, s.revision && `r${s.revision}`, s.north_ref].filter(Boolean).join(' · ') || '—'}</td></tr>)}</tbody></table></div>
                    : <Empty>No accepted surveys. TVD falls back to the programme deviation plan where one exists (labelled planned).</Empty>}
            </Card>
            <Card title="Mud reports — rheology used by hydraulics" info={d.definitions.rheology}>
                {editBtn('mud_check')}
                {d.mud.length ? <div className="ra-table-wrap ra-scroll-400"><table className="ra-table"><thead><tr><th>Time</th><th>MD</th><th>MW sg</th><th>PV/YP</th><th>Fann 600/300/100/3</th><th>Temp °C</th><th>Location</th><th>n pipe / ann</th><th>Rheology source</th></tr></thead>
                    <tbody>{d.mud.map((m, i) => <tr key={i}><td>{fmtTime(m.t, true)}{m.simulated && <> <Badge tone="info">sim</Badge></>}</td><td>{fmt(m.md, 0)}</td><td>{fmt(m.mud_weight_sg, 2)}</td><td>{fmt(m.pv_cp, 0)}/{fmt(m.yp_lb100ft2, 0)}</td>
                        <td>{[m.fann_600, m.fann_300, m.fann_100, m.fann_3].map(v => fmt(v, 0)).join('/')}</td><td>{fmt(m.temperature_c, 0)}</td><td>{m.sample_location || '—'}</td>
                        <td>{fmt(m.n_pipe, 2)} / {fmt(m.n_ann, 2)}</td><td className="ra-evidence">{m.rheology_source || 'insufficient'}</td></tr>)}</tbody></table></div>
                    : <Empty>No mud reports. Hydraulics, ECD and cuttings transport stay unavailable until a mud check with density and rheology is entered.</Empty>}
            </Card>
            <Card title="Rig, pumps & surface lines" info={d.definitions.surface}>
                {editBtn('rig_equipment')}
                {rq ? <dl className="ra-defs">
                    <dt>Effective from</dt><dd>{fmtTime(rq.t, true)}{rq.simulated && <> <Badge tone="info">simulated</Badge></>}</dd>
                    <dt>Rotary / block</dt><dd>{rq.drive_type || '—'} · block {fmt(rq.block_weight_t, 1)} t · hook rating {fmt(rq.hook_rating_t, 0)} t · TD torque {fmt(rq.top_drive_torque_knm, 0)} kNm</dd>
                    <dt>Pumps</dt><dd>{fmt(rq.pump_count, 0)} × {rq.pump_type || '—'} · liner {fmt(rq.liner_in, 2)}" · stroke {fmt(rq.stroke_in, 1)}" · eff. {fmt(rq.pump_eff_pct, 0)}% · rating {fmt(rq.pump_rating_psi, 0)} psi</dd>
                    <dt>Surface lines</dt><dd>{(rq.surface_lines || []).map(l => `${l.name} ${fmt(l.length_m, 1)} m × ${fmt(l.id_in, 3)}"`).join('; ') || 'not entered (surface losses not modelled)'}</dd>
                    <dt>Source</dt><dd>{rq.spec_source || '—'}</dd></dl>
                    : <Empty>No rig equipment record. Pump output uses the liner/stroke/efficiency in the bit/BHA record; surface losses are not modelled.</Empty>}
            </Card>
            <Card title="Bit / BHA runs" info="Each run starts with a bit/BHA record and ends with the dull grade recorded at pull-out (same bit run no.). The string geometry feeds hydraulics, torque & drag and the trip sheet.">
                {editBtn('equipment')}
                {d.runs.length ? <div className="ra-table-wrap ra-scroll-400"><table className="ra-table"><thead><tr><th>Time</th><th>Run</th><th>Bit</th><th>Serial / IADC</th><th>BHA (m / items)</th><th>Dull grade</th></tr></thead>
                    <tbody>{d.runs.map((r, i) => <tr key={i}><td>{fmtTime(r.t, true)}{r.simulated && <> <Badge tone="info">sim</Badge></>}</td><td>{r.bit_run ?? '—'}</td><td>{r.bit_size_in ? `${fmt(r.bit_size_in, 3)}" ${r.bit_type || ''}` : '—'}</td>
                        <td>{[r.serial, r.iadc_code].filter(Boolean).join(' · ') || '—'}</td><td>{fmt(r.bha_length_m, 1)}{r.components ? ` / ${r.components}` : ''}</td><td>{r.dull_grade || ''}</td></tr>)}</tbody></table></div>
                    : <Empty>No bit/BHA records.</Empty>}
            </Card>
            <Card title={`Performance benchmarks (${d.benchmarks.length})`} info={`${d.definitions.benchmark} Benchmarks are not safety limits; limits stay in Thresholds.`}>
                {editBtn('benchmark')}
                {d.benchmarks.length ? <table className="ra-table"><thead><tr><th>Metric</th><th>Value</th><th>Applies to</th><th>Approval</th><th>Effective from</th><th>Source</th></tr></thead>
                    <tbody>{d.benchmarks.map((b, i) => <tr key={i}><td>{b.label}</td><td>{fmt(b.value, 1)} {d.benchmark_metrics[b.metric]?.unit}</td><td>{b.hole}{b.hole_size_in ? ` · ${fmt(b.hole_size_in, 3)}"` : ''}</td>
                        <td><Badge tone={b.approval === 'approved' ? 'ok' : 'muted'}>{b.approval === 'approved' ? 'approved — applied' : 'draft — not applied'}</Badge></td><td>{fmtTime(b.from, true)}</td><td className="ra-evidence">{b.source}{b.simulated ? ' (simulated)' : ''}</td></tr>)}</tbody></table>
                    : <Empty>No benchmarks. Rig-performance ILT uses the single targets in Thresholds if set; otherwise ILT is not calculated.</Empty>}
            </Card>
            {mode === 'demo' ? <Card title="Import from file"><p className="ra-foot">Demo mode shows simulated records only. Exit demo mode to enter or import real well data.</p></Card>
                : sel.well ? <WmImport well={sel.well} canEdit={canEdit} /> : <Card title="Import from file"><Empty>Select a well.</Empty></Card>}
        </div>
    </div>;
}
