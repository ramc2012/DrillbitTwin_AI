// Page 5 — Rig Performance (Today, Shift, Connections, Trips, ILT / NPT).
// Layout follows the approved reference designs. All values come from /analytics/performance
// (services/rig_performance.py). Every second of a window is assigned once (NPT > ILT > activity),
// so durations, percentages and totals reconcile. Unsupported indicators keep their slot and show why.
import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Area, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from 'recharts';
import { Activity, AlertTriangle, ArrowUpDown, BarChart3, CheckCircle2, Clock, Cog, Droplets, Gauge, Hourglass, Layers, Link, MinusCircle,
    PieChart as PieIcon, Ruler, Target, Timer, Trophy, Users, Wrench, XCircle } from 'lucide-react';
import { C, NA, Panel, U, useUnit } from './drillstringTabs';
import { fmt, isNum } from './format';
import './drillstring.css';
import './performance.css';
import { DetailsButton, StandSheetModal, TripSheetModal } from './sheetsDetails';

const GRID = 'rgba(120, 160, 210, 0.14)';
const AXIS = '#9fb3c8';
const TIP = { backgroundColor: '#061325', border: '1px solid #1f6fb5', borderRadius: 4, fontSize: 11, padding: '4px 8px' };
const CAT_COLOR = { drilling: '#1e90ff', connection: '#22e07a', trip: '#facc15', circulation: '#a855f7', reaming: '#60a5fa', ilt: '#fb923c', npt: '#f43f5e',
    other: '#7dd3fc', unknown: '#64748b', no_data: '#1e293b' };
const TL_ROWS = [['drilling', 'Drilling'], ['connection', 'Connection'], ['trip', 'Trip'], ['circulation', 'Circulation'], ['reaming', 'Reaming'], ['ilt', 'ILT'], ['npt', 'NPT']];

// ------------------------------------------------------------------ formatting (rig time zone)
const dur = s => {
    if (!isNum(s)) return '--';
    if (s < 3600) return `${Math.round(s / 60)} min`;
    const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
    return s < 36000 ? `${h}h ${String(m).padStart(2, '0')}m` : `${fmt(s / 3600, 1)} hr`;
};
const hrs = s => (isNum(s) ? `${fmt(s / 3600, 1)} hr` : '--');
const pct = v => (isNum(v) ? `${fmt(v, v < 10 && v > 0 ? 1 : 0)}%` : '--');
// tick marks on whole local hours of the rig time zone (about 4-7 ticks)
export function hourTicks(w0, w1, tz) {
    let f;
    try { f = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, ...(tz ? { timeZone: tz } : {}) }); } catch { f = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }); }
    const [hh, mm] = f.format(new Date(w0 * 1000)).split(':').map(Number);
    const minOfDay = (hh % 24) * 60 + mm;
    const spanH = (w1 - w0) / 3600;
    const step = [0.5, 1, 2, 3, 4, 6, 12].find(x => spanH / x <= 6.5) || 24;
    const stepMin = step * 60;
    const toNext = (stepMin - (minOfDay % stepMin)) % stepMin;
    const first = Math.floor(w0 / 60) * 60 + toNext * 60;
    const out = [];
    for (let t = first; t <= w1 + 1; t += stepMin * 60) out.push(t);
    return out;
}
export function tfmt(tz: any) {
    const opts: any = { hour: '2-digit', minute: '2-digit', hour12: false };
    let f;
    try { f = new Intl.DateTimeFormat([], tz ? { ...opts, timeZone: tz } : opts); } catch { f = new Intl.DateTimeFormat([], opts); }
    return sec => (isNum(sec) ? f.format(new Date(sec * 1000)) : '--');
}

// ------------------------------------------------------------------ shared panels
export function Kpi({ icon: Icon, color, bg, label, value, sub, tone, info }: { icon?: any; color?: any; bg?: any; label?: any; value?: any; sub?: any; tone?: any; info?: any }) {
    return <div className="ds-kpi rp-kpi" title={info}>
        <span className="rp-kpi-tile" style={{ background: bg || 'rgba(30,144,255,0.12)', color }}><Icon strokeWidth={1.7} /></span>
        <div className="ds-kpi-text"><span>{label}</span><strong className={`rp-v is-${tone || 'white'}`}>{value ?? '--'}</strong>{sub && <em className="rp-sub">{sub}</em>}</div>
    </div>;
}

export function Timeline({ rows, w0, w1, tz, u, legend, empty }: { rows?: any; w0?: any; w1?: any; tz?: any; u?: any; legend?: any; empty?: any }) {
    const tf = tfmt(tz);
    const span = w1 - w0;
    const ticks = hourTicks(w0, w1, tz);
    if (!rows.some(r => r.segs.length)) return <NA>{empty || 'No activity in this window.'}</NA>;
    return <div className="rp-tl">
        <div className="rp-tl-rows">{rows.map(r => <div key={r.label} className="rp-tl-row"><span title={r.label}>{r.label}</span>
            <div className="rp-tl-track">{r.segs.map((s, i) => {
                const a = Math.max(s.a, w0), b = Math.min(s.b, w1);
                if (b <= a) return null;
                return <i key={i} title={`${s.title || r.label}: ${tf(a)}–${tf(b)} (${dur(b - a)})`} style={{ left: `${(100 * (a - w0)) / span}%`, width: `max(2px, ${(100 * (b - a)) / span}%)`, background: s.color }} />;
            })}</div></div>)}</div>
        <div className="rp-tl-axis"><span />{<div>{ticks.map(t => <b key={t} style={{ left: `${(100 * (t - w0)) / span}%` }}>{tf(t)}</b>)}</div>}</div>
        {legend && <div className="rp-tl-legend">{legend.map(([l, c]) => <span key={l}><i style={{ background: c }} />{l}</span>)}</div>}
    </div>;
}

