import type { ReactNode } from 'react';
// Page 7 — Analytics Health (Data Confidence, Analytics Accuracy, Sensor Health, Model Performance).
// Layout follows the approved reference designs. Values come from /analytics/health (services/analytics_health.py).
// Absent evidence is shown as Unknown / Not evaluated, never as healthy. Nothing here writes to PLCs or sensors.
import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, AlertOctagon, AlertTriangle, BarChart3, Boxes, CheckCircle2, Cpu, Database, Download, FileText, Gauge, GitCompare, Lightbulb,
    ListChecks, MinusCircle, RefreshCw, Server, Settings, Timer, Wifi, WifiOff, Wrench, XCircle } from 'lucide-react';
import { C, NA, Panel, TimeChart, U, useUnit } from './drillstringTabs';
import { Kpi } from './performanceTabs';
import { CheckList, Numbered, Ring, ScoreGauge } from './predictiveTabs';
import { apiErr, apiPost, downloadHealthCsv, useEffective } from './rigApi';
import { fmt, fmtTime, isNum } from './format';
import './drillstring.css';
import './performance.css';
import './predictive.css';
import './health.css';

const GRID = 'rgba(120, 160, 210, 0.14)';
const AXIS = '#9fb3c8';
const TIP = { backgroundColor: '#061325', border: '1px solid #1f6fb5', borderRadius: 4, fontSize: 11, padding: '4px 8px' };
const ST = { Healthy: ['ok', CheckCircle2, C.green], Warning: ['warn', AlertTriangle, C.yellow], Faulty: ['bad', XCircle, C.red], Offline: ['muted', WifiOff, '#94a3b8'],
    Unknown: ['muted', MinusCircle, '#64748b'] };
const SEV = { Info: 'is-info', Warning: 'is-warn', Critical: 'is-bad' };
const pct = v => (isNum(v) ? `${fmt(v, v >= 99.95 || v === 0 ? 0 : 1)}%` : '--');

function StatusCell({ s }: { s?: any }) {
    const [tone, I] = ST[s] || ['muted', MinusCircle];
    return <span className={`tx-${tone} hl-st`}><I size={13} /> {s}</span>;
}
function QBar({ v, color }: { v?: any; color?: any }) {
    return <div className="hl-qbar"><i><s style={{ width: `${Math.max(0, Math.min(100, v || 0))}%`, background: color }} /></i><b>{pct(v)}</b></div>;
}
const qColor = v => (!isNum(v) ? '#64748b' : v >= 95 ? C.green : v >= 80 ? C.yellow : v >= 50 ? C.orange : C.red);

function Modal({ title, onClose, children }: { title?: any; onClose?: (...args: any[]) => void; children?: ReactNode }) {
    return <div className="hl-modal" role="dialog" aria-modal="true" onClick={onClose}><div className="hl-modal-box" onClick={e => e.stopPropagation()}>
        <header><h3>{title}</h3><button type="button" onClick={onClose} aria-label="Close">×</button></header><div className="hl-modal-body">{children}</div></div></div>;
}

function EventsTable({ events, cols = 3, empty }: { events?: any; cols?: number; empty?: any }) {
    if (!events?.length) return <NA>{empty || 'No events recorded in this period.'}</NA>;
    return <div className="ds-table-wrap"><table className="pi-table"><thead><tr><th>Time</th><th>Event</th>{cols > 3 && <th>Source</th>}<th>Severity</th></tr></thead><tbody>
        {events.map((e, i) => <tr key={i}><td>{fmtTime(e.t)}</td><td title={e.event}>{e.event}</td>{cols > 3 && <td>{e.source}</td>}<td><span className={`hl-sev ${SEV[e.severity] || ''}`}>{e.severity}</span></td></tr>)}
    </tbody></table></div>;
}

export function HealthPageBody({ tab, tabs, data, error }: { tab?: any; tabs?: any; data?: any; error?: any }) {
    const [ref, u]: any = useUnit();
    const [params, setParams] = useSearchParams();
    const { sel } = useEffective();
    const [busy, setBusy] = useState(false);
    const go = t => { const next = new URLSearchParams(params); next.set('tab', t); setParams(next, { replace: true }); };
    const part = { 'Analytics Accuracy': 'accuracy', 'Model Performance': 'models' }[tab] || 'sensors';
    const exportIt = async () => { setBusy(true); try { await downloadHealthCsv(sel, part); } finally { setBusy(false); } };
    const Body = { 'Data Confidence': Confidence, 'Analytics Accuracy': Accuracy, 'Sensor Health': Sensors, 'Model Performance': Models }[tab] || Confidence;
    return <div className="ds-page rp-page pi-page hl-page" ref={ref} style={{ '--u': u }}>
        <nav className="ds-tabs hl-tabs" role="tablist">{tabs.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'is-active' : ''} onClick={() => go(t)}>{t}</button>)}
            <button type="button" className="hl-export" onClick={exportIt} disabled={busy || !data?.available} title="CSV with range, units, source mode and validation notes"><Download size={15} /> {busy ? 'Exporting…' : 'Export'}</button></nav>
        {data?.available && <div className="pi-statusbar"><span className={`pi-tag ${data.source?.simulated ? 'is-sim' : ''}`}>{data.source?.simulated ? 'DEMO MODE — SIMULATED DATA' : 'REAL DATA'}</span>
            <span>Period {fmtTime(data.start, true)} – {fmtTime(data.stop, true)} · expected sampling {data.settings.health_expected_interval_s} s · read-only (nothing is written to PLCs or sensors)</span></div>}
        {!data ? <NA>{error || 'Loading analytics health…'}</NA> : !data.available ? <NA>{data.reason}</NA> : <Body data={data} u={u} />}
    </div>;
}

