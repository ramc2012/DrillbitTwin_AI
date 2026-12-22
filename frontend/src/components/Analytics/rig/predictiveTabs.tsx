import type { ReactNode } from 'react';
// Page 6 — Predictive Intelligence (Risk Forecast, Optimization, Offset Comparison, Anomaly Detection).
// Layout follows the approved reference designs. All values come from /analytics/predictive
// (services/predictive.py). No validated predictive model exists: scores are labelled as scores,
// extrapolations and scenarios are labelled as such, and demo outputs say SIMULATED EXAMPLE — NOT VALIDATED.
import React, { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, AlertOctagon, AlertTriangle, ArrowDown, ArrowRight, ArrowUp, BarChart3, Brain, CheckCircle2, Clock, Cog, Coins, Fuel, Gauge, Lightbulb,
    Link, MinusCircle, ShieldCheck, Siren, Target, TrendingUp, Trophy } from 'lucide-react';
import { C, NA, Panel, TimeChart, U, useUnit } from './drillstringTabs';
import { Kpi } from './performanceTabs';
import { fmt, fmtTime, isNum, mul } from './format';
import './drillstring.css';
import './performance.css';
import './predictive.css';

const GRID = 'rgba(120, 160, 210, 0.14)';
const AXIS = '#9fb3c8';
const TIP = { backgroundColor: '#061325', border: '1px solid #1f6fb5', borderRadius: 4, fontSize: 11, padding: '4px 8px' };
const PSI_BAR = 0.0689476;
const GPM_LPM = 3.78541;
const LV = { Normal: ['ok', CheckCircle2], Watch: ['warn', AlertTriangle], Critical: ['bad', AlertOctagon], Alert: ['bad', AlertOctagon] };
const pct0 = v => (isNum(v) ? `${v > 0 ? '+' : ''}${fmt(v, 0)}%` : '--');

function StatusTag({ data }: { data?: any }) {
    return <span className={`pi-tag ${data.simulated ? 'is-sim' : ''}`}>{data.simulated ? 'SIMULATED EXAMPLE — NOT VALIDATED' : 'NOT A VALIDATED MODEL'}</span>;
}

export function ScoreGauge({ value, max = 100, label, sub, color, u }: { value?: any; max?: number; label?: any; sub?: any; color?: any; u?: any }) {
    const v = isNum(value) ? Math.max(0, Math.min(max, value)) : null;
    const r = 52, cx = 64, cy = 64;
    const arc = (a0, a1) => {
        const p = a => [cx + r * Math.cos(Math.PI * (1 - a)), cy - r * Math.sin(Math.PI * (1 - a))];
        const [x0, y0] = p(a0), [x1, y1] = p(a1);
        return `M ${x0} ${y0} A ${r} ${r} 0 ${a1 - a0 > 0.5 ? 1 : 0} 1 ${x1} ${y1}`;
    };
    return <svg viewBox="0 0 128 86" className="pi-gauge" aria-label={label}>
        <path d={arc(0, 1)} stroke="#1d4f86" strokeWidth={14} fill="none" />
        {v !== null && v > 0 && <path d={arc(0, v / max)} stroke={color} strokeWidth={14} fill="none" />}
        <text x={cx} y={cy - 2} textAnchor="middle" fill="#fff" fontSize={v === null ? 14 : 24} fontWeight={800}>{v === null ? 'No score' : fmt(value, value % 1 && value < 99.95 ? 1 : 0)}<tspan fontSize={11}>{v === null ? '' : '/100'}</tspan></text>
        <text x={cx} y={cy + 18} textAnchor="middle" fill={color} fontSize={11.5} fontWeight={700}>{sub}</text>
    </svg>;
}

export function Ring({ value, label, sub, color }: { value?: any; label?: any; sub?: any; color?: any }) {
    const v = isNum(value) ? Math.max(0, Math.min(100, value)) : null;
    const r = 26, c = 2 * Math.PI * r;
    return <div className="pi-ring"><svg viewBox="0 0 64 64"><circle cx={32} cy={32} r={r} stroke="#12345a" strokeWidth={7} fill="none" />
        {v !== null && <circle cx={32} cy={32} r={r} stroke={color} strokeWidth={7} fill="none" strokeDasharray={`${(c * v) / 100} ${c}`} transform="rotate(-90 32 32)" strokeLinecap="round" />}
        <text x={32} y={36} textAnchor="middle" fill="#fff" fontSize={v === null ? 9 : 13} fontWeight={800}>{v === null ? 'n/a' : `${fmt(v, 0)}%`}</text></svg>
        <div><b>{label}</b><span>{sub}</span></div></div>;
}

export function Numbered({ items, empty }: { items?: any; empty?: any }) {
    if (!items?.length) return <NA>{empty}</NA>;
    return <ol className="pi-num">{items.map((t, i) => <li key={i}><b>{i + 1}</b><span>{t}</span></li>)}</ol>;
}
export function CheckList({ items }: { items?: any }) {
    return <ul className="pi-check">{items.map((t, i) => <li key={i}><CheckCircle2 size={15} /><span>{t}</span></li>)}</ul>;
}