function Donut({ items, center, sub, u, valueFmt = x => pct(x.pct) }: { items?: any; center?: any; sub?: any; u?: any; valueFmt?: any }) {
    const fs = Math.max(10, Math.round(10 * u));
    const data = items.filter(x => x.s > 0);
    if (!data.length) return <NA>No time recorded in this window.</NA>;
    return <div className="rp-donut-row">
        <div className="ds-donut rp-donut"><ResponsiveContainer width="100%" height="100%"><PieChart>
            <Pie data={data} dataKey="s" nameKey="label" innerRadius="62%" outerRadius="96%" stroke="#061629" strokeWidth={1.5} startAngle={90} endAngle={-270} isAnimationActive={false}>
                {data.map(x => <Cell key={x.label} fill={x.color} />)}</Pie>
            <Tooltip contentStyle={TIP} formatter={(v, n) => [dur(v), n]} /></PieChart></ResponsiveContainer>
            <div className="ds-donut-c rp-donut-c"><small>{sub}</small><b style={{ fontSize: Math.max(13, 18 * u) }}>{center}</b></div></div>
        <div className="rp-legend">{data.map(x => <div key={x.label} title={`${x.label}: ${dur(x.s)}`}><i style={{ background: x.color }} /><span>{x.label}</span><b style={{ fontSize: fs + 1 }}>{valueFmt(x)}</b></div>)}</div>
    </div>;
}

function GradBars({ items, empty, fmtv = x => pct(x.pct) }: { items?: any; empty?: any; fmtv?: any }) {
    if (!items?.length) return <NA>{empty}</NA>;
    const max = Math.max(...items.map(x => x.s || 0), 1);
    return <div className="rp-gbars">{items.slice(0, 7).map(x => <div key={x.label} title={`${x.label}: ${dur(x.s)}`}><span>{x.label}</span>
        <i><s style={{ width: `${(100 * (x.s || 0)) / max}%` }} /></i><b>{fmtv(x)}</b></div>)}</div>;
}

export function Indicators({ items }: { items?: any }) {
    return <div className="rp-ind">{items.map(([Icon, label, v, reason, color]) => <div key={label} className={isNum(v) ? '' : 'is-na'}>
        <Icon size={20} style={{ color: color || C.cyan }} strokeWidth={1.7} /><span>{label}</span>
        {isNum(v) ? <><i><s style={{ width: `${Math.max(0, Math.min(100, v))}%`, background: color && color !== C.cyan ? color : undefined }} /></i><b>{pct(v)}</b></>
            : <em title={reason}>{reason}</em>}
    </div>)}</div>;
}

export function SumTable({ rows }: { rows?: any }) {
    return <table className="rp-sum"><tbody>{rows.map(([Icon, color, label, value]) => <tr key={label}><td><Icon size={15} style={{ color }} /></td><td>{label}</td><td>{value ?? '--'}</td></tr>)}</tbody></table>;
}