// ================================================================== 1. DATA CONFIDENCE
function Confidence({ data, u }: { data?: any; u?: any }) {
    const cf = data.confidence, cp = cf.components;
    const span = (data.stop - data.start) * 1000;
    const crit = data.sensors.filter(s => !s.derived);
    const trend = data.bins.map(b => ({ t: b.t * 1000, q: b.quality_pct }));
    const dist = data.distribution;
    const DC = { Good: C.green, Warning: C.yellow, Bad: C.red };
    const db = data.db, fl = data.flow;
    const plc = fl.coverage_pct;
    const sensorsAvail = crit.length ? crit.reduce((s, x) => s + (x.completeness_pct || 0), 0) / crit.length : null;
    const evidence = [
        [cp.completeness_pct >= 95, `Critical-signal completeness ${pct(cp.completeness_pct)}`],
        [cp.freshness_pct === 100, `Freshness: ${pct(cp.freshness_pct)} of critical signals current`],
        [cp.validity_pct >= 99, `Validity (in range): ${pct(cp.validity_pct)}`],
        [data.gaps.length === 0, data.gaps.length ? `${data.gaps.length} telemetry gap(s) in period` : 'No telemetry gaps in period'],
        [cp.timestamp_alignment_pct === 100, `Timestamp alignment: ${pct(cp.timestamp_alignment_pct)} (no future-dated records)`],
    ];
    const flowRows = [
        [Cpu, 'PLC / DAQ (data arrival)', fl.records_per_min, null, isNum(plc) ? (plc >= 99 ? 'Normal' : plc >= 90 ? 'Degraded' : 'Poor') : 'Unknown', `coverage ${pct(plc)} of period`],
        [Wifi, 'Data collector (inferred)', fl.records_per_min, null, isNum(plc) && plc > 0 ? 'Inferred' : 'Unknown', 'no heartbeat history - inferred from data arrivals'],
        [Database, 'Historian database', null, db.latency_ms, db.ok ? (data.source?.simulated ? 'Demo' : 'Reachable') : 'Unavailable', db.error || db.scope],
        [Server, 'Analytics service', null, data.request_ms, 'Running', 'this request'],
        [Boxes, 'WITSML / OPC', null, null, 'No monitor', 'no status source configured'],
    ];
    const ftone = s => (['Normal', 'Reachable', 'Running', 'Inferred', 'Demo'].includes(s) ? 'ok' : ['Degraded'].includes(s) ? 'warn' : ['Poor', 'Unavailable'].includes(s) ? 'bad' : 'muted');
    return <div className="ds-grid">
        <div className="ds-row" style={{ gridTemplateColumns: '0.68fr 1fr 1.35fr', height: U(315) }}>
            <Panel title="Overall Data Confidence" tag={['score', 'meas']}>
                <div className="hl-conf"><ScoreGauge value={cf.score} sub={cf.score === null ? 'No critical signals' : cf.band} color={qColor(cf.score)} u={u} />
                    <ul className="hl-evidence">{evidence.map(([ok, t]: any) => <li key={t} className={ok ? 'is-ok' : 'is-warn'}>{ok ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}<span>{t}</span></li>)}</ul>
                    <p className="ds-note" title={data.definitions.confidence}>{cf.method}; {cf.critical} critical signals.</p></div>
            </Panel>
            <Panel title="Sensor Health">
                <div className="ds-table-wrap"><table className="pi-table"><thead><tr><th>Sensor</th><th>Status</th><th>Quality</th></tr></thead><tbody>
                    {crit.map(s => <tr key={s.tag} title={s.reasons.join('; ') || 'no issues found'}><td>{s.name}</td><td><StatusCell s={s.status} /></td><td><QBar v={s.quality_pct} color={qColor(s.quality_pct)} /></td></tr>)}
                </tbody></table></div>
            </Panel>
            <div className="hl-stack">
                <Panel title="Data Quality Trend" sub="(critical signals)" h={195}>
                    <TimeChart rows={trend} domain={[data.start * 1000, data.stop * 1000]} span={span} u={u} digits={1} yLeft={{ label: 'Data quality (%)', domain: [0, 100] }}
                        refs={[{ y: 95, label: 'Good ≥ 95', color: C.green }, { y: 80, label: 'Warning ≥ 80', color: C.yellow }]}
                        lines={[{ key: 'q', name: 'Mean signal quality (%)', color: C.green, connect: false }]} />
                </Panel>
                <Panel title="Data Availability" sub="(selected period)">
                    <div className="pi-rings hl-rings">
                        <Ring value={plc} label="PLC / DAQ" sub="periods with data" color={C.green} />
                        <Ring value={sensorsAvail} label="Sensors" sub="mean completeness" color={C.green} />
                        <Ring value={null} label="Edge Server" sub="Unknown - no heartbeat history" color={C.cyan} />
                        <Ring value={null} label="Database" sub={db.ok ? (isNum(db.latency_ms) ? `reachable now · ${db.latency_ms} ms; no history` : 'demo - not queried') : 'unavailable'} color={C.cyan} />
                    </div>
                </Panel>
            </div>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1fr 1fr 0.93fr', height: U(205) }}>
            <Panel title="Data Flow Status">
                <table className="pi-table"><thead><tr><th>Source</th><th>Records/min</th><th>Latency (ms)</th><th>Status</th></tr></thead><tbody>
                    {flowRows.map(([I, l, r, lat, st, why]) => <tr key={l} title={why}><td><I size={13} color={C.cyan} /> {l}</td><td>{isNum(r) ? fmt(r, 0) : '--'}</td><td>{isNum(lat) ? fmt(lat, 0) : '--'}</td>
                        <td className={`tx-${ftone(st)}`}>{st}</td></tr>)}
                </tbody></table>
                <p className="ds-note">Latency = this request's query / processing time, not end-to-end telemetry latency.</p>
            </Panel>
            <Panel title="Event Log" sub="(Latest)"><EventsTable events={data.events.slice(0, 14)} /></Panel>
            <div className="hl-stack">
                <Panel title="Data Quality Distribution" sub="(time, critical signals)" h={105}>
                    <div className="hl-dist"><div className="ds-donut"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={dist.filter(d => d.s > 0)} dataKey="s" nameKey="class" innerRadius="62%" outerRadius="96%" stroke="none" isAnimationActive={false}>
                        {dist.filter(d => d.s > 0).map(d => <Cell key={d.class} fill={DC[d.class]} />)}</Pie><Tooltip contentStyle={TIP} formatter={(v: any) => `${fmt(v / 3600, 1)} hr`} /></PieChart></ResponsiveContainer>
                        <div className="ds-donut-c"><small>Total</small><b>{fmt((data.stop - data.start) / 3600, 1)} hr</b></div></div>
                        <div className="rp-legend">{dist.map(d => <div key={d.class}><i style={{ background: DC[d.class] }} /><span>{d.class} {fmt(d.s / 3600, 1)} hr</span><b>{pct(d.pct)}</b></div>)}</div></div>
                </Panel>
                <Panel title={<><Lightbulb size={15} color={C.yellow} style={{ verticalAlign: -2 }} /> Insights</>} sub="(from checks)"><CheckList items={data.insights} /></Panel>
            </div>
        </div>
    </div>;
}

