import type { ReactNode } from 'react';
import { EvidenceReportModal } from './sheetsDetails';
import React, { useMemo, useState } from 'react';
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { Badge, Card, Empty, Kpi } from './RigShell';
import { downloadCsv, downloadReportCsv, updateSelection, useApiGet, useEffective, useRigAnalytics, useSeriesRows , rangeParams } from './rigApi';
import { ParamPicker, SyncTrends, ZoomBar, chartStyle, hasValues, useDefaultParams } from './charts';
import { STATUS_TONE, TREND_CHOICES, fmt, fmtDur, fmtMs, fmtTime, isNum, signalMeta } from './format';

const { GRID, AXIS, TOOLTIP } = chartStyle;

export function Unavailable({ title, need, children }: { title?: any; need?: any; children?: ReactNode }) {
    return <Card title={title}><div className="ra-unavail"><b>Not calculated.</b> {children}{need && <><br /><b>Needs:</b> {need}</>}</div></Card>;
}

// ---------------------------------------------------------------- Performance › Bit Performance
export function BitPerformance() {
    const { data } = useRigAnalytics();
    const { sel } = useEffective();
    const rec = useApiGet('/analytics/records', { well: sel.well || undefined, kind: 'equipment' }, [sel.well]);
    const runs = useMemo(() => {
        const eq = [...(rec.data?.items || [])].filter(r => isNum(r.event_time)).sort((a, b) => a.event_time - b.event_time);
        const bins = data?.rop?.by_depth || [];
        return eq.map((r, i) => {
            const t0 = r.event_time;
            const t1 = eq[i + 1]?.event_time ?? Infinity;
            const mine = bins.filter(b => b.t >= t0 && b.t < t1 && b.rop > 0);
            const metres = mine.length * (data?.config?.rop_bin_m || 1);
            const hours = mine.reduce((s, b) => s + (data?.config?.rop_bin_m || 1) / b.rop, 0);
            return { ...r, metres, hours, rop: hours > 0 ? metres / hours : null, from: mine[0]?.depth, to: mine[mine.length - 1]?.depth };
        }).reverse();
    }, [rec.data, data]);
    if (!data) return null;
    const current = runs[0];
    return <>
        <div className="ra-kpis">
            <Kpi label="Bit in hole" value={current ? `${fmt(current.payload.bit_size_in, 3)}" ${current.payload.bit_type || ''}` : 'Not recorded'} sub={current ? `Run ${current.payload.bit_run ?? '--'} · ${current.payload.serial || ''}` : 'Configure › Records › Bit / BHA'} tone={current ? undefined : 'warn'} />
            <Kpi label="Run start" value={current ? fmtTime(current.event_time, true) : '--'} sub={isNum(current?.md) ? `at ${fmt(current.md, 0)} m MD` : ''} />
            <Kpi label="Footage this run (period)" value={current ? fmt(current.metres, 0) : '--'} unit="m" sub="Drilled intervals inside the selected period" />
            <Kpi label="On-bottom hours (period)" value={current ? fmt(current.hours, 1) : '--'} unit="h" />
            <Kpi label="On-bottom ROP (run)" value={current ? fmt(current.rop, 1) : '--'} unit="m/hr" />
            <Kpi label="Bit wear / IADC grade" value="Not recorded" sub="Enter dull grade in the bit record when pulled" tone="muted" />
        </div>
        <Card title="Bit runs" info="Bit runs come from bit records (Configure › Records). Footage and hours are computed from validated drilled intervals within the selected period only.">
            {runs.length ? <div className="ra-table-wrap"><table className="ra-table">
                <thead><tr><th>Run</th><th>Bit</th><th>Serial</th><th>Start</th><th>Start MD</th><th>Interval drilled (period)</th><th>Footage</th><th>On-bottom h</th><th>ROP</th><th>Source</th></tr></thead>
                <tbody>{runs.map((r, i) => <tr key={i}><td>{r.payload.bit_run ?? '--'}</td><td>{fmt(r.payload.bit_size_in, 3)}" {r.payload.bit_type || ''}</td><td>{r.payload.serial || '--'}</td>
                    <td>{fmtTime(r.event_time, true)}</td><td>{fmt(r.md, 0)}</td><td>{isNum(r.from) ? `${fmt(r.from, 0)}–${fmt(r.to, 0)} m` : '--'}</td>
                    <td>{fmt(r.metres, 0)} m</td><td>{fmt(r.hours, 1)}</td><td>{fmt(r.rop, 1)} m/hr</td><td>{r.source === 'demo' ? <Badge tone="info">simulated</Badge> : r.created_by}</td></tr>)}</tbody>
            </table></div> : <Empty>No bit records for this well. Add one in Configure › Records when a bit is run.</Empty>}
        </Card>
    </>;
}

