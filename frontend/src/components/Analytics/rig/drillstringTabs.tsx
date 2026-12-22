import type { ReactNode } from 'react';
// Page 4 — Drillstring & Operations (Connection, Trip, Torque & Drag, BHA / Drillstring, String Speed).
// Layout follows the approved reference designs; every value comes from /analytics/drilling (data.drillstring,
// data.series, data.latest). Measured vs estimated (model) values are labelled; missing inputs keep the panel
// and show the reason.
import React, { useId, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, Pie, PieChart, ReferenceDot, ReferenceLine,
    ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis, LabelList } from 'recharts';
import { Activity, AlertTriangle, Anchor, ArrowDown, ArrowDownUp, ArrowUp, ArrowUpDown, BarChart3, CheckCircle2, Clock, Cog, Droplets,
    Flag, Gauge, Layers, Link, Link2, MinusCircle, Ruler, Timer, TrendingUp, Trophy, Waves, Weight, XCircle } from 'lucide-react';
import { useSeriesRows } from './rigApi';
import { fmt, fmtDate, fmtMs, fmtTime, isNum, tickTime, mul } from './format';
import './drillstring.css';
import { ConnectionLogModal, DetailsButton, TripSheetModal } from './sheetsDetails';

const REF_W = 1124;
export const U = n => `calc(var(--u) * ${n}px)`;
export const C = { blue: '#1e90ff', cyan: '#22d3ee', green: '#22e07a', yellow: '#facc15', red: '#f43f5e', orange: '#fb923c', purple: '#a855f7', teal: '#2dd4bf', slate: '#94a3b8' };
const GRID = 'rgba(120, 160, 210, 0.14)';
const AXIS = '#9fb3c8';
const TIP = { backgroundColor: '#061325', border: '1px solid #1f6fb5', borderRadius: 4, fontSize: 11, padding: '4px 8px' };
const TQ = { kNm: 1, Nm: 0.001, 'ft-lbf': 0.0013558179 };
const PSI_BAR = 0.0689476;
const GPM_LPM = 3.78541;
const OP_NAME = { DRILLING_ROTARY: 'Drilling (rotary)', DRILLING_SLIDE: 'Slide drilling', DRILLING_UNKNOWN: 'Drilling (mode unknown)', CONNECTION: 'Connection', TRIP_IN: 'Tripping in',
    TRIP_OUT: 'Tripping out', REAMING: 'Ream / wash', CIRCULATING: 'Circulating', STATIONARY: 'Stationary', UNKNOWN: 'Unknown' };

const SUBTITLE = {
    Connection: 'Monitor connections, trips and drilling behavior.',
    Trip: 'Monitor tripping operations, hookload, block position and drilling string movement.',
    'Torque & Drag': 'Analyze torque and drag to ensure safe and efficient drilling operations.',
    'BHA / Drillstring': 'View BHA configuration, drillstring details and real-time drilling parameters.',
    'String Speed': 'Monitor drilling string movement, speed profile and operational limits.',
};

// ------------------------------------------------------------------ helpers
const mmss = s => (isNum(s) ? `${String(Math.floor(Math.round(s) / 60)).padStart(2, '0')}:${String(Math.round(s) % 60).padStart(2, '0')}` : '--:--');
const hhmmss = s => (isNum(s) ? `${String(Math.floor(s / 3600)).padStart(2, '0')}:${mmss(s % 3600)}` : '--:--:--');
const sgn = v => (isNum(v) && v > 0 ? '+' : '');

