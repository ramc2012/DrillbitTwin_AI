import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, ArrowUpRight, Fuel, Settings, Zap } from 'lucide-react';
import { getPowerPlantProfile, getPowerPlantSeries, getPowerPlantTimeline } from '../api';
import { usePowerPlant } from '../hooks/usePowerPlant';
import { makeEnergyPreview } from './energyPreview';
import './EnergyDashboard.css';

const slots = ['gs1', 'gs2', 'gs3', 'gs4'];
const colors = ['#5794F2', '#73BF69', '#F2CC0C', '#B877D9'];
const number = (v) => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const fmt = (v, digits = 1) => v == null ? 'Unavailable' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: digits });
const energyFmt = (v) => v == null ? 'Unavailable' : v >= 1000 ? `${fmt(v / 1000, 2)} MWh` : `${fmt(v)} kWh`;
const stampFmt = (v) => v && Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleString() : 'Unavailable';
const stored = (key, fallback) => { const n = Number(localStorage.getItem(key)); return n > 0 && Number.isFinite(n) ? n : fallback; };
const shareLabel = ({ cx, cy, midAngle, outerRadius, percent }: { cx?: any; cy?: any; midAngle?: any; outerRadius?: any; percent?: any }) => {
    if (percent < 0.05) return null;
    const angle = -midAngle * Math.PI / 180;
    return <text x={cx + outerRadius * 0.61 * Math.cos(angle)} y={cy + outerRadius * 0.61 * Math.sin(angle)} textAnchor="middle" dominantBaseline="central" fill="#fff" fontSize={Math.min(18, Math.max(12, outerRadius * 0.2))} fontWeight="700">{fmt(percent * 100, 0)}%</text>;
};

function Panel({ title, children, className = '', aside }: { title?: any; children?: ReactNode; className?: string; aside?: any }) {
    return <section className={`energy-panel ${className}`}>{title && <header><h2>{title}</h2>{aside && <div>{aside}</div>}</header>}{children}</section>;
}

function EnergyRange({ hours, onChange, label }: { hours?: any; onChange?: (...args: any[]) => void; label?: any }) {
    return <select aria-label={label} value={hours} onChange={e => onChange(Number(e.target.value))}>
        {[1, 6, 24].map(h => <option key={h} value={h}>Last {h}h</option>)}
    </select>;
}

function ConsumptionTrend({ hours, setHours, loading, demoMode, trend, hasCombinedTrend }: { hours?: any; setHours?: any; loading?: any; demoMode?: any; trend?: any; hasCombinedTrend?: any }) {
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [selection, setSelection] = useState({});
    const fields = [
        { key: 'total', label: 'Active Power (Gen)', color: '#F2CC0C', preferred: true },
        ...slots.map((key, i) => ({ key, label: `Power Pack ${i + 1} output`, color: colors[i], preferred: !hasCombinedTrend })),
        ...(demoMode ? [{ key: 'auxiliary', label: 'Auxiliary Power (synthetic)', color: '#73BF69', preferred: true }] : []),
    ].map(field => ({ ...field, available: trend.some(row => Number.isFinite(row[field.key])),
        selected: selection[field.key] ?? field.preferred }));
    const plotted = fields.filter(f => f.selected && f.available);
    return <Panel title="Power Consumption Trend" className="energy-trend" aside={<div className="energy-trend-controls">
        <EnergyRange hours={hours} onChange={setHours} label="Power consumption trend time range"/>
        <button type="button" aria-label="Choose trend parameters" aria-expanded={settingsOpen}
            aria-controls="energy-trend-parameters" title="Choose trend parameters" onClick={() => setSettingsOpen(open => !open)}>
            <Settings size={16} aria-hidden="true"/>
        </button>
    </div>}>
        {settingsOpen && <fieldset className="energy-trend-parameters" id="energy-trend-parameters">
            <legend>Trend parameters</legend>
            {fields.map(f => <label key={f.key}><input type="checkbox" checked={f.selected}
                onChange={e => setSelection(old => ({ ...old, [f.key]: e.target.checked }))}/>
                <span>{f.label}{!f.available && ' (no data)'}</span></label>)}
        </fieldset>}
        {!plotted.length ? <div className="energy-empty">{loading ? 'Loading selected period...'
            : fields.some(f => f.available) ? 'No selected parameters have data. Use the settings gear to choose a series.'
            : 'No recorded generator power for this period'}</div> : <>
            <div className="energy-chart"><ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trend}>
                    <CartesianGrid stroke="#354156"/>
                    <XAxis dataKey="label" stroke="#D8D9DA" tick={{ fontSize: 12 }} minTickGap={28}/>
                    <YAxis stroke="#D8D9DA" tick={{ fontSize: 12 }} width={62} tickFormatter={v => v >= 1000 ? `${fmt(v / 1000)} MW` : `${fmt(v, 0)} kW`}/>
                    <Tooltip labelFormatter={(_, p) => p?.[0]?.payload?.time ? new Date(p[0].payload.time).toLocaleString() : ''}
                        formatter={v => `${fmt(v)} kW`}/>
                    {plotted.map(f => <Area key={f.key} dataKey={f.key} name={f.label} stroke={f.color}
                        fill={f.color} strokeWidth={f.key === 'total' ? 3 : 2} fillOpacity={f.key === 'total' ? 0.2 : 0.1}
                        dot={false} connectNulls={false} isAnimationActive={false}/>)}
                </AreaChart>
            </ResponsiveContainer></div>
            <div className="energy-legend">{plotted.map(f => <span key={f.key} style={{ color: f.color }}>{f.label}</span>)}</div>
            <small>{demoMode ? 'Illustrative preview only.' : 'Auxiliary demand is unavailable; breaks mark missing readings.'}</small>
        </>}
    </Panel>;
}

