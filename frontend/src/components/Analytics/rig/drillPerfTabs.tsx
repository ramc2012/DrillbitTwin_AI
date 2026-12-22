// Page 2 — Drilling Performance (Overview, Optimization, Bit Performance, Drilling Dysfunction).
// Layout follows the approved reference designs; values come from /analytics/drilling-performance (services/drilling_perf.py).
// Incompatible units use separate axes. Observed maps / sensitivity / scenarios are associations, not predictions.
// "Apply to Scenario" only changes this on-screen analysis — nothing is written to the PLC or equipment.
import React, { useId, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, ReferenceArea, ReferenceDot, ReferenceLine, ResponsiveContainer, Scatter,
    ScatterChart, Tooltip, XAxis, YAxis, ZAxis, LabelList, Area } from 'recharts';
import { Activity, AlertTriangle, BarChart3, CheckCircle2, CircleDot, Clock, Cog, Crosshair, Database, Disc3, Download, Droplets, Flame, Fuel, Gauge,
    Hourglass, Layers, Link2, MinusCircle, PlayCircle, Ruler, ShieldCheck, Target, Thermometer, Timer, TrendingUp, Waves, Zap } from 'lucide-react';
import { C, NA, Panel, TimeChart, Table, U, heat, useBox, useUnit } from './drillstringTabs';
import { downloadDrillPerfCsv, useEffective } from './rigApi';
import { fmt, fmtMs, fmtTime, isNum, tickTime, mul } from './format';
import './drillstring.css';
import './wellbore.css';
import './drillperf.css';

const GRID = 'rgba(120, 160, 210, 0.14)';
const AXIS = '#9fb3c8';
const TIP = { backgroundColor: '#061325', border: '1px solid #1f6fb5', borderRadius: 4, fontSize: 11, padding: '4px 8px' };
const PSI_BAR = 0.0689476;
const GPM_LPM = 3.78541;
const bar = v => (isNum(v) ? v * PSI_BAR : null);
const lpm = v => (isNum(v) ? v * GPM_LPM : null);
const LV = { Normal: ['ok', C.green], Watch: ['warn', C.yellow], Alert: ['bad', C.red], Unknown: ['muted', '#7b8ea5'], 'No limit set': ['muted', '#7b8ea5'],
    'Not evaluated': ['muted', '#7b8ea5'], Stale: ['muted', '#7b8ea5'] };
const BAND_TONE = { Low: 'ok', Elevated: 'warn', High: 'bad' };

// ------------------------------------------------------------------ small components
function Kpi({ icon: Icon, color, label, value, unit, sub, tone, title }: { icon?: any; color?: any; label?: any; value?: any; unit?: any; sub?: any; tone?: any; title?: any }) {
    const has = value != null && value !== '--';
    return <div className="ds-kpi dp-kpi" title={title}>
        <span className="dp-tile" style={{ color, background: `${color}1f`, borderColor: `${color}55` }}><Icon strokeWidth={1.8} /></span>
        <div className="ds-kpi-text"><span>{label}</span><strong>{has ? value : '--'}{has && unit && <small>{unit}</small>}</strong>{sub && <em className={`is-${tone || 'muted'}`}>{sub}</em>}</div>
    </div>;
}
function Checks({ items }: { items?: any }) {
    if (!items?.length) return <NA>No recommendations.</NA>;
    return <ul className="ds-checks dp-checks">{items.map(c => {
        const I = c.level === 'warn' || c.level === 'bad' ? AlertTriangle : c.level === 'info' ? MinusCircle : CheckCircle2;
        return <li key={c.text} className={`is-${c.level === 'info' ? 'muted' : c.level}`} title={c.area}><I size={15} /><span>{c.text}</span></li>;
    })}</ul>;
}
function StatusDot({ s }: { s?: any }) {
    const [tone, col] = LV[s] || ['muted', '#7b8ea5'];
    return <span className={`dp-st tx-${tone}`}><i style={{ background: col }} />{s}</span>;
}
const rangeTxt = (r, f = 1, d = 0) => (!r || (r.min == null && r.max == null) ? '—' : r.min != null && r.max != null ? `${fmt(mul(r.min, f), d)} – ${fmt(mul(r.max, f), d)}`
    : r.min != null ? `≥ ${fmt(mul(r.min, f), d)}` : `≤ ${fmt(mul(r.max, f), d)}`);

// Time chart. Lines in different units get a panel each over the same time axis: two scales on one plot make lines cross that have nothing to do with each other.
function AxesChart({ rows, domain, span, u, lines, legend = true, dots = false, hideTime = false, syncId }: { rows?: any; domain?: any; span?: any; u?: any; lines?: any; legend?: boolean; dots?: boolean; hideTime?: boolean; syncId?: any }) {
    const ownSync = useId();
    const fs = Math.max(10, Math.round(10 * u));
    const axes = [...new Set(lines.map(l => l.axis))];
    if (axes.length > 1) return <div className="ra-stack">{axes.map((a: any, i) => <div key={a}><AxesChart rows={rows} domain={domain} span={span} u={u} lines={lines.filter(l => l.axis === a)}
        legend={legend} dots={dots} hideTime={i < axes.length - 1} syncId={ownSync} /></div>)}</div>;
    const last = k => { for (let i = rows.length - 1; i >= 0; i -= 1) if (isNum(rows[i][k])) return rows[i]; return null; };
    return <ResponsiveContainer width="100%" height="100%"><ComposedChart data={rows} syncId={syncId} syncMethod="value" margin={{ top: 4, right: 4, bottom: hideTime ? 2 : 0, left: 0 }}>
        <CartesianGrid stroke={GRID} />
        <XAxis dataKey="t" type="number" scale="time" domain={domain} allowDataOverflow hide={hideTime} tickFormatter={v => tickTime(v, span)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} minTickGap={40 * u} />
        {axes.map((a: any, i) => { const l = lines.find(x => x.axis === a); return <YAxis key={a} yAxisId={a} orientation={i % 2 ? 'right' : 'left'} width={(i < 2 ? 40 : 34) * u}
            tick={{ fill: AXIS, fontSize: fs }} tickCount={4} stroke={GRID} domain={l.domain || ['auto', 'auto']} tickFormatter={v => fmt(v, l.tickDigits ?? 0)}
            label={!syncId && i < 2 ? { value: l.axisLabel || a, angle: i % 2 ? 90 : -90, position: i % 2 ? 'insideRight' : 'insideLeft', fill: AXIS, fontSize: fs - 1, style: { textAnchor: 'middle' } } : undefined} />; })}
        <Tooltip contentStyle={TIP} labelFormatter={fmtMs} formatter={(v, n) => [fmt(v, 2), n]} isAnimationActive={false} />
        {legend && <Legend verticalAlign="top" height={18 * u} iconType="square" iconSize={9} wrapperStyle={{ fontSize: fs }} />}
        {lines.map(l => <Line key={l.key} yAxisId={l.axis} dataKey={l.key} name={l.name} stroke={l.color} strokeWidth={1.6} dot={dots ? { r: 1.8, fill: l.color } : false} isAnimationActive={false} connectNulls={false} />)}
        {lines.map(l => { const p = last(l.key); return p ? <ReferenceDot key={`e${l.key}`} yAxisId={l.axis} x={p.t} y={p[l.key]} r={3} fill={l.color} stroke="none"
            label={{ value: fmt(p[l.key], l.digits ?? 1), position: 'left', fill: l.color, fontSize: fs, fontWeight: 700 }} /> : null; })}
    </ComposedChart></ResponsiveContainer>;
}

