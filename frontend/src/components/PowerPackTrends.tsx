import React, { useEffect, useMemo, useState } from 'react';
import { getPowerPlantSeries } from '../api';
import { serverNow } from '../clock';
import { withHistoryGaps } from '../telemetry';
import StackedTrends, { finite } from './StackedTrends';
import './PowerPackTrends.css';

const TRENDS = [
    { key: 'speed', label: 'Engine speed', unit: 'rpm', digits: 0 },
    { key: 'load_percent', label: 'Engine load', unit: '%', digits: 1 },
    { key: 'active_power_in_use', label: 'Active power', unit: 'kW', digits: 0 },
    { key: 'coolant_temp', label: 'Coolant temperature', unit: '°C', digits: 1 },
    { key: 'oil_pressure_kpa', label: 'Oil pressure', unit: 'kPa', digits: 0 },
    { key: 'oil_temp', label: 'Oil temperature', unit: '°C', digits: 1 },
    { key: 'generator_current', label: 'Current', unit: 'A', digits: 0 },
    { key: 'voltage', label: 'Voltage', unit: 'V', digits: 0 },
    { key: 'frequency', label: 'Frequency', unit: 'Hz', digits: 2 },
    { key: 'battery_voltage', label: 'Battery voltage', unit: 'V', digits: 1 },
];
const DEFAULT_TRENDS = ['speed', 'load_percent', 'coolant_temp', 'oil_pressure_kpa'];
const MINUTE = 60000;
const RANGES = [['5m', 5], ['15m', 15], ['30m', 30], ['1h', 60], ['2h', 120], ['6h', 360], ['12h', 720], ['24h', 1440]];

/** Recorded trends of one power pack, from that pack's own controller only. */
export default function PowerPackTrends({ id, title = 'Engine trends', defaults = DEFAULT_TRENDS }: { id?: any; title?: string; defaults?: any }) {
    const [minutes, setMinutes] = useState(15);
    const [custom, setCustom] = useState(null);
    const [form, setForm] = useState(null);
    const [error, setError] = useState('');
    const [picked, setPicked] = useState(defaults);
    const [state, setState] = useState<{ rows: any[] | null; start?: number; stop?: number }>({ rows: null });

    useEffect(() => {
        let active = true, timer = null;
        setState({ rows: null });
        const load = async () => {
            const stop = custom ? custom.stop : serverNow();
            const start: any = custom ? custom.start : stop - minutes * MINUTE;
            const rows = await getPowerPlantSeries(`gs${id}`, `-${minutes}m`,
                custom ? { start: new Date(start).toISOString(), stop: new Date(stop).toISOString() } : null);
            if (!active) return;
            setState({ start, stop, rows: withHistoryGaps(rows.map(row => ({ ...row, timestamp: Date.parse(row.time) }))) });
            // the next read starts after this one has finished: a slow read is never overtaken by the next
            if (!custom) timer = setTimeout(load, minutes <= 30 ? 3000 : 15000);
        };
        load();
        return () => { active = false; clearTimeout(timer); };
    }, [id, minutes, custom]);

    const { rows, start, stop }: any = state;
    const reported = useMemo(() => new Set(TRENDS.filter(t => rows?.some(row => finite(row[t.key]) !== null)).map(t => t.key)), [rows]);
    const shown = TRENDS.filter(t => picked.includes(t.key));
    const local = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);
    const apply = (event) => {
        event.preventDefault();
        const from = Date.parse(form.start), to = Date.parse(form.stop);
        if (!(to > from)) return setError('The end must be after the start.');
        if (to - from > 31 * 86400000) return setError('At most 31 days.');
        setError(''); setCustom({ start: from, stop: to }); setForm(null);
    };
    return <section className="eng-trends">
        <header><h2>{title}</h2>
            <div className="eng-ranges" role="group" aria-label="Time range">
                {RANGES.map(([label, value]: any) => <button key={value} type="button" aria-pressed={!custom && minutes === value}
                    onClick={() => { setCustom(null); setForm(null); setMinutes(value); }}>{label}</button>)}
                <button type="button" aria-pressed={!!custom} aria-expanded={!!form}
                    onClick={() => setForm(form ? null : { start: local(custom?.start ?? Date.now() - 60 * MINUTE), stop: local(custom?.stop ?? Date.now()) })}>Custom</button>
            </div></header>
        {form && <form className="eng-custom" onSubmit={apply}>
            <label>From<input type="datetime-local" required value={form.start} onChange={e => setForm({ ...form, start: e.target.value })} /></label>
            <label>To<input type="datetime-local" required value={form.stop} onChange={e => setForm({ ...form, stop: e.target.value })} /></label>
            <button type="submit">Apply</button>{error && <span role="alert">{error}</span>}
        </form>}
        <div className="eng-picks" role="group" aria-label="Channels shown">
            {TRENDS.map(t => <button key={t.key} type="button" aria-pressed={picked.includes(t.key)} disabled={!!rows && !reported.has(t.key)}
                title={rows && !reported.has(t.key) ? 'Not recorded in this period' : undefined}
                onClick={() => setPicked(old => (old.includes(t.key) ? old.filter(k => k !== t.key) : [...old, t.key]))}>{t.label}</button>)}
        </div>
        {!rows ? <p className="eng-empty">Loading…</p> : !shown.length ? <p className="eng-empty">Choose a channel above.</p>
            : !rows.length ? <p className="eng-empty">Nothing was recorded for this power pack in this period.</p>
            : <StackedTrends rows={rows} start={start} stop={stop} channels={shown} syncId={`engine-${id}`} />}
    </section>;
}