function Frame({ tab, tabs, data, u, children }: { tab?: any; tabs?: any; data?: any; u?: any; children?: ReactNode }) {
    const [params, setParams] = useSearchParams();
    const go = t => { const next = new URLSearchParams(params); next.set('tab', t); setParams(next, { replace: true }); };
    return <>
        <nav className="ds-tabs pi-tabs" role="tablist">{tabs.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'is-active' : ''} onClick={() => go(t)}>{t}</button>)}</nav>
        {data?.available && <div className="pi-statusbar"><StatusTag data={data} /><span>Advisory only — nothing on this page sends commands to rig equipment. Period: {fmtTime(data.start, true)} – {fmtTime(data.stop, true)}.</span></div>}
        {children}
    </>;
}

export function PredPage({ tab, tabs, data, error }: { tab?: any; tabs?: any; data?: any; error?: any }) {
    const [ref, u]: any = useUnit();
    const Body = { 'Risk Forecast': Risk, Optimization: Optim, 'Offset Comparison': Offset, 'Anomaly Detection': Anomaly }[tab] || Risk;
    return <div className="ds-page rp-page pi-page" ref={ref} style={{ '--u': u }}>
        <Frame tab={tab} tabs={tabs} data={data} u={u}>
            {!data ? <NA>{error || 'Loading predictive analytics…'}</NA> : !data.available ? <NA>{data.reason || 'Predictive analytics not available.'}</NA> : <Body data={data} u={u} />}
        </Frame>
    </div>;
}

const levelColor = l => (l === 'Alert' || l === 'Critical' ? C.red : l === 'Watch' ? C.yellow : l === 'Normal' ? C.green : '#64748b');
const scoreColor = s => (!isNum(s) ? '#64748b' : s >= 60 ? C.red : s >= 25 ? C.yellow : C.green);

function OffsetRopChart({ off, u, cumulative }: { off?: any; u?: any; cumulative?: any }) {
    const fs = Math.max(10, Math.round(10 * u));
    const rows = cumulative ? off.cumulative : off.series;
    if (!off.count) return <NA>No offset wells for this well. Import them in Configure › Offset wells.</NA>;
    if (!rows?.some(r => isNum(r.current) || isNum(r.best))) return <NA>No comparable depth data.</NA>;
    return <ResponsiveContainer width="100%" height="100%"><LineChart data={rows} margin={{ top: 4, right: 12, bottom: 10, left: 0 }}>
        <CartesianGrid stroke={GRID} /><XAxis dataKey="md" type="number" domain={[0, 'auto']} tickFormatter={v => fmt(v, 0)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID}
            label={{ value: 'Depth (m)', position: 'insideBottom', offset: -6, fill: AXIS, fontSize: fs }} />
        <YAxis width={40 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: cumulative ? 'Avg ROP to depth (m/hr)' : 'ROP (m/hr)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 6, style: { textAnchor: 'middle' } }} />
        <Tooltip contentStyle={TIP} labelFormatter={v => `${fmt(v, 0)} m`} formatter={(v, n) => [`${fmt(v, 1)} m/hr`, n]} isAnimationActive={false} />
        <Legend verticalAlign="top" height={18 * u} iconType="plainline" wrapperStyle={{ fontSize: fs }} />
        <Line dataKey="current" name="Current Well" stroke="#38bdf8" strokeWidth={2} dot={{ r: 1.5 }} connectNulls={false} isAnimationActive={false} />
        {off.best && <Line dataKey="best" name={`Best Offset (${off.best.name.replace(' (simulated)', '')})`} stroke="#22e07a" strokeWidth={2} dot={{ r: 1.5 }} isAnimationActive={false} />}
        <Line dataKey="avg" name="Offset Average (matched)" stroke="#facc15" strokeWidth={2} dot={false} isAnimationActive={false} />
    </LineChart></ResponsiveContainer>;
}

// ================================================================== 1. RISK FORECAST
function Risk({ data, u }: { data?: any; u?: any }) {
    const st = data.stuck, an = data.anomaly, fc = data.forecast, off = data.offsets;
    const span = (data.stop - data.start) * 1000;
    const trend = (data.risk_trend || []).map(x => ({ t: x.t * 1000, stuck: x.stuck, well: x.well, equip: x.equip, overall: x.overall }));
    const conv = it => (it.key === 'spp' ? [PSI_BAR, 'bar', 0] : it.key === 'flow_in' ? [GPM_LPM, 'L/min', 0] : [1, it.unit, 1]);
    const arrow = t => (t === 'up' ? <ArrowUp size={16} color={C.yellow} /> : t === 'down' ? <ArrowDown size={16} color={C.cyan} /> : <ArrowRight size={16} color="#94a3b8" />);
    return <div className="ds-grid">
        <div className="ds-row" style={{ gridTemplateColumns: '1.11fr 1.12fr 1fr', height: U(180) }}>
            <Panel title="Stuck Pipe Risk" sub="(score)" tag={['score, not a probability']}>
                <div className="pi-stuck">
                    <ScoreGauge value={st.score} sub={st.score === null ? (st.of ? `${st.inputs ?? 0}/${st.of} inputs` : 'no data') : `${st.band} score`} color={scoreColor(st.score)} u={u} />
                    <div className="pi-contrib">{st.contributors.map(c => <div key={c.name} title={c.basis}><i style={{ background: levelColor(c.level) }} /><span>{c.name}</span>
                        <b style={{ color: levelColor(c.level) }}>{c.level || 'No data'}</b></div>)}</div>
                </div>
            </Panel>
            <Panel title="Dysfunction Indicators" sub="(score 0–100)" tag={['not probabilities']}>
                <div className="rp-ind pi-dys">{data.dysfunction.map(d => <div key={d.name} className={isNum(d.score) ? '' : 'is-na'} title={d.basis || d.reason}>
                    <span />{/* icon slot */}<span>{d.name}</span>
                    {isNum(d.score) ? <><i><s style={{ width: `${d.score}%`, background: 'linear-gradient(90deg,#facc15,#fde68a)' }} /></i><b>{fmt(d.score, 0)}</b></> : <em>{d.reason}</em>}
                </div>)}</div>
            </Panel>
            <Panel title="Anomaly Detection">
                <table className="pi-table"><thead><tr><th>Parameter</th><th>Status</th></tr></thead><tbody>
                    {an.status.map(s => { const [tone, I] = LV[s.status] || ['muted', MinusCircle]; return <tr key={s.key} title={s.reason || (isNum(s.z) ? `z = ${s.z}, baseline ${s.baseline} ${s.unit}` : '')}>
                        <td>{s.label}</td><td className={`tx-${tone}`}><I size={14} /> {s.status}</td></tr>; })}
                </tbody></table>
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.05fr 1.18fr 1fr', height: U(190) }}>
            <Panel title="Parameter Forecast" sub={fc.available ? `(Next ${fc.horizon_min} min)` : ''} tag={[data.simulated ? 'simulated · not validated' : 'extrapolation · not validated']}>
                {fc.available ? <table className="pi-table pi-num-table" title={fc.method}><thead><tr><th>Parameter</th><th>Current</th><th>Extrapolated</th><th>±80 %</th><th>Trend</th></tr></thead><tbody>
                    {fc.items.map(it => { const [f, unit, d] = conv(it); return <tr key={it.key}><td>{it.label} ({unit})</td>
                        {it.reason ? <td colSpan={4} className="tx-muted">{it.reason}</td> : <><td>{fmt(mul(it.current, f), d)}</td><td>{fmt(mul(it.predicted, f), d)}</td><td>{fmt(mul(it.band, f), d)}</td><td>{arrow(it.trend)}</td></>}</tr>; })}
                </tbody></table> : <NA>{fc.reason}</NA>}
            </Panel>
            <Panel title="Offset Well Comparison" sub="(ROP)"><OffsetRopChart off={off} u={u} /></Panel>
            <Panel title="Recommended Actions" sub="(rule-based)"><Numbered items={data.actions} /></Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '2.92fr 1fr', height: U(140) }}>
            <Panel title="Risk Trend" sub="(selected period · anomaly-based indicator scores 0–100)">
                {trend.some(x => isNum(x.overall)) ? <TimeChart rows={trend} domain={[data.start * 1000, data.stop * 1000]} span={span} u={u} digits={0} yLeft={{ label: 'Score', domain: [0, 100] }}
                    lines={[{ key: 'stuck', name: 'Stuck pipe indicators', color: C.red, connect: true }, { key: 'well', name: 'Return-flow indicators', color: C.yellow, connect: true },
                        { key: 'equip', name: 'Pump / rotary indicators', color: C.cyan, connect: true }, { key: 'overall', name: 'Overall', color: C.purple, connect: true }]} />
                    : <NA>No evaluated samples in this period (needs drilling / circulating data with a baseline).</NA>}
            </Panel>
            <Panel title={<><Lightbulb size={16} color={C.yellow} style={{ verticalAlign: -2 }} /> Insights</>} sub="(rule-based)"><CheckList items={data.insights} /></Panel>
        </div>
    </div>;
}