// ------------------------------------------------------------------ frame
export function DpPage({ tab, tabs, data, error }: { tab?: any; tabs?: any; data?: any; error?: any }) {
    const [ref, u]: any = useUnit();
    const [params, setParams] = useSearchParams();
    const { sel } = useEffective();
    const go = t => { const next = new URLSearchParams(params); next.set('tab', t); setParams(next, { replace: true }); };
    const Body = { Overview, Optimization: Optim, 'Bit Performance': BitPage, 'Drilling Dysfunction': Dysf }[tab] || Overview;
    const ctx = useMemo(() => (data?.available ? { data, u, domain: [data.start * 1000, data.stop * 1000], span: (data.stop - data.start) * 1000,
        fs: Math.max(10, Math.round(10 * u)), series: data.series.map(s => ({ ...s, t: s.t * 1000, spp_bar: bar(s.spp), flow_lpm: lpm(s.flow) })) } : null), [data, u]);
    return <div className="ds-page dp-page" ref={ref} style={{ '--u': u }}>
        <div className="dp-tabrow">
            <nav className="ds-tabs dp-tabs" role="tablist">{tabs.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'is-active' : ''} onClick={() => go(t)}>{t}</button>)}</nav>
            {data?.available && <button type="button" className="wb-dl dp-dl" title="Download CSV (labelled with data source)" onClick={() => downloadDrillPerfCsv(sel, tab === 'Bit Performance' ? 'bit' : tab === 'Drilling Dysfunction' ? 'dysfunction' : 'series')}><Download size={14} /> CSV</button>}
        </div>
        {!data ? <NA>{error || 'Loading drilling performance…'}</NA> : !data.available ? <NA>{data.reason || 'Drilling performance not available.'}</NA> : <>
            {data.simulated && <div className="wb-sim">SIMULATED EXAMPLE — NOT VALIDATED · demo bit records, sample approved limits, sample thresholds, simulated high-rate stream and accelerometer, run through the real calculations</div>}
            {data.stale && <div className="wb-stale"><AlertTriangle size={14} /> Telemetry is stale (last sample {fmtTime(data.latest_t, true)}): indicators are not evaluated.</div>}
            <Body {...ctx} />
            <p className="ds-foot">ROP: <b>instantaneous</b> = sensor; <b>interval-average</b> = footage ÷ covered time; <b>on-bottom</b> = footage while drilling ÷ drilling time. Current = last 30 min of drilling.
                Excluded: non-drilling states, implausible depth steps, depth resets, gaps. MSE (Teale, surface torque) needs a verified torque unit and the bit size from the bit record. Maps, sensitivity and scenarios are observed associations, not predictions. Advisory only — nothing is written to the PLC.</p>
        </>}
    </div>;
}

// ================================================================== 1. OVERVIEW
const PARAMS = [['wob', 'WOB', 't', C.yellow, 1], ['rpm', 'RPM', 'rpm', C.blue, 0], ['spp_bar', 'SPP', 'bar', C.green, 0], ['torque_knm', 'Torque', 'kNm', C.red, 1], ['flow_lpm', 'Flow', 'L/min', C.cyan, 0]];

function ObservedMap({ data, u }: { data?: any; u?: any }) {
    if (!data.map.available) return <NA>{data.map.reason}</NA>;
    return <MapDrawing data={data} u={u} />;
}
function MapDrawing({ data, u }: { data?: any; u?: any }) {
    const m = data.map, cur = data.current, env = data.envelope;
    const fs = Math.max(11, Math.round(10 * u));
    const [box, W, H] = useBox(300, 190);
    const L = 4.6 * fs, R = 14, T = 8, B = 2.9 * fs;
    const [w0, w1] = m.wob, [r0, r1] = m.rpm;
    const X = v => L + ((v - r0) / (r1 - r0 || 1)) * (W - L - R), Y = v => H - B - ((v - w0) / (w1 - w0 || 1)) * (H - T - B);
    const vals = m.cells.map(c => c.rop), lo = Math.min(...vals), hi = Math.max(...vals);
    const col = v => heat((v - lo) / (hi - lo || 1));
    const ew = env.wob, er = env.rpm;
    return <div ref={box} className="dp-map"><svg viewBox={`0 0 ${W} ${H}`} className="dp-map-svg" role="img" aria-label="Observed ROP by WOB and RPM">
        {m.cells.map(c => <rect key={`${c.wob0}-${c.rpm0}`} x={X(c.rpm0)} y={Y(c.wob1)} width={X(c.rpm1) - X(c.rpm0)} height={Y(c.wob0) - Y(c.wob1)} fill={col(c.rop)} stroke="#061629" strokeWidth={0.5}>
            <title>{`WOB ${c.wob0}–${c.wob1} t, RPM ${c.rpm0}–${c.rpm1}: median ROP ${c.rop} m/hr (${c.n} intervals)`}</title></rect>)}
        {ew && er && <rect x={X(Math.max(r0, er.min ?? r0))} y={Y(Math.min(w1, ew.max ?? w1))} width={Math.max(0, X(Math.min(r1, er.max ?? r1)) - X(Math.max(r0, er.min ?? r0)))}
            height={Math.max(0, Y(Math.max(w0, ew.min ?? w0)) - Y(Math.min(w1, ew.max ?? w1)))} fill="none" stroke="#fff" strokeDasharray="4 3"><title>Approved programme envelope</title></rect>}
        {isNum(cur.rpm) && isNum(cur.wob) && <circle cx={X(Math.min(r1, Math.max(r0, cur.rpm)))} cy={Y(Math.min(w1, Math.max(w0, cur.wob)))} r={5} fill="#fff" stroke="#000" strokeWidth={2}><title>Current (last 30 min)</title></circle>}
        {[0, 0.5, 1].map(f => <g key={f}><text x={X(r0 + (r1 - r0) * f)} y={H - B + fs + 3} textAnchor={f === 1 ? 'end' : 'middle'} fill={AXIS} fontSize={fs}>{fmt(r0 + (r1 - r0) * f, 0)}</text>
            <text x={L - 5} y={Y(w0 + (w1 - w0) * f) + 3} textAnchor="end" fill={AXIS} fontSize={fs}>{fmt(w0 + (w1 - w0) * f, 1)}</text></g>)}
        <text x={(L + W) / 2} y={H - 2} textAnchor="middle" fill={AXIS} fontSize={fs}>RPM</text>
        <text x={fs} y={(H - B) / 2} transform={`rotate(-90 ${fs} ${(H - B) / 2})`} textAnchor="middle" fill={AXIS} fontSize={fs}>WOB (t)</text>
    </svg></div>;
}

