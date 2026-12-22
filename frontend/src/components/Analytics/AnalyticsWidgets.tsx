import type { ReactNode } from 'react';
import React, { memo, useEffect, useId, useState } from 'react';
import { BarChart, Bar, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, Anchor, ArrowDownUp, Clock, Droplets, Gauge, Ruler, RotateCw, Weight, Zap } from 'lucide-react';
import axios from '../../api';
import { Panel } from './AnalyticsLayout';
import { FIELDS } from './analyticsData';
import { analyticsColors as C, analyticsChartTheme as T } from './analyticsTheme';

export const show = (v, digits = 1) => typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString(undefined, { maximumFractionDigits: digits }) : '--';
export const PALETTE = [C.cyan, C.green, C.amber, C.red, C.purple, C.blue];
const EMPTY_SERIES = [];
export const ACTIVITY_COLORS = { DRILLING: C.blue, MAKE_UP: C.green, BREAK_OUT: C.green, TRIP_IN: C.amber, TRIP_OUT: C.amber, RIH: C.amber, POOH: C.amber, CIRCULATE: C.purple, REAMING: C.cyan, WAIT: C.red, IDLE: C.unknown };
const icons = { rop: Activity, wob: Weight, hookLoad: Anchor, rpm: RotateCw, torque: Zap, spp: Gauge, flowIn: Droplets, blockPosition: Ruler, blockSpeed: ArrowDownUp };