// ---------------------------------------------------------------- Wellbore › Hole Cleaning
export function HoleCleaning() {
    const { data } = useRigAnalytics();
    const rows = useSeriesRows(data);
    const [zoom, setZoom] = useState(null);
    if (!data) return null;
    const keys = ['flow_in', 'spm', 'spp', 'rpm', 'flow_out_pct'].filter(k => hasValues(rows, k));
    const u = data.equipment_usage || {};
    const totals = Object.fromEntries((data.operation_totals || []).map(t => [t.op, t.duration_s]));
    return <>
        <div className="ra-kpis">
            <Kpi label="Circulating (off bottom)" value={fmtDur(totals.CIRCULATING || 0)} sub="Pumps on, bit off bottom, stationary" />
            <Kpi label="Reaming / washing" value={fmtDur(totals.REAMING || 0)} />
            <Kpi label="Pumps running" value={fmtDur(u.pumps_running_s)} />
            <Kpi label="Flow in (median, pumping)" value={fmt(data.stats?.flow_in?.p50, 0)} unit="gpm" />
            <Kpi label="Annular velocity" value="Not calculated" sub="Needs pipe OD and hole/casing ID" tone="muted" />
            <Kpi label="Cuttings loading" value="Not calculated" sub="No validated model" tone="muted" />
        </div>
        <Card title="Circulation trends" action={<ZoomBar zoom={zoom} setZoom={setZoom} />}>
            {keys.length ? <SyncTrends data={data} rows={rows} params={keys} zoom={zoom} setZoom={setZoom} panelHeight={64} /> : <Empty>No circulation data in this period.</Empty>}
        </Card>
        <Unavailable title="Hole-cleaning indicators" need="drill-pipe/BHA outer diameters per section, hole or casing inner diameter, mud density and rheology from mud checks, and an approved hole-cleaning method.">
            Annular velocity, cuttings concentration and hole-cleaning indices need annulus geometry and an approved method. No index is invented from flow alone.
        </Unavailable>
    </>;
}

// ---------------------------------------------------------------- Wellbore › Wellbore Risk
export function WellboreRisk() {
    const { data } = useRigAnalytics();
    if (!data) return null;
    const indicators = (data.events || []).filter(e => /Surface volume|Depth reset|Data gap/.test(e.type));
    return <>
        <div className="ra-note ra-banner-note">Observed events only. No stuck-pipe, influx or loss probabilities are calculated; surface-volume indicators are not kick or loss diagnoses.</div>
        <Card title="Observed wellbore-related events">
            {indicators.length ? <div className="ra-table-wrap"><table className="ra-table">
                <thead><tr><th>Time</th><th>Event</th><th>Duration</th><th>Evidence</th><th>Status</th></tr></thead>
                <tbody>{indicators.map((e, i) => <tr key={i}><td className="ra-nowrap">{fmtTime(e.t, true)}</td><td>{e.type}</td><td>{fmtDur(e.duration_s)}</td><td className="ra-evidence">{e.evidence}</td>
                    <td><Badge tone={STATUS_TONE[e.status] || 'muted'}>{e.status}</Badge></td></tr>)}</tbody></table></div> : <Empty>No surface-volume indicators, depth resets or data gaps in this period.</Empty>}
        </Card>
        <Unavailable title="Risk scores (stuck pipe, influx, loss, pack-off)" need="a validated risk model, formation pressure data and calibrated flow-out/active-volume measurements.">Risk percentages are not shown because no validated model or approved inputs exist.</Unavailable>
    </>;
}