function BitMini({ data, u, domain }: { data?: any; u?: any; domain?: any }) {
    const b = data.bit;
    const [k, setK] = useState(null);
    if (!b || !b.runs?.length) return <NA>No bit / BHA records for this well (Configure › Records › Bit / BHA / pumps).</NA>;
    const run = b.runs.find(r => r.key === (k ?? b.current)) || b.runs[b.runs.length - 1];
    const st = run.stats || {};
    const isCur = run.key === b.current;
    const tr = isCur ? (b.trend || []).map(x => ({ ...x, t: x.t * 1000 })) : [];
    const bitDepth = run.in_hole ? data.current.bit_md : run.md_out;
    return <div className="dp-bitmini">
        <div className="dp-bithead"><select value={run.key} onChange={e => setK(e.target.value)}>{b.runs.map(r => <option key={r.key} value={r.key}>{r.label}{r.in_hole ? ' (in hole)' : ''}</option>)}</select></div>
        <div className="dp-bitcards">
            {[[Ruler, C.cyan, 'Bit Depth', fmt(bitDepth, 0), 'm'], [Clock, C.blue, 'On-bottom Hours', fmt(st.on_bottom_h, 1), 'hr'],
                [Database, C.green, 'Bit Wear', run.wear != null ? fmt(run.wear, 0) : run.in_hole ? 'in hole' : 'no grade', run.wear != null ? '%' : ''],
                [Cog, C.green, 'IADC Code', run.iadc.code || '—', run.iadc.valid === false ? '⚠' : '']].map(([I, col, l, v, un]) => <div key={l} title={l === 'IADC Code' ? (run.iadc.reason || 'Valid for the recorded bit type') : l === 'Bit Wear' ? 'From the IADC dull grade recorded at pull-out' : undefined}>
                <I style={{ color: col }} /><span>{l}<b>{v}{un && <small> {un}</small>}</b></span></div>)}
        </div>
        <div className="dp-bittrend"><h4>Bit Performance Trend <small>(current run, on-bottom)</small></h4>
            {tr.some(x => isNum(x.rop)) ? <AxesChart rows={tr} domain={[tr[0].t, tr[tr.length - 1].t]} span={tr[tr.length - 1].t - tr[0].t} u={u} dots
                lines={[{ key: 'rop', name: 'ROP (m/hr)', color: C.blue, axis: 'rop', axisLabel: 'ROP (m/hr)' }, { key: 'mse_mpa', name: 'MSE (MPa)', color: C.yellow, axis: 'mse', axisLabel: 'MSE (MPa)', digits: 0 }]} />
                : <NA>{isCur ? 'No drilling in this run window.' : 'Trend shown for the current run only; see Bit Performance for run statistics.'}</NA>}
        </div>
    </div>;
}

function Overview({ data, u, domain, span, series, fs }: { data?: any; u?: any; domain?: any; span?: any; series?: any; fs?: any }) {
    const c = data.current, r = data.reasons;
    const [sel, setSel] = useState('all');
    const norm = useMemo(() => {
        if (sel !== 'all') return null;
        const rng = {}; PARAMS.forEach(([k]) => { const v = series.map(s => s[k]).filter(isNum); rng[k] = v.length ? [Math.min(...v), Math.max(...v)] : null; });
        return series.map(s => { const o = { t: s.t }; PARAMS.forEach(([k]) => { const g = rng[k]; o[k] = g && isNum(s[k]) ? (g[1] > g[0] ? (100 * (s[k] - g[0])) / (g[1] - g[0]) : 50) : null; o[`${k}_v`] = s[k]; }); return o; });
    }, [series, sel]);
    const pick = PARAMS.find(p => p[0] === sel);
    const perfCol = v => (v >= 85 ? 'linear-gradient(90deg,#10e39a,#2ef5a8)' : v >= 60 ? 'linear-gradient(90deg,#eab308,#facc15)' : 'linear-gradient(90deg,#f97316,#fb7185)');
    const conv = { flow_in: [GPM_LPM, 'L/min', 0], spp: [PSI_BAR, 'bar', 0] };
    return <div className="ds-grid">
        <div className="dp-ovtop">
            <div className="ds-kpis dp-kpis8" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
                <Kpi icon={TrendingUp} color={C.green} label="ROP (instantaneous)" value={fmt(c.rop_sensor, 1)} unit="m/hr" sub={c.drilling_now ? 'ROP sensor' : 'Not drilling'} tone="info" title="Latest ROP sensor reading while drilling" />
                <Kpi icon={Target} color={C.blue} label="On-bottom ROP" value={fmt(c.rop_on_bottom_30, 1)} unit="m/hr" sub={`period ${fmt(c.rop_on_bottom_period, 1)}`} tone="info" title="Validated footage while drilling ÷ drilling time (last 30 min of drilling). Period and interval-average values shown below." />
                <Kpi icon={Cog} color={C.green} label="MSE (surface)" value={fmt(c.mse_mpa, 0)} unit="MPa" sub={isNum(c.mse_mpa) ? 'Teale, rotary' : 'n/a'} tone="info" title={r.mse || 'Median of rotary 1-m intervals, last 30 min of drilling'} />
                <Kpi icon={Layers} color={C.purple} label="DOC" value={fmt(c.doc, 1)} unit="mm/rev" sub={isNum(c.doc) ? 'rotary' : 'n/a'} tone="info" title={r.doc || 'On-bottom ROP × 1000 ÷ (RPM × 60), rotary only'} />
                <Kpi icon={Hourglass} color={C.purple} label="WOB" value={fmt(c.wob, 1)} unit="t" sub="drilling mean" title="Mean of drilling samples, last 30 min of drilling" />
                <Kpi icon={Gauge} color={C.blue} label="RPM" value={fmt(c.rpm, 0)} unit="rpm" sub="rotary mean" title="Mean of rotary-drilling samples" />
                <Kpi icon={Link2} color={C.red} label="Torque" value={fmt(c.torque_knm, 1)} unit="kNm" sub={isNum(c.torque_knm) ? 'rotary mean' : 'unit not verified'} tone={isNum(c.torque_knm) ? 'muted' : 'warn'} title={r.torque || 'Surface torque, rotary-drilling mean'} />
                <Kpi icon={BarChart3} color={C.green} label="Drilling Efficiency" value={fmt(c.drill_share_pct, 0)} unit="%" sub="on-bottom share" tone="info" title="Drilling (rotary + slide) time ÷ covered time in the selected period" />
            </div>
            <Panel title="Drilling Parameter Roadmap" sub={data.section ? `(${data.section})` : ''}>
                <table className="ds-table dp-road"><thead><tr><th>Parameter</th><th>Current</th><th>Approved</th><th>Status</th></tr></thead><tbody>
                    {data.roadmap.map(x => { const [f, unit, d] = conv[x.key] || [1, x.unit, 1]; return <tr key={x.key} title={x.source || 'No approved range in the programme / configuration'}>
                        <td>{x.label} ({unit})</td><td>{fmt(isNum(x.current) ? x.current * f : null, d)}</td><td>{rangeTxt({ min: x.min, max: x.max }, f, d)}</td>
                        <td className={x.status === 'In range' ? 'tx-ok' : ['Below', 'Above'].includes(x.status) ? 'tx-warn' : 'tx-muted'}>{x.status === 'In range' ? <CheckCircle2 size={15} /> : ['Below', 'Above'].includes(x.status) ? <AlertTriangle size={15} /> : <MinusCircle size={14} />} {x.status}</td></tr>; })}
                </tbody></table>
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.34fr 1fr 1.36fr', height: U(206) }}>
            <Panel title="ROP, WOB & Torque Trend" sub="(on-bottom, time bins)">
                {series.some(s => isNum(s.rop)) ? <AxesChart rows={series} domain={domain} span={span} u={u}
                    lines={[{ key: 'rop', name: 'ROP (m/hr)', color: C.blue, axis: 'rop', axisLabel: 'ROP (m/hr)' }, { key: 'wob', name: 'WOB (t)', color: C.yellow, axis: 'wob', axisLabel: 'WOB (t)' },
                        { key: 'torque_knm', name: 'Torque (kNm)', color: '#e2e8f0', axis: 'tq', axisLabel: 'Torque (kNm)' }]} /> : <NA>No drilling in the selected period.</NA>}
            </Panel>
            <Panel title="WOB vs RPM Optimization Map" sub="(observed ROP)" tag={['association']}><ObservedMap data={data} u={u} />
                <div className="dp-mapleg"><span><i className="dp-sw" /> median ROP (low→high)</span><span><i className="dp-dot" /> current</span><span><i className="dp-env" /> approved envelope</span></div></Panel>
            <Panel title="Performance Indicators" sub="(defined measures)">
                <div className="rp-ind dp-perf">{data.performance.map(p => <div key={p.key} title={p.basis}><span />{/* slot */}<span>{p.label}</span>
                    {isNum(p.value) ? <><i><s style={{ width: `${Math.max(0, Math.min(100, p.value))}%`, background: perfCol(p.value) }} /></i><b>{fmt(p.value, 0)}%</b></> : <em>{p.reason}</em>}</div>)}</div>
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1fr 1.08fr', height: U(222) }}>
            <Panel title="Drilling Parameter Trends" sub={`(${sel === 'all' ? 'normalised to period range' : pick[2]})`} tag={null}>
                <div className="dp-selrow"><select value={sel} onChange={e => setSel(e.target.value)} aria-label="Parameter">
                    <option value="all">All parameters (0–100 % of period range)</option>{PARAMS.map(([k, l, un]) => <option key={k} value={k}>{l} ({un})</option>)}</select></div>
                {sel === 'all' ? <ResponsiveContainer width="100%" height="100%"><LineChart data={norm} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis dataKey="t" type="number" scale="time" domain={domain} tickFormatter={v => tickTime(v, span)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} minTickGap={40 * u} />
                    <YAxis width={36 * u} domain={[0, 100]} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: '% of range', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 6, style: { textAnchor: 'middle' } }} />
                    <Tooltip contentStyle={TIP} labelFormatter={fmtMs} formatter={(v, n: any, p) => { const pp: any = PARAMS.find(x => x[1] === n.split(' ')[0]); return [`${fmt(p.payload[`${pp[0]}_v`], pp[4])} ${pp[2]}`, n]; }} isAnimationActive={false} />
                    <Legend verticalAlign="top" height={18 * u} iconType="square" iconSize={9} wrapperStyle={{ fontSize: fs }} />
                    {PARAMS.map(([k, l, un, col]: any) => <Line key={k} dataKey={k} name={`${l} (${un})`} stroke={col} dot={{ r: 1.5, fill: col }} isAnimationActive={false} />)}
                </LineChart></ResponsiveContainer>
                    : <TimeChart rows={series} domain={domain} span={span} u={u} digits={pick[4]} yLeft={{ label: `${pick[1]} (${pick[2]})` }} lines={[{ key: pick[0], name: `${pick[1]} (${pick[2]})`, color: pick[3], dots: true }]} />}
            </Panel>
            <Panel title="Bit Performance"><BitMini data={data} u={u} domain={domain} /></Panel>
        </div>
    </div>;
}