export function AnalyticsTabs({ items, value, onChange, label = 'Analytics views' }: { items?: any; value?: any; onChange?: (...args: any[]) => void; label?: string }) {
    const id = useId();
    return <div className="an-tabs" role="tablist" aria-label={label}>{items.map((item, index) => <button key={item} type="button" role="tab" id={`${id}-${index}`} aria-selected={item === value} tabIndex={item === value ? 0 : -1} className={item === value ? 'selected' : ''} onClick={() => onChange(item)} onKeyDown={event => {
        const next = event.key === 'ArrowRight' ? (index + 1) % items.length : event.key === 'ArrowLeft' ? (index - 1 + items.length) % items.length : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : null;
        if (next != null) { event.preventDefault(); onChange(items[next]); document.getElementById(`${id}-${next}`)?.focus(); }
    }}>{item}</button>)}</div>;
}
export function Metrics({ items, values = {}, columns = 4 }: { items?: any; values?: any; columns?: number }) {
    return <div className="an-metrics" style={{ '--columns': columns }}>{items.map((item, index) => {
        const spec = typeof item === 'string' ? { key: item } : item;
        const field = FIELDS[spec.key];
        const value = spec.value !== undefined ? spec.value : values[spec.key];
        const Icon = icons[spec.key] || spec.icon || Gauge;
        return <article className="an-metric" key={spec.label || spec.key} style={{ '--accent': spec.color || PALETTE[index % PALETTE.length] }}><Icon size={30}/><div><span>{spec.label || field?.[1] || spec.key}</span><strong>{typeof value === 'string' ? value : show(value, spec.digits ?? 1)}<small>{spec.unit ?? field?.[2]}</small></strong>{spec.note && <em>{spec.note}</em>}</div></article>;
    })}</div>;
}
export function DataTable({ columns, rows, empty = 'HISTORICAL DATA REQUIRED', caption }: { columns?: any; rows?: any; empty?: string; caption?: any }) {
    return <div className="an-table-scroll"><table className="an-table">{caption && <caption>{caption}</caption>}<thead><tr>{columns.map(c => <th key={c}>{c}</th>)}</tr></thead><tbody>{rows.length ? rows.map((row, index) => <tr key={index}>{row.map((cell, i) => <td key={i}>{cell ?? '--'}</td>)}</tr>) : <tr><td colSpan={columns.length} className="an-empty-cell">{empty}</td></tr>}</tbody></table></div>;
}
export function Note({ children = 'CONFIGURATION REQUIRED' }: { children?: ReactNode }) { return <p className="an-note">{children}</p>; }
export function Bars({ items }: { items?: any }) {
    return <div className="an-bars">{items.map((item, index) => {
        const [label, value, suffix = '%'] = Array.isArray(item) ? item : [item, null];
        return <div key={label}><span>{label}</span><div className="an-bar-track"><i style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%`, background: PALETTE[index % PALETTE.length] }}/></div><b>{show(value)}{value != null && suffix}</b></div>;
    })}</div>;
}
export const Trend = memo(function Trend({ title, data = EMPTY_SERIES, series = EMPTY_SERIES, height = 205, message = 'HISTORICAL DATA REQUIRED', action, xKey = 'timestamp', reverse = false }: { title?: any; data?: any; series?: any; height?: number; message?: string; action?: any; xKey?: string; reverse?: boolean }) {
    const defs = series.map((s, i) => typeof s === 'string' ? { key: s, label: FIELDS[s]?.[1] || s, unit: FIELDS[s]?.[2], color: PALETTE[i % PALETTE.length] } : { color: PALETTE[i % PALETTE.length], ...s });
    const syncId = useId();
    const units = [...new Set(defs.map(d => d.unit || ''))];      // a panel per unit, one shared x axis
    const hasData = data.some(row => defs.some(def => row[def.key] != null && Number.isFinite(row[def.key])));
    return <Panel title={title} action={action} trendRange><div className="an-chart" style={{ height }}>
        <div className="ra-stack">{units.map((unit: any, i) => <div key={unit}><ResponsiveContainer width="100%" height="100%"><LineChart data={data} syncId={syncId} syncMethod="value" margin={{ top: 12, right: 12, left: 0, bottom: 6 }}>
            <CartesianGrid stroke={T.grid}/><XAxis hide={i < units.length - 1} dataKey={xKey} type={['timestamp','depth'].includes(xKey) ? 'number' : 'category'} domain={['timestamp','depth'].includes(xKey) ? ['dataMin', 'dataMax'] : undefined} tickFormatter={xKey === 'timestamp' ? value => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : value => typeof value === 'number' ? show(value,1) : value} minTickGap={32} tick={{ fill: T.axis, fontSize: 10 }} stroke={T.grid}/>
            <YAxis yAxisId={unit} width={48} reversed={reverse} tick={{ fill: T.axis, fontSize: 10 }} stroke={T.grid} domain={hasData ? ['auto', 'auto'] : [0, 100]}/>
            <Tooltip contentStyle={T.tooltip} labelFormatter={xKey === 'timestamp' ? value => new Date(value).toLocaleString() : undefined}/><Legend iconType="plainline" wrapperStyle={{ fontSize: 11 }}/>
            {defs.filter(def => (def.unit || '') === unit).map(def => <Line key={def.key} dataKey={def.key} name={`${def.label}${def.unit ? ` (${def.unit})` : ''}`} yAxisId={def.unit || ''} stroke={def.color} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false}/>)}
        </LineChart></ResponsiveContainer></div>)}</div>{!hasData && <div className="an-chart-empty">{message}</div>}
    </div></Panel>;
}, (previous, next) => previous.data === next.data && previous.title === next.title && previous.height === next.height && previous.message === next.message && previous.xKey === next.xKey && previous.reverse === next.reverse && JSON.stringify(previous.series) === JSON.stringify(next.series) && previous.action?.props?.value === next.action?.props?.value);
export function ColumnChart({ title, data, unit = '' }: { title?: any; data?: any; unit?: string }) {
    return <Panel title={title}><div className="an-chart" style={{ height: 205 }}><ResponsiveContainer width="100%" height="100%"><BarChart data={data} margin={{ top: 15, left: 0, right: 15, bottom: 6 }}><CartesianGrid stroke={T.grid} vertical={false}/><XAxis dataKey="name" tick={{ fill: T.axis, fontSize: 11 }}/><YAxis width={45} tick={{ fill: T.axis, fontSize: 10 }}/><Tooltip contentStyle={T.tooltip}/><Bar dataKey="value" name={unit} isAnimationActive={false}>{data.map((d,i) => <Cell key={d.name} fill={PALETTE[i % PALETTE.length]}/>)}</Bar></BarChart></ResponsiveContainer>{!data.some(d => d.value != null) && <div className="an-chart-empty">SOURCE TAG REQUIRED</div>}</div></Panel>;
}
export function Distribution({ items = [], title = 'Activity Distribution' }: { items?: any; title?: string }) {
    const total = items.reduce((sum, item) => sum + (item.durationSec || 0), 0);
    return <Panel title={title}><div className="an-distribution"><div className="an-donut"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={total ? items : [{ label: 'No data', durationSec: 1 }]} dataKey="durationSec" nameKey="label" innerRadius="66%" outerRadius="90%" stroke="none" isAnimationActive={false}>{(total ? items : [{}]).map((item,i) => <Cell key={i} fill={total ? ACTIVITY_COLORS[item.code] || C.unknown : '#18384d'}/>)}</Pie>{total > 0 && <Tooltip contentStyle={T.tooltip} formatter={(value: any) => `${(value / 3600).toFixed(2)} hr`}/>}</PieChart></ResponsiveContainer><div><small>Total time</small><b>{total ? (total / 3600).toFixed(1) : '--'}</b><small>hr</small></div></div><div className="an-legend">{(items.length ? items : ['Drilling', 'Connections', 'Trips', 'Circulation', 'Reaming', 'ILT', 'NPT'].map(label => ({ label }))).map((item,i) => <div key={item.code || item.label}><i style={{ background: ACTIVITY_COLORS[item.code] || PALETTE[i % PALETTE.length] }}/><span>{item.label}</span><b>{total ? `${(100 * item.durationSec / total).toFixed(0)}%` : '--'}</b></div>)}</div></div></Panel>;
}
export function useReadApi(path) {
    const [state, setState] = useState({ data: null, error: '', loading: true });
    useEffect(() => {
        const controller = new AbortController();
        setState({ data: null, error: '', loading: true });
        const relativePath = path.replace(/^\/api\//, '/');
        const unsupported = /^\/(report\/daily|activity\/log|connections|alarms\/history|history)(\?|$)/.test(relativePath);
        if (unsupported) {
            setState({ data: null, error: 'This analysis requires a commissioned data source or event service.', loading: false });
            return () => controller.abort();
        }
        axios.get(relativePath, { signal: controller.signal, timeout: 15000 }).then(({ data }) => {
            if (!controller.signal.aborted) setState({ data, error: '', loading: false });
        }).catch(() => { if (!controller.signal.aborted) setState({ data: null, error: 'Data unavailable', loading: false }); });
        return () => controller.abort();
    }, [path]);
    return state;
}