// ---------------------------------------------------------------- Drillstring › BHA / Drillstring
export function BhaDrillstring() {
    const { sel } = useEffective();
    const rec = useApiGet('/analytics/records', { well: sel.well || undefined, kind: 'equipment' }, [sel.well]);
    const items = rec.data?.items || [];
    const cur = items[0];
    return <>
        <div className="ra-kpis ra-kpis-4">
            <Kpi label="Current bit" value={cur ? `${fmt(cur.payload.bit_size_in, 3)}" ${cur.payload.bit_type || ''}` : 'Not recorded'} sub={cur ? fmtTime(cur.event_time, true) : 'Configure › Records'} tone={cur ? undefined : 'warn'} />
            <Kpi label="Bit run" value={cur?.payload?.bit_run ?? '--'} sub={cur?.payload?.serial || ''} />
            <Kpi label="BHA" value={cur?.payload?.bha ? 'Recorded' : 'Not recorded'} sub={cur?.payload?.bha || 'Enter BHA description in the bit/BHA record'} tone={cur?.payload?.bha ? undefined : 'muted'} />
            <Kpi label="Pumps / liners" value={cur?.payload?.pumps ? 'Recorded' : 'Not recorded'} sub={cur?.payload?.pumps || ''} tone={cur?.payload?.pumps ? undefined : 'muted'} />
        </div>
        <Card title="Bit / BHA / pump records" info="Entered when equipment changes (Configure › Records › Bit / BHA / pumps).">
            {items.length ? <div className="ra-table-wrap"><table className="ra-table"><thead><tr><th>Time</th><th>MD</th><th>Run</th><th>Bit</th><th>Serial</th><th>BHA</th><th>Pumps</th><th>By</th></tr></thead>
                <tbody>{items.map((r, i) => <tr key={i}><td>{fmtTime(r.event_time, true)}</td><td>{fmt(r.md, 0)}</td><td>{r.payload.bit_run ?? '--'}</td><td>{fmt(r.payload.bit_size_in, 3)}" {r.payload.bit_type || ''}</td>
                    <td>{r.payload.serial || '--'}</td><td className="ra-evidence">{r.payload.bha || '--'}</td><td className="ra-evidence">{r.payload.pumps || '--'}</td><td>{r.source === 'demo' ? <Badge tone="info">simulated</Badge> : r.created_by}</td></tr>)}</tbody></table></div>
                : <Empty>{rec.error || 'No equipment records for this well.'}</Empty>}
        </Card>
    </>;
}

// ---------------------------------------------------------------- Drillstring › String Speed
export function StringSpeed() {
    const { data } = useRigAnalytics();
    const rows = useSeriesRows(data);
    const [zoom, setZoom] = useState(null);
    if (!data) return null;
    const trips = data.trips?.items || [];
    const keys = ['bit_depth', 'block', 'hookload'].filter(k => hasValues(rows, k));
    const moving = trips.map(t => t.moving_speed_mpm).filter(isNum);
    const limit = data.config?.targets?.max_trip_speed;
    return <>
        <div className="ra-kpis ra-kpis-4">
            <Kpi label="Trips in period" value={trips.length} />
            <Kpi label="Moving speed (median of trips)" value={moving.length ? fmt([...moving].sort((a, b) => a - b)[Math.floor(moving.length / 2)], 1) : '--'} unit="m/min" sub="Bit speed while moving" />
            <Kpi label="Fastest trip (moving)" value={moving.length ? fmt(Math.max(...moving), 1) : '--'} unit="m/min" />
            <Kpi label="Approved max trip speed" value={isNum(limit) ? fmt(limit, 1) : 'Not set'} unit={isNum(limit) ? 'm/min' : undefined} sub="Configure › Thresholds › Approved targets" tone={isNum(limit) ? undefined : 'muted'} />
        </div>
        <Card title="Bit position, block and hook load" action={<ZoomBar zoom={zoom} setZoom={setZoom} />}>
            {keys.length ? <SyncTrends data={data} rows={rows} params={keys} zoom={zoom} setZoom={setZoom} panelHeight={70} /> : <Empty>No hoisting data.</Empty>}
        </Card>
        <p className="ra-foot">String speed is derived from bit-depth change between samples ({data.sample_s ? `${fmt(data.sample_s, 0)} s` : 'raw'} resolution). Surge/swab pressures are not calculated (need annulus geometry and rheology).</p>
    </>;
}