/** The pixel size of an element, for drawings whose text must not stretch with the panel. */
export function useBox(w, h) {
    const ref = useRef(null);
    const [box, setBox] = useState([w, h]);
    useEffect(() => {
        const watch = new ResizeObserver(([entry]) => { const { width, height } = entry.contentRect; if (width > 40 && height > 40) setBox([Math.round(width), Math.round(height)]); });
        if (ref.current) watch.observe(ref.current);
        return () => watch.disconnect();
    }, []);
    return [ref, ...box];
}
// low to high in one hue: a map of a quantity does not use red and green, which here mean alarm and normal
export const heat = f => `hsl(203, 88%, ${Math.round(17 + 55 * Math.max(0, Math.min(1, f)))}%)`;
export function useUnit() {
    const ref = useRef(null);
    const [u, setU] = useState(1);
    useEffect(() => {
        const el = ref.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(([e]) => setU(Math.min(1.8, Math.max(0.8, e.contentRect.width / REF_W))));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return [ref, u];
}

export function Panel({ title, sub, h, children, className = '', tag, action }: { title?: any; sub?: any; h?: any; children?: ReactNode; className?: string; tag?: any; action?: any }) {
    return <section className={`ds-panel ${className}`} style={h ? { height: U(h) } : undefined}>
        <header><h3>{title}{sub && <small> {sub}</small>}</h3>{(tag || action) && <span className="ds-head-r">{tag && <span className={`ds-tag is-${tag[1] || 'est'}`}>{tag[0]}</span>}{action}</span>}</header>
        <div className="ds-body">{children}</div>
    </section>;
}

export function NA({ children }: { children?: ReactNode }) {
    return <div className="ds-na"><MinusCircle size={14} /><span>{children}</span></div>;
}

function Kpi({ icon: Icon, color = C.cyan, label, value, unit, status, tone = 'ok', est }: { icon?: any; color?: any; label?: any; value?: any; unit?: any; status?: any; tone?: string; est?: any }) {
    const has = value != null && value !== '--';
    return <div className="ds-kpi">
        <Icon className="ds-kpi-icon" style={{ color }} strokeWidth={1.6} />
        <div className="ds-kpi-text">
            <span>{label}{est && <i className="ds-est">est.</i>}</span>
            <strong>{has ? value : '--'}{has && unit && <small>{unit}</small>}</strong>
            {status && <em className={`is-${tone}`}>{status}</em>}
        </div>
    </div>;
}

function EndTag({ viewBox, value, color, fs, dy = 0 }: { viewBox?: any; value?: any; color?: any; fs?: any; dy?: number }) {
    if (!viewBox || value == null) return null;
    const text = String(value);
    const w = Math.max(30, text.length * fs * 0.62 + 10);
    const y = viewBox.y + dy;
    return <g><rect x={viewBox.x + 6} y={y - fs} width={w} height={fs * 2} rx={3} fill="#061325" stroke={color} strokeWidth={1.2} />
        <text x={viewBox.x + 6 + w / 2} y={y + fs * 0.36} textAnchor="middle" fill={color} fontSize={fs + 1} fontWeight={700}>{text}</text></g>;
}

function lastOf(arr, key) {
    for (let i = arr.length - 1; i >= 0; i -= 1) if (isNum(arr[i][key])) return arr[i];
    return null;
}

// Time chart with an end-value tag per line. A second unit (yRight) gets its own panel over the same time axis, never a second scale on the same plot.
export function TimeChart(props) {
    const syncId = useId();
    const { yRight, lines, refs = [] } = props;
    if (!yRight) return <TimePanel {...props} />;
    const only = (axis, list) => list.filter(x => (x.axis || 'l') === axis).map(x => ({ ...x, axis: 'l' }));
    return <div className="ra-stack"><div><TimePanel {...props} lines={only('l', lines)} refs={only('l', refs)} hideTime syncId={syncId} /></div>
        <div><TimePanel {...props} reversed={false} yLeft={yRight} lines={only('r', lines)} refs={only('r', refs)} syncId={syncId} /></div></div>;
}

function TimePanel({ rows, span, domain, lines, u, yLeft, refs = [], digits = 1, legend = true, reversed = false, pad = 0.12, hideTime = false, syncId }: { rows?: any; span?: any; domain?: any; lines?: any; u?: any; yLeft?: any; refs?: any; digits?: number; legend?: boolean; reversed?: boolean; pad?: number; hideTime?: boolean; syncId?: any }) {
    const fs = Math.max(10, Math.round(10 * u));
    const tags = lines.filter(l => l.tag !== false).map(l => ({ l, p: lastOf(rows, l.key) })).filter(x => x.p);
    // separate end tags on the same axis that would overlap (values closer than ~9% of the axis range)
    const range = {};
    lines.forEach(l => { const ax = l.axis || 'l'; rows.forEach(r => { const v = r[l.key]; if (isNum(v)) { const g = range[ax] || (range[ax] = [v, v]); g[0] = Math.min(g[0], v); g[1] = Math.max(g[1], v); } }); });
    const placed = [];
    tags.forEach(t => {
        const ax = t.l.axis || 'l';
        const [lo, hi] = range[ax] || [0, 1];
        const near = placed.find(o => o.ax === ax && Math.abs(o.v - t.p[t.l.key]) < 0.25 * (hi - lo || 1));
        t.dy = near ? (t.p[t.l.key] >= near.v !== reversed ? -2.1 * fs : 2.1 * fs) + near.dy : 0;
        placed.push({ ax, v: t.p[t.l.key], dy: t.dy });
    });
    // leave room inside the plot for the end-value tags (like the reference) instead of overlapping the right axis
    const dom = tags.length ? [domain[0], domain[1] + (domain[1] - domain[0]) * pad] : domain;
    return <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} syncId={syncId} syncMethod="value" margin={{ top: legend ? 4 : 10, right: 8, bottom: hideTime ? 2 : 0, left: 0 }}>
            <CartesianGrid stroke={GRID} />
            <XAxis dataKey="t" type="number" scale="time" domain={dom} allowDataOverflow hide={hideTime} tickFormatter={v => tickTime(v, span)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} minTickGap={40 * u} />
            <YAxis yAxisId="l" reversed={reversed} domain={yLeft?.domain || ['auto', 'auto']} allowDataOverflow={!!yLeft?.domain} width={44 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID}
                label={yLeft?.label && !syncId ? { value: yLeft.label, angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 6, style: { textAnchor: 'middle' } } : undefined} />
            <Tooltip contentStyle={TIP} labelFormatter={fmtMs} formatter={(v, n) => [isNum(v) ? fmt(v, digits) : v, n]} isAnimationActive={false} />
            {legend && <Legend verticalAlign="top" height={20 * u} iconType="square" iconSize={10} wrapperStyle={{ fontSize: fs }} />}
            {refs.map(r => <ReferenceLine key={r.label + r.y} yAxisId={r.axis || 'l'} y={r.y} stroke={r.color} strokeDasharray="4 3" label={{ value: r.label, fill: r.color, fontSize: fs, position: 'insideTopRight' }} />)}
            {lines.map(l => <Line key={l.key} yAxisId={l.axis || 'l'} dataKey={l.key} name={l.name} stroke={l.color} strokeWidth={1.6} isAnimationActive={false}
                connectNulls={!!l.connect} dot={l.dots ? { r: 2.5, fill: l.color } : false} strokeDasharray={l.dash} />)}
            {tags.map(({ l, p, dy }) => <ReferenceDot key={`tag-${l.key}`} yAxisId={l.axis || 'l'} x={p.t} y={p[l.key]} r={3} fill={l.color} stroke="none"
                label={<EndTag value={fmt(p[l.key], l.digits ?? digits)} color={l.color} fs={fs} dy={dy} />} />)}
        </ComposedChart>
    </ResponsiveContainer>;
}

export function Table({ head, rows, empty = 'No data in the selected period.', cls = '' }: { head?: any; rows?: any; empty?: string; cls?: string }) {
    if (!rows.length) return <NA>{empty}</NA>;
    return <div className="ds-table-wrap"><table className={`ds-table ${cls}`}>
        {head && <thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead>}
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
    </table></div>;
}

export function Checks({ items, cols = 1 }: { items?: any; cols?: number }) {
    if (!items?.length) return <NA>No rule-based checks available.</NA>;
    return <ul className={`ds-checks cols-${cols}`}>{items.map(c => {
        const Icon = c.level === 'warn' || c.level === 'bad' ? AlertTriangle : c.level === 'muted' ? MinusCircle : CheckCircle2;
        return <li key={c.text} className={`is-${c.level}`}><Icon size={15} /><span>{c.text}</span></li>;
    })}</ul>;
}

function DepthBadge({ text }: { text?: any }) { return <span className="ds-chip">{text}</span>; }

// ------------------------------------------------------------------ page frame
export function DsPage({ tab, tabs, data }: { tab?: any; tabs?: any; data?: any }) {
    const [ref, u]: any = useUnit();
    const [params, setParams] = useSearchParams();
    const go = t => { const next = new URLSearchParams(params); next.set('tab', t); setParams(next, { replace: true }); };
    const ctx = useCtx(data, u);
    const Body = { Connection, Trip, 'Torque & Drag': TorqueDrag, 'BHA / Drillstring': BhaPage, 'String Speed': SpeedPage }[tab] || Connection;
    return <div className="ds-page" ref={ref} style={{ '--u': u }}>
        <nav className="ds-tabs" role="tablist">{tabs.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'is-active' : ''} onClick={() => go(t)}>{t}</button>)}</nav>
        {!ctx.ds?.available ? <NA>{ctx.ds ? ctx.ds.reason : 'Drillstring analytics not loaded. Restart DrillBit Twin to load the latest service.'}</NA> : <Body {...ctx} />}
        <p className="ds-foot">Measured = rig sensors. <b>est.</b> = {ctx.ds?.torque_drag?.model?.method || 'torque & drag model'} using the entered string components, mud check, trajectory ({ctx.ds?.torque_drag?.model?.trajectory || '--'}) and friction factors. Recommendations are rule-based checks against configured limits, not engineering advice.</p>
    </div>;
}

function useCtx(data, u) {
    const rows0 = useSeriesRows(data);
    const cfg = data.config || {};
    const tqf = TQ[cfg.torque_unit];
    const rows = useMemo(() => rows0.map(r => ({ ...r, torque_k: isNum(r.torque) && tqf ? r.torque * tqf : null, spp_bar: isNum(r.spp) ? r.spp * PSI_BAR : null })), [rows0, tqf]);
    const domain = [data.start * 1000, data.stop * 1000];
    return { data, ds: data.drillstring, rows, cfg, tqf, u, domain, span: domain[1] - domain[0], latest: data.latest || {} };
}