function Progress({ p, u, tz, w0, w1, bit }: { p?: any; u?: any; tz?: any; w0?: any; w1?: any; bit?: any }) {
    const fs = Math.max(10, Math.round(10 * u));
    const tf = tfmt(tz);
    const pts = (p.points || []).map(x => ({ ...x, tm: x.t * 1000 }));
    if (!pts.length) return <NA>No depth data in this window.</NA>;
    const hasPlan = pts.some(x => isNum(x.planned));
    const key = bit ? 'bit' : 'depth';
    return <><ResponsiveContainer width="100%" height="100%"><ComposedChart data={pts} margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
        <defs><linearGradient id={`rpfill-${key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#10b981" stopOpacity={0.55} /><stop offset="1" stopColor="#065f46" stopOpacity={0.15} /></linearGradient></defs>
        <CartesianGrid stroke={GRID} />
        <XAxis dataKey="tm" type="number" scale="time" domain={[w0 * 1000, w1 * 1000]} ticks={hourTicks(w0, w1, tz).map(x => x * 1000)} tickFormatter={v => tf(v / 1000)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} />
        <YAxis width={50 * u} domain={['auto', 'auto']} reversed={bit} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} tickFormatter={v => fmt(v, 0)}
            label={{ value: 'Depth (m)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 2, style: { textAnchor: 'middle' } }} />
        <Tooltip contentStyle={TIP} labelFormatter={v => tf(v / 1000)} formatter={(v, n) => [`${fmt(v, 1)} m`, n]} isAnimationActive={false} />
        <Legend verticalAlign="top" height={20 * u} iconType="plainline" wrapperStyle={{ fontSize: fs }} />
        <Area dataKey={key} name={bit ? 'Bit depth (actual)' : 'Actual'} stroke="#2dd4bf" strokeWidth={2} fill={`url(#rpfill-${key})`} isAnimationActive={false} connectNulls={false} />
        {bit ? <Line dataKey="depth" name="Hole depth" stroke="#60a5fa" strokeDasharray="6 4" dot={false} isAnimationActive={false} />
            : hasPlan && <Line dataKey="planned" name="Planned" stroke="#60a5fa" strokeDasharray="6 4" strokeWidth={2} dot={false} isAnimationActive={false} />}
    </ComposedChart></ResponsiveContainer>
        {!bit && !hasPlan && <p className="ds-note">{p.planned_reason || 'No planned curve for this window (outside the programme milestones).'}</p>}
        {bit && <p className="ds-note">Trip plan (planned depth vs time) is not part of the well programme; actual bit and hole depth shown.</p>}</>;
}

// ------------------------------------------------------------------ page frame
export function PerfPage({ tab, tabs, data, error }: { tab?: any; tabs?: any; data?: any; error?: any }) {
    const [ref, u]: any = useUnit();
    const [params, setParams] = useSearchParams();
    const go = t => { const next = new URLSearchParams(params); next.set('tab', t); setParams(next, { replace: true }); };
    const Body = { Today: TodayShift, Shift: TodayShift, Connections, Trips, 'ILT / NPT': IltNpt }[tab] || TodayShift;
    const ok = data && data.available;
    return <div className="ds-page rp-page" ref={ref} style={{ '--u': u }}>
        <nav className="ds-tabs rp-tabs" role="tablist">{tabs.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'is-active' : ''} onClick={() => go(t)}>{t}</button>)}
            {data?.window && <span className="rp-window" title={`Time zone: ${data.timezone}`}>{data.window.label} · {data.timezone}</span>}</nav>
        {!data ? <NA>{error || 'Loading rig performance…'}</NA> : !ok ? <NA>{data.reason || 'Rig performance not available.'}</NA> : <Body data={data} u={u} tab={tab} />}
        {ok && <p className="ds-foot">Time base: each second counted once (recorded NPT &gt; ILT &gt; sensor activity); % of time uses covered time = window − no data ({hrs(data.kpi.no_data_s)} without data).
            ILT = time above approved benchmarks (connection target {isNum(data.targets?.connection_target_min) ? `${data.targets.connection_target_min} min` : 'not set'}, trip rate {isNum(data.targets?.trip_rate_target_mph) ? `${data.targets.trip_rate_target_mph} m/hr` : 'not set'}). NPT = crew-recorded events only. Hover a KPI for its formula.</p>}
    </div>;
}

const KROW = { gridTemplateColumns: '0.98fr 0.97fr 1.05fr 1.03fr 1.11fr 1.1fr', height: U(76) };
const MID = { gridTemplateColumns: '1.33fr 1.24fr 1fr', height: U(197) };
const BOT = { gridTemplateColumns: '1.35fr 1.22fr 1fr', height: U(195) };
const effTone = v => (!isNum(v) ? 'muted' : v >= 90 ? 'green' : v >= 75 ? 'yellow' : 'red');

function distItems(dist) {
    return (dist || []).map(d => ({ ...d, label: d.key === 'other' ? 'Other' : d.key === 'unknown' ? 'Unclassified' : d.label, color: CAT_COLOR[d.key] }));
}
function activityRows(data, w0, w1) {
    return TL_ROWS.map(([k, label]) => ({ label, segs: (data.timeline || []).filter(p => p.cat === k && p.b > w0 && p.a < w1).map(p => ({ a: p.a, b: p.b, color: CAT_COLOR[k], title: p.src ? `${label} – ${p.src}` : label })) }));
}