// ================================================================== 2. ANALYTICS ACCURACY
function Accuracy({ data, u }: { data?: any; u?: any }) {
    const acc = data.accuracy, ov = acc.overall;
    const span = (data.stop - data.start) * 1000;
    const checks = acc.checks;
    const ev = checks.filter(c => isNum(c.n));
    const trend = acc.trend.map(x => ({ t: x.t * 1000, overall: x.overall, independent: x.independent, model: x.model }));
    const st = acc.trend_stats;
    const dist = [['Within tolerance', ev.filter(c => c.within_pct >= 90).length, C.green], ['Partly outside', ev.filter(c => c.within_pct >= 70 && c.within_pct < 90).length, C.yellow],
        ['Out of tolerance', ev.filter(c => c.within_pct < 70).length, C.red], ['No reference', checks.length - ev.length, '#64748b']].map(([label, n, color]) => ({ label, n, color }));
    const top = [...ev].sort((a, b) => (b.mape ?? -1) - (a.mape ?? -1));
    const stTone = s => (s === 'Within tolerance' ? 'ok' : s === 'Partly outside' ? 'warn' : s === 'Out of tolerance' ? 'bad' : 'muted');
    const short = x => ({ 'Within tolerance': 'Within', 'Partly outside': 'Partly', 'Out of tolerance': 'Outside', 'No reference': 'No ref.' }[x] || x);
    const tol = c => (c.tolerance_kind === 'pct' ? `±${c.tolerance}%` : `±${c.tolerance} ${c.unit}`);
    const s0 = data.sensors;
    const vchecks = [
        ['Data timestamp sync', data.confidence.components.timestamp_alignment_pct === 100 ? 'Pass' : isNum(data.confidence.components.timestamp_alignment_pct) ? 'Warning' : 'Unknown', `${pct(data.confidence.components.timestamp_alignment_pct)} not future-dated`],
        ['Sensor range validation', s0.some(s => s.invalid_buckets) ? 'Warning' : 'Pass', `${s0.filter(s => s.invalid_buckets).length} sensor(s) with out-of-range data`],
        ['Missing data check', data.confidence.components.completeness_pct >= 95 ? 'Pass' : 'Warning', `critical completeness ${pct(data.confidence.components.completeness_pct)}`],
        ['Outlier (spike) detection', s0.some(s => s.spikes) ? 'Warning' : 'Pass', `${s0.reduce((a, s) => a + s.spikes, 0)} spike(s)`],
        ['Signal stability (stuck)', s0.some(s => s.stuck) ? 'Fail' : 'Pass', `${s0.filter(s => s.stuck).length} stuck signal(s)`],
        ['Model input validation', data.model_inputs.find(m => m.source === 'Hydraulics model inputs')?.status === 'Healthy' ? 'Pass' : 'Warning', data.model_inputs.find(m => m.source === 'Hydraulics model inputs')?.detail],
    ];
    const log = [];
    for (let i = 1; i < acc.trend.length; i += 1) {
        const a = acc.trend[i - 1].overall, b = acc.trend[i].overall;
        if (isNum(a) && isNum(b) && Math.abs(b - a) >= 10) log.push({ t: acc.trend[i].t, event: `Within-tolerance share ${b < a ? 'fell' : 'recovered'} to ${fmt(b, 0)}%`, severity: b < a ? 'Warning' : 'Info' });
    }
    checks.filter(c => c.status === 'Out of tolerance').forEach(c => log.push({ t: data.stop, event: `${c.label}: ${pct(c.within_pct)} within ${tol(c)}`, severity: 'Warning' }));
    checks.filter(c => !isNum(c.n)).forEach(c => log.push({ t: data.stop, event: `${c.label}: not evaluated - ${c.reason}`, severity: 'Info' }));
    log.sort((a, b) => b.t - a.t);
    const recs = [];
    if (!isNum(ov.within_pct)) recs.push('No independent reference in this period - accuracy cannot be determined. Enter mud checks / events with depth, the block weight and pump liner data.');
    checks.filter(c => c.status === 'Out of tolerance' || c.status === 'Partly outside').forEach(c => recs.push(`${c.label}: ${pct(c.within_pct)} within ${tol(c)} (bias ${fmt(c.bias, 2)} ${c.unit}). ${c.independent ? 'Check sensor calibration.' : 'Check model inputs; model error is not sensor error.'}`));
    if (isNum(ov.within_pct) && ov.within_pct >= 90) recs.push(`Independent checks: ${pct(ov.within_pct)} of aligned pairs within tolerance (${ov.checks} check(s)).`);
    return <div className="ds-grid">
        <div className="ds-row" style={{ gridTemplateColumns: '0.77fr 1fr 1.16fr', height: U(178) }}>
            <Panel title="Overall Analytics Accuracy" tag={['independent refs', 'meas']}>
                <div className="pi-stuck"><ScoreGauge value={ov.within_pct} sub={isNum(ov.within_pct) ? `${ov.checks} check(s)` : 'No reference'} color={qColor(ov.within_pct)} u={u} />
                    <div className="pi-contrib">
                        <div><i style={{ background: C.green }} /><span>Within tol.</span><b>{pct(ov.within_pct)}</b></div>
                        <div><i style={{ background: C.yellow }} /><span>Within 2× tol.</span><b>{pct(ov.within2_pct)}</b></div>
                        <div><i style={{ background: C.cyan }} /><span>Model agree.</span><b>{pct(ov.agreement_pct)}</b></div>
                    </div></div>
                <p className="ds-note" title={ov.method}>{isNum(ov.within_pct) ? `${fmt(ov.pairs, 0)} aligned pairs; equal weight per check.` : 'Needs an independent reference (another measurement or crew record).'} Model checks are agreement, not accuracy.</p>
            </Panel>
            <Panel title="Parameter Accuracy" sub="(independent references)">
                <table className="pi-table pi-num-table hl-fixed"><colgroup><col style={{ width: '38%' }} /><col /><col /><col /><col style={{ width: '24%' }} /></colgroup><thead><tr><th>Check</th><th>Live</th><th>Reference</th><th>Dev.</th><th>Status</th></tr></thead><tbody>
                    {checks.filter(c => c.independent).map(c => <tr key={c.key} title={`${c.label}: ${c.reference} · tolerance ${tol(c)} (${c.tolerance_source}) · n=${c.n ?? 0}${c.reason ? ` · ${c.reason}` : ''}`}><td>{c.label.split(' (')[0]}</td>
                        <td>{fmt(c.live, 1)}</td><td>{fmt(c.ref, 1)}</td><td>{isNum(c.pct_err) ? `${fmt(c.pct_err, 1)}%` : isNum(c.diff) ? `${fmt(c.diff, 1)} ${c.unit}` : '--'}</td>
                        <td className={`tx-${stTone(c.status)}`}>{short(c.status)}</td></tr>)}
                </tbody></table>
            </Panel>
            <Panel title="Accuracy Trend" sub="(share of pairs within tolerance)">
                <div className="hl-trend"><div>{trend.some(x => isNum(x.overall)) ? <TimeChart rows={trend} domain={[data.start * 1000, data.stop * 1000]} span={span} u={u} digits={0} yLeft={{ label: 'Within tolerance (%)', domain: [0, 100] }}
                    lines={[{ key: 'overall', name: 'Overall', color: C.green, connect: true, tag: false }, { key: 'independent', name: 'Independent refs', color: C.blue, connect: true, tag: false },
                        { key: 'model', name: 'Model agreement', color: C.yellow, connect: true, tag: false }]} /> : <NA>No evaluated pairs.</NA>}</div>
                    <div className="hl-stats">{[['Current', st.current, C.green], ['Min', st.min, C.yellow], ['Avg', st.avg, C.cyan], ['Max', st.max, '#e2e8f0']].map(([l, v, c]) =>
                        <div key={l} style={{ borderColor: c }}><span>{l}</span><b style={{ color: c }}>{pct(v)}</b></div>)}</div></div>
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.45fr 1fr 0.86fr', height: U(165) }}>
            <Panel title="Model vs Live Data Comparison" sub="(all checks)">
                <div className="ds-table-wrap"><table className="pi-table pi-num-table hl-fixed"><colgroup><col style={{ width: '33%' }} /><col style={{ width: '12%' }} /><col /><col /><col /><col style={{ width: '8%' }} /><col style={{ width: '17%' }} /></colgroup><thead><tr><th>Check</th><th>Type</th><th>Live</th><th>Ref / model</th><th>% Error</th><th>n</th><th>Status</th></tr></thead><tbody>
                    {checks.map(c => <tr key={c.key} title={`${c.reference}; tolerance ${tol(c)}; MAE ${c.mae ?? '--'}, bias ${c.bias ?? '--'}${c.reason ? `; ${c.reason}` : ''}`}><td>{c.label}</td>
                        <td>{c.independent ? 'acc.' : 'agree.'}</td><td>{fmt(c.live, 1)}</td><td>{fmt(c.ref, 1)}</td><td>{isNum(c.pct_err) ? `${fmt(c.pct_err, 1)}%` : 'n/a'}</td><td>{c.n ?? 0}</td>
                        <td className={`tx-${stTone(c.status)}`}>{short(c.status)}</td></tr>)}
                </tbody></table></div>
            </Panel>
            <Panel title="Parameter Deviation Distribution">
                <div className="hl-dist"><div className="ds-donut"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={dist.filter(d => d.n)} dataKey="n" nameKey="label" innerRadius="62%" outerRadius="96%" stroke="none" isAnimationActive={false}>
                    {dist.filter(d => d.n).map(d => <Cell key={d.label} fill={d.color} />)}</Pie><Tooltip contentStyle={TIP} /></PieChart></ResponsiveContainer>
                    <div className="ds-donut-c"><small>Total</small><b>{checks.length}</b><small>checks</small></div></div>
                    <div className="rp-legend">{dist.map(d => <div key={d.label}><i style={{ background: d.color }} /><span>{d.label}</span><b>{d.n}</b></div>)}</div></div>
                <p className="ds-note">Within: ≥ 90 % of pairs inside tolerance; partly: 70–90 %.</p>
            </Panel>
            <Panel title="Top Deviation Parameters" sub="(mean % error)">
                <table className="pi-table pi-num-table"><thead><tr><th>Check</th><th>MAE</th><th>Mean % err.</th></tr></thead><tbody>
                    {top.map(c => <tr key={c.key}><td>{c.label.split(' (')[0].split(' vs ')[0]}</td><td>{fmt(c.mae, 2)} {c.unit}</td><td className={c.mape > (c.tolerance_kind === 'pct' ? c.tolerance : 5) ? 'tx-bad' : 'tx-warn'}>{isNum(c.mape) ? `${fmt(c.mape, 1)}%` : 'n/a'}</td></tr>)}
                </tbody></table>
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.13fr 1.35fr 1fr', height: U(140) }}>
            <Panel title="Data Validation Checks">
                <ul className="hl-checks">{vchecks.map(([l, r, d]) => <li key={l} title={d}><span className={`tx-${r === 'Pass' ? 'ok' : r === 'Fail' ? 'bad' : r === 'Warning' ? 'warn' : 'muted'}`}>{r === 'Pass' ? <CheckCircle2 size={14} /> : r === 'Fail' ? <XCircle size={14} /> : <AlertTriangle size={14} />}</span>
                    <span>{l}</span><em>{d}</em><b className={`tx-${r === 'Pass' ? 'ok' : r === 'Fail' ? 'bad' : r === 'Warning' ? 'warn' : 'muted'}`}>{r}</b></li>)}</ul>
            </Panel>
            <Panel title="Analytics Accuracy Log" sub="(Latest)"><EventsTable events={log.slice(0, 10)} empty="No tolerance changes in this period." /></Panel>
            <Panel title={<><Lightbulb size={15} color={C.yellow} style={{ verticalAlign: -2 }} /> Insights &amp; Recommendations</>}><CheckList items={recs.length ? recs : ['All evaluated checks inside tolerance; continue monitoring.']} /></Panel>
        </div>
    </div>;
}