function Generator({ info, rating, index }: { info?: any; rating?: any; index?: any }) {
    const power = info?.connected ? number(info.data?.active_power_in_use) : null;
    const load = power != null && rating > 0 ? Math.max(0, Math.min(100, power / rating * 100)) : null;
    return <Link className="energy-generator" to={`/enertwin/powerpack${index + 1}`} aria-label={`Open Power Pack ${index + 1}`}
        data-status={info?.configured ? info?.state || 'unknown' : 'unknown'} style={{ '--accent': colors[index] }}>
        <h3>Power Pack {index + 1}</h3>
        <div className="energy-generator-reading"><svg width="42" height="38" viewBox="0 0 40 36" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="8" width="31" height="21" rx="3"/><path d="M8 8V3h20v5M8 29v4m20-4v4M34 13h4v10h-4M10 19h17M16 13v12m6-12v12"/></svg><div><small>{info?.configured ? info.state_label || 'Unknown' : 'Not configured'}</small><strong>{power == null ? 'Unavailable' : `${fmt(power)} kW`}</strong></div></div>
        <div className="energy-track"><div style={{ width: `${load ?? 0}%` }}/></div><div className="energy-load"><span>Load</span><span>{load == null ? 'Rating required' : `${fmt(load, 0)}%`}</span></div>
    </Link>;
}

function makeTrend(series, activeSlots) {
    const rows = new Map();
    for (const slot of activeSlots) {
        let last = null;
        for (const sample of series[slot] || []) {
            const time = Date.parse(sample.time);
            if (!Number.isFinite(time)) continue;
            const gapMs = Math.max(120000, (number(sample._interval_ms) ?? 0) * 2);
            if (last != null && time - last > gapMs) rows.set(last + (time - last) / 2, { time: last + (time - last) / 2 });
            const row = rows.get(time) || { time };
            row[slot] = number(sample.active_power_in_use);
            rows.set(time, row);
            last = time;
        }
    }
    return [...rows.values()].sort((a, b) => a.time - b.time).map((row) => ({ ...row, label: new Date(row.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), total: activeSlots.length && activeSlots.every((slot) => row[slot] != null) ? activeSlots.reduce((sum, slot) => sum + row[slot], 0) : null }));
}

