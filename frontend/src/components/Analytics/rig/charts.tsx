import React, { useMemo } from 'react';
import { ReferenceLine } from 'recharts';
import TimeChart, { decimals } from '../../TimeChart';
import { Badge, Empty } from './RigShell';
import { OP_COLORS, STATUS_TONE, TREND_CHOICES, TREND_COLORS, fmt, fmtDur, fmtMs, fmtTime, isNum, signalMeta, tickTime } from './format';

const GRID = 'rgba(148, 163, 184, 0.10)';
const AXIS = '#8a9bb0';
const TOOLTIP = { backgroundColor: '#0f1724', border: '1px solid #2a3a50', borderRadius: 4, fontSize: 11, padding: '4px 8px' };

export function hasValues(rows, key) {
    return rows.some(row => isNum(row[key]));
}

export function domainFor(data, zoom) {
    if (zoom) return zoom;
    return [data.start * 1000, data.stop * 1000];
}

export function ZoomBar({ zoom, setZoom }: { zoom?: any; setZoom?: any }) {
    if (!zoom) return <span className="ra-hint">Drag across a chart to zoom</span>;
    return <span className="ra-hint">Zoomed {fmtMs(zoom[0])} – {fmtMs(zoom[1])} <button type="button" className="ra-link" onClick={() => setZoom(null)}>Reset zoom</button></span>;
}

export function ParamPicker({ rows, value, onChange, max = 8 }: { rows?: any; value?: any; onChange?: (...args: any[]) => void; max?: number }) {
    const available = TREND_CHOICES.filter(key => hasValues(rows, key));
    return <div className="ra-params" role="group" aria-label="Trend parameters">
        {TREND_CHOICES.map(key => {
            const on = value.includes(key);
            const disabled = !available.includes(key) || (!on && value.length >= max);
            return <button key={key} type="button" aria-pressed={on} disabled={disabled && !on}
                title={!available.includes(key) ? 'No data in the selected period' : undefined}
                style={{ '--c': TREND_COLORS[key] }}
                onClick={() => onChange(on ? value.filter(k => k !== key) : [...value, key])}>{key === 'active_vol' ? 'Active vol' : key.replace(/_/g, ' ').replace('pct', '%')}</button>;
        })}
    </div>;
}

const compact = (v: number, step: number) => Math.abs(v) >= 1000 && step >= 1 ? `${(v / 1000).toFixed(Math.max(1, decimals(step / 1000)))}k` : fmt(v, decimals(step));

// One aligned panel per parameter, each with its own axis and unit; shared time axis + hover. Drag across any of them to zoom all.
export function SyncTrends({ data, rows, params, zoom, setZoom, panelHeight = 74 }: { data?: any; rows?: any; params?: any; zoom?: any; setZoom?: any; panelHeight?: number }) {
    const domain = domainFor(data, zoom);
    if (!rows.length) return <Empty>No samples in the selected period.</Empty>;
    if (!params.length) return <Empty>Select at least one parameter.</Empty>;
    return <div className="ra-sync">
        {params.map((key, index) => {
            const meta = signalMeta(data, key);
            const last = index === params.length - 1;
            const present = hasValues(rows, key);
            const latest = rows.findLast(row => isNum(row[key]))?.[key];
            return <div className="ra-sync-row" key={key}>
                <div className="ra-sync-label" style={{ '--c': TREND_COLORS[key] }}>
                    <b>{meta.label}</b><span>{present ? fmt(latest, 1) : 'no data'} <small>{meta.unit}</small></span>
                </div>
                <div className="ra-sync-chart" style={{ height: panelHeight + (last ? 18 : 0) }}>
                    {present ? <TimeChart rows={rows} xKey="t" start={domain[0]} stop={domain[1]} syncKey="rig-trends" showTime={last} height={panelHeight + (last ? 18 : 0)} axisWidth={46}
                        series={[{ key, label: meta.label, unit: meta.unit, color: TREND_COLORS[key], width: 1.4 }]} timeLabel={tickTime} momentLabel={fmtMs} valueLabel={compact} onZoom={setZoom} />
                        : <div className="ra-sync-none">No data for {meta.label} in this period</div>}
                </div>
            </div>;
        })}
    </div>;
}