// ================================================================== 3. SENSOR HEALTH
function Sensors({ data, u }: { data?: any; u?: any }) {
    const navigate = useNavigate();
    const { sel, role } = useEffective();
    const [q, setQ] = useState('');
    const [cat, setCat] = useState('');
    const [st, setSt] = useState('');
    const [page, setPage] = useState(0);
    const [modal, setModal] = useState(null);
    const fs = Math.max(10, Math.round(10 * u));
    const phys = data.sensors.filter(s => !s.derived);
    const c = data.counts, total = data.total_physical;
    const cats = [...new Set(data.sensors.map(s => s.category))].sort();
    const list = data.sensors.filter(s => (!cat || s.category === cat) && (!st || s.status === st) && (!q || `${s.name} ${s.tag} ${s.category} ${s.device}`.toLowerCase().includes(q.toLowerCase())));
    const PER = 10;
    const pages = Math.max(1, Math.ceil(list.length / PER));
    const pg = Math.min(page, pages - 1);
    const donut = ['Healthy', 'Warning', 'Faulty', 'Offline', 'Unknown'].map(k => ({ k, n: c[k], color: ST[k][2] })).filter(x => x.n);
    const trend = data.bins.map(b => ({ t: b.t * 1000, Healthy: b.Healthy, Warning: b.Warning, Faulty: b.Faulty, Offline: b.Offline }));
    const span = (data.stop - data.start) * 1000;
    const qd = [['> 95%', x => x > 95, C.green], ['80–95%', x => x > 80 && x <= 95, C.yellow], ['50–80%', x => x > 50 && x <= 80, C.orange], ['≤ 50%', x => x <= 50, C.red]]
        .map(([l, f, color]: any) => ({ l, n: phys.filter(s => isNum(s.quality_pct) && f(s.quality_pct)).length, color }));
    const byCat = cats.map(k => { const xs = phys.filter(s => s.category === k); return { k, n: xs.length, h: xs.filter(s => s.status === 'Healthy').length }; }).filter(x => x.n);
    const protos = [...new Set(phys.map(s => s.protocol))];
    const alarms = data.events.filter(e => e.source && e.source !== 'Telemetry');
    const diag = [
        [c.Offline === 0, c.Offline ? `${c.Offline} sensor(s) offline / stale (communication)` : 'All configured sensors reporting'],
        [!phys.some(s => s.invalid_buckets), `${phys.filter(s => s.invalid_buckets).length} sensor(s) with out-of-range data`],
        [!phys.some(s => s.stuck), `${phys.filter(s => s.stuck).length} stuck signal(s) (driver active)`],
        [!phys.some(s => s.spikes), `${phys.reduce((a, s) => a + s.spikes, 0)} spike(s) detected`],
        [phys.every(s => s.calibration === 'Valid'), `Calibration: ${phys.filter(s => s.calibration === 'Valid').length} valid, ${phys.filter(s => s.calibration === 'Overdue').length} overdue, ${phys.filter(s => s.calibration === 'No record').length} no record`],
        [data.confidence.components.timestamp_alignment_pct === 100, `Timestamps: ${pct(data.confidence.components.timestamp_alignment_pct)} aligned`],
    ];
    const canEdit = ['admin', 'operator'].includes(role);
    return <div className="ds-grid">
        <div className="hl-sensor-grid">
            <div className="hl-col">
                <div className="ds-kpis" style={{ gridTemplateColumns: '1.1fr 1fr 1fr 1fr 1fr', height: U(100) }}>
                    <Kpi icon={Database} color={C.cyan} label="Total Sensors" value={total} sub={`+${data.derived_tags} computed tags${c.Unknown ? ` · ${c.Unknown} unknown` : ''}`} info="DAQ-computed tags (e.g. total SPM, ROP) are listed but not counted as physical sensors" />
                    <Kpi icon={CheckCircle2} color={C.green} label="Healthy" value={c.Healthy} tone="green" sub={pct(total ? (100 * c.Healthy) / total : null)} />
                    <Kpi icon={AlertTriangle} color={C.yellow} label="Warning" value={c.Warning} tone="yellow" sub={pct(total ? (100 * c.Warning) / total : null)} />
                    <Kpi icon={XCircle} color={C.red} label="Faulty" value={c.Faulty} tone="red" sub={pct(total ? (100 * c.Faulty) / total : null)} />
                    <Kpi icon={WifiOff} color="#94a3b8" label="Offline" value={c.Offline} tone="muted" sub={pct(total ? (100 * c.Offline) / total : null)} info="Offline = no samples or stale: a communication state, not a sensor fault" />
                </div>
                <Panel title="Sensor List" h={292}>
                    <div className="hl-filters"><input placeholder="Search sensor (name, tag, device)…" value={q} onChange={e => { setQ(e.target.value); setPage(0); }} />
                        <select value={cat} onChange={e => { setCat(e.target.value); setPage(0); }}><option value="">All categories</option>{cats.map((k: any) => <option key={k}>{k}</option>)}</select>
                        <select value={st} onChange={e => { setSt(e.target.value); setPage(0); }}><option value="">All status</option>{Object.keys(ST).map(k => <option key={k}>{k}</option>)}</select>
                        <button type="button" onClick={() => { setQ(''); setCat(''); setSt(''); setPage(0); }}>Clear</button></div>
                    <div className="ds-table-wrap"><table className="pi-table hl-list"><thead><tr><th>#</th><th>Sensor</th><th>Tag</th><th>Category</th><th>Value</th><th>Unit</th><th>Status</th><th>Signal Quality</th><th>Last Update</th></tr></thead><tbody>
                        {list.slice(pg * PER, pg * PER + PER).map((s, i) => <tr key={s.tag} title={`${s.device} · ${s.protocol} · addr ${s.address ?? '--'} · range ${s.range[0] ?? '…'}–${s.range[1] ?? '…'} ${s.unit || ''} · comm ${s.communication} · calibration ${s.calibration}${s.reasons.length ? ` · ${s.reasons.join('; ')}` : ''}${s.note ? ` · ${s.note}` : ''}`}>
                            <td>{pg * PER + i + 1}</td><td>{s.name}{s.derived && <small className="tx-muted"> (computed)</small>}</td><td>{s.tag}</td><td>{s.category}</td><td>{fmt(s.value, 2)}</td><td>{s.unit}</td>
                            <td><StatusCell s={s.status} /></td><td><QBar v={s.quality_pct} color={qColor(s.quality_pct)} /></td><td>{s.last_t ? fmtTime(s.last_t) : '--'}</td></tr>)}
                    </tbody></table></div>
                    <div className="hl-pager"><span>{list.length} sensor(s)</span>{Array.from({ length: pages }, (_, k) => <button key={k} type="button" className={k === pg ? 'is-active' : ''} onClick={() => setPage(k)}>{k + 1}</button>)}</div>
                </Panel>
                <Panel title="Sensor Alarms & Events" sub="(analytics, not rig alarms)" h={120}><EventsTable events={alarms.slice(0, 12)} cols={4} empty="No sensor events in this period." /></Panel>
            </div>
            <div className="hl-col">
                <Panel title="Overall Sensor Health" sub="(end of period)" h={140}>
                    <div className="hl-dist"><div className="ds-donut"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={donut} dataKey="n" nameKey="k" innerRadius="62%" outerRadius="96%" stroke="none" isAnimationActive={false}>
                        {donut.map(d => <Cell key={d.k} fill={d.color} />)}</Pie><Tooltip contentStyle={TIP} /></PieChart></ResponsiveContainer>
                        <div className="ds-donut-c"><b>{pct(total ? (100 * c.Healthy) / total : null)}</b><small>Healthy</small></div></div>
                        <div className="rp-legend">{['Healthy', 'Warning', 'Faulty', 'Offline', 'Unknown'].map(k => <div key={k}><i style={{ background: ST[k][2] }} /><span>{k}</span><b>{c[k]}</b></div>)}</div></div>
                </Panel>
                <Panel title="Sensor Health Trend" sub="(per time bin)" h={135}>
                    <TimeChart rows={trend} domain={[data.start * 1000, data.stop * 1000]} span={span} u={u} digits={0} yLeft={{ label: 'Sensors' }}
                        lines={[{ key: 'Healthy', name: 'Healthy', color: C.green, tag: false }, { key: 'Warning', name: 'Warning', color: C.yellow, tag: false }, { key: 'Faulty', name: 'Faulty', color: C.red, tag: false }, { key: 'Offline', name: 'Offline', color: '#94a3b8', tag: false }]} />
                </Panel>
                <div className="ds-row" style={{ gridTemplateColumns: '1fr 1fr', height: U(140) }}>
                    <Panel title="Signal Quality Distribution">
                        <div className="hl-dist"><div className="ds-donut"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={qd.filter(x => x.n)} dataKey="n" nameKey="l" innerRadius="60%" outerRadius="96%" stroke="none" isAnimationActive={false}>
                            {qd.filter(x => x.n).map((x: any) => <Cell key={x.l} fill={x.color} />)}</Pie><Tooltip contentStyle={TIP} /></PieChart></ResponsiveContainer>
                            <div className="ds-donut-c"><small>Total</small><b>{total}</b></div></div>
                            <div className="rp-legend">{qd.map((x: any) => <div key={x.l}><i style={{ background: x.color }} /><span>{x.l}</span><b>{x.n}</b></div>)}</div></div>
                    </Panel>
                    <Panel title="Sensor Type Summary">
                        <table className="pi-table pi-num-table"><thead><tr><th>Measurement</th><th>Total</th><th>Healthy</th></tr></thead><tbody>
                            {byCat.map((x: any) => <tr key={x.k}><td>{x.k}</td><td>{x.n}</td><td className={x.h === x.n ? 'tx-ok' : 'tx-warn'}>{pct((100 * x.h) / x.n)}</td></tr>)}
                        </tbody></table>
                        <p className="ds-note">Protocol (separate): {protos.join(', ') || '--'}</p>
                    </Panel>
                </div>
                <div className="ds-row" style={{ gridTemplateColumns: '1.1fr 1fr', height: U(122) }}>
                    <Panel title="Sensor Diagnostics"><ul className="hl-evidence hl-small">{diag.map(([ok, t]) => <li key={t} className={ok ? 'is-ok' : 'is-warn'}>{ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}<span>{t}</span></li>)}</ul></Panel>
                    <Panel title="Actions">
                        <div className="hl-actions">
                            <button type="button" onClick={() => setModal('cal')}><Wrench size={15} /> Sensor Calibration</button>
                            <button type="button" onClick={() => setModal('cfg')}><Settings size={15} /> Sensor Configuration</button>
                            <button type="button" onClick={() => setModal('map')}><ListChecks size={15} /> View Sensor Mapping</button>
                            <button type="button" onClick={() => downloadHealthCsv(sel, 'sensors')}><Download size={15} /> Download Sensor Report</button>
                        </div>
                    </Panel>
                </div>
            </div>
        </div>
        {modal === 'cal' && <CalibrationModal sensors={phys} canEdit={canEdit} simulated={data.source?.simulated} onClose={() => setModal(null)} />}
        {modal === 'cfg' && <Modal title="Sensor configuration" onClose={() => setModal(null)}>
            <p>Register addresses, scaling, units and ranges are configured in <b>Settings › Modbus Configuration</b> (administrators). Analytics never writes configuration or values to the PLC.</p>
            <p>Health rules (expected interval, stale, stuck and spike thresholds, tolerances) are in <b>Configure › Thresholds</b>.</p>
            <div className="ra-actions"><button type="button" onClick={() => navigate('/users')}>Open Modbus configuration</button><button type="button" onClick={() => navigate('/analytics/configuration?tab=Thresholds')}>Open health thresholds</button></div>
        </Modal>}
        {modal === 'map' && <Modal title="Sensor mapping (tag → device, register, analytics role)" onClose={() => setModal(null)}>
            <div className="ds-table-wrap"><table className="pi-table"><thead><tr><th>Tag</th><th>Name / role</th><th>Device</th><th>Protocol</th><th>Address</th><th>Unit</th><th>Range</th><th>Analytics signal</th></tr></thead><tbody>
                {data.sensors.map(s => <tr key={s.tag}><td>{s.tag}</td><td>{s.name}</td><td>{s.device}</td><td>{s.protocol}</td><td>{s.address ?? '--'}</td><td>{s.unit}</td><td>{s.range[0] ?? '…'}–{s.range[1] ?? '…'}</td><td>{s.kind || 'not used'}{s.derived ? ' (computed)' : ''}</td></tr>)}
            </tbody></table></div>
        </Modal>}
    </div>;
}