export default function EnergyDashboard({ demoMode = false, embedded = false, dashboardControls = null }: { demoMode?: boolean; embedded?: boolean; dashboardControls?: any }) {
    const { reachable, generators: liveGenerators, settings: liveSettings } = usePowerPlant();
    const settingKey = embedded ? 'drillbit.enertwin.energy.' : 'drillbit.energy.';
    const [hours, setHours] = useState(() => stored(settingKey + 'hours', 1));
    const [refresh, setRefresh] = useState(() => Number(localStorage.getItem(settingKey + 'refresh')) || 0);
    const [density, setDensity] = useState(() => stored(settingKey + 'density', 0.84));
    const [price, setPrice] = useState(() => stored(settingKey + 'price', 40));
    const [revision, setRevision] = useState(0);
    const [history, setHistory] = useState<any>({ profile: {}, series: {}, timeline: {}, loading: true });
    const preview = useMemo(() => demoMode ? makeEnergyPreview(hours) : null, [demoMode, hours]);
    const generators = preview?.generators || liveGenerators;
    const settings = preview?.settings || liveSettings;
    const displayedHistory: any = preview?.history || (history.hours === hours ? history : { profile: {}, series: {}, timeline: {}, loading: true });

    useEffect(() => {
        for (const [key, value] of Object.entries({ hours, refresh, density, price })) localStorage.setItem(settingKey + key, String(value));
    }, [hours, refresh, density, price, settingKey]);
    useEffect(() => {
        if (demoMode) return;
        if (![1, 6, 24].includes(hours)) { setHours(1); return; }
        let active = true;
        const load = async () => {
            const data = await Promise.all(slots.map(async (slot): Promise<[any, any[]]> => [slot, await Promise.all([getPowerPlantProfile(slot, hours), getPowerPlantSeries(slot, `-${hours}h`), getPowerPlantTimeline(slot, hours)])]));
            if (!active) return;
            const next: any = { profile: {}, series: {}, timeline: {}, loading: false, hours };
            for (const [slot, [profile, series, timeline]] of data) { next.profile[slot] = profile; next.series[slot] = series; next.timeline[slot] = timeline; }
            setHistory(next);
        };
        setHistory((old) => ({ ...old, loading: true }));
        load();
        const timer = refresh > 0 ? setInterval(load, refresh * 1000) : null;
        return () => { active = false; if (timer) clearInterval(timer); };
    }, [hours, refresh, revision, demoMode]);

    const configured = slots.filter((slot) => generators?.[slot]?.configured);
    const reporting = configured.filter((slot) => generators[slot]?.connected);
    const ratings = Object.fromEntries(slots.map((slot) => [slot, number(settings?.slots?.[slot]?.rated_power_kw)]));
    const running = reporting.filter((slot) => String(generators[slot]?.state || '').startsWith('running_'));
    const capacity = running.length && running.every((slot) => ratings[slot] > 0) ? running.reduce((sum, slot) => sum + ratings[slot], 0) : null;
    const onlinePower = running.length && running.every((slot) => number(generators[slot].data?.active_power_in_use) != null) ? running.reduce((sum, slot) => sum + Number(generators[slot].data.active_power_in_use), 0) : null;
    const utilization = capacity && onlinePower != null ? onlinePower / capacity * 100 : null;
    const windows = configured.map((slot) => displayedHistory.profile[slot]?.window);
    const knownSeconds = (w) => Math.max(0, (number(w?.observed_s) ?? 0) - (number(w?.durations_s?.unknown) ?? 0));
    const hasEnergy = windows.some((w) => knownSeconds(w) > 0);
    const energy = hasEnergy ? windows.reduce((sum, w) => sum + (number(w?.energy_kwh) ?? 0), 0) : null;
    const shares = hasEnergy && windows.every((w) => knownSeconds(w) > 0) ? configured.map((slot) => ({ name: `PP${slots.indexOf(slot) + 1}`, value: number(displayedHistory.profile[slot].window.energy_kwh) ?? 0, color: ['#5794F2', '#73BF69', '#9aa2ad', '#F2CC0C'][slots.indexOf(slot)] })) : null;
    const completeCoverage = windows.length > 0 && windows.every((w) => knownSeconds(w) >= hours * 3600 * 0.98);
    const average = completeCoverage && energy != null ? energy / hours : null;
    const trend = makeTrend(displayedHistory.series, configured);
    const hasCombinedTrend = trend.some((row) => row.total != null);
    const trendPlot = trend.map((row) => ({ ...row, auxiliary: demoMode && row.total != null ? row.total * 0.38 : null }));
    const peak = trend.reduce((max, row) => row.total != null ? Math.max(max, row.total) : max, 0) || null;
    const factor = average != null && peak > 0 ? average / peak * 100 : null;
    const samples = reporting.map((slot) => generators[slot].sampled_at).filter(Boolean).sort();
    const lastSample = samples.length ? samples[samples.length - 1] : null;

    const fuel = preview?.fuelLiters ?? null;
    const equipmentNames = ['Drawworks', 'Top Drive', 'Mud Pump', 'DPCR Aux', 'MPCR Aux'];
    return <main className={`energy-page ${embedded ? 'energy-embedded' : ''}`}>
        <div className="energy-header"><div className="energy-heading"><Zap size={22} aria-hidden="true"/><h1>Energy Dashboard</h1>{demoMode && <span className="energy-preview-pill">PREVIEW · SAMPLE VALUES</span>}</div><div className="energy-controls">
            <label>Diesel density (kg/L)<input type="number" min="0.1" max="2" step="0.01" value={density} onChange={(e) => setDensity(Number(e.target.value))}/></label>
            <label>Diesel price (₹/L)<input type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(Number(e.target.value))}/></label>
            <label>Time range<EnergyRange hours={hours} onChange={setHours} label="Dashboard time range"/></label>
            <label>Refresh<select value={refresh} onChange={(e) => setRefresh(Number(e.target.value))}><option value={0}>Off</option><option value={15}>15s</option><option value={60}>1m</option></select></label>
            <button type="button" onClick={() => setRevision((v) => v + 1)}><Activity size={16}/> Refresh now</button>
        </div>{dashboardControls}</div>
        {demoMode && <div className="energy-preview-banner" role="status">SYNTHETIC PREVIEW ONLY · Not PLC or historical data</div>}
        <div className="energy-quality" role="status"><span className={reporting.length ? 'good' : 'bad'} />{demoMode ? 'Synthetic preview' : reachable === false ? 'Server unavailable' : reporting.length ? `${reporting.length} of ${configured.length} packs reporting` : 'Disconnected / no fresh data'}<span>{demoMode ? 'Generated for preview' : `Last received: ${stampFmt(lastSample)}`}</span><span>{displayedHistory.loading ? 'Updating selected period...' : `Selected period: ${hours}h`}</span></div>
        <div className="energy-grid">
            <div className="energy-stats"><div className={`energy-stat blue ${energy == null ? 'is-missing' : ''}`}><Zap size={20}/><span>Total Energy Consumed</span><strong>{energyFmt(energy)}</strong><small>Selected {hours}h · {demoMode ? 'synthetic' : 'server-counted'}</small></div><div className={`energy-stat orange ${fuel == null ? 'is-missing' : ''}`}><Fuel size={20}/><span>Total Diesel Consumed</span><strong>{fuel == null ? 'Unavailable' : fuel >= 1000 ? `${fmt(fuel / 1000, 2)} kL` : `${fmt(fuel)} L`}</strong><small>{demoMode ? 'Estimated · synthetic preview' : 'Verified volume channel unavailable'}</small></div><div className={`energy-stat white ${fuel == null ? 'is-missing' : ''}`}><Fuel size={20}/><span>Total Fuel Cost</span><strong>{fuel == null ? 'Unavailable' : `₹${fmt(fuel * price, 0)}`}</strong><small>{demoMode ? 'Estimated · synthetic preview' : `₹${fmt(price, 2)}/L · verified volume required`}</small></div></div>
            <Panel className="energy-packs"><div className="energy-pack-grid">{slots.map((slot: any, i) => <Generator key={slot} index={i} info={generators?.[slot]} rating={ratings[slot]}/>)}</div></Panel>
            <ConsumptionTrend hours={hours} setHours={setHours} loading={displayedHistory.loading}
                demoMode={demoMode} trend={trendPlot} hasCombinedTrend={hasCombinedTrend}/>
            <Panel title="Equipment Energy Consumption (kWh)" className="energy-equipment"><div className="energy-equipment-grid">{equipmentNames.map((name, i) => <div key={name} className={demoMode && energy != null ? '' : 'is-missing'}><span>{name}</span><strong>{demoMode && energy != null ? `${fmt(energy * [0.19, 0.16, 0.27, 0.07, 0.06][i])} kWh` : 'Unavailable'}</strong><small>{demoMode ? 'Synthetic preview' : 'Historical meter not verified'}</small></div>)}</div><div className="energy-mini-grid"><div><span>Peak Recorded Power</span><strong>{peak == null ? 'Unavailable' : `${fmt(peak)} kW`}</strong></div><div><span>Average Power</span><strong>{average == null ? 'Unavailable' : `${fmt(average)} kW`}</strong></div><div><span>Load Factor</span><strong>{factor == null ? 'Unavailable' : `${fmt(factor)}%`}</strong></div></div></Panel>
            <Panel title="Generated Energy by Power Pack" className="energy-bottom energy-shares-panel">{shares ? <div className="energy-pie-row"><div className="energy-pie"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={shares} dataKey="value" innerRadius={embedded ? 0 : 40} outerRadius={embedded ? '94%' : 70} stroke="#202B40" isAnimationActive={false} labelLine={false} label={embedded && energy > 0 ? shareLabel : false}>{shares.map((s) => <Cell key={s.name} fill={s.color}/>)}</Pie><Tooltip formatter={(v) => `${fmt(v)} kWh`}/></PieChart></ResponsiveContainer></div><div className="energy-share-legend">{shares.map((s) => <div key={s.name}><i style={{ background: s.color }}/>{s.name}<strong>{energy > 0 ? `${fmt(s.value / energy * 100)}%` : '0%'}</strong></div>)}</div></div> : <div className="energy-empty">Data unavailable: per-pack period energy is not recorded</div>}</Panel>
            <Panel title="Power Pack Status" className="energy-bottom energy-status-panel">{demoMode ? <><div className="energy-timeline energy-timeline-aggregate"><div><span>Rig operation</span><div className="energy-time-track"><div className="energy-band energy-rig-demo" title="Synthetic drilling preview" style={{ left: 0, width: '100%' }}>DRILLING</div></div></div><div><span>Power Packs</span><div className="energy-time-track">{displayedHistory.aggregateBands?.map((band, j) => <div key={j} className={`energy-band ${band.state}`} title={`Synthetic ${band.label}: ${band.offset_pct}% to ${band.offset_pct + band.width_pct}% of selected period`} style={{ left: `${band.offset_pct}%`, width: `${band.width_pct}%` }}>{band.label}</div>)}</div></div><div className="energy-time-axis"><span/><div>{[0, 25, 50, 75, 100].map((pct) => <time key={pct}>{new Date(Date.parse(displayedHistory.from) + pct / 100 * hours * 3600000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>)}</div></div></div><div className="energy-status-legend"><span><i className="rig"/> DRILLING</span><span><i className="on"/> ON</span><span><i className="off"/> OFF</span></div></> : <><div className="energy-timeline">{slots.map((slot, i) => <div key={slot}><span>PP{i + 1}</span><div className="energy-time-track">{displayedHistory.timeline[slot]?.bands?.map((band, j) => <div key={j} className={`energy-band ${band.state}`} title={`${band.label}: ${stampFmt(band.from)} to ${stampFmt(band.to)}`} style={{ left: `${band.offset_pct}%`, width: `${band.width_pct}%` }}>{band.state === 'stopped' ? 'OFF' : band.state?.startsWith('running_') ? 'ON' : ''}</div>)}</div></div>)}</div><small>Unfilled sections are data gaps. Rig activity history is unavailable.</small></>}</Panel>
            <Panel title="Online Capacity Utilization (%)" className="energy-bottom energy-util-panel"><div className="energy-util"><svg viewBox="0 0 200 115" className="energy-gauge" role="img" aria-label={utilization == null ? 'Online capacity unavailable' : `Online capacity utilization ${fmt(utilization, 0)} percent`}><path d="M20 100 A80 80 0 0 1 180 100" pathLength="100" stroke="#354156" strokeWidth="18" fill="none"/>{demoMode ? <g><title>Illustrative preview colors, not approved limits</title><path d="M20 100 A80 80 0 0 1 180 100" pathLength="100" stroke="#73BF69" strokeWidth="18" fill="none" strokeDasharray="30 70"/><path d="M20 100 A80 80 0 0 1 180 100" pathLength="100" stroke="#F2CC0C" strokeWidth="18" fill="none" strokeDasharray="35 65" strokeDashoffset="-30"/><path d="M20 100 A80 80 0 0 1 180 100" pathLength="100" stroke="#F2495C" strokeWidth="18" fill="none" strokeDasharray="35 65" strokeDashoffset="-65"/><text x="30" y="31">30</text><text x="149" y="31">65</text></g> : <path d="M20 100 A80 80 0 0 1 180 100" pathLength="100" stroke="#5794F2" strokeWidth="18" fill="none" strokeDasharray={`${Math.max(0, Math.min(100, utilization ?? 0))} 100`}/>}</svg><strong>{utilization == null ? 'Unavailable' : `${fmt(utilization, 0)}%`}</strong><span title="Online active power divided by configured online rated power">{onlinePower == null || capacity == null ? 'Configured online ratings required' : `${fmt(onlinePower)} kW / ${fmt(capacity)} kW online`}</span></div><small>{demoMode ? 'Illustrative color bands only; not operating limits.' : 'No operational limits inferred from artwork.'}</small></Panel>
        </div><footer className="energy-note">Diesel density is a saved input only. No conversion or fuel-cost estimate is applied until the fuel source is verified.</footer>
    </main>;
}