// ================================================================== TODAY / SHIFT
function TodayShift({ data, u, tab }: { data?: any; u?: any; tab?: any }) {
    const k = data.kpi;
    const shift = tab === 'Shift';
    const P = shift ? 'Shift ' : '';
    const tw = data.timeline_window;
    const c = data.connections, t = data.trips, ind = data.indicators, def = data.definitions;
    const tf = tfmt(data.timezone);
    const losses = (data.npt.top || []);
    const shiftLosses = (data.losses || []).map(x => ({ ...x, label: x.label.replace(/^NPT – /, '') }));
    const longestNpt = (data.npt.events || []).reduce((m, e) => (!m || e.duration_s > m.duration_s ? e : m), null);
    return <div className="ds-grid">
        <div className="ds-kpis" style={KROW}>
            <Kpi icon={Ruler} color={C.cyan} label={`${P}Meters Drilled`} value={isNum(k.meters) ? `${fmt(k.meters, 0)} m` : '--'} info={`Meters drilled: ${def.meters}`} />
            <Kpi icon={Cog} color={C.blue} label={`${P}Rig Efficiency`} value={k.efficiency_note ? 'Insufficient data' : pct(k.rig_efficiency_pct)} tone={k.efficiency_note ? 'muted' : effTone(k.rig_efficiency_pct)}
                sub={isNum(k.classified_pct) ? `${fmt(k.classified_pct, 0)} % of period classified` : null} info={`${k.efficiency_note ? `${k.efficiency_note}. ` : ''}Rig efficiency = ${def.rig_efficiency}`} />
            <Kpi icon={Link} color={C.blue} label={`${P}Connection Efficiency`} value={pct(k.connection_efficiency_pct)} tone={effTone(k.connection_efficiency_pct)}
                sub={isNum(k.connection_efficiency_pct) ? null : 'Needs connection target'} info={`Connection efficiency = ${def.connection_efficiency}`} />
            <Kpi icon={ArrowUpDown} color={C.blue} label={`${P}Trip Efficiency`} value={pct(k.trip_efficiency_pct)} tone={effTone(k.trip_efficiency_pct)}
                sub={isNum(k.trip_efficiency_pct) ? null : (isNum(data.targets?.trip_rate_target_mph) ? 'No completed trip' : 'Needs trip rate target')} info={`Trip efficiency = ${def.trip_efficiency}`} />
            <Kpi icon={Clock} color={C.blue} label={`${P}ILT`} value={data.ilt_reason ? '--' : dur(k.ilt_s)} tone={k.ilt_s > 0 ? 'red' : 'green'} sub={data.ilt_reason ? 'Needs benchmarks' : null} info={`ILT: ${def.ilt}`} />
            <Kpi icon={AlertTriangle} color={C.red} bg="rgba(244,63,94,0.16)" label={`${P}NPT`} value={dur(k.npt_s)} tone={k.npt_s > 0 ? 'red' : 'green'} info={`NPT: ${def.npt}`} />
        </div>
        <div className="ds-row" style={MID}>
            <Panel title={`${P}Activity Timeline`} sub={`(${shift ? tw.label.replace(/ shift/, '') : 'Last 24 Hours'})`}>
                <Timeline rows={activityRows(data, tw.start, tw.stop)} w0={tw.start} w1={tw.stop} tz={data.timezone} u={u} />
            </Panel>
            <Panel title={`${P}Activity Distribution`} sub={shift ? '(elapsed)' : '(Today)'}>
                <Donut items={distItems(k.distribution)} center={hrs(k.span_s)} sub="Total Time" u={u} />
            </Panel>
            <Panel title={shift ? 'Shift Losses / Delays' : 'Top Losses (NPT)'}>
                {shift ? <GradBars items={shiftLosses} empty="No recorded NPT and no time above benchmark in this shift." />
                    : <GradBars items={losses} empty="No NPT recorded today. NPT comes only from crew event records (Configure › Records or the ILT / NPT tab)." />}
            </Panel>
        </div>
        <div className="ds-row" style={BOT}>
            <Panel title={`${P || 'Daily '}Progress`}><Progress p={data.progress} u={u} tz={data.timezone} w0={data.window.start} w1={shift ? tw.stop : data.window.stop} /></Panel>
            <Panel title={`${P}Performance Indicators`}>
                <Indicators items={[[Cog, 'Mechanical Efficiency', ind.mechanical.pct, ind.mechanical.reason], [Droplets, 'Hydraulic Efficiency (bit HHP share)', ind.hydraulic.pct, ind.hydraulic.reason],
                    [BarChart3, 'Overall Equipment Effectiveness (OEE)', ind.oee.pct, ind.oee.reason], [PieIcon, 'Utilization', ind.utilization.pct, null]]} />
            </Panel>
            <Panel title={shift ? 'Shift Summary' : 'Trip Summary'} sub={shift ? null : '(Today)'}>
                {shift ? <SumTable rows={[[Ruler, C.cyan, 'Total Meters Drilled', `${fmt(k.meters, 0)} m`], [Link, C.blue, 'Total Connections', c.count],
                    [CheckCircle2, C.green, 'Successful Connections', c.successful ?? 'No target'], [XCircle, C.red, 'Failed Connections', c.failed ?? 'No target'],
                    [ArrowUpDown, C.cyan, 'Total Trips', t.count], [Clock, C.cyan, 'Average Connection Time', dur(c.mean_s)], [Trophy, C.yellow, 'Average Trip Time', dur(t.mean_s)],
                    [AlertTriangle, C.red, 'Longest NPT Event', longestNpt ? `${dur(longestNpt.duration_s)} · ${longestNpt.reason}` : 'None']]} />
                    : <SumTable rows={[[ArrowUpDown, C.cyan, 'Total Trips', t.count], [CheckCircle2, C.green, 'Successful Trips', t.rated ? t.successful : 'None rated'],
                        [XCircle, C.red, 'Failed Trips', t.rated ? t.failed : 'None rated'], [Clock, C.cyan, 'Average Trip Time', dur(t.mean_s)],
                        [Trophy, C.yellow, 'Best Trip Time', t.best ? dur(t.best.s) : '--'], [Timer, C.red, 'Longest Trip Time', t.longest ? dur(t.longest.s) : '--']]} />}
                {!shift && t.count > t.rated && <p className="ds-note">{t.count - t.rated} trip(s) in progress or started before today are not rated.</p>}
                {shift && <p className="ds-note">Shift {tf(tw.start)}–{tf(tw.stop)} ({data.timezone}); elapsed time only.</p>}
            </Panel>
        </div>
    </div>;
}