function CalibrationModal({ sensors, canEdit, simulated, onClose }: { sensors?: any; canEdit?: any; simulated?: any; onClose?: (...args: any[]) => void }) {
    const { sel } = useEffective();
    const [f, setF] = useState({ tag: sensors[0]?.tag || '', result: 'Pass', interval_days: 90, certificate: '', notes: '', date: new Date().toISOString().slice(0, 10) });
    const [msg, setMsg] = useState('');
    const save = async e => {
        e.preventDefault();
        try {
            await apiPost('/analytics/records', { kind: 'calibration', well: sel.well, event_time: new Date(f.date).getTime() / 1000,
                payload: { tag: f.tag, result: f.result, interval_days: Number(f.interval_days) || null, certificate: f.certificate, notes: f.notes } });
            setMsg('Calibration record saved. Reload the page to see the updated status.');
        } catch (err) { setMsg(apiErr(err)); }
    };
    return <Modal title="Sensor calibration record" onClose={onClose}>
        <p className="ds-note">Records the calibration performed on the rig (date, result, certificate, interval). It is a record only - nothing is written to the PLC or the sensor.{simulated ? ' Demo mode: saved in the separate demo records.' : ''}</p>
        {canEdit ? <form onSubmit={save} className="ra-fields hl-form">
            <label className="ra-field"><span>Sensor</span><select value={f.tag} onChange={e => setF({ ...f, tag: e.target.value })}>{sensors.map(s => <option key={s.tag} value={s.tag}>{s.name} ({s.tag})</option>)}</select></label>
            <label className="ra-field"><span>Calibration date</span><input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} required /></label>
            <label className="ra-field"><span>Result</span><select value={f.result} onChange={e => setF({ ...f, result: e.target.value })}><option>Pass</option><option>Adjusted</option><option>Fail</option></select></label>
            <label className="ra-field"><span>Interval (days)</span><input type="number" min="1" value={f.interval_days} onChange={(e: any) => setF({ ...f, interval_days: e.target.value })} /></label>
            <label className="ra-field"><span>Certificate / reference</span><input value={f.certificate} onChange={e => setF({ ...f, certificate: e.target.value })} /></label>
            <label className="ra-field"><span>Notes</span><input value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></label>
            <div className="ra-actions"><button type="submit" className="is-primary">Save record</button>{msg && <span>{msg}</span>}</div>
        </form> : <p>Operators and administrators can add calibration records.</p>}
    </Modal>;
}