const KPIROW = n => ({ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` });

function blockStatus(v) {
    if (!isNum(v)) return [null, 'muted'];
    if (Math.abs(v) < 0.02) return ['Stationary', 'muted'];
    return v > 0 ? ['Hoisting', 'ok'] : ['Lowering', 'info'];
}
function speedStatus(v) {
    if (!isNum(v)) return [null, 'muted'];
    if (Math.abs(v) < 0.02) return ['Stationary', 'muted'];
    return v > 0 ? ['Upward (pulling)', 'ok'] : ['Downward', 'info'];
}

// ================================================================== 1. CONNECTION
function Connection({ data, ds, rows, latest, tqf, u, domain, span, cfg }: { data?: any; ds?: any; rows?: any; latest?: any; tqf?: any; u?: any; domain?: any; span?: any; cfg?: any }) {
    const [log, setLog] = useState(false);
    const c = ds.connections;
    const st = c.stats;
    const [bs, bsTone] = blockStatus(ds.latest.block_speed_mps);
    const [ss, ssTone] = speedStatus(ds.latest.string_speed_mps);
    const COLORS = [C.blue, C.purple, C.orange, C.yellow, C.green];
    const STEPS = ['Off bottom', 'Slips in', 'Slips out', 'Pumps on', 'On bottom', 'Complete'];
    const steps = c.steps;
    const done = steps ? [...steps.done, !steps.in_progress] : [];
    const cur = steps ? done.findIndex(d => !d) : -1;
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ ...KPIROW(6), height: U(72) }}>
            <Kpi icon={Anchor} label="Hookload" value={fmt(latest.hookload, 1)} unit="t" />
            <Kpi icon={Layers} label="Block Position" value={fmt(latest.block, 1)} unit="m" />
            <Kpi icon={Gauge} label="Block Speed" value={fmt(Math.abs(ds.latest.block_speed_mps ?? NaN), 2)} unit="m/s" status={bs} tone={bsTone} />
            <Kpi icon={Link2} color={C.red} label="Torque" value={tqf ? fmt(mul(latest.torque, tqf), 1) : null} unit="kNm" status={tqf ? 'Surface, measured' : 'Torque unit not set'} tone={tqf ? 'muted' : 'warn'} />
            <Kpi icon={ArrowUpDown} label="String Speed" value={fmt(Math.abs(ds.latest.string_speed_mps ?? NaN), 2)} unit="m/s" status={ss} tone={ssTone} />
            <Kpi icon={Link} label="Connections" value={st.count} status={isNum(st.within) ? `${st.within} within target` : 'No target set'} tone={isNum(st.within) ? 'ok' : 'muted'} />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.98fr 1.02fr', height: U(104) }}>
            <Panel title="Connection Analysis">
                <div className="ds-mini4">
                    {[[Clock, 'Last Connection', st.last_s], [BarChart3, 'Average', st.mean_s], [Timer, 'Target', st.target_s], [Trophy, 'Best', st.min_s]].map(([I, l, v]) =>
                        <div key={l} className="ds-mini"><span><I size={15} style={{ color: l === 'Best' ? C.yellow : C.cyan }} />{l}</span><strong>{l === 'Target' && !isNum(v) ? 'Not set' : mmss(v)}</strong></div>)}
                </div>
            </Panel>
            <Panel title="Connection Breakdown (Latest)" tag={c.phase_source ? [`measured · ${c.phase_source}`, 'meas'] : null}>
                {c.latest_breakdown ? <div className="ds-phasebar">
                    <div className="ds-phase-strip">{c.latest_breakdown.map((p, i) => <i key={p.key} style={{ flex: Math.max(p.s, 1), background: COLORS[i % 5] }} title={`${p.label}: ${mmss(p.s)}`} />)}</div>
                    <div className="ds-phase-labels">{c.latest_breakdown.map(p => <div key={p.key} style={{ flex: Math.max(p.s, 1) }}><span>{p.label}</span><b>{mmss(p.s)}</b></div>)}</div>
                    <p className="ds-note">Make-up / spin / break-out need tong or iron-roughneck signals; not measured.</p>
                </div> : <NA>Connection phases need slips status codes or a hook-load slips threshold (Configure › Thresholds).</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.98fr 1.02fr', height: U(180) }}>
            <Panel title="Hookload & Block Position">
                <TimeChart rows={rows} domain={domain} span={span} u={u} yLeft={{ label: 'Hookload (t)' }} yRight={{ label: 'Block Position (m)' }}
                    lines={[{ key: 'hookload', name: 'Hookload (t)', color: C.blue }, { key: 'block', name: 'Block Position (m)', color: C.green, axis: 'r' }]} />
            </Panel>
            <Panel title="Torque Trend">
                {tqf ? <TimeChart rows={rows} domain={domain} span={span} u={u} yLeft={{ label: 'Torque (kNm)' }}
                    refs={isNum(cfg.torque_limit_knm) ? [{ y: cfg.torque_limit_knm, label: 'Limit', color: C.red }] : []}
                    lines={[{ key: 'torque_k', name: 'Torque (kNm)', color: C.yellow }]} /> : <NA>Torque unit not configured (Configure › Thresholds); torque is not scaled or shown.</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.98fr 1.02fr', height: U(153) }}>
            <Panel title="Connection Steps" sub={steps?.in_progress ? '(Current)' : '(Last completed)'}>
                {steps && steps.slips_known ? <>
                    <div className="ds-steps">{STEPS.map((s, i) => <div key={s} className={done[i] ? 'is-done' : i === cur ? 'is-cur' : ''}>
                        <b>{done[i] ? <CheckCircle2 size={18} /> : i === STEPS.length - 1 ? <Flag size={14} /> : i === cur ? <Activity size={14} /> : <Cog size={14} />}</b><span>{s}</span></div>)}</div>
                    <div className="ds-step-detail">
                        <svg viewBox="0 0 60 40" className="ds-floor" aria-hidden="true"><path d="M8 38 L20 6 H40 L52 38 M14 24 H46 M11 31 H49 M20 6 L46 24 M40 6 L14 24 M30 2 V38" fill="none" stroke="#3b82c4" strokeWidth="1.6" /></svg>
                        <div><span>Current Step</span><b>{cur >= 0 ? STEPS[cur] : steps.available === false ? '--' : 'Complete'}</b></div>
                        <div><span>Elapsed Time</span><b>{hhmmss(steps.elapsed_s)}</b></div>
                        <div><span>Target Time</span><b>{isNum(st.target_s) ? hhmmss(st.target_s) : 'Not set'}</b></div>
                        <div><span>Status</span><b className={steps.available === false ? 'tx-muted' : steps.in_progress ? 'tx-cyan' : 'tx-green'}>{steps.available === false ? 'No data' : steps.in_progress ? 'In Progress' : 'Completed'}</b></div>
                    </div>
                </> : <NA>{steps ? 'Steps need slips status codes or a hook-load slips threshold.' : 'No connection in the selected period.'}</NA>}
            </Panel>
            <Panel title="Connection Statistics" sub="(Period)" action={<DetailsButton label="Connection log" onClick={() => setLog(true)} />}>
                {log && <ConnectionLogModal data={data} rows={rows} onClose={() => setLog(false)} />}
                <div className="ds-stat6">
                    {[[Link, C.cyan, 'Total Connections', st.count], [CheckCircle2, C.green, 'Within Target', isNum(st.within) ? st.within : 'No target'],
                        [XCircle, C.red, 'Above Target', isNum(st.above) ? st.above : 'No target'], [Clock, C.cyan, 'Average Time', mmss(st.mean_s)],
                        [Trophy, C.yellow, 'Shortest Time', mmss(st.min_s)], [Timer, C.red, 'Longest Time', mmss(st.max_s)]].map(([I, col, l, v]) =>
                        <div key={l}><I size={26} style={{ color: col }} strokeWidth={1.6} /><span>{l}<b>{v ?? '--'}</b></span></div>)}
                </div>
            </Panel>
        </div>
    </div>;
}

// ================================================================== 2. TRIP
function Trip({ ds, rows, latest, u, domain, span, cfg }: { ds?: any; rows?: any; latest?: any; u?: any; domain?: any; span?: any; cfg?: any }) {
    const [sheet, setSheet] = useState(false);
    const tr = ds.trip;
    const sm = tr.summary;
    const [bs, bsTone] = blockStatus(ds.latest.block_speed_mps);
    const sp = ds.string_speed;
    const speedRows = useMemo(() => (sp.series || []).map(s => ({ t: s.t * 1000, speed: s.moving })), [sp]);
    const fs = Math.max(10, Math.round(10 * u));
    const strokes = (tr.strokes || []).map(s => ({ ...s, label: tickTime(s.t * 1000, span) }));
    const tripping = ['TRIP_IN', 'TRIP_OUT'].includes(ds.latest.op);
    const dir = sm ? (sm.direction === 'TRIP_OUT' ? 'Out' : 'In') : '--';
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ ...KPIROW(7), height: U(75) }}>
            <Kpi icon={Anchor} color={C.green} label="Hookload" value={fmt(latest.hookload, 1)} unit="t" />
            <Kpi icon={Layers} label="Block Position" value={fmt(latest.block, 1)} unit="m" />
            <Kpi icon={ArrowUpDown} label="Block Speed" value={fmt(Math.abs(ds.latest.block_speed_mps ?? NaN), 2)} unit="m/s" status={bs} tone={bsTone} />
            <Kpi icon={ArrowDownUp} color={C.red} label="Trip Speed" value={tripping ? fmt(Math.abs(ds.latest.string_speed_mps ?? NaN), 2) : null} unit="m/s" status={tripping ? OP_NAME[ds.latest.op] : 'Not tripping'} tone={tripping ? 'ok' : 'muted'} />
            <Kpi icon={Ruler} label="Hole Depth" value={fmt(latest.depth, 0)} unit="m" />
            <Kpi icon={TrendingUp} label="Bit Depth" value={fmt(latest.bit_depth, 0)} unit="m" />
            <Kpi icon={Gauge} label="Standpipe Pressure" value={fmt(isNum(latest.spp) ? latest.spp * PSI_BAR : null, 0)} unit="bar" />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.15fr 1fr 1fr', height: U(177) }}>
            <Panel title="Hookload & Block Position Trend">
                <TimeChart rows={rows} domain={domain} span={span} u={u} yLeft={{ label: 'Hookload (t)' }} yRight={{ label: 'Block Position (m)' }}
                    lines={[{ key: 'hookload', name: 'Hookload (t)', color: C.blue }, { key: 'block', name: 'Block Position (m)', color: C.green, axis: 'r' }]} />
            </Panel>
            <Panel title="Trip Speed Trend">
                <TimeChart rows={speedRows} domain={domain} span={span} u={u} pad={0.22} yLeft={{ label: 'Speed (m/s)' }} digits={2}
                    refs={isNum(cfg.trip_speed_limit_mps) ? [{ y: cfg.trip_speed_limit_mps, label: 'Limit', color: C.red }, { y: -cfg.trip_speed_limit_mps, label: '', color: C.red }] : []}
                    lines={[{ key: 'speed', name: 'Trip Speed (m/s, moving, + up)', color: C.yellow }]} />
            </Panel>
            <Panel title="Depth Trend">
                <TimeChart rows={rows} domain={domain} span={span} u={u} pad={0.22} reversed yLeft={{ label: 'Depth (m)' }} digits={0}
                    lines={[{ key: 'bit_depth', name: 'Bit Depth (m)', color: C.cyan }, { key: 'depth', name: 'Hole Depth (m)', color: C.green }]} />
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.15fr 1.15fr 1fr', height: U(138) }}>
            <Panel title="Trip Operations Summary" sub={sm?.ongoing ? '(Current Run)' : '(Last Trip)'} action={<DetailsButton label="View trip sheet" onClick={() => setSheet(true)} />}>
                {sheet && <TripSheetModal onClose={() => setSheet(false)} />}
                {sm ? <table className="ds-kv4"><colgroup><col style={{ width: '31%' }} /><col style={{ width: '22%' }} /><col style={{ width: '24%' }} /><col style={{ width: '23%' }} /></colgroup><tbody>
                    <tr><td>Trip Status</td><td className="tx-green">{sm.ongoing ? (sm.direction === 'TRIP_OUT' ? 'Tripping Out' : 'Tripping In') : 'Completed'}</td><td>Direction</td><td className="tx-green">{dir}</td></tr>
                    <tr><td>Start Time</td><td colSpan={3}>{fmtTime(sm.start, true)}</td></tr>
                    <tr><td>Start Depth</td><td>{fmt(sm.bit_start, 0)} m</td><td>{sm.ongoing ? 'Current Depth' : 'End Depth'}</td><td>{fmt(sm.ongoing ? sm.current_bit : sm.bit_end, 0)} m</td></tr>
                    <tr><td>Elapsed</td><td>{hhmmss(sm.elapsed_s)}</td><td>Trip Distance</td><td>{fmt(sm.distance_m, 0)} m</td></tr>
                    <tr><td>Avg Trip Speed</td><td>{fmt(sm.avg_speed_mps, 2)} m/s</td><td>Stands</td><td>{sm.stands ?? '--'}</td></tr>
                </tbody></table> : <NA>No trip detected in the selected period. Select a longer period to include the last trip.</NA>}
            </Panel>
            <Panel title="Trip Strokes / Block Movement">
                {strokes.some(s => s.up || s.down) ? <ResponsiveContainer width="100%" height="100%"><BarChart data={strokes} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} /><XAxis dataKey="label" tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} interval="preserveStartEnd" />
                    <YAxis width={34 * u} allowDecimals={false} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Strokes', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 8 }} />
                    <Tooltip contentStyle={TIP} isAnimationActive={false} /><Legend verticalAlign="top" height={18} iconType="square" iconSize={10} wrapperStyle={{ fontSize: fs }} />
                    <Bar dataKey="up" name="Upward Strokes" fill={C.blue} isAnimationActive={false} /><Bar dataKey="down" name="Downward Strokes" fill={C.green} isAnimationActive={false} />
                </BarChart></ResponsiveContainer> : <NA>No block movement of 10 m or more in the selected period.</NA>}
            </Panel>
            <Panel title="Hookload Distribution (Trip)">
                {tr.hookload_hist?.length ? <ResponsiveContainer width="100%" height="100%"><BarChart data={tr.hookload_hist} margin={{ top: 6, right: 8, bottom: 8, left: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} /><XAxis dataKey="x" tickFormatter={v => fmt(v, 0)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID}
                        label={{ value: 'Hookload (t)', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} />
                    <YAxis width={34 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Count', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 8 }} />
                    <Tooltip contentStyle={TIP} labelFormatter={v => `${fmt(v, 1)} t`} isAnimationActive={false} />
                    <Bar dataKey="count" name="Samples" fill={C.blue} isAnimationActive={false} />
                </BarChart></ResponsiveContainer> : <NA>No tripping samples (out of slips) in the selected period.</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.15fr 1.15fr 1fr', height: U(131) }}>
            <Panel title="Trip Events (Latest)">
                <Table head={['Time', 'Depth (m)', 'Event', 'Remarks']} rows={(tr.events || []).slice(0, 12).map(e => [fmtTime(e.t), fmt(e.md, 0), e.event, e.remarks || '—'])} empty="No trip events in the selected period." />
            </Panel>
            <Panel title="Standpipe Pressure Trend">
                <TimeChart rows={rows} domain={domain} span={span} u={u} yLeft={{ label: 'Pressure (bar)' }} digits={0}
                    lines={[{ key: 'spp_bar', name: 'SPP (bar)', color: C.cyan }]} />
            </Panel>
            <Panel title="Recommendations" sub="(rule-based checks)"><Checks items={ds.checks.trip} /></Panel>
        </div>
    </div>;
}

// ================================================================== 3. TORQUE & DRAG
const SHORT = { dp: 'Drill Pipe', hwdp: 'HWDP', dc: 'Drill Collars', bha: 'Bit / BHA' };
function mergeBit(list) {
    const bit = list.find(b => b.kind === 'bit');
    const out = list.filter(b => b.kind !== 'bit').map(b => ({ ...b, name: SHORT[b.kind] || b.name }));
    if (!bit) return out;
    const bha = out.find(b => b.kind === 'bha');
    const add = (a, b2) => (isNum(a) || isNum(b2) ? (a || 0) + (b2 || 0) : null);
    if (bha) ['torque_knm', 'drag_t', 'torque_pct', 'drag_pct'].forEach(k => { bha[k] = add(bha[k], bit[k]); });
    else out.unshift({ ...bit, kind: 'bha', name: SHORT.bha });
    return out;
}
function TorqueDrag({ ds, rows, latest, tqf, u, domain, span, data }: { ds?: any; rows?: any; latest?: any; tqf?: any; u?: any; domain?: any; span?: any; data?: any }) {
    const td = ds.torque_drag;
    const m = td.model;
    const fs = Math.max(10, Math.round(10 * u));
    const lim = td.torque_limit_knm;
    const dl = td.drag_limit_t;
    const surf = td.surface_torque_knm;
    const dh = td.downhole_est;
    const tqRows = useMemo(() => {
        const est = (td.downhole_series || []).map(p => ({ t: p.t * 1000, dh: p.dh }));
        return [...rows, ...est].sort((a, b) => a.t - b.t);
    }, [rows, td]);
    const dragRows = useMemo(() => [...rows, ...(td.drag_series || []).map(p => ({ t: p.t * 1000, drag: p.drag_t }))].sort((a, b) => a.t - b.t), [rows, td]);
    const missing = m.missing?.length ? `Model inputs missing: ${m.missing.join(', ')}.` : 'Torque & drag model not available.';
    const byc = mergeBit(td.by_component || []);
    const PIE = { dp: C.blue, hwdp: C.cyan, dc: C.green, bha: C.yellow, bit: C.orange };
    const totalDrag = byc.reduce((s, b) => s + (b.drag_t || 0), 0);
    const mn = td.model_now || {};
    const statTone = (v, l) => (!isNum(v) || !isNum(l) ? ['No limit set', 'muted'] : v > l ? ['Above limit', 'bad'] : ['Normal', 'ok']);
    const [sTxt, sTone] = statTone(surf, lim);
    const [dTxt, dTone] = statTone(td.drag_t, dl);
    const wob = td.torque_vs_wob;
    const fitLine = wob.fit && wob.points.length ? (() => {
        const xs = wob.points.map(p => p.wob);
        const a = Math.min(...xs), b = Math.max(...xs);
        return [{ wob: a, fit: wob.fit.intercept + wob.fit.slope * a }, { wob: b, fit: wob.fit.intercept + wob.fit.slope * b }];
    })() : [];
    const mw = data.wellbore?.window?.mw_sg ?? m.mud_weight_sg;
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ ...KPIROW(6), height: U(78) }}>
            <Kpi icon={Link2} color={C.red} label="Surface Torque" value={fmt(surf, 1)} unit="kNm" status={tqf ? sTxt : 'Torque unit not set'} tone={tqf ? sTone : 'warn'} />
            <Kpi icon={Cog} color={C.orange} label="Downhole Torque" est value={fmt(dh?.downhole_knm, 1)} unit="kNm" status={dh ? (dh.downhole_knm != null ? 'Surface − model' : 'Model > measured') : 'Model not available'} tone={dh?.downhole_knm != null ? 'info' : 'muted'} />
            <Kpi icon={ArrowDown} color={C.blue} label="Hookload" value={fmt(latest.hookload, 1)} unit="t" status="Measured" tone="muted" />
            <Kpi icon={ArrowUp} color={C.green} label="String Drag" value={fmt(td.drag_t, 1)} unit="t" status={isNum(td.drag_t) ? dTxt : 'No PU/ROB data'} tone={isNum(td.drag_t) ? dTone : 'muted'} />
            <Kpi icon={Activity} color={C.purple} label="Torque per 1000 m" value={fmt(td.torque_per_1000m, 2)} unit="kNm" status={isNum(td.rob_torque_knm) ? 'Off-bottom, measured' : 'No off-bottom rotation'} tone={isNum(td.rob_torque_knm) ? 'ok' : 'muted'} />
            <Kpi icon={Gauge} color={C.yellow} label="Torque Limit" value={fmt(lim, 1)} unit="kNm" status={isNum(lim) ? (isNum(surf) && surf > lim ? 'Exceeded' : 'Within Limit') : 'Not configured'} tone={isNum(lim) ? (isNum(surf) && surf > lim ? 'bad' : 'ok') : 'muted'} />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.68fr 1.45fr 1fr', height: U(173) }}>
            <Panel title="Torque Trend">
                {tqf ? <TimeChart rows={tqRows} domain={domain} span={span} u={u} yLeft={{ label: 'Torque (kNm)', domain: [0, 'auto'] }}
                    refs={isNum(lim) ? [{ y: lim, label: 'Limit', color: C.red }] : []}
                    lines={[{ key: 'torque_k', name: 'Surface Torque', color: C.yellow }, ...(td.downhole_series?.length ? [{ key: 'dh', name: 'Downhole Torque (Est.)', color: C.cyan, connect: true }] : [])]} />
                    : <NA>Torque unit not configured; torque is not scaled or shown.</NA>}
            </Panel>
            <Panel title="Drag Trend">
                <TimeChart rows={dragRows} domain={domain} span={span} u={u} yLeft={{ label: 'Weight (t)' }}
                    lines={[{ key: 'hookload', name: 'Hookload (t)', color: C.blue }, { key: 'drag', name: 'String Drag (t, at connections)', color: C.green, connect: true, dots: true },
                        { key: 'wob', name: 'Bit Weight (t)', color: C.red }]} />
            </Panel>
            <Panel title="Torque & Drag Status">
                <table className="ds-kv"><tbody>
                    <tr><td>Surface Torque</td><td>{fmt(surf, 1)} kNm</td></tr>
                    <tr><td>Downhole Torque (Est.)</td><td>{fmt(dh?.downhole_knm, 1)} kNm</td></tr>
                    <tr><td>Hookload</td><td>{fmt(latest.hookload, 1)} t</td></tr>
                    <tr><td>String Drag (meas.)</td><td>{fmt(td.drag_t, 1)} t</td></tr>
                    <tr><td>Model Drag (Est.)</td><td>{fmt(mn.drag_t, 1)} t</td></tr>
                    <tr><td>Bit Weight (WOB)</td><td>{fmt(td.wob_t, 1)} t</td></tr>
                    <tr><td>Torque Limit</td><td>{isNum(lim) ? `${fmt(lim, 1)} kNm` : 'Not set'}</td></tr>
                    <tr><td>Drag Limit</td><td>{isNum(dl) ? `${fmt(dl, 1)} t` : 'Not set'}</td></tr>
                    <tr><td>Status</td><td className={`tx-${sTone === 'bad' || dTone === 'bad' ? 'red' : sTone === 'ok' && dTone === 'ok' ? 'green' : 'muted'}`}>{sTone === 'bad' || dTone === 'bad' ? 'Above limit' : sTone === 'ok' && dTone === 'ok' ? 'Normal' : 'Limits not set'}</td></tr>
                </tbody></table>
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', height: U(146) }}>
            <Panel title="Torque & Drag vs Depth" tag={m.available ? ['est.'] : null}>
                {td.vs_depth_model?.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={td.vs_depth_model} layout="vertical" margin={{ top: 4, right: 10, bottom: 8, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis type="number" tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Torque (kNm) / Drag (t)', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} />
                    <YAxis type="number" dataKey="md" width={40 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} />
                    <Tooltip contentStyle={TIP} labelFormatter={v => `${fmt(v, 0)} m MD`} formatter={(v, n) => [fmt(v, 1), n]} isAnimationActive={false} />
                    <Legend verticalAlign="top" height={16} iconSize={9} wrapperStyle={{ fontSize: fs }} />
                    <Line dataKey="torque_knm" name="Torque (kNm)" stroke={C.yellow} dot={false} isAnimationActive={false} />
                    <Line dataKey="drag_t" name="Drag (t)" stroke={C.cyan} dot={false} isAnimationActive={false} />
                </LineChart></ResponsiveContainer> : <NA>{missing}</NA>}
            </Panel>
            <Panel title="Torque Distribution" tag={byc.length ? ['est.'] : null}>
                {byc.some(b => isNum(b.torque_pct)) ? <div className="ds-hbars">{[...byc].reverse().map(b => <div key={b.kind}><span>{b.name}</span>
                    <i><s style={{ width: `${b.torque_pct || 0}%`, background: PIE[b.kind] }} /></i><b>{fmt(b.torque_pct, 0)} %</b></div>)}</div>
                    : <NA>{byc.length ? 'Near-vertical string: modelled string torque is too small to split.' : missing}</NA>}
            </Panel>
            <Panel title="Drag Breakdown" tag={byc.length ? ['est.'] : null}>
                {byc.some(b => isNum(b.drag_pct)) ? <div className="ds-donut-row">
                    <div className="ds-donut"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={[...byc].reverse()} dataKey="drag_t" nameKey="name" innerRadius="58%" outerRadius="95%" stroke="none" isAnimationActive={false}>
                        {[...byc].reverse().map(b => <Cell key={b.kind} fill={PIE[b.kind]} />)}</Pie><Tooltip contentStyle={TIP} formatter={v => `${fmt(v, 1)} t`} /></PieChart></ResponsiveContainer>
                        <div className="ds-donut-c"><b>{fmt(totalDrag, 1)} t</b><small>Total Drag</small></div></div>
                    <div className="ds-legend">{[...byc].reverse().map(b => <div key={b.kind}><i style={{ background: PIE[b.kind] }} />{b.name}<b>{fmt(b.drag_pct, 0)} %</b></div>)}</div>
                </div> : <NA>{byc.length ? 'Near-vertical string: modelled drag is too small to split.' : missing}</NA>}
            </Panel>
            <Panel title="Torque vs WOB" tag={['measured', 'meas']}>
                {wob.points.length >= 10 ? <ResponsiveContainer width="100%" height="100%"><ComposedChart margin={{ top: 4, right: 10, bottom: 8, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis type="number" dataKey="wob" domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'WOB (t)', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} />
                    <YAxis type="number" width={42 * u} domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Torque (kNm)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 2, style: { textAnchor: 'middle' } }} />
                    <Tooltip contentStyle={TIP} isAnimationActive={false} formatter={(v, n) => [fmt(v, 1), n]} />
                    <Legend verticalAlign="top" height={16} iconSize={9} wrapperStyle={{ fontSize: fs }} />
                    <Scatter data={wob.points} dataKey="torque" name="Data Points" fill={C.blue} shape={p => <circle cx={p.cx} cy={p.cy} r={2.2} fill={C.blue} fillOpacity={0.75} />} isAnimationActive={false} />
                    {fitLine.length > 0 && <Line data={fitLine} dataKey="fit" name={`Trend Line (R² ${fmt(wob.fit.r2, 2)})`} stroke={C.red} dot={false} isAnimationActive={false} />}
                </ComposedChart></ResponsiveContainer> : <NA>{tqf ? 'Fewer than 10 rotary drilling samples in the period.' : 'Torque unit not configured.'}</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1fr 0.8fr 1.15fr 1.05fr', height: U(119) }}>
            <Panel title="Sectional Drag" tag={byc.length ? ['est.'] : null}>
                {byc.some(b => isNum(b.drag_pct)) ? <ResponsiveContainer width="100%" height="100%"><BarChart data={byc} margin={{ top: 14, right: 6, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} /><XAxis dataKey="name" tick={{ fill: AXIS, fontSize: fs - 1 }} stroke={GRID} interval={0} />
                    <YAxis width={28 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} />
                    <Tooltip contentStyle={TIP} formatter={v => `${fmt(v, 2)} t`} isAnimationActive={false} />
                    <Bar dataKey="drag_t" isAnimationActive={false}>{byc.map(b => <Cell key={b.kind} fill={PIE[b.kind]} />)}<LabelList dataKey="drag_t" position="top" formatter={v => fmt(v, 1)} fill="#e2e8f0" fontSize={fs} /></Bar>
                </BarChart></ResponsiveContainer> : <NA>{byc.length ? 'Near-vertical string: drag per section is negligible.' : missing}</NA>}
            </Panel>
            <Panel title="Real-time Parameters">
                <table className="ds-kv"><tbody>
                    <tr><td>Rotary RPM</td><td>{fmt(latest.rpm, 0)} rpm</td></tr>
                    <tr><td>String Speed</td><td>{fmt(ds.latest.string_speed_mps, 2)} m/s</td></tr>
                    <tr><td>WOB</td><td>{fmt(latest.wob, 1)} t</td></tr>
                    <tr><td>SPP</td><td>{fmt(isNum(latest.spp) ? latest.spp * PSI_BAR : null, 0)} bar</td></tr>
                    <tr><td>Mud Density</td><td>{fmt(mw, 2)} sg</td></tr>
                    <tr><td>Flow Rate</td><td>{fmt(isNum(latest.flow_in) ? latest.flow_in * GPM_LPM : null, 0)} L/min</td></tr>
                </tbody></table>
            </Panel>
            <Panel title="Torque & Drag Events (Latest)">
                <Table head={['Time', 'Depth (m)', 'Event', 'Remarks']} rows={(td.events || []).slice(0, 10).map(e => [fmtTime(e.t), fmt(e.md, 0), e.event, e.remarks])}
                    empty="No torque or drag event against the configured limits in this period." />
            </Panel>
            <Panel title="Recommendations" sub="(rule-based checks)"><Checks items={ds.checks.torque} /></Panel>
        </div>
    </div>;
}

// ================================================================== 4. BHA / DRILLSTRING
const COMP_COLOR = { dp: C.blue, hwdp: C.green, dc: C.yellow, bha: C.orange, bit: '#e2a33b' };

function BhaSchematic({ comps, u }: { comps?: any; u?: any }) {
    const fs = Math.max(9, Math.round(9.5 * u));
    const ref = useRef(null);
    const [h, setH] = useState(220);
    const [vw, setVw] = useState(260);
    useEffect(() => {
        const el = ref.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(([e]) => { setH(Math.max(120, e.contentRect.height)); setVw(Math.max(160, e.contentRect.width)); });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const list = [...comps].filter(c => isNum(c.top_md) && isNum(c.bottom_md)).reverse(); // surface first
    if (!list.length) return <NA>Bit depth or string components not available.</NA>;
    const top = 6, H = h - 12;
    const total = list[list.length - 1].bottom_md || 1;
    const minPx = Math.max(22, H * 0.085);
    const raw = list.map(c => Math.max(0, c.bottom_md - c.top_md));
    let px = raw.map(r => (r / total) * H);
    const small = px.map(p => p < minPx);
    const reserved = small.filter(Boolean).length * minPx;
    const bigSum = raw.reduce((s, r, i) => s + (small[i] ? 0 : r), 0) || 1;
    px = raw.map((r, i) => (small[i] ? minPx : (r / bigSum) * Math.max(10, H - reserved)));
    const ys = [];
    let y = top;
    px.forEach(p => { ys.push(y); y += p; });
    const yAt = md => {  // piecewise mapping for the depth axis
        for (let i = 0; i < list.length; i += 1) {
            const c = list[i];
            if (md <= c.bottom_md + 1e-6) return ys[i] + (c.bottom_md > c.top_md ? ((md - c.top_md) / (c.bottom_md - c.top_md)) * px[i] : 0);
        }
        return top + H;
    };
    const step = total > 1000 ? 500 : total > 400 ? 250 : 100;
    const ticks = [];
    for (let d = 0; d < total - step * 0.4; d += step) ticks.push(d);
    ticks.push(total);
    const cx = 66;
    const maxOd = Math.max(...list.map(c => c.blade_od_in || c.od_in || 5));
    const wOf = c => 8 + 16 * ((c.blade_od_in || c.od_in || 5) / maxOd);
    return <div className="ds-schem" ref={ref}>
        <svg width="100%" height="100%" viewBox={`0 0 ${vw} ${h}`} preserveAspectRatio="xMinYMin meet">
            <text x={6} y={top + H / 2} fill={AXIS} fontSize={fs} transform={`rotate(-90 6 ${top + H / 2})`} textAnchor="middle">Depth (m)</text>
            {ticks.map(d => <g key={d}><line x1={34} x2={38} y1={yAt(d)} y2={yAt(d)} stroke={AXIS} /><text x={32} y={yAt(d) + 3} textAnchor="end" fill={AXIS} fontSize={fs}>{fmt(d, 0)}</text></g>)}
            <line x1={38} x2={38} y1={top} y2={top + H} stroke={GRID} />
            {list.map((c, i) => {
                const w = wOf(c);
                const col = COMP_COLOR[c.kind] || C.slate;
                const yy = ys[i];
                const hh = Math.max(2, px[i]);
                const label = `${c.name}${isNum(c.od_in) && !/["”]/.test(c.name) ? ` (${c.od_in}")` : ''}`;
                const ly = yy + hh / 2;
                return <g key={`${c.name}-${i}`}>
                    {c.kind === 'bit' ? <path d={`M${cx - w / 2} ${yy} H${cx + w / 2} L${cx + w / 3} ${yy + hh} H${cx - w / 3} Z`} fill={col} stroke="#0b1b2e" />
                        : <rect x={cx - w / 2} y={yy} width={w} height={hh} fill="url(#steel)" stroke={col} strokeWidth={1.2} />}
                    {c.blade_od_in && <rect x={cx - wOf(c) / 2 - 3} y={yy + hh * 0.25} width={wOf(c) + 6} height={hh * 0.5} fill={col} opacity={0.75} />}
                    <line x1={cx + w / 2 + 2} x2={cx + 30} y1={ly} y2={ly} stroke={col} strokeWidth={0.8} />
                    <text x={cx + 33} y={ly - 1} fill="#e6edf5" fontSize={fs}>{label}</text>
                    <text x={cx + 33} y={ly + fs} fill={AXIS} fontSize={fs - 1}>{fmt(c.top_md, 0)} – {fmt(c.bottom_md, 0)} m</text>
                </g>;
            })}
            <defs><linearGradient id="steel" x1="0" x2="1"><stop offset="0" stopColor="#5b6b7e" /><stop offset="0.5" stopColor="#c8d3df" /><stop offset="1" stopColor="#4a596b" /></linearGradient></defs>
        </svg>
    </div>;
}