// ---------------------------------------------------------------- Predictive
export function RiskForecast() {
    const { data } = useRigAnalytics();
    if (!data) return null;
    const dev = (data.trend_deviations || []).filter(d => d.change_pct != null);
    return <>
        <Unavailable title="Risk forecast" need="a validated predictive model with documented accuracy for this rig, and approved alarm thresholds.">
            No forecast, probability or "next 6 hours" prediction is shown: there is no validated model. Below are the measured changes that a person can review.
        </Unavailable>
        <Card title="Measured changes to review (recent 30 min vs earlier, same operation)">
            {dev.length ? <div className="ra-table-wrap"><table className="ra-table"><thead><tr><th>Parameter</th><th>Recent median</th><th>Earlier median</th><th>Change</th></tr></thead>
                <tbody>{dev.map(d => { const m = signalMeta(data, d.key); return <tr key={d.key}><td>{m.label}</td><td>{fmt(d.recent_median, 1)} {m.unit}</td><td>{fmt(d.baseline_median, 1)} {m.unit}</td><td>{d.change_pct > 0 ? '+' : ''}{fmt(d.change_pct, 1)} %</td></tr>; })}</tbody></table></div>
                : <Empty>Not enough samples to compare.</Empty>}
        </Card>
    </>;
}

export function ObservedWindows() {
    const { data } = useRigAnalytics();
    if (!data) return null;
    const bins = (data.rop?.by_depth || []).filter(b => isNum(b.rop) && isNum(b.wob) && isNum(b.rpm));
    const sorted = [...bins].sort((a, b) => b.rop - a.rop);
    const top = sorted.slice(0, Math.max(1, Math.round(sorted.length * 0.1)));
    const med = k => { const v = top.map(b => b[k]).filter(isNum).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
    return <>
        <div className="ra-note ra-banner-note">Descriptive only: parameters observed in the fastest 10% of drilled intervals in this period. This is not a recommendation or an optimised setpoint; formation changes are not accounted for.</div>
        <div className="ra-kpis ra-kpis-4">
            <Kpi label="Intervals analysed" value={bins.length} sub={`${data.config.rop_bin_m} m each`} />
            <Kpi label="Fastest 10%: ROP (median)" value={fmt(med('rop'), 1)} unit="m/hr" />
            <Kpi label="… WOB / RPM (median)" value={top.length ? `${fmt(med('wob'), 1)} t / ${fmt(med('rpm'), 0)}` : '--'} />
            <Kpi label="… SPP / flow (median)" value={top.length ? `${fmt(med('spp'), 0)} psi / ${fmt(med('flow_in'), 0)} gpm` : '--'} />
        </div>
        <Card title="Fastest drilled intervals">
            {top.length ? <div className="ra-table-wrap ra-scroll-400"><table className="ra-table"><thead><tr><th>Depth (m)</th><th>Mode</th><th>ROP</th><th>WOB</th><th>RPM</th><th>Torque</th><th>SPP</th><th>Flow</th><th>Time</th></tr></thead>
                <tbody>{top.map((b, i) => <tr key={i}><td>{fmt(b.depth, 1)}</td><td>{b.mode}</td><td>{fmt(b.rop, 1)}</td><td>{fmt(b.wob, 1)}</td><td>{fmt(b.rpm, 0)}</td><td>{fmt(b.torque, 1)}</td><td>{fmt(b.spp, 0)}</td><td>{fmt(b.flow_in, 0)}</td><td>{fmtTime(b.t, true)}</td></tr>)}</tbody></table></div>
                : <Empty>No drilled intervals with WOB and RPM in this period.</Empty>}
        </Card>
    </>;
}

export function OffsetComparison() {
    return <Unavailable title="Offset well comparison" need="historical data of offset wells stored per well (well start/end dates and depths) and a selection of comparable sections.">
        Offset data is not available in this installation, so no comparison or benchmark is shown.
    </Unavailable>;
}

// ---------------------------------------------------------------- Health
export function AnalyticsAccuracy() {
    const { data } = useRigAnalytics();
    if (!data) return null;
    const bins = (data.rop?.by_depth || []).filter(b => isNum(b.sensor_rop) && isNum(b.rop) && b.rop > 0);
    const diffs = bins.map(b => 100 * (b.sensor_rop - b.rop) / b.rop).sort((a, b) => a - b);
    const p = q => (diffs.length ? diffs[Math.min(diffs.length - 1, Math.floor(q * (diffs.length - 1)))] : null);
    const totals = Object.fromEntries((data.operation_totals || []).map(t => [t.op, t.duration_s]));
    const classified = (data.operation_totals || []).filter(t => !['UNKNOWN', 'NO_DATA'].includes(t.op)).reduce((s, t) => s + t.duration_s, 0);
    const all = (data.operation_totals || []).reduce((s, t) => s + t.duration_s, 0);
    return <>
        <div className="ra-kpis">
            <Kpi label="Classified time" value={all ? fmt(100 * classified / all, 1) : '--'} unit="%" sub={`Unknown ${fmtDur(totals.UNKNOWN || 0)} · no data ${fmtDur(totals.NO_DATA || 0)}`} />
            <Kpi label="ROP check intervals" value={bins.length} sub="Sensor ROP vs depth-derived ROP" />
            <Kpi label="Sensor vs derived ROP (median)" value={diffs.length ? `${p(0.5) > 0 ? '+' : ''}${fmt(p(0.5), 1)}` : '--'} unit="%" info="Median difference between the DAQ ROP tag and ROP computed from validated depth change in the same interval." />
            <Kpi label="… P10 / P90" value={diffs.length ? `${fmt(p(0.1), 0)} / ${fmt(p(0.9), 0)}` : '--'} unit="%" />
            <Kpi label="Depth resets excluded" value={data.rop?.depth_resets?.length || 0} />
            <Kpi label="Rejected depth steps" value={data.rop?.rejected_depth_steps || 0} sub={`Faster than ${data.config.max_rop_mph} m/hr or across gaps`} />
        </div>
        <Card title="Sensor ROP vs depth-derived ROP" info="A consistency check between two independent measurements. Large systematic differences point to ROP tag scaling or depth encoder issues.">
            {bins.length ? <div style={{ height: 280 }}><ResponsiveContainer width="100%" height="100%"><ScatterChart margin={{ top: 8, right: 14, bottom: 4, left: 4 }}>
                <CartesianGrid stroke={GRID} /><XAxis type="number" dataKey="rop" name="Derived ROP" unit=" m/hr" tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} />
                <YAxis type="number" dataKey="sensor_rop" name="Sensor ROP" unit=" m/hr" width={56} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} /><ZAxis range={[16, 16]} />
                <Tooltip contentStyle={TOOLTIP} formatter={(v, n) => [fmt(v, 1), n]} isAnimationActive={false} /><Scatter data={bins} fill="#60a5fa" isAnimationActive={false} />
            </ScatterChart></ResponsiveContainer></div> : <Empty>No drilled intervals with both ROP sources.</Empty>}
        </Card>
    </>;
}