// ================================================================== 4. MODEL PERFORMANCE
function metricText(m) {
    if (!m) return ['Not evaluated', '', ''];
    if (m.kind === 'classification') return [isNum(m.accuracy_pct) ? `Acc ${pct(m.accuracy_pct)}` : `P ${pct(m.precision_pct)}`, `R ${pct(m.recall_pct)}`, `F1 ${pct(m.f1_pct)}`];
    return [`MAE ${fmt(m.mae, 1)} ${m.unit}`, `RMSE ${fmt(m.rmse, 1)}`, isNum(m.r2) ? `R² ${fmt(m.r2, 2)}` : (isNum(m.within_pct) ? `in tol ${pct(m.within_pct)}` : '')];
}
function Models({ data, u }: { data?: any; u?: any }) {
    const [modal, setModal] = useState(null);
    const navigate = useNavigate();
    const fs = Math.max(10, Math.round(10 * u));
    const ms = data.models;
    const running = ms.filter(m => m.service === 'Running').length;
    const evald = ms.filter(m => m.evaluated);
    const cnt = k => ms.filter(m => m.status === k).length;
    const cov = data.model_inputs.length ? (100 * data.model_inputs.filter(x => x.status === 'Healthy').length) / data.model_inputs.length : null;
    const sens = data.sensitivity || [];
    const pairs = (data.prediction_pairs || []).map(p => ({ x: p.live, y: p.ref }));
    const hydM = ms.find(m => m.id === 'hydraulics')?.metrics;
    const lims = pairs.length ? [Math.min(...pairs.map(p => Math.min(p.x, p.y))), Math.max(...pairs.map(p => Math.max(p.x, p.y)))] : [0, 1];
    const accRows = data.accuracy.trend.map(x => ({ t: x.t * 1000, model: x.model, independent: x.independent }));
    const span = (data.stop - data.start) * 1000;
    const alerts = [];
    ms.forEach(m => {
        if (m.service !== 'Running') alerts.push({ t: data.stop, event: `${m.name}: ${m.service}`, severity: 'Warning' });
        if (!m.evaluated) alerts.push({ t: data.stop, event: `${m.name}: not evaluated - ${m.validation.replace(/^Not evaluated - /, '')}`, severity: 'Info' });
        if (m.metrics?.within_pct !== undefined && isNum(m.metrics.within_pct) && m.metrics.within_pct < 70) alerts.push({ t: data.stop, event: `${m.name}: only ${pct(m.metrics.within_pct)} within tolerance (bias ${fmt(m.metrics.bias, 1)} ${m.metrics.unit})`, severity: 'Warning' });
    });
    data.model_inputs.filter(x => x.status !== 'Healthy').forEach(x => alerts.push({ t: data.stop, event: `Input: ${x.source} - ${x.detail}`, severity: 'Warning' }));
    const insights = [
        `${running} of ${ms.length} implemented models ran in this request (service health, not accuracy).`,
        `${evald.length} model(s) evaluated; metrics differ by model type and are not averaged.`,
        ...(evald.some(m => m.synthetic) ? ['Classifier / detector metrics use SYNTHETIC demo ground truth - not real-world validation.'] : []),
        ...(hydM ? [`Hydraulics model vs live SPP: MAE ${fmt(hydM.mae, 0)} psi, bias ${fmt(hydM.bias, 0)} psi (surface losses are not modelled).`] : []),
        'No drift method or baseline defined - drift not reported. No model is retrained automatically.',
    ];
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ gridTemplateColumns: '0.95fr 1.3fr 0.98fr 1fr 1fr', height: U(115) }}>
            <div className="ds-kpi hl-gauge-kpi"><div><span className="hl-kpi-title">Overall Model Health</span><ScoreGauge value={ms.length ? (100 * running) / ms.length : null} sub="service running" color={C.green} u={u} /></div></div>
            <div className="ds-kpi hl-models-kpi"><Boxes size={40} color={C.cyan} strokeWidth={1.5} /><div><span>Active Models</span><strong>{ms.length}</strong><em>implemented</em></div>
                <ul>{['Healthy', 'Warning', 'Faulty', 'Unknown'].map(k => <li key={k}><i style={{ background: ST[k][2] }} />{cnt(k)} {k}</li>)}</ul></div>
            <Kpi icon={Gauge} color={C.cyan} label="Prediction Accuracy" value={<span className="pi-goal is-muted">{`${evald.length} of ${ms.length} evaluated`}</span>} sub="no combined average" info="Classification and regression metrics differ and are not averaged; see the summary table" />
            <Kpi icon={Timer} color={C.cyan} label="Prediction Latency (avg)" value={isNum(data.latency_avg_ms) ? `${fmt(data.latency_avg_ms, 0)} ms` : '--'} tone="cyan" sub="this request" info="Wall-clock time of each model run during this page request" />
            <Kpi icon={Database} color={C.cyan} label="Model Data Coverage" value={pct(cov)} tone="cyan" sub="model inputs healthy" />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.35fr 1fr', height: U(165) }}>
            <Panel title="Model Performance Summary">
                <div className="ds-table-wrap"><table className="pi-table hl-models"><thead><tr><th>#</th><th>Model</th><th>Metric 1</th><th>Metric 2</th><th>Metric 3</th><th>n</th><th>Latency (ms)</th><th>Service</th></tr></thead><tbody>
                    {ms.map((m, i) => { const [a, b, c] = metricText(m.metrics); return <tr key={m.id} title={`${m.type} · ${m.version} · ${m.validation}`}><td>{i + 1}</td><td>{m.name}{m.synthetic && <small className="tx-warn"> synthetic</small>}</td>
                        <td>{a}</td><td>{b}</td><td>{c}</td><td>{m.metrics?.n ?? '--'}</td><td>{m.latency_ms ?? '--'}</td><td className={m.service === 'Running' ? 'tx-ok' : 'tx-warn'}>{m.service}</td></tr>; })}
                </tbody></table></div>
            </Panel>
            <Panel title="Model Accuracy Trend" sub="(share of pairs within tolerance)">
                {accRows.some(x => isNum(x.model) || isNum(x.independent)) ? <TimeChart rows={accRows} domain={[data.start * 1000, data.stop * 1000]} span={span} u={u} digits={0} yLeft={{ label: '%', domain: [0, 100] }}
                    lines={[{ key: 'model', name: 'Physics models vs live', color: C.yellow, connect: true }, { key: 'independent', name: 'Independent references', color: C.green, connect: true }]} /> : <NA>No evaluated pairs.</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.14fr 1fr 1.03fr', height: U(150) }}>
            <Panel title="Model Input Data Status">
                <table className="pi-table hl-fixed"><colgroup><col style={{ width: '34%' }} /><col style={{ width: '26%' }} /><col /><col /><col style={{ width: '19%' }} /></colgroup><thead><tr><th>Source</th><th>Detail</th><th>Quality</th><th>Missing</th><th>Status</th></tr></thead><tbody>
                    {data.model_inputs.map(x => <tr key={x.source}><td>{x.source}</td><td title={x.detail}>{x.detail}</td><td>{pct(x.quality_pct)}</td><td>{pct(x.missing_pct)}</td>
                        <td><StatusCell s={x.status === 'Missing' ? 'Faulty' : x.status} /></td></tr>)}
                </tbody></table>
            </Panel>
            <Panel title="Feature Importance" sub="(hydraulics SPP, local sensitivity ±10 %)">
                {sens.length ? <><div className="ds-hbars">{sens.map(x => <div key={x.feature}><span>{x.feature}</span><i><s style={{ width: `${x.share_pct}%`, background: C.blue }} /></i><b>{x.share_pct}%</b></div>)}</div>
                    <p className="ds-note">One-at-a-time model sensitivity; model-internal, not causation. No data-driven model with learned importances is implemented.</p></>
                    : <NA>Needs a complete hydraulics input set (mud check, string, nozzles, pumping).</NA>}
            </Panel>
            <Panel title="Model Prediction vs Actual" sub="(hydraulics SPP)">
                {pairs.length >= 5 ? <div className="hl-scatter"><ResponsiveContainer width="100%" height="100%"><ComposedChart margin={{ top: 4, right: 8, bottom: 10, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis type="number" dataKey="x" domain={lims} tickFormatter={v => fmt(v, 0)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Measured SPP (psi)', position: 'insideBottom', offset: -6, fill: AXIS, fontSize: fs }} />
                    <YAxis type="number" dataKey="y" domain={lims} width={44 * u} tickFormatter={v => fmt(v, 0)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Model SPP', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 6, style: { textAnchor: 'middle' } }} />
                    <Tooltip contentStyle={TIP} formatter={v => fmt(v, 0)} />
                    <Scatter data={pairs} fill={C.teal} shape={p => <circle cx={p.cx} cy={p.cy} r={2.4} fill={C.teal} fillOpacity={0.8} />} isAnimationActive={false} />
                    <Line data={[{ x: lims[0], y: lims[0] }, { x: lims[1], y: lims[1] }]} dataKey="y" stroke="#e2e8f0" strokeDasharray="5 4" dot={false} isAnimationActive={false} />
                </ComposedChart></ResponsiveContainer>
                    {hydM && <div className="hl-metric">{isNum(hydM.r2) && <span>R² = {fmt(hydM.r2, 2)}</span>}<span>MAE = {fmt(hydM.mae, 0)} psi</span><span>bias {fmt(hydM.bias, 0)}</span></div>}</div>
                    : <NA>Needs pumping samples with complete hydraulics inputs.</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.87fr 1.1fr 1fr', height: U(110) }}>
            <Panel title="Model Alerts & Events" sub="(from checks)"><EventsTable events={alerts.slice(0, 10)} empty="No model alerts." /></Panel>
            <Panel title="Model Insights"><CheckList items={insights} /></Panel>
            <Panel title="Model Actions">
                <div className="hl-actions">
                    <button type="button" onClick={() => setModal('retrain')}><RefreshCw size={15} /> Retrain Model</button>
                    <button type="button" onClick={() => setModal('details')}><FileText size={15} /> View Model Details</button>
                    <button type="button" onClick={() => setModal('compare')}><GitCompare size={15} /> Compare Models</button>
                    <button type="button" onClick={() => navigate('/analytics/configuration?tab=Thresholds')}><Settings size={15} /> Model Configuration</button>
                </div>
            </Panel>
        </div>
        {modal === 'retrain' && <Modal title="Retrain model" onClose={() => setModal(null)}><p>Retraining is not available: the implemented models are physics- or rule-based (hydraulics, torque &amp; drag, operation classifier, anomaly detector, trend extrapolation) and have no trained parameters. Their settings are reviewed and approved in Configure › Thresholds. No model is replaced automatically.</p></Modal>}
        {modal === 'details' && <Modal title="Model details (model cards)" onClose={() => setModal(null)}>
            {ms.map(m => <div key={m.id} className="hl-card"><h4>{m.name} <small>{m.version}</small></h4><dl>
                <dt>Type</dt><dd>{m.type}</dd><dt>Purpose</dt><dd>{m.purpose}</dd><dt>Method</dt><dd>{m.method}</dd><dt>Inputs</dt><dd>{m.inputs.join(', ')}</dd>
                <dt>Service</dt><dd>{m.service} · {m.latency_ms ?? '--'} ms (this request)</dd><dt>Validation</dt><dd>{m.validation}</dd>
                <dt>Metrics</dt><dd>{m.metrics ? Object.entries(m.metrics).map(([k, v]) => `${k}: ${v}`).join(' · ') : 'none'}</dd><dt>Evaluated</dt><dd>{fmtTime(data.stop, true)} over the selected period</dd></dl></div>)}
        </Modal>}
        {modal === 'compare' && <Modal title="Compare models" onClose={() => setModal(null)}>
            <table className="pi-table"><thead><tr><th>Model</th><th>Type</th><th>Metrics</th><th>n</th><th>Validation</th></tr></thead><tbody>
                {ms.map(m => <tr key={m.id}><td>{m.name}</td><td>{m.type}</td><td>{metricText(m.metrics).filter(Boolean).join(' · ')}</td><td>{m.metrics?.n ?? '--'}</td><td>{m.validation}</td></tr>)}
            </tbody></table>
            <p className="ds-note">Classification and regression metrics are not comparable and are not combined.</p>
        </Modal>}
    </div>;
}