function mergeComp(list) {
    const NAME = { dp: 'Drill Pipe', hwdp: 'HWDP', dc: 'Drill Collars', bha: 'BHA (tools + bit)' };
    const m = {};
    list.forEach(c => { const k = c.kind === 'bit' ? 'bha' : c.kind; m[k] = (m[k] || 0) + (c.length_m || 0); });
    return ['dp', 'hwdp', 'dc', 'bha'].filter(k => m[k] > 0).map(k => ({ kind: k, name: NAME[k], length_m: m[k] }));
}
const trim = (v, d = 3) => (isNum(v) ? String(Number(v.toFixed(d))) : '–');

function BhaPage({ ds, rows, latest, tqf, u, domain, span, data }: { ds?: any; rows?: any; latest?: any; tqf?: any; u?: any; domain?: any; span?: any; data?: any }) {
    const b = ds.bha;
    const p = b.params;
    const comps = b.components || [];
    const fs = Math.max(10, Math.round(10 * u));
    const op = ds.latest.op;
    const onBottom = isNum(ds.latest.off_bottom_m) && ds.latest.off_bottom_m <= 1.5;
    const mw = data.wellbore?.window?.mw_sg ?? b.mud_weight_sg;
    const comp = mergeComp(b.composition || []);
    const total = comp.reduce((s, c) => s + c.length_m, 0);
    const COMPC = { dp: C.blue, hwdp: C.green, dc: C.yellow, bha: C.orange, bit: '#e2a33b' };
    const rec = b.record || {};
    const COND_ICON = { ok: CheckCircle2, bad: AlertTriangle, info: CheckCircle2, muted: MinusCircle };
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ ...KPIROW(7), height: U(75) }}>
            <Kpi icon={TrendingUp} color={C.green} label="Bit Depth" value={fmt(latest.bit_depth, 0)} unit="m" status={OP_NAME[op] || op} tone="ok" />
            <Kpi icon={Ruler} label="Hole Depth" value={fmt(latest.depth, 0)} unit="m" status={isNum(ds.latest.off_bottom_m) ? (onBottom ? 'Bit on bottom' : `Bit ${fmt(ds.latest.off_bottom_m, 0)} m off btm`) : null} tone="info" />
            <Kpi icon={Weight} color={C.orange} label="Weight on Bit (WOB)" value={fmt(latest.wob, 1)} unit="t" status={onBottom ? 'On Bottom' : 'Off Bottom'} tone={onBottom ? 'ok' : 'muted'} />
            <Kpi icon={Gauge} color={C.green} label="Rotary RPM" value={fmt(latest.rpm, 0)} unit="rpm" status="Measured" tone="muted" />
            <Kpi icon={Link2} color={C.red} label="Surface Torque" value={tqf ? fmt(mul(latest.torque, tqf), 1) : null} unit="kNm" status={tqf ? 'Measured' : 'Unit not set'} tone={tqf ? 'muted' : 'warn'} />
            <Kpi icon={Waves} label="Mud Flow Rate" value={fmt(isNum(latest.flow_in) ? latest.flow_in * GPM_LPM : null, 0)} unit="L/min" status={isNum(latest.flow_in) ? `${fmt(latest.flow_in, 0)} gpm` : null} tone="muted" />
            <Kpi icon={Droplets} label="Mud Weight (MW)" value={fmt(mw, 2)} unit="sg" status={isNum(mw) ? `${fmt(mw * 8.33, 1)} ppg` : 'No mud check'} tone={isNum(mw) ? 'muted' : 'warn'} />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.9fr 1.3fr 0.74fr 0.78fr', height: U(260) }}>
            <Panel title="BHA Schematic" sub="(Current)" className="ds-schem-panel"><BhaSchematic comps={comps} u={u} /></Panel>
            <Panel title="BHA / Drillstring Details">
                <Table head={['Component', 'OD (in)', 'ID (in)', 'Length (m)', 'Top (m)', 'Bottom (m)']} cls="ds-table-num ds-table-tight"
                    rows={[...comps].reverse().map(c => [c.name, trim(c.blade_od_in || c.od_in), trim(c.id_in), fmt(c.length_m, c.length_m >= 100 ? 0 : 1), fmt(c.top_md, 0), fmt(c.bottom_md, 0)])}
                    empty="No bit/BHA record. Enter it in Configure › Records." />
                {b.notes?.length > 0 && <p className="ds-note">{b.notes.join(' ')}</p>}
            </Panel>
            <Panel title="Drillstring Parameters">
                <table className="ds-kv"><tbody>
                    <tr><td>Total String Length</td><td>{fmt(p.total_length_m, 0)} m</td></tr>
                    <tr><td>Drill Pipe Length</td><td>{fmt(p.dp_m, 0)} m</td></tr>
                    <tr><td>HWDP Length</td><td>{fmt(p.hwdp_m, 0)} m</td></tr>
                    <tr><td>Drill Collar Length</td><td>{fmt(p.dc_m, 0)} m</td></tr>
                    <tr><td>BHA Tools + Bit</td><td>{fmt(p.bha_m, 1)} m</td></tr>
                    <tr><td>Weight in Air (calc.)</td><td>{fmt(p.weight_air_t, 1)} t</td></tr>
                    <tr><td>Buoyancy Factor</td><td>{fmt(p.buoyancy_factor, 3)}</td></tr>
                    <tr><td>Buoyed Weight (calc.)</td><td>{fmt(p.weight_buoyed_t, 1)} t</td></tr>
                    <tr><td>Bit Type</td><td>{rec.bit_type || '--'}</td></tr>
                    <tr><td>Bit Size</td><td>{isNum(rec.bit_size_in) ? `${rec.bit_size_in} in` : '--'}</td></tr>
                    <tr><td>No. of Stabilizers</td><td>{p.stabilizers ?? '--'}</td></tr>
                    <tr><td>Run Start</td><td title={rec.t ? fmtTime(rec.t, true) : ''}>{rec.t ? fmtDate(rec.t) : '--'}</td></tr>
                    <tr><td>Hours Since Run Start</td><td>{fmt(p.run_hours, 1)} hr</td></tr>
                    <tr><td>Drilling Hours (period)</td><td>{fmt(p.drilling_hours_in_period, 1)} hr</td></tr>
                </tbody></table>
            </Panel>
            <Panel title="BHA Composition" sub="(Length %)">
                {comp.length ? <div className="ds-donut-col">
                    <div className="ds-donut"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={comp} dataKey="length_m" nameKey="name" innerRadius="60%" outerRadius="95%" stroke="none" isAnimationActive={false}
                        label={({ percent }: { percent?: any }) => (percent >= 0.05 ? `${Math.round(percent * 100)}%` : '')} labelLine={false} fontSize={fs}>{comp.map(c => <Cell key={c.kind} fill={COMPC[c.kind] || C.slate} />)}</Pie>
                        <Tooltip contentStyle={TIP} formatter={v => `${fmt(v, 1)} m`} /></PieChart></ResponsiveContainer>
                        <div className="ds-donut-c"><b>{fmt(total, 0)} m</b><small>Total Length</small></div></div>
                    <div className="ds-legend">{comp.map(c => <div key={c.kind}><i style={{ background: COMPC[c.kind] || C.slate }} />{c.name}<b>{fmt(c.length_m, 0)} m ({fmt(100 * c.length_m / total, 0)}%)</b></div>)}</div>
                </div> : <NA>No string components.</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.95fr 1.05fr 1.05fr 1.3fr', height: U(127) }}>
            <Panel title="WOB Trend"><TimeChart rows={rows} domain={domain} span={span} u={u} pad={0.22} lines={[{ key: 'wob', name: 'WOB (t)', color: C.green }]} /></Panel>
            <Panel title="Torque Trend" sub="(surface)">{tqf ? <TimeChart rows={rows} domain={domain} span={span} u={u} pad={0.22} lines={[{ key: 'torque_k', name: 'Torque (kNm)', color: C.yellow }]} /> : <NA>Torque unit not configured.</NA>}</Panel>
            <Panel title="RPM Trend"><TimeChart rows={rows} domain={domain} span={span} u={u} pad={0.22} digits={0} lines={[{ key: 'rpm', name: 'Rotary RPM (rpm)', color: C.cyan }]} /></Panel>
            <Panel title="BHA Events (Latest)">
                <Table head={['Time', 'Depth (m)', 'Event', 'Remarks']} rows={(b.events || []).slice(0, 12).map(e => [fmtTime(e.t), fmt(e.md, 0), e.event, e.remarks || '—'])} />
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.86fr 1fr', height: U(82) }}>
            <Panel title="BHA Condition & Alerts">
                <div className="ds-cond">{b.condition.map(c => { const I = COND_ICON[c.tone] || MinusCircle; return <div key={c.name} className={`is-${c.tone}`} title={c.basis}>
                    <I size={24} strokeWidth={1.6} /><span>{c.name}<b>{c.value}</b></span></div>; })}</div>
            </Panel>
            <Panel title="Recommendations" sub="(rule-based checks)"><Checks items={ds.checks.bha} cols={2} /></Panel>
        </div>
    </div>;
}