// ================================================================== CONNECTIONS
const PH_COLOR = { bottom_to_slips: '#1e90ff', in_slips: '#22e07a', slips_to_pumps: '#facc15', pumps_to_bottom: '#a855f7', slips_to_bottom: '#a855f7' };
const PH_SHORT = { bottom_to_slips: 'Off bottom → slips in', in_slips: 'In slips', slips_to_pumps: 'Slips out → pumps on', pumps_to_bottom: 'Pumps on → on bottom', slips_to_bottom: 'Slips out → on bottom' };
function Connections({ data, u }: { data?: any; u?: any }) {
    const [sheet, setSheet] = useState(false);
    const c = data.connections;
    const tw = data.timeline_window;
    const fs = Math.max(10, Math.round(10 * u));
    const tf = tfmt(data.timezone);
    const target = c.target_s;
    const rows = useMemo(() => {
        const keys = ['bottom_to_slips', 'in_slips', 'slips_to_pumps', 'pumps_to_bottom', 'slips_to_bottom'];
        const out = keys.map(k => ({ k, label: PH_SHORT[k], segs: [] }));
        const ilt = { label: 'Above target (ILT)', segs: [] }, npt = { label: 'Connection NPT', segs: [] };
        (c.timeline || []).forEach(x => {
            x.phases.forEach(p => out.find(r => r.k === p.k).segs.push({ a: p.a, b: p.b, color: PH_COLOR[p.k] }));
            x.npt.forEach(([a, b]) => npt.segs.push({ a, b, color: CAT_COLOR.npt }));
        });
        (data.timeline || []).filter(p => p.cat === 'ilt' && p.src === 'connection').forEach(p => ilt.segs.push({ a: p.a, b: p.b, color: CAT_COLOR.ilt }));
        const used = out.filter(r => r.segs.length || ['bottom_to_slips', 'in_slips'].includes(r.k));
        return [...used, ilt, npt];
    }, [c, data.timeline]);
    const trend = (c.trend || []).map(x => ({ tm: x.t * 1000, min: x.min, status: x.status }));
    const ind = c.indicators;
    const nonePhase = !c.phase_source;
    return <div className="ds-grid">
        <div className="ds-kpis" style={KROW}>
            <Kpi icon={Link} color={C.cyan} label="Total Connections" value={c.count} info="Connections starting in today's window (bottom-to-bottom, extended pre-connection circulation excluded)" />
            <Kpi icon={Cog} color={C.blue} label="Connection Efficiency" value={pct(c.efficiency_pct)} tone={effTone(c.efficiency_pct)} sub={isNum(c.efficiency_pct) ? null : 'Needs target'} info={`= ${data.definitions.connection_efficiency}`} />
            <Kpi icon={Clock} color={C.cyan} label="Average Connection Time" value={isNum(c.mean_s) ? `${fmt(c.mean_s / 60, 1)} min` : '--'} info="Mean of connection durations (NPT excluded)" />
            <Kpi icon={Trophy} color={C.yellow} label="Best Connection Time" value={isNum(c.min_s) ? `${fmt(c.min_s / 60, 1)} min` : '--'} tone="green" />
            <Kpi icon={XCircle} color={C.red} label="Failed Connections" value={c.failed ?? '--'} tone={c.failed ? 'red' : 'green'} sub={c.failed == null ? 'Needs target' : null} info={`Failed = ${data.definitions.connection_failed}`} />
            <Kpi icon={AlertTriangle} color={C.red} bg="rgba(244,63,94,0.16)" label="Connection NPT" value={dur(c.npt_s)} tone={c.npt_s > 0 ? 'red' : 'green'} info="Recorded NPT overlapping connections" />
        </div>
        <div className="ds-row" style={MID}>
            <Panel title="Connection Timeline" sub="(Last 24 Hours)">
                {nonePhase ? <NA>Connection phases need slips status codes or a hook-load slips threshold (Configure › Thresholds).</NA>
                    : <Timeline rows={rows} w0={tw.start} w1={tw.stop} tz={data.timezone} u={u} empty="No connections in the last 24 hours." />}
            </Panel>
            <Panel title="Connection Distribution" sub="(Today, time by phase)">
                <Donut items={(c.phase_dist || []).map(p => ({ ...p, label: PH_SHORT[p.key], color: PH_COLOR[p.key] }))} center={c.count} sub="Total Connections" u={u} />
                <p className="ds-note">Make-up / break-out need tong or iron-roughneck signals; not measured.</p>
            </Panel>
            <Panel title="Top Connection Delays" sub="(Today)">
                <GradBars items={c.delays} empty={isNum(target) ? 'No connection above target today.' : 'Needs an approved connection target.'} />
                {c.delays?.length > 0 && <p className="ds-note">Phase time above the 24-hour median phase time in over-target connections, plus recorded NPT.</p>}
            </Panel>
        </div>
        <div className="ds-row" style={BOT}>
            <Panel title="Connection Time Trend" sub="(Last 24 Hours)">
                {trend.length ? <ResponsiveContainer width="100%" height="100%"><ComposedChart data={trend} margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
                    <defs><linearGradient id="rpconn" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#10b981" stopOpacity={0.45} /><stop offset="1" stopColor="#065f46" stopOpacity={0.1} /></linearGradient></defs>
                    <CartesianGrid stroke={GRID} /><XAxis dataKey="tm" type="number" scale="time" domain={[tw.start * 1000, tw.stop * 1000]} ticks={hourTicks(tw.start, tw.stop, data.timezone).map(x => x * 1000)} tickFormatter={v => tf(v / 1000)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} />
                    <YAxis width={44 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} domain={[0, 'auto']} label={{ value: 'Connection Time (min)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 4, style: { textAnchor: 'middle' } }} />
                    <Tooltip contentStyle={TIP} labelFormatter={v => tf(v / 1000)} formatter={(v, n, p) => [`${fmt(v, 1)} min · ${p.payload.status}`, 'Connection']} isAnimationActive={false} />
                    <Legend verticalAlign="top" height={20 * u} iconType="plainline" wrapperStyle={{ fontSize: fs }} />
                    <Area dataKey="min" name="Connection time" stroke="#22e07a" strokeWidth={2} fill="url(#rpconn)" dot={{ r: 2.5, fill: '#22e07a' }} isAnimationActive={false} />
                    {isNum(target) && <ReferenceLine y={target / 60} stroke="#38bdf8" strokeDasharray="6 4" strokeWidth={2} label={{ value: 'Target', fill: '#38bdf8', fontSize: fs, position: 'insideTopRight' }} />}
                </ComposedChart></ResponsiveContainer> : <NA>No connections in the last 24 hours.</NA>}
            </Panel>
            <Panel title="Connection Performance Indicators">
                <Indicators items={[[CheckCircle2, 'Within-Target Rate', ind.within_target_pct, 'Needs connection target'], [Gauge, 'Average Time vs Target', ind.avg_vs_target_pct, 'Needs connection target'],
                    [BarChart3, 'Connection Consistency (1 − CV)', ind.consistency_pct, 'Needs ≥ 2 connections'], [Layers, 'Phase Data Coverage', ind.phase_coverage_pct, 'No connections']]} />
            </Panel>
            <Panel title="Connection Summary" sub="(Today)" action={<DetailsButton label="Stand sheet" onClick={() => setSheet(true)} />}>
                {sheet && <StandSheetModal onClose={() => setSheet(false)} />}
                <SumTable rows={[[Link, C.cyan, 'Total Connections', c.count], [CheckCircle2, C.green, 'Successful Connections', c.successful ?? 'No target'],
                    [XCircle, C.red, 'Failed Connections', c.failed ?? 'No target'], [Clock, C.cyan, 'Average Connection Time', isNum(c.mean_s) ? `${fmt(c.mean_s / 60, 1)} min` : '--'],
                    [Trophy, C.yellow, 'Best Connection Time', isNum(c.min_s) ? `${fmt(c.min_s / 60, 1)} min` : '--'], [Hourglass, C.orange, 'Connection ILT', dur(c.ilt_s)],
                    [AlertTriangle, C.red, 'Connection NPT', dur(c.npt_s)], [Timer, C.red, 'Longest Connection Time', isNum(c.max_s) ? `${fmt(c.max_s / 60, 1)} min` : '--']]} />
            </Panel>
        </div>
    </div>;
}

// ================================================================== TRIPS
const TA_COLOR = { out: '#1e90ff', slips: '#22e07a', in: '#fb923c', circ: '#a855f7', stationary: '#7dd3fc', npt: '#f43f5e' };
const TA_LABEL = { out: 'Pulling out', slips: 'In slips', in: 'Running in', circ: 'Circulating / reaming', stationary: 'Stationary', npt: 'NPT' };
function Trips({ data, u }: { data?: any; u?: any }) {
    const [sheet, setSheet] = useState(false);
    const t = data.trips;
    const tw = data.timeline_window;
    const tf = tfmt(data.timezone);
    const rows = (t.timeline || []).map((x, i) => ({ label: `Trip ${i + 1} (${x.direction === 'TRIP_OUT' ? 'out' : 'in'})`, segs: x.acts.map(s => ({ a: s.a, b: s.b, color: TA_COLOR[s.k], title: TA_LABEL[s.k] })) }));
    const ind = t.indicators;
    const statusIcon = s => (s === 'Successful' ? <CheckCircle2 size={14} color={C.green} /> : s.startsWith('Failed') ? <XCircle size={14} color={C.red} /> : <MinusCircle size={14} color="#94a3b8" />);
    return <div className="ds-grid">
        <div className="ds-kpis" style={KROW}>
            <Kpi icon={ArrowUpDown} color={C.cyan} label="Total Trips" value={t.count} info="Trip legs (out or in) starting today" />
            <Kpi icon={Cog} color={C.blue} label="Trip Efficiency" value={pct(t.efficiency_pct)} tone={effTone(t.efficiency_pct)} sub={isNum(t.efficiency_pct) ? null : (isNum(t.rate_target_mph) ? 'No completed trip' : 'Needs trip rate target')} info={`= ${data.definitions.trip_efficiency}`} />
            <Kpi icon={CheckCircle2} color={C.blue} label="Successful Trips" value={t.rated ? `${t.successful} / ${t.rated}` : '--'} tone="green" sub={t.rated ? null : 'No completed trip'} info={`Failed = ${data.definitions.trip_failed}`} />
            <Kpi icon={Clock} color={C.blue} label="Average Trip Time" value={dur(t.mean_s)} />
            <Kpi icon={Trophy} color={C.yellow} label="Best Trip Time" value={t.best ? dur(t.best.s) : '--'} tone="green" sub={t.best ? `${fmt(t.best.rate_mph, 0)} m/hr, ${fmt(t.best.distance_m, 0)} m` : null} info="Completed leg with the highest trip rate" />
            <Kpi icon={Timer} color={C.red} bg="rgba(244,63,94,0.16)" label="Longest Trip Time" value={t.longest ? dur(t.longest.s) : '--'} tone="red" />
        </div>
        <div className="ds-row" style={MID}>
            <Panel title="Trip Activity Timeline" sub="(Last 24 Hours)">
                <Timeline rows={rows} w0={tw.start} w1={tw.stop} tz={data.timezone} u={u} empty="No trips in the last 24 hours." legend={Object.keys(TA_LABEL).map(k => [TA_LABEL[k], TA_COLOR[k]])} />
            </Panel>
            <Panel title="Trip Distribution" sub="(Today, time by activity)">
                <Donut items={(t.activity_dist || []).map(x => ({ ...x, color: TA_COLOR[x.key] }))} center={t.count} sub="Total Trips" u={u} />
                <p className="ds-note">Trip purpose (production, logging, casing…) is not recorded; time is split by measured activity.</p>
            </Panel>
            <Panel title="Top Trip Delays" sub="(Today)"><GradBars items={t.delays} empty="No trip delays today (no trips, or no stationary / circulation / NPT time inside trips)." /></Panel>
        </div>
        <div className="ds-row" style={BOT}>
            <Panel title="Trip Progress" sub="(Today)"><Progress p={data.progress} u={u} tz={data.timezone} w0={data.window.start} w1={data.window.stop} bit /></Panel>
            <Panel title="Trip Performance Indicators" action={<DetailsButton label="Trip sheet" onClick={() => setSheet(true)} />}>
                {sheet && <TripSheetModal onClose={() => setSheet(false)} />}
                <Indicators items={[[Cog, 'Trip Efficiency', ind.efficiency_pct, isNum(t.rate_target_mph) ? 'No completed trip' : 'Needs trip rate target'],
                    [Activity, 'Moving Time Share', ind.moving_pct, 'No trip today'], [Gauge, 'Speed-Limit Compliance', ind.speed_compliance_pct, isNum(t.speed_limit_mps) ? 'No trip today' : 'Needs speed limit'],
                    [Link, 'Slips-Time Consistency (1 − CV)', ind.slips_consistency_pct, 'Needs ≥ 3 slips periods'], [CheckCircle2, 'Trips Without NPT', ind.no_npt_pct, 'No completed trip']]} />
            </Panel>
            <Panel title="Trip Summary" sub="(Today)">
                {t.items?.length ? <div className="ds-table-wrap"><table className="ds-table rp-trip-table"><thead><tr><th>#</th><th>Trip</th><th>Start</th><th>End</th><th>Duration</th><th>Distance</th><th>Status</th></tr></thead>
                    <tbody>{t.items.map((x, i) => <tr key={x.start} title={x.status}><td>{i + 1}</td><td>{x.direction === 'TRIP_OUT' ? 'Trip out' : 'Trip in'}</td><td>{tf(x.start)}</td><td>{tf(x.end)}</td>
                        <td>{dur(x.actual_s)}</td><td>{fmt(x.distance_m, 0)} m</td><td>{statusIcon(x.status)}</td></tr>)}</tbody></table></div>
                    : <NA>No trips started today.</NA>}
            </Panel>
        </div>
    </div>;
}

// ================================================================== ILT / NPT
const LOSS_COLORS = ['#f43f5e', '#fb923c', '#a855f7', '#38bdf8', '#e879f9', '#22d3ee', '#94a3b8'];
function IltNpt({ data, u }: { data?: any; u?: any }) {
    const k = data.kpi;
    const tw = data.timeline_window;
    const fs = Math.max(10, Math.round(10 * u));
    const tf = tfmt(data.timezone);
    const ind = data.indicators;
    const losses = (data.losses || []).map((x, i) => ({ ...x, color: x.kind === 'ilt' ? (x.label.includes('trip') ? '#fde047' : C.yellow) : LOSS_COLORS[i % LOSS_COLORS.length] }));
    const rows = TL_ROWS.map(([key, label]) => ({ label, segs: (data.timeline || []).filter(p => p.cat === key && p.b > tw.start && p.a < tw.stop)
        .map(p => ({ a: p.a, b: p.b, color: key === 'ilt' ? C.yellow : key === 'npt' ? C.red : '#1e90ff', title: p.src ? `${label} – ${p.src}` : label })) }));
    const cum = (data.cumulative || []).map(x => ({ ...x, tm: x.t * 1000 }));
    const last = cum[cum.length - 1] || {};
    const cov = k.covered_s;
    const major = data.npt.major;
    const nptRows = (data.npt.top || []).map(x => [`NPT – ${x.label}`, x.s, (data.npt.events || []).filter(e => e.reason === x.label).length]);
    return <div className="ds-grid">
        <div className="ds-kpis" style={KROW}>
            <Kpi icon={Clock} color={C.cyan} label="Total ILT" value={data.ilt_reason ? '--' : dur(k.ilt_s)} tone="cyan" sub={data.ilt_reason ? 'Needs benchmarks' : `${pct(k.ilt_pct)} of time`} info={data.definitions.ilt} />
            <Kpi icon={AlertTriangle} color={C.red} bg="rgba(244,63,94,0.16)" label="Total NPT" value={hrs(k.npt_s)} tone={k.npt_s > 0 ? 'red' : 'green'} sub={`${pct(k.npt_pct)} of time`} info={data.definitions.npt} />
            <Kpi icon={Wrench} color={C.blue} label="Major NPT Event" value={major ? dur(major.s) : 'None'} sub={major ? major.reason : 'No NPT recorded today'} tone="white" info={major ? `${major.text}` : undefined} />
            <Kpi icon={BarChart3} color={C.green} label="Utilization" value={pct(k.utilization_pct)} tone="green" sub="Active time" info={`Utilization = ${data.definitions.utilization}`} />
            <Kpi icon={Target} color={C.blue} label="Recovery Opportunity" value={data.ilt_reason ? '--' : dur(k.ilt_s)} tone="cyan" sub="ILT recoverable at benchmark" info="Time that would have been saved had every connection and trip met its approved benchmark (= ILT)" />
            <Kpi icon={Cog} color={C.blue} label="Equipment Availability" value={pct(k.equipment_availability_pct)} tone={effTone(k.equipment_availability_pct)} info={`= ${data.definitions.equipment_availability}`} />
        </div>
        <div className="ds-row" style={MID}>
            <Panel title="ILT / NPT Timeline" sub="(Last 24 Hours)">
                <Timeline rows={rows} w0={tw.start} w1={tw.stop} tz={data.timezone} u={u} legend={[['Productive', '#1e90ff'], ['ILT', C.yellow], ['NPT', C.red]]} />
            </Panel>
            <Panel title="ILT vs NPT Distribution" sub="(Today)">
                <Donut items={losses.map(x => ({ ...x, label: x.label.replace('ILT – ', 'ILT - ').replace('NPT – ', 'NPT - ') }))} center={hrs(data.loss_total_s)} sub={`Total Loss (${pct(cov ? (100 * data.loss_total_s) / cov : null)})`} u={u}
                    valueFmt={x => `${hrs(x.s)} (${fmt(x.pct, 0)}%)`} />
            </Panel>
            <Panel title="Top Losses" sub="(NPT + ILT)"><GradBars items={losses} empty="No NPT recorded and no time above benchmark today." /></Panel>
        </div>
        <div className="ds-row" style={BOT}>
            <Panel title="Cumulative Loss Trend" sub="(Today)">
                {cum.length > 1 ? <ResponsiveContainer width="100%" height="100%"><ComposedChart data={cum} margin={{ top: 4, right: 40 * u, bottom: 0, left: 0 }}>
                    <defs><linearGradient id="rpcum" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f43f5e" stopOpacity={0.3} /><stop offset="1" stopColor="#f43f5e" stopOpacity={0.03} /></linearGradient></defs>
                    <CartesianGrid stroke={GRID} /><XAxis dataKey="tm" type="number" scale="time" domain={[data.window.start * 1000, data.window.stop * 1000]} ticks={hourTicks(data.window.start, data.window.stop, data.timezone).map(x => x * 1000)} tickFormatter={v => tf(v / 1000)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} />
                    <YAxis width={44 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} domain={[0, 'auto']} label={{ value: 'Cumulative Loss (hr)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 4, style: { textAnchor: 'middle' } }} />
                    <Tooltip contentStyle={TIP} labelFormatter={v => tf(v / 1000)} formatter={(v, n) => [`${fmt(v, 2)} hr`, n]} isAnimationActive={false} />
                    <Legend verticalAlign="top" height={20 * u} iconType="plainline" wrapperStyle={{ fontSize: fs }} />
                    <Area dataKey="total_h" name="Total Loss" stroke="#f43f5e" strokeWidth={2} fill="url(#rpcum)" isAnimationActive={false}
                        label={p => (p.index === cum.length - 1 ? <text x={p.x + 4} y={p.y - 4} fill="#f43f5e" fontSize={fs + 1} fontWeight={700}>{fmt(last.total_h, 1)} hr</text> : null)} />
                    <Line dataKey="npt_h" name="NPT" stroke="#fb923c" strokeWidth={2} dot={false} isAnimationActive={false} />
                    <Line dataKey="ilt_h" name="ILT" stroke="#facc15" strokeWidth={2} dot={false} isAnimationActive={false} />
                </ComposedChart></ResponsiveContainer> : <NA>Window too short.</NA>}
            </Panel>
            <Panel title="Performance / Utilization Indicators">
                <Indicators items={[[Gauge, 'Productive Time', k.productive_pct, null, C.green], [Clock, 'Non-Productive Time (NPT)', k.npt_pct, null, C.red],
                    [Hourglass, 'Invisible Lost Time (ILT)', data.ilt_reason ? null : k.ilt_pct, 'Needs benchmarks', C.yellow], [BarChart3, 'Operational Efficiency', k.rig_efficiency_pct, null],
                    [Wrench, 'Equipment Availability', k.equipment_availability_pct, null], [Users, 'Crew Efficiency', ind.crew.pct, ind.crew.reason]]} />
            </Panel>
            <Panel title="ILT / NPT Summary" sub="(Today)">
                <div className="ds-table-wrap"><table className="ds-table rp-loss-table"><thead><tr><th>Category</th><th>Time</th><th>% of Time</th><th>Events</th></tr></thead><tbody>
                    <tr><td>Total ILT</td><td>{data.ilt_reason ? '--' : dur(k.ilt_s)}</td><td>{pct(k.ilt_pct)}</td><td>{k.ilt_events ?? '--'}</td></tr>
                    <tr><td>Total NPT</td><td>{dur(k.npt_s)}</td><td>{pct(k.npt_pct)}</td><td>{data.npt.count}</td></tr>
                    {nptRows.map(([l, s, n]) => <tr key={l}><td>{l}</td><td>{dur(s)}</td><td>{pct(cov ? (100 * s) / cov : null)}</td><td>{n}</td></tr>)}
                    <tr className="rp-total"><td>Total Loss (ILT + NPT)</td><td>{dur(data.loss_total_s)}</td><td>{pct(cov ? (100 * data.loss_total_s) / cov : null)}</td><td>—</td></tr>
                </tbody></table></div>
            </Panel>
        </div>
    </div>;
}
