import React from 'react';
import TimeChart, { decimals, type Row } from './TimeChart';
import './StackedTrends.css';

export const finite = (value: unknown): number | null => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
export const show = (value: unknown, digits = 0): string => {
    const parsed = finite(value);
    return parsed === null ? '--' : parsed.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
};

export interface Channel { key: string; label: string; unit: string; digits?: number }

const MINUTE = 60000;
const clock = (value: number, span: number) => new Date(value).toLocaleString([], span > 20 * 3600000
    ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }
    : span > 20 * MINUTE ? { hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** One panel per channel, each on its own scale in its own unit, over one shared time axis. Two units never share a scale. */
export default function StackedTrends({ rows, start, stop, channels, syncId, height = 92 }: { rows: Row[]; start: number; stop: number; channels: Channel[]; syncId: string; height?: number }) {
    return channels.map((t, i) => {
        const values = rows.map(row => finite(row[t.key])).filter(v => v !== null);
        const last = i === channels.length - 1;
        const low = values.reduce((a, b) => Math.min(a, b), Infinity), high = values.reduce((a, b) => Math.max(a, b), -Infinity);
        return <div className="st-row" key={t.key}>
            <div className="st-head"><b>{t.label}</b>{values.length
                ? <span>latest <strong>{show(values[values.length - 1], t.digits)}</strong> {t.unit} · low {show(low, t.digits)} · high {show(high, t.digits)}</span>
                : <span>not recorded in this period</span>}</div>
            {!!values.length && <TimeChart rows={rows} xKey="timestamp" start={start} stop={stop} syncKey={syncId} showTime={last} height={height + (last ? 20 : 0)}
                series={[{ key: t.key, label: t.label, unit: t.unit, digits: t.digits, color: '#38bdf8', width: 2 }]}
                timeLabel={clock} valueLabel={(v, step) => show(v, decimals(step))} />}
        </div>;
    });
}