// ================================================================== 2. OPTIMIZATION
const SC_KEY = 'drillbit.rigAnalytics.dpScenario';
function scenarioFor(goal, data) {
    const s = data.scenario;
    if (!s?.available || !goal) return null;
    if (goal.startsWith('Maximize')) return { items: s.items, rop: s.scenario_rop, basis: s.method };
    const cb = data.comparable || [];
    const env = data.envelope;
    const clip = (k, v) => { const r = env[{ flow: 'flow_in' }[k] || k]; if (!isNum(v) || !r) return v; return Math.min(r.max ?? v, Math.max(r.min ?? v, v)); };
    if (goal.startsWith('Minimize')) {
        const m = cb.filter(x => isNum(x.mse_mpa));
        if (m.length < 20) return null;
        const q = [...m].sort((a, b) => a.mse_mpa - b.mse_mpa)[Math.floor(0.25 * (m.length - 1))].mse_mpa;
        const top = m.filter(x => x.mse_mpa <= q);
        const med = k => { const v = top.map(x => x[k]).filter(isNum).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
        return { items: s.items.map(i => ({ ...i, observed: med(i.key), scenario: clip(i.key, med(i.key)) })), rop: med('rop'),
            basis: 'Median parameters of the lowest-quartile MSE intervals (comparable rotary data), limited to the approved envelope. Observation, not a prediction.' };
    }
    return { items: s.items.map(i => ({ ...i, scenario: clip(i.key, data.current[{ flow: 'flow', doc: 'doc', spp: 'spp' }[i.key] || i.key]) })), rop: data.current.rop_on_bottom_30,
        basis: 'Current parameters limited to the approved envelope; ROP assumed unchanged.' };
}

function Optim({ data, u, domain, span, series, fs }: { data?: any; u?: any; domain?: any; span?: any; series?: any; fs?: any }) {
    const c = data.current, env = data.envelope;
    const well = data.well || '';
    const [goal, setGoal] = useState(data.goal);
    const [applied, setApplied] = useState(() => { try { const s = JSON.parse(window.sessionStorage.getItem(SC_KEY) || 'null'); return s && s.well === well ? s : null; } catch { return null; } });
    const sc = useMemo(() => scenarioFor(goal, data), [goal, data]);
    useEffect(() => { try { window.sessionStorage.setItem(SC_KEY, JSON.stringify(applied)); } catch { /* optional */ } }, [applied]);
    const apply = () => setApplied({ well, goal, rop: sc?.rop, items: sc?.items, at: Date.now() });
    const sens = data.sensitivity;
    const conv = { flow: [GPM_LPM, 'L/min', 0], spp: [PSI_BAR, 'bar', 0], wob: [1, 't', 1], rpm: [1, 'rpm', 0], doc: [1, 'mm/rev', 1] };
    const curOf = { wob: c.wob, rpm: c.rpm, flow: c.flow, spp: c.spp, doc: c.doc };
    const cost = data.cost;
    const scenRop = applied?.rop;
    const curRop = cost.rop_current;
    const h = v => (isNum(cost.remaining_m) && isNum(v) && v > 0 ? cost.remaining_m / v : null);
    const hc = h(curRop), hs = h(scenRop);
    const pct = isNum(hc) && isNum(hs) ? (100 * (hs - hc)) / hc : null;
    const money = v => (isNum(v) ? `${fmt(v / 1000, 1)}k${cost.currency ? ` ${cost.currency}` : ''}` : '--');
    const trend = series.map(s => ({ ...s, scen: isNum(scenRop) && isNum(s.rop) ? scenRop : null }));
    const lim = [['WOB (t)', env.wob, 1, 1], ['RPM', env.rpm, 1, 0], ['Flow (L/min)', env.flow_in, GPM_LPM, 0], ['SPP (bar)', env.spp, PSI_BAR, 0], ['Torque (kNm)', env.torque, 1, 0], ['DOC (mm/rev)', env.doc, 1, 1]];
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', height: U(78) }}>
            <Kpi icon={TrendingUp} color={C.green} label="ROP (on-bottom)" value={fmt(c.rop_on_bottom_30, 1)} unit="m/hr" />
            <Kpi icon={Hourglass} color={C.purple} label="WOB" value={fmt(c.wob, 1)} unit="t" />
            <Kpi icon={Gauge} color={C.blue} label="RPM" value={fmt(c.rpm, 0)} unit="rpm" />
            <Kpi icon={Link2} color={C.red} label="Torque" value={fmt(c.torque_knm, 1)} unit="kNm" />
            <Kpi icon={Clock} color={C.yellow} label="SPP" value={fmt(bar(c.spp), 0)} unit="bar" />
            <Kpi icon={Cog} color={C.green} label="MSE" value={fmt(c.mse_mpa, 0)} unit="MPa" />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.86fr 1.12fr 1.12fr', height: U(276) }}>
            <Panel title={<><Crosshair size={16} color={C.blue} style={{ verticalAlign: -2 }} /> Optimization Targets</>}>
                <label className="dp-lbl">Optimization Goal<select value={goal} onChange={e => setGoal(e.target.value)}>{data.goals.map(g => <option key={g}>{g}</option>)}</select></label>
                <div className="dp-limits"><h4>Parameter Limits <small>({data.section || 'no section'} · approved)</small></h4>
                    <table className="ds-kv"><tbody>{lim.map(([l, r, f, d]) => <tr key={l} title={r?.source || 'approved programme range'}><td>{l}</td><td className={r ? '' : 'tx-muted'}>{r ? rangeTxt(r, f, d) : 'not configured'}</td></tr>)}</tbody></table></div>
            </Panel>
            <Panel title="ROP Sensitivity Analysis" sub="(association)" tag={sens.available ? [`R² ${sens.r2} · n ${sens.n}`] : null}>
                {sens.available ? <>
                    <div className="ds-hbars dp-sens">{sens.items.map(i => <div key={i.key} title={i.reason || `standardised coefficient ${i.beta}`}><span>{i.label}</span>
                        <i>{isNum(i.abs) && <s style={{ width: `${Math.min(100, (i.abs / Math.max(...sens.items.map(x => x.abs || 0), 0.01)) * 100)}%`, background: i.beta >= 0 ? C.blue : C.orange }} />}</i>
                        <b>{isNum(i.beta) ? `${i.beta > 0 ? '+' : ''}${fmt(i.beta, 2)}` : 'n/a'}</b></div>)}
                        {sens.excluded.map(x => <div key={x.key} className="is-na" title={x.reason}><span>{x.label}</span><em>excluded: {x.reason}</em></div>)}</div>
                    <p className="ds-note">Standardised OLS coefficient (ROP SD per parameter SD), comparable rotary intervals. Association only{sens.collinear ? ' — inputs collinear, interpret with care' : ''}.</p>
                </> : <NA>{sens.reason}</NA>}
            </Panel>
            <Panel title="Recommended Setpoints" tag={[data.simulated ? 'scenario · simulated' : 'scenario · not validated']}>
                {sc ? <>
                    <table className="ds-table dp-setp"><thead><tr><th>Parameter</th><th>Scenario</th><th>Current</th><th>Approved</th></tr></thead><tbody>
                        {sc.items.map(i => { const [f, un, d] = conv[i.key]; return <tr key={i.key} title={i.response ? 'Response variable - shown for reference' : i.clipped ? 'Observed value limited to the approved range' : ''}>
                            <td>{i.label} ({un}){i.response ? ' *' : ''}</td><td className="tx-info">{fmt(isNum(i.scenario) ? i.scenario * f : null, d)}{i.clipped ? ' ↧' : ''}</td><td>{fmt(isNum(curOf[i.key]) ? curOf[i.key] * f : null, d)}</td><td>{rangeTxt(i.range, f, d)}</td></tr>; })}
                    </tbody></table>
                    <button type="button" className="dp-apply" onClick={apply} title="Updates this on-screen scenario only. Nothing is sent to the PLC, drilling control or any equipment."><PlayCircle size={20} /> Apply to Scenario</button>
                    <p className="ds-note">{applied ? `Scenario applied ${new Date(applied.at).toLocaleTimeString()} (${applied.goal}) — on-screen analysis only, no set points sent.` : '* response variable. Scenario only — never written to the PLC or equipment.'}</p>
                </> : <NA>{data.scenario.reason || 'Not enough comparable data for this goal.'}</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.45fr 1fr', height: U(186) }}>
            <Panel title="ROP Optimization Trend" sub="(on-bottom ROP vs applied scenario)">
                {series.some(s => isNum(s.rop)) ? <TimeChart rows={trend} domain={domain} span={span} u={u} digits={1} yLeft={{ label: 'ROP (m/hr)', domain: [0, 'auto'] }}
                    lines={[{ key: 'rop', name: 'Actual on-bottom ROP', color: C.green, dots: true }, ...(isNum(scenRop) ? [{ key: 'scen', name: 'Scenario ROP (observed best quartile — assumption)', color: C.blue, dash: '5 4' }] : [])]} />
                    : <NA>No drilling in the selected period.</NA>}
            </Panel>
            <Panel title="Cost & Time Impact" sub="(projected)" tag={['scenario · not a forecast']}>
                {!applied ? <NA>Apply a scenario to see the projected time, fuel and cost for the remaining {fmt(cost.remaining_m, 0)} m of the section.</NA>
                    : cost.reason ? <NA>{cost.reason}</NA> : <>
                        <div className="dp-cost">{[[Timer, 'Drilling Time', isNum(hs) ? `${fmt(hs, 1)} h` : '--', pct, `now ${fmt(hc, 1)} h`],
                            [Fuel, 'Fuel', isNum(cost.fuel_l_per_day) && isNum(hs) ? `${fmt((hs / 24) * cost.fuel_l_per_day / 1000, 1)} m³` : 'not configured', isNum(cost.fuel_l_per_day) ? pct : null, isNum(cost.fuel_l_per_day) && isNum(hc) ? `now ${fmt((hc / 24) * cost.fuel_l_per_day / 1000, 1)} m³` : 'set fuel/day'],
                            [Zap, 'Operating Cost', isNum(cost.cost_per_day) && isNum(hs) ? money((hs / 24) * cost.cost_per_day) : 'not configured', isNum(cost.cost_per_day) ? pct : null, isNum(cost.cost_per_day) && isNum(hc) ? `now ${money((hc / 24) * cost.cost_per_day)}` : 'set cost/day']].map(([I, l, v, p, sub]: any) =>
                            <div key={l}><span>{l}</span><I /><b className={isNum(p) ? (p <= 0 ? 'tx-ok' : 'tx-bad') : 'tx-muted'}>{isNum(p) ? `${p > 0 ? '+' : ''}${fmt(p, 0)}%` : '—'}</b><em>{v}</em><small>{sub}</small></div>)}</div>
                        <p className="ds-note" title={cost.assumptions.join('\n')}>Assumes constant ROP ({fmt(curRop, 1)} → {fmt(scenRop, 1)} m/hr) over {fmt(cost.remaining_m, 0)} m, on-bottom time only; cost/fuel ∝ days. Hover for all assumptions.</p>
                    </>}
            </Panel>
        </div>
    </div>;
}

// ================================================================== 3. BIT PERFORMANCE
function BitPage({ data, u, fs }: { data?: any; u?: any; fs?: any }) {
    const b = data.bit;
    if (!b || !b.runs?.length) return <NA>No bit / BHA records for this well. Enter bit runs (with manufacturer, serial, IADC code and the dull grade at pull-out) in Configure › Records.</NA>;
    const run = b.runs.find(r => r.key === b.current) || b.runs[b.runs.length - 1];
    const st = run.stats || {}, i = run.info;
    const tr = (b.trend || []).map(x => ({ ...x, t: x.t * 1000 }));
    const bitDepth = run.in_hole ? data.current.bit_md : run.md_out;
    const ropClass = v => (v < 10 ? C.red : v < 20 ? C.yellow : v < 30 ? C.blue : v < 40 ? C.green : '#5eead4');
    const fit = b.fit;
    const wobLine = fit ? [{ wob: fit.x0, fit: fit.a + fit.b * fit.x0 }, { wob: fit.x1, fit: fit.a + fit.b * fit.x1 }] : [];
    const comp = b.comparison.filter(x => x.comparable);
    const cmpRows = [['rop_mph', 'ROP (m/hr)', 1], ['mse_mpa', 'MSE (MPa)', 0], ['on_bottom_h', 'On-bottom (h)', 1], ['footage_m', 'Footage (m)', 0]].map(([k, l, d]) => {
        const o: any = { name: l, current: st[k] ?? null, d };
        const v = comp.map(x => x[k]).filter(isNum); o.other = v.length ? v.reduce((a, x) => a + x, 0) / v.length : null; return o; });
    const h = b.health || {};
    return <div className="ds-grid">
        <div className="ds-kpis dp-kpis-sm" style={{ gridTemplateColumns: 'repeat(8, minmax(0, 1fr))', height: U(62) }}>
            <Kpi icon={Ruler} color={C.cyan} label="Bit Depth" value={fmt(bitDepth, 0)} unit="m" />
            <Kpi icon={Ruler} color={C.blue} label="Footage Drilled" value={fmt(st.footage_m, 0)} unit="m" title={b.definitions.footage} />
            <Kpi icon={Clock} color={C.blue} label="On-bottom Hours" value={fmt(st.on_bottom_h, 1)} unit="hr" title={b.definitions.run_hours} />
            <Kpi icon={Cog} color={C.green} label="Bit Wear" value={run.wear != null ? fmt(run.wear, 0) : run.in_hole ? 'In hole' : 'No grade'} unit={run.wear != null ? '%' : ''} title={b.definitions.wear} />
            <Kpi icon={BarChart3} color={C.green} label="Average ROP" value={fmt(st.rop_mph, 1)} unit="m/hr" title="On-bottom ROP over the run" />
            <Kpi icon={Activity} color={C.purple} label="Average WOB" value={fmt(st.wob_t, 1)} unit="t" />
            <Kpi icon={Link2} color={C.red} label="Average Torque" value={fmt(st.torque_knm, 1)} unit="kNm" />
            <Kpi icon={Gauge} color={C.blue} label="MSE (median)" value={fmt(st.mse_mpa, 0)} unit="MPa" />
        </div>
        <div className="dp-bitgrid">
            <Panel title="Bit Run Summary" className="dp-span2">
                <table className="ds-kv dp-kv"><tbody>{[['Bit Type', i.bit_type], ['Bit Size', i.bit_size_in ? `${i.bit_size_in} in` : null], ['Manufacturer', i.manufacturer], ['Serial No.', i.serial],
                    ['Depth In', isNum(run.md_in) ? `${fmt(run.md_in, 0)} m` : null], [run.in_hole ? 'Current Depth' : 'Depth Out', isNum(bitDepth) ? `${fmt(bitDepth, 0)} m` : null],
                    ['Footage Drilled', isNum(st.footage_m) ? `${fmt(st.footage_m, 0)} m` : null], ['On-bottom Hours', isNum(st.on_bottom_h) ? `${fmt(st.on_bottom_h, 1)} hr` : null],
                    ['In-hole Time', `${fmt((run.end - run.start) / 3600, 1)} hr`], ['Current ROP', isNum(data.current.rop_on_bottom_30) && run.in_hole ? `${fmt(data.current.rop_on_bottom_30, 1)} m/hr` : null],
                    ['Dull Grade', run.dull?.grade || (run.in_hole ? 'in hole' : 'not recorded')], ['IADC Code', run.iadc.code ? `${run.iadc.code}${run.iadc.valid === false ? ' ⚠ invalid' : run.iadc.valid ? ' ✓' : ''}` : 'not recorded'],
                ].map(([k, v]) => <tr key={k} title={k === 'IADC Code' ? run.iadc.reason || 'Format valid for the recorded bit type' : undefined}><td>{k}</td><td className={v == null ? 'tx-muted' : ''}>{v ?? 'not recorded'}</td></tr>)}</tbody></table>
            </Panel>
            <Panel title="Bit Performance Trend" sub="(current run, on-bottom)">
                {tr.some(x => isNum(x.rop)) ? <AxesChart rows={tr} domain={[tr[0].t, tr[tr.length - 1].t]} span={tr[tr.length - 1].t - tr[0].t} u={u} dots
                    lines={[{ key: 'rop', name: 'ROP (m/hr)', color: C.blue, axis: 'rop', axisLabel: 'ROP (m/hr)' }, { key: 'mse_mpa', name: 'MSE (MPa)', color: C.green, axis: 'mse', axisLabel: 'MSE (MPa)', digits: 0 },
                        { key: 'wob', name: 'WOB (t)', color: C.yellow, axis: 'wob' }, { key: 'torque_knm', name: 'Torque (kNm)', color: C.red, axis: 'tq' }]} /> : <NA>No drilling in the current run window.</NA>}
            </Panel>
            <Panel title="Bit Wear Trend" sub="(IADC dull grades)" tag={['record']}>
                {b.wear_points.length ? <ResponsiveContainer width="100%" height="100%"><ComposedChart data={b.wear_points} margin={{ top: 8, right: 10, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis dataKey="label" tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} />
                    <YAxis width={36 * u} domain={[0, 100]} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Bit wear (%)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 8, style: { textAnchor: 'middle' } }} />
                    <Tooltip contentStyle={TIP} formatter={(v, n, p) => [`${v} % (grade ${p.payload.grade})`, 'Wear']} isAnimationActive={false} />
                    <Area dataKey="wear_pct" fill="rgba(251,146,60,0.35)" stroke={C.orange} isAnimationActive={false} dot={{ r: 3, fill: C.orange }}><LabelList dataKey="wear_pct" position="top" fill="#fde68a" fontSize={fs} formatter={v => `${v}%`} /></Area>
                </ComposedChart></ResponsiveContainer> : <NA>No dull grade recorded yet. Wear is taken only from the IADC dull grade at pull-out — no continuous wear estimate is shown.</NA>}
                {run.in_hole && <p className="ds-note">Current bit in hole: not inspected.</p>}
            </Panel>
            <Panel title="Depth vs ROP" sub="(1-m intervals, current run)">
                {b.scatter.length ? <ResponsiveContainer width="100%" height="100%"><ScatterChart margin={{ top: 4, right: 8, bottom: 8, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis type="number" dataKey="md" domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Bit Depth (m)', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} tickFormatter={v => fmt(v, 0)} />
                    <YAxis type="number" dataKey="rop" width={34 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'ROP (m/hr)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 8, style: { textAnchor: 'middle' } }} />
                    <ZAxis range={[14, 14]} /><Tooltip contentStyle={TIP} formatter={v => fmt(v, 1)} isAnimationActive={false} />
                    <Scatter data={b.scatter} isAnimationActive={false}>{b.scatter.map((p, k) => <Cell key={k} fill={ropClass(p.rop)} />)}</Scatter>
                </ScatterChart></ResponsiveContainer> : <NA>No drilled intervals in the current run.</NA>}
                <div className="dp-rleg">{[['< 10', C.red], ['10–20', C.yellow], ['20–30', C.blue], ['30–40', C.green], ['> 40', '#5eead4']].map(([l, col]) => <span key={l}><i style={{ background: col }} />{l}</span>)}</div>
            </Panel>
            <Panel title="WOB vs ROP" sub="(rotary)" tag={fit ? [`R² = ${fmt(fit.r2, 2)} · association`] : null}>
                {b.scatter.length ? <ResponsiveContainer width="100%" height="100%"><ComposedChart margin={{ top: 4, right: 8, bottom: 8, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis type="number" dataKey="wob" domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'WOB (t)', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} />
                    <YAxis type="number" dataKey="rop" width={34 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} />
                    <Tooltip contentStyle={TIP} formatter={v => fmt(v, 1)} isAnimationActive={false} />
                    <Scatter data={b.scatter.filter(p => isNum(p.wob))} isAnimationActive={false}>{b.scatter.filter(p => isNum(p.wob)).map((p, k) => <Cell key={k} fill={ropClass(p.rop)} />)}</Scatter>
                    {fit && <Line data={wobLine} dataKey="fit" stroke="#e2e8f0" strokeDasharray="5 4" dot={false} isAnimationActive={false} />}
                </ComposedChart></ResponsiveContainer> : <NA>No drilled intervals.</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.1fr 1.05fr 0.8fr', height: U(150) }}>
            <Panel title="Bit Run Comparison" sub={comp.length ? `(vs ${comp.length} comparable: same size & type)` : ''}>
                {comp.length ? <><div className="dp-cmp">{cmpRows.map((m: any) => { const mx = Math.max(m.current || 0, m.other || 0) || 1; return <div key={m.name} title="Each metric on its own scale">
                    <div className="dp-cmpbars">{[['current', '#1e90ff'], ['other', '#64748b']].map(([k, col]) => <div key={k}><b>{isNum(m[k]) ? fmt(m[k], m.d) : 'n/a'}</b><i style={{ height: `${(100 * (m[k] || 0)) / mx}%`, background: col }} /></div>)}</div>
                    <span>{m.name}</span></div>; })}</div>
                    <div className="dp-mapleg"><span><i style={{ width: 10, height: 10, background: '#1e90ff', display: 'inline-block' }} /> Current bit</span><span><i style={{ width: 10, height: 10, background: '#64748b', display: 'inline-block' }} /> Comparable runs (mean)</span></div></>
                    : <NA>No comparable runs (same bit size and type over this interval){b.comparison.length ? `: ${b.comparison.map(x => `${x.label} – ${x.reason}`).join('; ')}` : ''}.</NA>}
            </Panel>
            <Panel title="Bit Event Log">
                <Table cls="ds-table-tight" head={['Date & Time', 'Depth (m)', 'Event', 'Remarks']} rows={b.events.map(e => [e.t ? fmtTime(e.t, true) : '—', fmt(e.md, 0), e.event, e.remarks])} empty="No bit events." />
            </Panel>
            <Panel title="Bit Health Status">
                <div className="dp-health">
                    <div className="dp-hs">{h.tone === 'ok' ? <CheckCircle2 color={C.green} /> : h.tone === 'muted' ? <MinusCircle color="#7b8ea5" /> : <AlertTriangle color={h.tone === 'bad' ? C.red : C.yellow} />}
                        <div><b className={`tx-${h.tone || 'muted'}`}>{h.status || 'Unknown'}</b><span>{h.text}</span></div></div>
                    <div className="dp-gauge"><i />{isNum(h.wear_pct) && <b style={{ left: `${h.wear_pct}%` }}>▼</b>}</div>
                    <div className="dp-gl"><span>Low wear</span><span>High wear</span></div>
                    {isNum(h.mse_ratio) && <p className="ds-note" title={h.mse_note}>MSE trend in run: ×{fmt(h.mse_ratio, 2)} (association, not wear)</p>}
                </div>
            </Panel>
        </div>
    </div>;
}

// ================================================================== 4. DRILLING DYSFUNCTION
function density(points, xk, yk) {
    if (!points.length) return [];
    const xs = points.map(p => p[xk]), ys = points.map(p => p[yk]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const n = 24, g: any = {};
    const key = p => `${Math.min(n - 1, Math.floor(((p[xk] - x0) / (x1 - x0 || 1)) * n))}-${Math.min(n - 1, Math.floor(((p[yk] - y0) / (y1 - y0 || 1)) * n))}`;
    points.forEach(p => { const k = key(p); g[k] = (g[k] || 0) + 1; });
    const mx = Math.max(...Object.values<number>(g));
    return points.map(p => ({ ...p, d: g[key(p)] / mx }));
}
const dcol = d => `hsl(${240 - 240 * d}, 85%, 55%)`;

function Dysf({ data, u, fs }: { data?: any; u?: any; fs?: any }) {
    const d = data.dysfunction;
    const t = Object.fromEntries(d.table.map(x => [x.key, x]));
    const wins = d.windows.map(w => ({ ...w, t: w.t * 1000 }));
    const dom = wins.length ? [wins[0].t, wins[wins.length - 1].t] : [data.start * 1000, data.stop * 1000];
    const pts = useMemo(() => density(d.hr_points.filter(p => isNum(p.rpm) && isNum(p.tq)), 'rpm', 'tq'), [d.hr_points]);
    const wr = useMemo(() => density(d.wob_rop, 'wob', 'rop'), [d.wob_rop]);
    const kp = (k, I, col, label) => { const x = t[k]; const [tone] = LV[x.status] || ['muted']; return <Kpi key={k} icon={I} color={col} label={label} value={isNum(x.current) ? fmt(x.current, k === 'tq_osc' || k === 'flow_inst' ? 1 : 2) : null}
        unit={x.unit} sub={x.status} tone={tone} title={x.reason || `${d.definitions[k]}. Watch ${x.watch ?? 'not set'}, alert ${x.alert ?? 'not set'}`} />; };
    const sev = { High: 'bad', Medium: 'warn' };
    const sp = d.spectrum;
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', height: U(78) }}>
            {kp('ssi', Activity, C.red, 'Stick-Slip Index (surface)')}
            {kp('tq_osc', Hourglass, C.purple, 'Torque Oscillation')}
            {kp('vib', Waves, C.orange, 'Vibration Level (RMS)')}
            {kp('surge', Droplets, C.blue, 'Pressure Surge Index')}
            {kp('flow_inst', Thermometer, C.red, 'Flow Instability')}
            <div className="ds-kpi dp-kpi" title={d.score_method}><span className="dp-tile" style={{ color: C.green, background: `${C.green}1f`, borderColor: `${C.green}55` }}><Cog /></span>
                <div className="ds-kpi-text"><span>Dysfunction Risk (indicator)</span>
                    <div className={`dp-riskbar is-${BAND_TONE[d.band] || 'muted'}`}><b>{d.band || 'No score'}</b>{isNum(d.score) && <i style={{ width: `${d.score}%` }} />}</div>
                    <em className="is-muted">{isNum(d.score) ? `score ${fmt(d.score, 0)}/100, not a probability` : 'needs ≥ 2 evaluable indicators'}</em></div></div>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.5fr 1fr', height: U(214) }}>
            <Panel title="1. Dysfunction Indicators" sub={`(${d.source || 'no high-rate source'}, ${d.window_s} s windows)`} tag={d.simulated ? ['simulated stream'] : null}>
                {wins.length ? <AxesChart rows={wins} domain={dom} span={dom[1] - dom[0]} u={u}
                    lines={[{ key: 'ssi', name: 'Stick-slip index', color: C.red, axis: 'idx', axisLabel: 'Index (–)', tickDigits: 2, digits: 2 }, { key: 'tq_osc', name: 'Torque osc. (%)', color: C.yellow, axis: 'pct', axisLabel: '%' },
                        { key: 'vib', name: 'Vibration (g RMS)', color: C.blue, axis: 'g', tickDigits: 2, digits: 2 }, { key: 'surge', name: 'Pressure surge index', color: C.green, axis: 'idx', digits: 2 },
                        { key: 'flow_inst', name: 'Flow instability (%)', color: C.cyan, axis: 'pct', digits: 1 }]} />
                    : <NA>{d.rate_reason || 'No evaluable windows in the selected period.'}</NA>}
            </Panel>
            <Panel title="2. Real-time Dysfunction Status" sub="(median of last 10 windows)">
                <table className="ds-table dp-dstat"><thead><tr><th>Parameter</th><th>Current</th><th>Watch / Alert</th><th>Status</th></tr></thead><tbody>
                    {d.table.map(x => <tr key={x.key} title={x.reason || d.definitions[x.key] || ''}><td>{x.label}</td><td>{isNum(x.current) ? `${fmt(x.current, x.unit === '%' ? 1 : 2)}${x.unit ? ` ${x.unit}` : ''}` : '—'}</td>
                        <td>{x.watch != null || x.alert != null ? `${x.watch ?? '—'} / ${x.alert ?? '—'}` : '—'}</td><td><StatusDot s={x.status} /></td></tr>)}
                    <tr title={d.score_method}><td><b>Dysfunction Risk</b></td><td>{isNum(d.score) ? `${fmt(d.score, 0)}/100` : '—'}</td><td>indicator</td><td><StatusDot s={d.band ? { Low: 'Normal', Elevated: 'Watch', High: 'Alert' }[d.band] : 'Unknown'} /></td></tr>
                </tbody></table>
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1fr 1fr 1.02fr', height: U(176) }}>
            <Panel title="3. Torque vs RPM" sub="(surface, high-rate)">
                {pts.length ? <ResponsiveContainer width="100%" height="100%"><ScatterChart margin={{ top: 4, right: 8, bottom: 8, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis type="number" dataKey="rpm" tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} domain={['auto', 'auto']} label={{ value: 'RPM (surface)', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} />
                    <YAxis type="number" dataKey="tq" width={34 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} domain={['auto', 'auto']} label={{ value: 'Torque (kNm)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 8, style: { textAnchor: 'middle' } }} />
                    <ZAxis range={[10, 10]} /><Tooltip contentStyle={TIP} formatter={v => fmt(v, 1)} isAnimationActive={false} />
                    <Scatter data={pts} isAnimationActive={false}>{pts.map((p, k) => <Cell key={k} fill={dcol(p.d)} />)}</Scatter>
                </ScatterChart></ResponsiveContainer> : <NA>{d.rate_reason || 'Needs rotary drilling with verified torque unit in the high-rate window.'}</NA>}
                <p className="ds-note">Colour = point density. Surface variability, not confirmed downhole stick-slip.</p>
            </Panel>
            <Panel title="4. WOB vs ROP" sub="(1-m rotary intervals)">
                {wr.length ? <ResponsiveContainer width="100%" height="100%"><ScatterChart margin={{ top: 4, right: 8, bottom: 8, left: 0 }}>
                    <CartesianGrid stroke={GRID} />
                    {d.wob_range && <ReferenceArea x1={d.wob_range.min ?? undefined} x2={d.wob_range.max ?? undefined} ifOverflow="extendDomain" fill="rgba(34,224,122,0.12)" stroke="rgba(34,224,122,0.5)"
                        label={{ value: 'Approved WOB range', fill: '#86efac', fontSize: fs, position: 'insideTop' }} />}
                    <XAxis type="number" dataKey="wob" tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} domain={['auto', 'auto']} label={{ value: 'WOB (t)', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} />
                    <YAxis type="number" dataKey="rop" width={34 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'ROP (m/hr)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 8, style: { textAnchor: 'middle' } }} />
                    <ZAxis range={[12, 12]} /><Tooltip contentStyle={TIP} formatter={v => fmt(v, 1)} isAnimationActive={false} />
                    <Scatter data={wr} isAnimationActive={false}>{wr.map((p, k) => <Cell key={k} fill={dcol(p.d)} />)}</Scatter>
                </ScatterChart></ResponsiveContainer> : <NA>No rotary-drilling intervals in the period.</NA>}
                <p className="ds-note">Shaded band = approved programme WOB range; no bit-bounce zone is inferred from surface WOB.</p>
            </Panel>
            <Panel title="5. Vibration Spectrum" sub={sp ? `(${fmtTime(sp.t)}, ${sp.fs} Hz, N ${sp.n}, Δf ${sp.df} Hz, ${sp.window})` : ''} tag={sp?.simulated ? ['simulated accelerometer'] : null}>
                {sp ? <ResponsiveContainer width="100%" height="100%"><ComposedChart data={sp.points} margin={{ top: 16, right: 8, bottom: 8, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis type="number" dataKey="f" domain={[0, sp.fmax]} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Frequency (Hz)', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} />
                    <YAxis width={34 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} tickFormatter={v => fmt(v, 2)} label={{ value: 'Amplitude (g)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 8, style: { textAnchor: 'middle' } }} />
                    <Tooltip contentStyle={TIP} labelFormatter={v => `${v} Hz`} formatter={v => [`${fmt(v, 3)} g`, 'Amplitude']} isAnimationActive={false} />
                    <Line dataKey="a" stroke={C.cyan} dot={false} strokeWidth={1.2} isAnimationActive={false} />
                    {sp.peaks.slice(0, 3).map(p => <ReferenceDot key={p.f} x={p.f} y={p.a} r={3} fill={C.yellow} stroke="none" label={{ value: `${fmt(p.f, 0)} Hz`, fill: '#fde68a', fontSize: fs - 1, position: 'top' }} />)}
                </ComposedChart></ResponsiveContainer> : <NA>{d.spectrum_reason}</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.5fr 1fr', height: U(148) }}>
            <Panel title="6. Recent Dysfunction Events" sub="(persistence & hysteresis)">
                <Table cls="ds-table-tight" head={['Start', 'Depth (m)', 'Event', 'Severity', 'Duration', 'Status', 'Evidence']}
                    rows={d.events.slice(0, 12).map(e => [fmtTime(e.start, true), fmt(e.md, 0), e.label, <span key="s" className={`wb-sev is-${sev[e.severity]}`}>{e.severity}</span>,
                        `${fmt(e.duration_s / 60, 1)} min`, e.status, <span key="v" title={e.method}>{e.evidence}</span>])}
                    empty={d.rate_reason || 'No indicator events in the high-rate window (or thresholds not configured).'} />
            </Panel>
            <Panel title="7. Recommendations" sub="(rule-based, advisory)"><Checks items={data.recommendations} /></Panel>
        </div>
    </div>;
}