export function ModelPerformance() {
    const { data } = useRigAnalytics();
    if (!data) return null;
    return <>
        <Unavailable title="Model performance" need="a deployed machine-learning model; none is used.">This module uses rule-based calculations only, so there is no model accuracy to report.</Unavailable>
        <Card title="Calculation basis for this result"><dl className="ra-defs">
            <dt>Data source</dt><dd>{data.source?.label}</dd>
            <dt>Resolution</dt><dd>{data.sample_s ? `${fmt(data.sample_s, 0)} s samples` : 'raw'}</dd>
            <dt>Configuration</dt><dd>{data.config_revision ? `revision r${data.config_revision.revision} (from ${fmtTime(data.config_revision.effective_from, true)})` : 'defaults'}</dd>
            <dt>Well programme</dt><dd>{data.programme_revision ? `revision ${data.programme_revision.revision}` : 'none active'}</dd>
            <dt>Compute time</dt><dd>{data.compute_ms} ms</dd>
        </dl></Card>
    </>;
}

// ---------------------------------------------------------------- Reports
function todayRange() { const d = new Date(); d.setHours(0, 0, 0, 0); return { range: 'custom', start: d.getTime(), stop: Date.now() }; }
function shiftRange(shiftStarts = ['06:00', '18:00']) {
    const now = new Date();
    const starts = shiftStarts.map(s => { const [h, m] = s.split(':').map(Number); const d = new Date(now); d.setHours(h, m || 0, 0, 0); if (d > now) d.setDate(d.getDate() - 1); return d.getTime(); });
    return { range: 'custom', start: Math.max(...starts), stop: Date.now() };
}
export const setToday = () => updateSelection(todayRange());
export const setShift = starts => updateSelection(shiftRange(starts));