// ================================================================== 2. OPTIMIZATION
function Optim({ data, u }: { data?: any; u?: any }) {
    const o = data.optimisation;
    const fs = Math.max(10, Math.round(10 * u));
    const sc = o.scenario;
    const cur = sc?.currency ? ` ${sc.currency}` : '';
    const money = v => (isNum(v) ? `${fmt(v / 1000, 1)}k${cur}` : '--');
    const conv = t => (t.key === 'spp' ? [PSI_BAR, 'bar', 0] : t.key === 'flow_in' ? [GPM_LPM, 'L/min', 0] : [1, t.unit, 1]);
    const rng = (t, f, d) => (t.range ? `${isNum(t.range.min) ? fmt(mul(t.range.min, f), d) : '…'} – ${isNum(t.range.max) ? fmt(mul(t.range.max, f), d) : '…'}` : 'No approved range');
    const stTone = s => (s === 'In range' ? 'ok' : s ? 'warn' : 'muted');
    const OPP = ['#22e07a', '#1e90ff', '#facc15', '#fb923c', '#a855f7', '#22d3ee'];
    const costSaved = sc && isNum(sc.cost_current) ? sc.cost_current - sc.cost_benchmark : null;
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ gridTemplateColumns: '1fr 1.08fr 1fr 1.08fr 1.15fr', height: U(80) }}>
            <Kpi icon={Target} color={C.cyan} label="Optimization Goal" value={<span className="pi-goal">{o.goal}</span>} />
            <Kpi icon={TrendingUp} color={C.green} label="ROP Gain Potential" value={pct0(o.gain_pct)} tone={isNum(o.gain_pct) ? 'green' : 'muted'}
                sub={isNum(o.gain_pct) ? `${o.gain_mph > 0 ? '+' : ''}${fmt(o.gain_mph, 1)} m/hr vs benchmark` : 'No benchmark'} info={`Benchmark gap (observed data, not a forecast): ${o.benchmark_source || 'none'}`} />
            <Kpi icon={Coins} color={C.green} label="Cost Reduction (scenario)" value={isNum(costSaved) ? money(-costSaved) : '--'} tone={isNum(costSaved) ? 'green' : 'muted'}
                sub={isNum(costSaved) ? `${fmt(sc.days_saved, 2)} days, remaining section` : (sc ? 'Needs cost per day' : 'Needs benchmark and section TD')} info={sc?.assumptions?.join('; ')} />
            <Kpi icon={Cog} color={C.cyan} label="Efficiency Gain" value={isNum(o.efficiency_gain_pct) ? `+${fmt(o.efficiency_gain_pct, 1)}%` : '--'} tone={isNum(o.efficiency_gain_pct) ? 'green' : 'muted'}
                sub={isNum(o.efficiency_gain_pct) ? '(connection ILT recoverable)' : 'Needs connection target'} info="Connection time above the approved target, as % of the period" />
            <Kpi icon={ShieldCheck} color={C.green} label="Recommendation Confidence" value={<span className="pi-goal is-muted">Not validated</span>} tone="muted" sub="No validated model" info={o.confidence_reason} />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1fr 1.1fr 1fr', height: U(185) }}>
            <Panel title="Optimization Targets" sub={o.section ? `(${o.section})` : ''}>
                <table className="pi-table pi-num-table"><thead><tr><th>Parameter</th><th>Current</th><th>Approved Range</th><th>Status</th></tr></thead><tbody>
                    {o.targets.map(t => { const [f, unit, d] = conv(t); return <tr key={t.key} title={t.source}><td>{t.label} ({unit})</td><td>{t.reason ? '--' : fmt(mul(t.current, f), d)}</td>
                        <td>{t.reason || rng(t, f, d)}</td><td className={`tx-${stTone(t.status)}`}>{t.status || '--'}</td></tr>; })}
                </tbody></table>
            </Panel>
            <Panel title="Optimization Opportunities" sub="(evidence)">
                {o.opportunities.length ? <table className="pi-table pi-opp"><thead><tr><th>#</th><th>Opportunity</th><th>Evidence</th></tr></thead><tbody>
                    {o.opportunities.map((x, i) => <tr key={x.text} title={x.basis}><td>{i + 1}</td><td>{x.text}</td><td>{isNum(x.evidence_pct)
                        ? <div className="pi-bar"><i><s style={{ width: `${Math.min(100, x.evidence_pct)}%`, background: OPP[i % 6] }} /></i><b style={{ color: OPP[i % 6] }}>{fmt(x.evidence_pct, 0)}%</b></div>
                        : <span className="tx-muted">hypothesis</span>}</td></tr>)}</tbody></table>
                    : <NA>No parameter outside the approved envelope and no connection above target in this period.</NA>}
            </Panel>
            <Panel title="Current vs Optimized Parameter Set" sub="(in envelope)">
                <table className="pi-table pi-num-table"><thead><tr><th>Parameter</th><th>Current</th><th>In Envelope</th><th>Change</th></tr></thead><tbody>
                    <tr><td>ROP (m/hr)</td><td>{fmt(o.current_rop, 1)}</td><td>{isNum(o.benchmark_rop) ? `${fmt(o.benchmark_rop, 1)}*` : '--'}</td><td className="tx-ok">{pct0(o.gain_pct)}</td></tr>
                    {o.targets.map(t => { const [f, unit, d] = conv(t); return <tr key={t.key}><td>{t.label} ({unit})</td><td>{t.reason ? '--' : fmt(mul(t.current, f), d)}</td>
                        <td>{isNum(t.optimized) ? fmt(mul(t.optimized, f), d) : '--'}</td><td className={t.change_pct ? 'tx-warn' : 'tx-ok'}>{isNum(t.change_pct) ? pct0(t.change_pct) : '--'}</td></tr>; })}
                </tbody></table>
                <p className="ds-note">* ROP column is the observed benchmark ({o.benchmark_source || 'none'}), not a predicted result.</p>
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.1fr 1.03fr 1fr', height: U(185) }}>
            <Panel title="Optimized Performance Forecast" sub="(scenario: constant ROP)" tag={[data.simulated ? 'simulated · not validated' : 'scenario · not a forecast']}>
                {o.curve.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={o.curve} margin={{ top: 4, right: 12, bottom: 10, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis dataKey="h" type="number" domain={[0, 24]} ticks={[0, 4, 8, 12, 16, 20, 24]} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Time (hours of drilling)', position: 'insideBottom', offset: -6, fill: AXIS, fontSize: fs }} />
                    <YAxis width={46 * u} reversed domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Depth (m)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 6, style: { textAnchor: 'middle' } }} />
                    <Tooltip contentStyle={TIP} labelFormatter={v => `+${v} h`} formatter={(v, n) => [`${fmt(v, 0)} m`, n]} isAnimationActive={false} />
                    <Legend verticalAlign="top" height={18 * u} iconType="plainline" wrapperStyle={{ fontSize: fs }} />
                    {isNum(o.benchmark_rop) && <Line dataKey="benchmark" name={`At benchmark ROP (${fmt(o.benchmark_rop, 1)} m/hr)`} stroke="#22e07a" strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />}
                    <Line dataKey="current" name={`At current ROP (${fmt(o.current_rop, 1)} m/hr)`} stroke="#1e90ff" strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />
                </LineChart></ResponsiveContainer> : <NA>Needs on-bottom ROP in the period.</NA>}
            </Panel>
            <Panel title="Cost & Time Impact" sub="(scenario, remaining section)">
                {sc ? <div className="pi-impact">
                    {[[Clock, C.cyan, 'Projected Drilling Time', `${fmt(mul(sc.hours_current, 1 / 24), 2)} d`, `${fmt(mul(sc.hours_benchmark, 1 / 24), 2)} d`, isNum(sc.days_saved) ? `${fmt(-sc.days_saved, 2)} days` : '--'],
                        [Fuel, C.orange, 'Fuel Consumption', sc.fuel_current != null ? `${fmt(sc.fuel_current, 0)} L` : 'not set', sc.fuel_benchmark != null ? `${fmt(sc.fuel_benchmark, 0)} L` : 'not set',
                            sc.fuel_current != null ? `${fmt(sc.fuel_benchmark - sc.fuel_current, 0)} L` : 'Needs fuel/day'],
                        [Coins, C.yellow, 'Operating Cost', money(sc.cost_current), money(sc.cost_benchmark), isNum(costSaved) ? money(-costSaved) : 'Needs cost/day']].map(([I, col, l, a, b, d]: any) =>
                        <div key={l}><I size={26} color={col} strokeWidth={1.6} /><span><b>{l}</b><em>Current: {a}</em><em className="tx-ok">At benchmark: {b}</em></span><strong>{d}</strong></div>)}
                    <p className="ds-note">{sc.remaining_m} m to section TD. {sc.assumptions.join(' · ')}.</p>
                </div> : <NA>Needs a benchmark ROP, current ROP and the section TD from the active programme.</NA>}
            </Panel>
            <Panel title="Constraint Monitor">
                <table className="pi-table pi-num-table"><thead><tr><th>Parameter</th><th>Current</th><th>Limit</th><th>Status</th></tr></thead><tbody>
                    {o.constraints.map(c => <tr key={c.label}><td>{c.label} ({c.unit})</td><td>{fmt(c.current, c.unit === 'sg' ? 2 : c.unit === 'psi' ? 0 : 1)}</td><td title={c.rule}>{isNum(c.limit) ? `≤ ${fmt(c.limit, c.unit === 'sg' ? 2 : c.unit === 'psi' ? 0 : 1)}${c.rule?.includes('rating') ? ' (rating)' : ''}` : isNum(c.planned_max) ? <span className="tx-muted" title={c.note}>plan ≤ {fmt(c.planned_max, 0)} (not a limit)</span> : '--'}</td>
                        <td className={`tx-${c.status === 'OK' ? 'ok' : c.status === 'Exceeded' ? 'bad' : 'muted'}`}>{c.status === 'OK' ? <CheckCircle2 size={14} /> : c.status === 'Exceeded' ? <AlertTriangle size={14} /> : null} {c.status}</td></tr>)}
                </tbody></table>
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.8fr 1fr', height: U(88) }}>
            <Panel title="Recommended Actions" sub="(advisory)"><Numbered items={data.actions} /></Panel>
            <Panel title={<><Lightbulb size={16} color={C.yellow} style={{ verticalAlign: -2 }} /> Insights</>} sub="(rule-based)"><CheckList items={data.insights} /></Panel>
        </div>
    </div>;
}