// ================================================================== 5. STRING SPEED
function SpeedPage({ ds, u, domain, span }: { ds?: any; u?: any; domain?: any; span?: any }) {
    const s = ds.string_speed;
    const fs = Math.max(10, Math.round(10 * u));
    const lim = s.limit_mps;
    const tgt = s.target_mps;
    const rowsS = useMemo(() => (s.series || []).map(p => ({ t: p.t * 1000, speed: p.speed, up: p.up, down: p.down })), [s]);
    const st = (v) => (!isNum(v) ? ['--', 'muted'] : !isNum(lim) ? ['No limit set', 'muted'] : Math.abs(v) > lim ? ['Above limit', 'bad'] : ['Normal', 'ok']);
    const [cTxt, cTone] = st(s.current_mps);
    const [uTxt, uTone] = st(s.up_mps);
    const [dTxt, dTone] = st(s.down_mps);
    const [mTxt, mTone] = st(s.max_abs_mps);
    const vlim = Math.max(0.2, Math.ceil(Math.max(Math.abs(s.max_up_mps || 0), Math.abs(s.max_down_mps || 0), lim || 0) * 10) / 10);
    const legs = [...(s.legs || [])].reverse();
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ ...KPIROW(6), height: U(83) }}>
            <Kpi icon={ArrowUpDown} label="String Speed (Current)" value={fmt(isNum(s.current_mps) ? Math.abs(s.current_mps) : null, 2)} unit="m/s" status={`${speedStatus(s.current_mps)[0] || '--'} · ${cTxt}`} tone={cTone} />
            <Kpi icon={ArrowUp} color={C.green} label="Upward Speed" value={fmt(s.up_mps, 2)} unit="m/s" status={isNum(s.up_mps) ? uTxt : 'No upward move'} tone={uTone} />
            <Kpi icon={ArrowDown} color={C.red} label="Downward Speed" value={fmt(isNum(s.down_mps) ? Math.abs(s.down_mps) : null, 2)} unit="m/s" status={isNum(s.down_mps) ? dTxt : 'No downward move'} tone={dTone} />
            <Kpi icon={Gauge} label="Max Speed (Period)" value={fmt(s.max_abs_mps, 2)} unit="m/s" status={mTxt} tone={mTone} />
            <Kpi icon={Gauge} color={C.blue} label="Target Speed" value={fmt(tgt, 2)} unit="m/s" status={isNum(tgt) ? 'Configured' : 'Not configured'} tone="muted" />
            <Kpi icon={AlertTriangle} color={C.orange} label="Speed Limit" value={fmt(lim, 2)} unit="m/s" status={isNum(lim) ? (s.over_limit ? `${s.over_limit} move(s) above` : 'Within Limit') : 'Not configured'} tone={isNum(lim) ? (s.over_limit ? 'bad' : 'ok') : 'muted'} />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.3fr 1fr 0.98fr', height: U(220) }}>
            <Panel title="String Speed Trend">
                <TimeChart rows={rowsS} domain={domain} span={span} u={u} digits={2} yLeft={{ label: 'Speed (m/s)', domain: [-vlim, vlim] }}
                    refs={isNum(lim) ? [{ y: lim, label: 'Limit', color: C.orange }, { y: -lim, label: '', color: C.orange }] : []}
                    lines={[{ key: 'speed', name: 'String Speed (m/s)', color: C.yellow }, { key: 'up', name: 'Upward Speed', color: C.cyan }, { key: 'down', name: 'Downward Speed', color: C.green }]} />
            </Panel>
            <Panel title="String Speed vs Depth">
                {s.vs_depth?.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={s.vs_depth} layout="vertical" margin={{ top: 4, right: 12, bottom: 10, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis type="number" domain={[-vlim, vlim]} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'String Speed (m/s)', position: 'insideBottom', offset: -6, fill: AXIS, fontSize: fs }} />
                    <YAxis type="number" dataKey="md" width={44 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Depth (m)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 4, style: { textAnchor: 'middle' } }} />
                    <ReferenceLine x={0} stroke="#cbd5e1" strokeDasharray="4 3" />
                    <Tooltip contentStyle={TIP} labelFormatter={v => `${fmt(v, 0)} m`} formatter={(v, n) => [fmt(v, 2), n]} isAnimationActive={false} />
                    <Legend verticalAlign="top" height={18} iconSize={10} wrapperStyle={{ fontSize: fs }} />
                    <Line dataKey="up" name="Upward Speed" stroke={C.cyan} dot={{ r: 1.5 }} isAnimationActive={false} connectNulls />
                    <Line dataKey="down" name="Downward Speed" stroke={C.green} dot={{ r: 1.5 }} isAnimationActive={false} connectNulls />
                </LineChart></ResponsiveContainer> : <NA>No string movement in the selected period.</NA>}
            </Panel>
            <Panel title="String Speed Distribution" sub="(Period)">
                {s.hist?.some(h => h.count) ? <ResponsiveContainer width="100%" height="100%"><BarChart data={s.hist} margin={{ top: 4, right: 10, bottom: 10, left: 0 }} barCategoryGap={1}>
                    <CartesianGrid stroke={GRID} vertical={false} /><XAxis dataKey="x" tickFormatter={v => fmt(v, 1)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'String Speed (m/s)', position: 'insideBottom', offset: -6, fill: AXIS, fontSize: fs }} />
                    <YAxis width={38 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Count', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 8 }} />
                    <Tooltip contentStyle={TIP} labelFormatter={v => `${fmt(v, 2)} m/s`} isAnimationActive={false} />
                    <Legend verticalAlign="top" height={18} iconSize={10} wrapperStyle={{ fontSize: fs }} />
                    <Bar dataKey="up" stackId="a" name="Upward" fill={C.blue} isAnimationActive={false} /><Bar dataKey="down" stackId="a" name="Downward" fill={C.green} isAnimationActive={false} />
                </BarChart></ResponsiveContainer> : <NA>No moving samples in the selected period.</NA>}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.98fr 1.12fr 0.92fr', height: U(200) }}>
            <Panel title="Operational Limits">
                <Table head={['Parameter', 'Value', 'Unit', 'Status']} rows={[
                    ['Current String Speed', fmt(s.current_mps, 2), 'm/s', <span className={`tx-${cTone}`}>{cTxt}</span>],
                    ['Upward Speed', fmt(s.up_mps, 2), 'm/s', <span className={`tx-${uTone}`}>{uTxt}</span>],
                    ['Downward Speed', fmt(isNum(s.down_mps) ? Math.abs(s.down_mps) : null, 2), 'm/s', <span className={`tx-${dTone}`}>{dTxt}</span>],
                    ['Target Speed', fmt(tgt, 2), 'm/s', isNum(tgt) ? '-' : 'Not set'],
                    ['Speed Limit', fmt(lim, 2), 'm/s', <span className={`tx-${isNum(lim) ? (s.over_limit ? 'bad' : 'ok') : 'muted'}`}>{isNum(lim) ? (s.over_limit ? 'Exceeded' : 'Within Limit') : 'Not set'}</span>],
                    ['Max Speed (Period)', fmt(s.max_abs_mps, 2), 'm/s', <span className={`tx-${mTone}`}>{mTxt}</span>],
                ]} />
            </Panel>
            <Panel title="String Speed Events (Latest)">
                <Table head={['Time', 'Depth (m)', 'Event', 'Speed (m/s)', 'Remarks']} rows={legs.slice(0, 12).map(l => [fmtTime(l.t), fmt(l.md, 0), OP_NAME[l.op] || l.op,
                    `${sgn(l.mean_mps)}${fmt(l.mean_mps, 2)}`, isNum(lim) && Math.abs(l.peak_mps) > lim ? <span className="tx-bad">Peak {fmt(Math.abs(l.peak_mps), 2)} &gt; limit</span> : `${fmt(l.distance_m, 0)} m ${l.dir}`])}
                    empty="No string movement of 3 m or more in the selected period." />
            </Panel>
            <Panel title="Recommendations" sub="(rule-based checks)"><Checks items={ds.checks.speed} /></Panel>
        </div>
    </div>;
}
