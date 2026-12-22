import React, { useEffect, useMemo, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import './TimeChart.css';

export interface TimeSeries { key: string; label: string; unit?: string; digits?: number; color: string; width?: number }
export type Row = Record<string, unknown>;

interface Props {
    rows: Row[];
    /** the field with the time in milliseconds */
    xKey: string;
    start: number;
    stop: number;
    series: TimeSeries[];
    height: number;
    /** charts with the same key share the cursor */
    syncKey?: string;
    showTime?: boolean;
    /** larger values further down, for depth */
    reversed?: boolean;
    axisWidth?: number;
    timeLabel: (ms: number, span: number) => string;
    /** `step` is the distance between two axis labels: use enough decimals to tell them apart */
    valueLabel: (value: number, step: number) => string;
    /** the time in the tooltip */
    momentLabel?: (ms: number) => string;
    /** drag across the chart to choose a period */
    onZoom?: (range: [number, number]) => void;
}

const AXIS = '#a8b5c5';
const GRID = 'rgba(148, 163, 184, .14)';
const MIN_ZOOM_MS = 5000;

/** The rows as uPlot wants them. A missing or unreadable value becomes a gap: the line never crosses it. */
export function columns(rows: Row[], xKey: string, keys: string[]): (number | null)[][] {
    const out: (number | null)[][] = [[], ...keys.map(() => [])];
    let last = -Infinity;
    for (const row of rows) {
        const t = row[xKey];
        if (typeof t !== 'number' || !Number.isFinite(t) || t < last) continue;
        last = t;
        out[0].push(t);
        keys.forEach((key, i) => { const v = row[key]; out[i + 1].push(typeof v === 'number' && Number.isFinite(v) ? v : null); });
    }
    return out;
}

/** Decimals needed to tell axis labels apart that are `step` apart. */
export const decimals = (step: number) => Math.max(0, Math.min(4, Math.ceil(-Math.log10(step) - 1e-9)));

/** A time chart on a canvas: tens of thousands of samples redraw in a few milliseconds. */
export default function TimeChart(props: Props) {
    const { rows, xKey, start, stop, series, height, syncKey, showTime = true, reversed = false, axisWidth = 48, onZoom } = props;
    const host = useRef<HTMLDivElement>(null);
    const chart = useRef<uPlot | null>(null);
    const now = useRef(props);
    now.current = props;
    const shape = JSON.stringify(series);
    const data = useMemo(() => columns(rows, xKey, series.map(s => s.key)), [rows, xKey, shape]); // eslint-disable-line react-hooks/exhaustive-deps
    const shown = useRef(data);
    shown.current = data;

    useEffect(() => {
        const el = host.current;
        if (!el) return undefined;
        const tip = document.createElement('div');
        tip.className = 'tc-tip';
        tip.hidden = true;
        const options: uPlot.Options = {
            width: Math.max(60, el.clientWidth), height, ms: 1, legend: { show: false }, padding: [6, 10, showTime ? 0 : 6, 0],
            scales: {
                x: { time: true, range: () => [now.current.start, now.current.stop] },
                y: { dir: reversed ? -1 : 1 },
            },
            axes: [
                { show: showTime, size: 20, gap: 3, font: '11px system-ui, sans-serif', stroke: AXIS, space: 70, grid: { show: false }, ticks: { show: false },
                    values: (_, at) => at.map(v => now.current.timeLabel(v, now.current.stop - now.current.start)) },
                { size: axisWidth, gap: 4, font: '11px system-ui, sans-serif', stroke: AXIS, space: 28, grid: { stroke: GRID, width: 1 }, ticks: { show: false },
                    values: (_, at) => at.map(v => now.current.valueLabel(v, at.length > 1 ? Math.abs(at[1] - at[0]) : 1)) },
            ],
            series: [{}, ...series.map(s => ({ label: s.label, stroke: s.color, width: s.width ?? 1.6, spanGaps: false, points: { show: false } }))],
            cursor: {
                y: false, points: { size: 7 },
                drag: { x: Boolean(onZoom), y: false, setScale: false },
                bind: { dblclick: () => null },
                ...(syncKey ? { sync: { key: syncKey, scales: ['x', null] as [string, null] } } : {}),
            },
            hooks: {
                setCursor: [u => {
                    const i = u.cursor.idx, left = u.cursor.left ?? -1;
                    const at = i == null ? null : u.data[0][i];
                    if (i == null || at == null || left < 0) { tip.hidden = true; return; }
                    tip.replaceChildren(line('tc-time', now.current.momentLabel?.(at) ?? new Date(at).toLocaleString()), ...series.map((s, n) => {
                        const v = u.data[n + 1][i];
                        const text = v == null ? '—' : `${v.toLocaleString(undefined, { minimumFractionDigits: s.digits ?? 0, maximumFractionDigits: s.digits ?? 2 })} ${s.unit ?? ''}`;
                        const row = line('tc-row', `${s.label}  ${text}`);
                        row.style.setProperty('--c', s.color);
                        return row;
                    }));
                    tip.hidden = false;
                    const over = u.over.clientWidth;
                    tip.style.left = `${left > over / 2 ? left - tip.offsetWidth - 10 : left + 10}px`;
                }],
                setSelect: [u => {
                    if (u.select.width <= 0) return;
                    const a = u.posToVal(u.select.left, 'x'), b = u.posToVal(u.select.left + u.select.width, 'x');
                    u.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
                    if (b - a > MIN_ZOOM_MS) now.current.onZoom?.([a, b]);
                }],
            },
        };
        const u = new uPlot(options, shown.current as uPlot.AlignedData, el);
        u.over.appendChild(tip);
        chart.current = u;
        const watch = new ResizeObserver(() => { if (el.clientWidth) u.setSize({ width: el.clientWidth, height }); });
        watch.observe(el);
        return () => { watch.disconnect(); u.destroy(); chart.current = null; };
    }, [shape, height, syncKey, showTime, reversed, axisWidth, Boolean(onZoom)]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => { chart.current?.setData(data as uPlot.AlignedData); }, [data, start, stop]);

    const names = series.map(s => s.label).join(' and ');
    return <div ref={host} className={onZoom ? 'tc is-zoomable' : 'tc'} style={{ height }} role="img" aria-label={`${names} over time`} />;
}

function line(name: string, text: string) {
    const el = document.createElement('div');
    el.className = name;
    el.textContent = text;
    return el;
}