export function PredefinedReports({ openReport }: { openReport?: any }) {
    const { selection } = useRigAnalytics();
    const { simulated } = useEffective();
    const [busy, setBusy] = useState('');
    const [evrep, setEvrep] = useState(false);
    const go = async (key, rangeFn, tab) => { setBusy(key); if (rangeFn) updateSelection(rangeFn()); try { if (tab) openReport(tab); } finally { setBusy(''); } };
    const tiles = [
        ['Daily drilling report', 'Depth, footage, ROP, time breakdown, events (today)', () => go('d', todayRange, 'Custom Reports')],
        ['Shift report', 'Current shift (rig profile shift times)', () => go('s', () => shiftRange(), 'Custom Reports')],
        ['Wellbore report', 'Planned vs actual, surveys, mud checks', () => openReport('Wellbore')],
        ['Equipment report', 'Pumps, top drive, hoisting usage', () => openReport('Equipment')],
        ['Connection report (CSV)', 'Summary CSV including connections', async () => { setBusy('c'); try { await downloadReportCsv(selection); } finally { setBusy(''); } }],
        ['Trip report', 'Trips table', () => openReport('Trips')],
        ['Raw data (CSV)', 'All signals with operation per sample', async () => { setBusy('r'); try { await downloadCsv(selection); } finally { setBusy(''); } }],
        ['Management evidence report', 'Coverage, connections, drilling and trips vs approved benchmarks, opportunities and before/after', () => setEvrep(true)],
        ['Energy report', 'Engine power & fuel are not inputs of Rig Analytics', null],
    ];
    return <>
        {simulated && <div className="ra-note ra-banner-note">All reports and exports in demo mode are labelled SIMULATED.</div>}
        {evrep && <EvidenceReportModal params={rangeParams(selection)} onClose={() => setEvrep(false)} />}
        <div className="ra-tiles">{tiles.map(([t, d, fn]: any) => <div className="ra-tile" key={t}><h3>{t}</h3><p>{d}</p>
            <button type="button" disabled={!fn || !!busy} onClick={fn || undefined}>{fn ? 'Generate' : 'Not available here'}</button></div>)}</div>
    </>;
}

export function DataExplorer() {
    const { data } = useRigAnalytics();
    const rows = useSeriesRows(data);
    const keys = TREND_CHOICES.filter(k => hasValues(rows, k));
    if (!data) return null;
    return <Card title={`Data explorer — ${rows.length} chart points (min/max per interval; full data via CSV)`}>
        {rows.length ? <div className="ra-table-wrap ra-scroll-400"><table className="ra-table"><thead><tr><th>Time</th>{keys.map(k => <th key={k}>{signalMeta(data, k).label} ({signalMeta(data, k).unit})</th>)}</tr></thead>
            <tbody>{[...rows].reverse().slice(0, 500).map((r, i) => <tr key={i}><td className="ra-nowrap">{fmtMs(r.t)}</td>{keys.map(k => <td key={k}>{r[k] == null ? '' : fmt(r[k], 2)}</td>)}</tr>)}</tbody></table></div>
            : <Empty>No data in this period.</Empty>}
    </Card>;
}