export function OperationTimeline({ data, zoom }: { data?: any; zoom?: any }) {
    const [a, b] = domainFor(data, zoom).map(v => v / 1000);
    const span = Math.max(1, b - a);
    const segments = (data.segments || []).filter(s => s.end > a && s.start < b);
    const gaps = (data.quality?.gaps || []).filter(g => g.end > a && g.start < b);
    return <div className="ra-timeline">
        <div className="ra-timeline-bar" aria-label="Operation timeline">
            {gaps.map((g, i) => <i key={`g${i}`} className="is-gap" style={{ left: `${(Math.max(g.start, a) - a) / span * 100}%`, width: `${(Math.min(g.end, b) - Math.max(g.start, a)) / span * 100}%` }} title={`No data: ${fmtDur(g.duration_s)}`} />)}
            {segments.map((s, i) => <i key={i} style={{ left: `${(Math.max(s.start, a) - a) / span * 100}%`, width: `${Math.max(0.15, (Math.min(s.end, b) - Math.max(s.start, a)) / span * 100)}%`, background: OP_COLORS[s.op] }}
                title={`${s.label}: ${fmtTime(s.start)} – ${fmtTime(s.end)} (${fmtDur(s.duration_s)})`} />)}
        </div>
        <div className="ra-timeline-axis">{[0, 0.25, 0.5, 0.75, 1].map(f => <span key={f}>{tickTime((a + span * f) * 1000, span * 1000)}</span>)}</div>
    </div>;
}

export function Breakdown({ data }: { data?: any }) {
    const totals = data.operation_totals || [];
    const sum = totals.reduce((acc, item) => acc + item.duration_s, 0);
    if (!sum) return <Empty>No classified time in this period.</Empty>;
    return <div className="ra-breakdown">
        {totals.map(item => <div key={item.op}>
            <i style={{ background: OP_COLORS[item.op] || '#555', border: item.op === 'NO_DATA' ? '1px dashed #667' : undefined }} />
            <span>{item.label}</span>
            <b>{fmtDur(item.duration_s)}</b>
            <em>{fmt(100 * item.duration_s / sum, 0)}%</em>
        </div>)}
    </div>;
}

export function EventsTable({ events = [], limit = 12, types }: { events?: any; limit?: number; types?: any }) {
    const list = (types ? events.filter(e => types.includes(e.type)) : events).slice(0, limit);
    if (!list.length) return <Empty>No notable events detected in this period.</Empty>;
    return <div className="ra-table-wrap"><table className="ra-table">
        <thead><tr><th>Time</th><th>Event</th><th>Duration</th><th>Evidence</th><th>Status</th></tr></thead>
        <tbody>{list.map((e, i) => <tr key={i}>
            <td className="ra-nowrap">{fmtTime(e.t, true)}</td><td className="ra-nowrap">{e.type}</td><td className="ra-nowrap">{e.duration_s ? fmtDur(e.duration_s) : '--'}</td>
            <td className="ra-evidence">{e.evidence}</td><td><Badge tone={STATUS_TONE[e.status] || 'muted'}>{e.status}</Badge></td>
        </tr>)}</tbody>
    </table></div>;
}

export function TargetLine({ y, label }: { y?: any; label?: any }) {
    return isNum(y) ? <ReferenceLine y={y} stroke="#e0a53a" strokeDasharray="4 3" label={{ value: label, fill: '#e0a53a', fontSize: 10, position: 'insideTopRight' }} /> : null;
}

export const chartStyle = { GRID, AXIS, TOOLTIP };

export function useDefaultParams(rows) {
    return useMemo(() => ['rop', 'wob', 'rpm', 'torque', 'spp'].filter(key => hasValues(rows, key)).concat(
        ['hookload', 'flow_in', 'spm'].filter(key => hasValues(rows, key))).slice(0, 5), [rows.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
}