// ================================================================== 3. OFFSET COMPARISON
function Offset({ data, u }: { data?: any; u?: any }) {
    const o = data.offsets;
    const fs = Math.max(10, Math.round(10 * u));
    const tr = o.target_rop;
    const vsPlan = isNum(tr) && isNum(o.current_rop) ? (100 * (o.current_rop - tr)) / tr : null;
    const bestName = o.best?.name?.replace(' (simulated)', '');
    const conv = b => (b.key === 'spp' ? [PSI_BAR, 'bar', 0] : b.key === 'flow' ? [GPM_LPM, 'L/min', 0] : [1, b.unit, 1]);
    const gapRows = (o.sections || []).filter(s => isNum(s.gap_pct)).map(s => ({ name: s.name.replace(' (sample)', ''), gap: s.gap_pct }));
    const crit = o.best?.criteria || o.wells?.[0]?.criteria || [];
    return <div className="ds-grid">
        <div className="ds-kpis pi-tall" style={{ gridTemplateColumns: '1fr 1.05fr 1fr 1fr 1.07fr', height: U(115) }}>
            <Kpi icon={Activity} color={C.cyan} label="Current ROP" value={isNum(o.current_rop) ? `${fmt(o.current_rop, 1)} m/hr` : '--'} sub={isNum(vsPlan) ? `${vsPlan >= 0 ? '▲' : '▼'} ${fmt(Math.abs(vsPlan), 0)}% vs target ROP` : 'On-bottom, selected period'} tone="white" />
            <Kpi icon={Trophy} color={C.yellow} label="Offset Best ROP" value={o.best ? `${fmt(o.best.rop, 1)} m/hr` : '--'} sub={o.best ? `Well: ${bestName}` : 'No matched offset (≥ 50 %)'} tone="white" />
            <Kpi icon={BarChart3} color={C.red} label="Performance Gap" value={pct0(o.gap_pct)} tone={isNum(o.gap_pct) ? (o.gap_pct < 0 ? 'red' : 'green') : 'muted'} sub={isNum(o.gap_mph) ? `${fmt(Math.abs(o.gap_mph), 1)} m/hr ${o.gap_mph < 0 ? 'below' : 'above'} best offset` : null} info={o.methods.gap} />
            <Kpi icon={Cog} color={C.cyan} label="Efficiency Gap" value={pct0(o.eff_gap_pct)} tone={isNum(o.eff_gap_pct) ? (o.eff_gap_pct < 0 ? 'red' : 'green') : 'muted'} sub="vs. matched offset average" info={o.methods.efficiency_gap} />
            <Kpi icon={Link} color={C.cyan} label="Similarity Score" value={o.best ? `${fmt(o.best.similarity, 0)}%` : '--'} tone={o.best ? (o.best.similarity >= 75 ? 'green' : 'yellow') : 'muted'}
                sub={o.best ? `${o.best.similarity >= 75 ? 'High' : 'Partial'} match (${bestName})` : 'No offsets'} info={o.methods.similarity} />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.15fr 1fr 1fr', height: U(205) }}>
            <Panel title="Offset Well Comparison" sub="(ROP vs Depth, 25 m bins)"><OffsetRopChart off={o} u={u} /></Panel>
            <Panel title="Formation Section Comparison">
                {o.sections?.length && o.best ? <table className="pi-table pi-num-table"><thead><tr><th>Section</th><th>Current ROP</th><th>Best Offset ROP</th><th>Gap (%)</th></tr></thead><tbody>
                    {o.sections.map(s => <tr key={s.name} title={`${fmt(s.from, 0)}–${fmt(s.to, 0)} m`}><td>{s.name.replace(' (sample)', '')}</td><td>{fmt(s.current, 1)}</td><td>{fmt(s.best, 1)}</td><td className={isNum(s.gap_pct) ? (s.gap_pct < 0 ? 'tx-bad' : 'tx-ok') : ''}>{pct0(s.gap_pct)}</td></tr>)}
                </tbody></table> : <NA>{o.count ? 'Needs programme sections and a matched offset.' : 'No offset wells imported.'}</NA>}
            </Panel>
            <Panel title="Parameter Benchmarking" sub="(current section)">
                {o.benchmark?.length ? <table className="pi-table pi-num-table"><thead><tr><th>Parameter</th><th>Current Well</th><th>Best Offset</th><th>Gap (%)</th><th>Diff.</th></tr></thead><tbody>
                    {o.benchmark.map(b => { const [f, unit, d] = conv(b); return <tr key={b.key}><td>{b.label} ({unit})</td><td>{fmt(isNum(b.current) ? b.current * f : null, d)}</td><td>{fmt(isNum(b.best) ? b.best * f : null, d)}</td>
                        <td className={isNum(b.gap_pct) && Math.abs(b.gap_pct) >= 10 ? 'tx-warn' : ''}>{pct0(b.gap_pct)}</td>
                        <td>{isNum(b.gap_pct) ? (b.gap_pct < -2 ? <ArrowUp size={15} color={C.yellow} /> : b.gap_pct > 2 ? <ArrowDown size={15} color={C.cyan} /> : <ArrowRight size={15} color="#94a3b8" />) : ''}</td></tr>; })}
                </tbody></table> : <NA>{o.count ? 'Needs a matched offset and a programme section at the current depth.' : 'No offset wells imported.'}</NA>}
                {o.benchmark?.length > 0 && <p className="ds-note">Arrows show where the offset value was higher (▲) or lower — a difference, not a recommendation.</p>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.8fr 1.24fr 1.02fr 1fr', height: U(205) }}>
            <Panel title="ROP Benchmark Trend" sub="(average ROP to depth)"><OffsetRopChart off={o} u={u} cumulative /></Panel>
            <Panel title="Performance Gap by Section">
                {gapRows.length ? <ResponsiveContainer width="100%" height="100%"><BarChart data={gapRows} layout="vertical" margin={{ top: 4, right: 34, bottom: 10, left: 0 }} barCategoryGap="25%">
                    <CartesianGrid stroke={GRID} horizontal={false} /><XAxis type="number" domain={['dataMin', 0]} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Performance Gap (%)', position: 'insideBottom', offset: -6, fill: AXIS, fontSize: fs }} />
                    <YAxis type="category" dataKey="name" width={84 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} />
                    <ReferenceLine x={0} stroke="#cbd5e1" />
                    <Tooltip contentStyle={TIP} formatter={v => `${fmt(v, 0)} %`} isAnimationActive={false} />
                    <Bar dataKey="gap" maxBarSize={22 * u} isAnimationActive={false} label={{ position: 'insideLeft', fill: '#fff', fontSize: fs, formatter: v => `${fmt(v, 0)}%` }}>{gapRows.map(r => <Cell key={r.name} fill={r.gap < 0 ? '#f87171' : '#22e07a'} />)}</Bar>
                </BarChart></ResponsiveContainer> : <NA>No section with data on both the current well and the best offset.</NA>}
            </Panel>
            <Panel title="Best Offset Recommendations" sub="(evidence)">
                <Numbered items={(o.benchmark || []).filter(b => isNum(b.gap_pct) && Math.abs(b.gap_pct) >= 10).map(b => { const [f, unit, d] = conv(b);
                    return `${b.label}: ${bestName} ${fmt(mul(b.best, f), d)} ${unit} vs current ${fmt(mul(b.current, f), d)} in this section — review within the approved envelope.`; })
                    .concat(o.best ? [`Compare bit / BHA and drilling practice with ${bestName} (similarity ${fmt(o.best.similarity, 0)} %).`] : [])}
                    empty="No offset comparison available." />
            </Panel>
            <Panel title="Data Match Quality">
                {crit.length ? <div className="pi-match"><ScoreGauge value={o.best?.similarity ?? o.wells?.[0]?.similarity} sub={o.best ? (o.best.similarity >= 75 ? 'High match' : 'Partial match') : 'Below 50 %'} color={C.green} u={u} />
                    <ul>{crit.map(c => <li key={c.name} title={c.detail} className={c.ok === true ? 'is-ok' : c.ok === false ? 'is-bad' : 'is-muted'}>
                        {c.ok === true ? <CheckCircle2 size={13} /> : c.ok === false ? <AlertTriangle size={13} /> : <MinusCircle size={13} />}<span>{c.name}</span></li>)}</ul></div>
                    : <NA>No offset wells to match.</NA>}
            </Panel>
        </div>
    </div>;
}

// ================================================================== 4. ANOMALY DETECTION
const SER_COLOR = { torque: '#1e90ff', spp: '#f43f5e', rpm: '#22d3ee', flow_in: '#22e07a', hookload: '#a855f7', wob: '#fb923c', flow_out_pct: '#facc15' };
function Anomaly({ data, u }: { data?: any; u?: any }) {
    const an = data.anomaly;
    const span = (data.stop - data.start) * 1000;
    const fs = Math.max(10, Math.round(10 * u));
    const tags = data.quality?.tags || [];
    const okTags = tags.filter(t => t.status === 'OK').length;
    const cfgTags = tags.filter(t => t.status !== 'NOT CONFIGURED').length;
    const avail = cfgTags ? (100 * okTags) / cfgTags : null;
    const crit = an.active.filter(e => e.level === 'Critical').length;
    const scoreRows = useMemo(() => {
        const keys = Object.keys(an.score_series || {});
        const n = keys.length ? an.score_series[keys[0]].length : 0;
        return Array.from({ length: n }, (_, k) => {
            const r = { t: (data.start + (k + 0.5) * an.bin_s) * 1000 };
            keys.forEach(x => { r[x] = an.score_series[x][k]; });
            return r;
        });
    }, [an, data.start]);
    const live = an.status.filter(s => isNum(s.deviation_pct));
    const devRows = live.map(s => ({ name: s.label, dev: s.deviation_pct, status: s.status }));
    const evaluated = an.status.filter(s => !['No sensor', 'Not evaluated'].includes(s.status));
    const tlRows = evaluated.map(s => s.label);
    const conv = s => (s.key === 'spp' ? [PSI_BAR, 'bar', 0] : s.key === 'flow_in' ? [GPM_LPM, 'L/min', 0] : [1, s.unit, 1]);
    const HC = [C.red, C.yellow, C.yellow, C.cyan, C.purple, C.orange];
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ gridTemplateColumns: '1fr 1fr 1.08fr 1fr 1fr', height: U(72) }}>
            <Kpi icon={AlertTriangle} color={C.red} bg="rgba(244,63,94,0.12)" label="Anomalies Active" value={an.active.length} tone={an.active.length ? 'red' : 'green'} sub={`${an.events.length} in period`} />
            <Kpi icon={Siren} color={C.red} bg="rgba(244,63,94,0.12)" label="Critical Alerts" value={crit} tone={crit ? 'red' : 'green'} sub="analytics alerts, not rig alarms" />
            <Kpi icon={ShieldCheck} color={C.green} label="Sensor Health (data availability)" value={isNum(avail) ? `${fmt(avail, 0)}%` : '--'} tone="green" sub={`${okTags} / ${cfgTags} signals OK`} />
            <Kpi icon={Brain} color={C.purple} bg="rgba(168,85,247,0.14)" label="Model Confidence" value={<span className="pi-goal is-muted">Not validated</span>} tone="muted" sub="no labelled outcomes" />
            <Kpi icon={BarChart3} color={C.cyan} label="Event Rate" value={`${fmt(an.event_rate_per_h, 2)} / hr`} tone="cyan" sub="selected period" />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.12fr 1.12fr 1fr', height: U(195) }}>
            <Panel title="Real-time Anomaly Status" tag={[an.method, 'meas']}>
                <table className="pi-table pi-num-table"><thead><tr><th>Parameter</th><th>Value</th><th>Baseline</th><th>Deviation</th><th>Status</th></tr></thead><tbody>
                    {an.status.map(s => { const [f, unit, d] = conv(s); const [tone, I] = LV[s.status] || ['muted', MinusCircle];
                        return <tr key={s.key} title={s.reason || (s.group ? `${s.group} baseline, n = ${s.n}, z = ${s.z}` : '')}><td>{s.label} ({unit})</td>
                            <td>{isNum(s.value) ? fmt(mul(s.value, f), d) : '--'}</td><td>{isNum(s.baseline) ? fmt(mul(s.baseline, f), d) : '--'}</td><td>{isNum(s.deviation_pct) ? `${s.deviation_pct > 0 ? '+' : ''}${fmt(s.deviation_pct, 1)}%` : '--'}</td>
                            <td className={`tx-${tone}`}><I size={13} /> {s.status}</td></tr>; })}
                </tbody></table>
            </Panel>
            <Panel title="Anomaly Score Trend" sub="(selected period, |z| / critical)">
                {scoreRows.some(r => Object.keys(SER_COLOR).some(k => isNum(r[k]))) ? <TimeChart rows={scoreRows} domain={[data.start * 1000, data.stop * 1000]} span={span} u={u} digits={2} yLeft={{ label: 'Anomaly Score', domain: [0, 1] }}
                    refs={[{ y: an.settings.z_watch / an.settings.z_crit, label: 'Watch', color: C.yellow }]}
                    lines={Object.keys(an.score_series).filter(k => scoreRows.some(r => isNum(r[k]))).map(k => ({ key: k, name: an.status.find(s => s.key === k)?.label || k, color: SER_COLOR[k], connect: true }))} />
                    : <NA>No evaluated samples (needs a 10-minute same-operation baseline).</NA>}
            </Panel>
            <Panel title="Parameter Deviation" sub="(Current vs Baseline)">
                {devRows.length ? <ResponsiveContainer width="100%" height="100%"><BarChart data={devRows} layout="vertical" margin={{ top: 4, right: 40, bottom: 10, left: 0 }}>
                    <CartesianGrid stroke={GRID} horizontal={false} /><XAxis type="number" domain={[dm => Math.min(-10, Math.floor(dm)), dm => Math.max(10, Math.ceil(dm))]} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID}
                        label={{ value: 'Deviation (%)', position: 'insideBottom', offset: -6, fill: AXIS, fontSize: fs }} />
                    <YAxis type="category" dataKey="name" width={70 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} />
                    <ReferenceLine x={0} stroke="#cbd5e1" /><Tooltip contentStyle={TIP} formatter={v => `${fmt(v, 1)} %`} isAnimationActive={false} />
                    <Bar dataKey="dev" isAnimationActive={false} label={{ position: 'right', fill: '#e2e8f0', fontSize: fs, formatter: v => `${v > 0 ? '+' : ''}${fmt(v, 1)}%` }}>
                        {devRows.map(r => <Cell key={r.name} fill={r.status === 'Critical' ? C.red : r.status === 'Watch' ? C.yellow : C.green} />)}</Bar>
                </BarChart></ResponsiveContainer> : <NA>No parameter evaluated in the current operation.</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.6fr 1fr 1.45fr', height: U(160) }}>
            <Panel title="Event Timeline" sub="(selected period)">
                {tlRows.length ? <div className="pi-evtl">
                    <div className="pi-evtl-legend"><span><i style={{ background: C.yellow }} />Watch</span><span><i style={{ background: C.red }} />Critical</span></div>
                    {tlRows.map(l => <div key={l} className="pi-evtl-row"><span>{l}</span><div>{an.events.filter(e => e.label === l).map((e, i) => {
                        const x = (100 * (e.start - data.start)) / (data.stop - data.start);
                        const w = Math.max(0.8, (100 * (e.duration_s || 0)) / (data.stop - data.start));
                        return <i key={i} title={`${e.label} ${e.direction} · ${e.level} · ${fmtTime(e.start)} for ${Math.round((e.duration_s || 0) / 60)} min · peak z ${e.peak_z}`}
                            style={{ left: `${x}%`, width: `${w}%`, background: e.level === 'Critical' ? C.red : C.yellow }} />; })}</div></div>)}
                    <div className="pi-evtl-axis"><span /><div><b>{fmtTime(data.start)}</b><b>{fmtTime((data.start + data.stop) / 2)}</b><b>{fmtTime(data.stop)}</b></div></div>
                </div> : <NA>No signals evaluated.</NA>}
            </Panel>
            <Panel title="Root Cause Hints" sub="(hypotheses)">
                {an.hints.length ? <ol className="pi-num pi-hints">{an.hints.map((h, i) => <li key={h.title}><b style={{ background: HC[i % 6] }}>{i + 1}</b><span><strong>{h.title}.</strong> {h.evidence}</span></li>)}</ol>
                    : <NA>No co-occurring anomalies in the last 2 hours — nothing to explain.</NA>}
            </Panel>
            <Panel title="Triggered Anomalies" sub="(Recent Events)">
                {an.events.length ? <div className="ds-table-wrap"><table className="pi-table"><thead><tr><th>Start</th><th>Parameter</th><th>Alert</th><th>Severity</th><th>Status</th></tr></thead><tbody>
                    {an.events.slice(0, 12).map((e, i) => <tr key={i} title={`baseline ${e.baseline} ${e.unit} · peak ${e.peak_value} · ${e.group}${e.end ? ` · ended ${fmtTime(e.end)}` : ''}`}>
                        <td>{fmtTime(e.start)}</td><td>{e.label}</td><td>{e.direction === 'high' ? 'Above' : 'Below'} baseline (z {e.peak_z})</td>
                        <td className={e.level === 'Critical' ? 'tx-bad' : 'tx-warn'}>● {e.level}</td><td className={e.status === 'Active' ? 'tx-bad' : 'tx-info'}>{e.status.startsWith('Ended') ? 'Ended' : e.status}</td></tr>)}
                </tbody></table></div> : <NA>No anomaly events in the selected period.</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.04fr 1fr', height: U(105) }}>
            <Panel title="Recommended Actions" sub="(verification steps)"><Numbered items={an.hints.map(h => h.action).concat(an.active.length ? [] : ['Continue routine monitoring; no active anomaly.'])} /></Panel>
            <Panel title="Confidence / Data Quality">
                <div className="pi-rings">
                    <Ring value={null} label="Model Confidence" sub="Not validated" color={C.cyan} />
                    <Ring value={avail} label="Data Availability" sub={`${okTags} / ${cfgTags} signals`} color={C.green} />
                    <Ring value={data.quality?.coverage_pct} label="Data Coverage" sub="period with samples" color={C.green} />
                    <Ring value={null} label="Detection Accuracy" sub="Not evaluated (no labels)" color={C.cyan} />
                </div>
            </Panel>
        </div>
    </div>;
}