export function TrendAnalysis() {
    const { data } = useRigAnalytics();
    const rows = useSeriesRows(data);
    const defaults = useDefaultParams(rows);
    const [params, setParams] = useState(null);
    const [zoom, setZoom] = useState(null);
    if (!data) return null;
    return <Card title="Trend analysis" action={<><ParamPicker rows={rows} value={params ?? defaults} onChange={setParams} /><ZoomBar zoom={zoom} setZoom={setZoom} /></>}>
        <SyncTrends data={data} rows={rows} params={params ?? defaults} zoom={zoom} setZoom={setZoom} />
    </Card>;
}

export function Correlation() {
    const { data } = useRigAnalytics();
    const rows = useSeriesRows(data);
    const keys = TREND_CHOICES.filter(k => hasValues(rows, k));
    const [x, setX] = useState('wob');
    const [y, setY] = useState('rop');
    const pts = rows.filter(r => isNum(r[x]) && isNum(r[y]));
    const r = useMemo(() => {
        if (pts.length < 3) return null;
        const mx = pts.reduce((s, p) => s + p[x], 0) / pts.length, my = pts.reduce((s, p) => s + p[y], 0) / pts.length;
        let sxy = 0, sxx = 0, syy = 0;
        pts.forEach(p => { sxy += (p[x] - mx) * (p[y] - my); sxx += (p[x] - mx) ** 2; syy += (p[y] - my) ** 2; });
        return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
    }, [pts, x, y]);
    if (!data) return null;
    const sel = (v, set) => <select value={v} onChange={e => set(e.target.value)}>{keys.map(k => <option key={k} value={k}>{signalMeta(data, k).label}</option>)}</select>;
    return <Card title="Parameter correlation" info="Pearson correlation over chart points of the selected period (all operations). Correlation does not imply cause." action={<span className="ra-selectors"><label>X {sel(x, setX)}</label><label>Y {sel(y, setY)}</label><b>r = {r == null ? '--' : fmt(r, 2)}</b></span>}>
        {pts.length ? <div style={{ height: 320 }}><ResponsiveContainer width="100%" height="100%"><ScatterChart margin={{ top: 8, right: 14, bottom: 4, left: 4 }}>
            <CartesianGrid stroke={GRID} /><XAxis type="number" dataKey={x} name={signalMeta(data, x).label} domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} />
            <YAxis type="number" dataKey={y} name={signalMeta(data, y).label} domain={['auto', 'auto']} width={56} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} /><ZAxis range={[10, 10]} />
            <Tooltip contentStyle={TOOLTIP} formatter={(v, n) => [fmt(v, 2), n]} isAnimationActive={false} /><Scatter data={pts} fill="#60a5fa" isAnimationActive={false} />
        </ScatterChart></ResponsiveContainer></div> : <Empty>No overlapping samples.</Empty>}
    </Card>;
}

export function DataStatistics() {
    const { data } = useRigAnalytics();
    if (!data) return null;
    const stats = data.stats || {};
    return <Card title="Data statistics (selected period, analysed samples)" info="Computed from all analysed samples, not the chart downsample. Zero readings are included as valid values.">
        <div className="ra-table-wrap"><table className="ra-table"><thead><tr><th>Signal</th><th>Unit</th><th>Samples</th><th>Min</th><th>P10</th><th>Median</th><th>Mean</th><th>P90</th><th>Max</th></tr></thead>
            <tbody>{Object.entries(stats).map(([k, s]: any) => { const m = signalMeta(data, k); return <tr key={k}><td>{m.label}</td><td>{m.unit}</td><td>{s.n}</td>
                {s.n ? ['min', 'p10', 'p50', 'mean', 'p90', 'max'].map(q => <td key={q}>{fmt(s[q], 2)}</td>) : <td colSpan={6} className="ra-empty-cell">no data</td>}</tr>; })}</tbody></table></div>
    </Card>;
}
