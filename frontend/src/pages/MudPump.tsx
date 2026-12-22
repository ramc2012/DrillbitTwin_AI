import type { ReactNode } from 'react';
import React, { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Cog, Droplet, Gauge, Settings2, Timer, Wrench } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { getMudPumpHistory, getMudPumpLive, getRigHistoryOrNull, saveMudPumpConfiguration } from '../api';
import { getStoredRole } from '../auth';
import { useRealtimeData } from '../hooks/useRealtimeData';
import StackedTrends from '../components/StackedTrends';
import { serverNow } from '../clock';
import { numeric, resetAwareDelta, withHistoryGaps } from '../telemetry';

// Last values per pump kept while the app is open, so switching pages shows them at once (refreshed by polling).
const MP_CACHE = { live: {}, hist: {} };
import './MudPump.css';

const n = value => numeric(value);
const value = (input, digits = 1) => n(input) == null ? '--' : n(input).toLocaleString(undefined, { maximumFractionDigits: digits });
const timestamp = input => input ? new Date(input).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '--';
const tones = { normal: 'text-emerald-400', warning: 'text-yellow-300', alarm: 'text-rose-400', none: 'text-slate-100' };

function Panel({ title, icon: Icon = Gauge, children, className = '' }: { title?: any; icon?: any; children?: ReactNode; className?: string }) {
    return <section className={`overflow-hidden rounded border border-cyan-400/35 bg-[#061b2a] shadow-[inset_0_1px_0_rgba(34,211,238,.08)] ${className}`}>
        <header className="flex items-center gap-2 border-b border-cyan-400/25 px-3 py-2 text-xs font-black uppercase tracking-wide text-cyan-300"><Icon size={16} />{title}</header>
        <div className="p-3">{children}</div>
    </section>;
}

function Dot({ tone = 'none' }: { tone?: string }) { return <i className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${tone === 'normal' ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : tone === 'warning' ? 'bg-yellow-300' : tone === 'alarm' ? 'bg-rose-400' : 'bg-slate-600'}`} />; }

function statusTone(input) {
    const text = String(input || '').toLowerCase();
    if (!text) return 'none';
    if (/(fault|alarm|trip|critical|bad)/.test(text)) return 'alarm';
    if (/(watch|warning|low|high)/.test(text)) return 'warning';
    if (/(ok|normal|running|good|active)/.test(text)) return 'normal';
    return 'none';
}

function StatusRow({ label, displayValue, tone = 'none', unit = '' }: { label?: any; displayValue?: any; tone?: string; unit?: string }) {
    const present = displayValue != null && displayValue !== '';
    return <div className="flex items-center justify-between gap-2 border-b border-white/5 py-1.5 text-sm last:border-0"><span className="text-slate-300">{label}</span><span className={`flex items-center gap-2 font-black tabular-nums ${tones[present ? tone : 'none']}`}>{present && tone !== 'none' && <Dot tone={tone} />}{present ? (typeof displayValue === 'number' ? value(displayValue) : displayValue) : '--'}{present && unit ? ` ${unit}` : ''}</span></div>;
}

function Kpi({ label, displayValue, unit, tone = 'none', min, max }: { label?: any; displayValue?: any; unit?: any; tone?: string; min?: any; max?: any }) {
    const reading = n(displayValue), low = n(min), high = n(max);
    // a level bar only against a range somebody configured
    const fill = reading != null && low != null && high != null && high > low ? Math.max(0, Math.min(100, ((reading - low) / (high - low)) * 100)) : null;
    const text = displayValue == null || displayValue === '' ? '--' : typeof displayValue === 'number' ? value(displayValue, 0) : displayValue;
    return <article className="mp-kpi"><h3>{label}</h3>
        <p><strong className={tone === 'none' ? '' : tones[tone]}>{text}</strong>{unit && <span>{unit}</span>}</p>
        {fill != null && <div className="mp-level" title={`Configured range ${value(low, 0)} to ${value(high, 0)} ${unit || ''}`}><i style={{ width: `${fill}%` }} /></div>}
    </article>;
}

/** A gauge has a scale only where limits are configured. The colour comes from those limits, never from the drawing. */
function LimitGauge({ label, reading, unit, tone = 'none', min, max, target, percent = false }: { label?: any; reading?: any; unit?: any; tone?: string; min?: any; max?: any; target?: any; percent?: boolean }) {
    const low = percent ? 0 : n(min) ?? (n(max) != null ? 0 : null), high = percent ? 100 : n(max), now = n(reading);
    const ranged = low != null && high != null && high > low;
    const fill = ranged && now != null ? Math.max(0, Math.min(100, ((now - low) / (high - low)) * 100)) : 0;
    const colour = tone === 'alarm' ? '#fb7185' : '#38bdf8';
    return <div className="mp-gauge"><h3>{label}</h3>
        <svg viewBox="0 0 180 96" role="img" aria-label={`${label}: ${now == null ? 'no reading' : `${value(now)} ${unit}`}`}>
            <path d="M20 88 A70 70 0 0 1 160 88" fill="none" stroke="#1d3c54" strokeWidth="10" strokeDasharray={ranged ? undefined : '3 5'} />
            {fill > 0 && <path d="M20 88 A70 70 0 0 1 160 88" fill="none" stroke={colour} strokeWidth="10" pathLength="100" strokeDasharray={`${fill} 100`} />}
            <text x="90" y="74" textAnchor="middle" fill="#fff" fontSize="27" fontWeight="800">{value(now)}</text><text x="90" y="91" textAnchor="middle" fill="#a8bccb" fontSize="13">{unit}</text>
        </svg>
        <p className={tone === 'alarm' ? tones.alarm : ''}>{tone === 'alarm' ? <><AlertTriangle size={13} aria-hidden="true" /> Outside limit</> : ranged ? `${value(low)} to ${value(high)} ${unit}` : 'No limits set'}{n(target) != null && ` · target ${value(target)}`}</p>
    </div>;
}

function PistonTable({ read }: { read?: any }) {
    const cells = ['A', 'B', 'C'];
    const row = (label, getter, status = false) => <tr><th className="py-1.5 text-left text-slate-300">{label}</th>{cells.map(id => { const item = getter(id); const tone = status ? statusTone(item) : 'none'; return <td key={id} className={`border-l border-white/10 px-2 text-center font-black ${status ? tones[tone] : 'text-slate-100'}`}>{status && <Dot tone={tone} />}{status ? ` ${item || 'N/A'}` : item == null ? 'N/A' : item}</td>; })}</tr>;
    return <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b border-cyan-400/20"><th className="pb-2 text-left text-slate-400">Triplex</th>{cells.map(id => <th key={id} className="pb-2 text-cyan-200">{id}</th>)}</tr></thead><tbody>{row('Piston status', id => read(`piston_${id.toLowerCase()}_status`, `piston${id}Status`), true)}{row('Liner status', id => read(`liner_${id.toLowerCase()}_status`, `liner${id}Status`), true)}{row('Liner size', id => { const v = read(`liner_${id.toLowerCase()}_size`, `liner${id}Size`, 'liner_size'); return n(v) == null ? null : `${value(v, 1)} in`; })}{row('Liner temperature', id => { const v = read(`liner_${id.toLowerCase()}_temperature`, `liner${id}Temperature`); return n(v) == null ? null : `${value(v, 1)} °C`; })}</tbody></table></div>;
}

function metricTone(input, limits: any = {}) {
    if (n(input) == null || (n(limits.min) == null && n(limits.max) == null)) return 'none';      // no limit, no verdict
    if (n(limits.min) != null && n(input) < n(limits.min)) return 'alarm';
    if (n(limits.max) != null && n(input) > n(limits.max)) return 'alarm';
    return 'normal';
}

export default function MudPump() {
    const { pumpId: requestedId } = useParams();
    const navigate = useNavigate();
    const pumpId = String(requestedId) === '2' || String(requestedId).toUpperCase() === 'MP2' ? 'MP2' : 'MP1';
    const [liveState, setLiveState] = useState(() => (MP_CACHE.live[pumpId] && Date.now() - MP_CACHE.live[pumpId].at < 30000 ? { data: MP_CACHE.live[pumpId].data, loading: false } : { data: null, loading: true }));
    const [history, setHistory] = useState(() => MP_CACHE.hist[pumpId]?.data || []);
    const [configure, setConfigure] = useState(false);
    const [saving, setSaving] = useState(false);
    const canConfigure = ['admin', 'operator'].includes(getStoredRole());

    useEffect(() => { let active = true; const load = () => getMudPumpLive(pumpId).then(data => { MP_CACHE.live[pumpId] = { data, at: Date.now() }; if (active) setLiveState({ data, loading: false }); }).catch(() => active && setLiveState({ data: null, loading: false })); load(); const interval = window.setInterval(load, 5000); return () => { active = false; window.clearInterval(interval); }; }, [pumpId]);
    useEffect(() => { let active = true; getMudPumpHistory(pumpId, '-24h').then(data => { MP_CACHE.hist[pumpId] = { data, at: Date.now() }; if (active) setHistory(data); }).catch(() => active && setHistory([])); return () => { active = false; }; }, [pumpId]);

    const live = liveState.data?.data || {};
    const fields = live.fields || {};
    const config = liveState.data?.configuration || {};
    const limits = config.limits || {};
    const read = (...keys) => keys.map(key => fields[key] ?? live[key]).find(item => item !== undefined && item !== null);
    // Without a controller of its own, a pump is still seen by the rig's DAQ-10: stroke counter and the common standpipe.
    const { data: rig } = useRealtimeData();
    const unit = pumpId === 'MP2' ? 2 : 1;
    const own = !!liveState.data && !live._stale && Object.values(fields).some(item => item != null);
    const rigSpm = own ? null : n(rig?.[`SPM${unit}`]);
    const rigPressure = own ? null : n(rig?.StandpipePressure);
    const fromRig = !own && (rigSpm != null || rigPressure != null);
    const spm = n(read('spm', 'SPM')) ?? rigSpm;
    const discharge = n(read('standpipe_pressure', 'discharge_pressure', 'StandpipePressure', 'DischargePressure')) ?? rigPressure;
    const [trend, setTrend] = useState(null);
    useEffect(() => {
        let active = true, timer = null;
        const load = async () => {
            const rows = await getRigHistoryOrNull('-1h', [`SPM${unit}`, 'StandpipePressure']);
            if (!active) return;
            const stop = serverNow();
            if (rows) setTrend({ start: stop - 3600000, stop, rows: withHistoryGaps(rows.map(row => ({ timestamp: Date.parse(row.time || row._time), spm: n(row[`SPM${unit}`]), pressure: n(row.StandpipePressure), _interval_ms: row._interval_ms }))) });
            timer = window.setTimeout(load, 15000);
        };
        setTrend(null); load();
        return () => { active = false; window.clearTimeout(timer); };
    }, [unit]);
    const flow = n(read('flow_rate', 'FlowRate', 'Flow'));
    const power = n(read('motor_power', 'MotorPower', 'Power'));
    const runHours = n(read('run_hours', 'RunHours'));
    const suction = n(read('suction_pressure', 'SuctionPressure'));
    const vibration = n(read('gearbox_vibration', 'motor_vibration_de', 'GearboxVibration', 'Vibration'));
    const oilPressure = n(read('lube_oil_pressure', 'LubeOilPressure'));
    const bearingTemp = n(read('bearing_temp_de', 'BearingTempDE'));
    const powerEndTemp = n(read('gearbox_temp', 'GearboxTemperature'));
    const fluidEndTemp = n(read('fluid_end_temp', 'FluidEndTemperature'));
    const rawStatus = read('run_status', 'RunStatus', 'Status', 'PumpStatus');
    const runningStatus = rawStatus || (spm == null ? null : spm > 0 ? 'RUNNING' : 'STOPPED');
    const stale = live._stale || !liveState.data;
    const connected = !stale && !liveState.loading;
    const today = useMemo(() => withHistoryGaps(history.map(row => ({ time: Date.parse(row.time), spm: n(row.spm ?? row.SPM), pressure: n(row.standpipe_pressure ?? row.discharge_pressure ?? row.StandpipePressure ?? row.DischargePressure), flow: n(row.flow_rate ?? row.FlowRate), strokes: n(row.stroke_count ?? row.StrokeCount ?? row.TotalStrokes) }))), [history]);
    const average = key => { const samples = today.map(item => n(item[key])).filter(item => item != null); return samples.length ? samples.reduce((sum, item) => sum + item, 0) / samples.length : null; };
    const pressureSamples = today.map(item => n(item.pressure)).filter(item => item != null);
    const pressureVariation = pressureSamples.length > 1 && average('pressure') ? ((Math.max(...pressureSamples) - Math.min(...pressureSamples)) / average('pressure')) * 100 : null;
    const strokesToday = resetAwareDelta(today.map(item => item.strokes));
    const displacement = n(config.displacement?.litersPerStroke);
    const efficiency = displacement != null && spm != null && flow != null && displacement * spm > 0 ? Math.min(100, (flow / (displacement * spm)) * 100) : null;
    const dischargeTone = metricTone(discharge, { max: limits.maxDischargePressure });
    const suctionTone = metricTone(suction, { min: limits.minSuctionPressure, max: limits.maxSuctionPressure });
    const vibrationTone = metricTone(vibration, { max: limits.maxVibration });
    const oilTone = metricTone(oilPressure, { min: limits.minLubricationOilPressure, max: limits.maxLubricationOilPressure });
    const tempTone = metricTone(powerEndTemp, { max: limits.maxPowerEndTemperature });
    const maintenance = config.maintenance || {};
    const maintenanceRows = [['Piston replacement', maintenance.lastPistonChange], ['Liner replacement', maintenance.lastLinerChange], ['Valve replacement', maintenance.lastValveChange]].filter(([, item]) => item);
    const fluidMud = [['Mud density', read('mud_density', 'MudDensity'), 'ppg'], ['Mud temperature', read('mud_temperature', 'MudTemperature'), '°C'], ['Solids content', read('solids_content', 'SolidsContent'), '%'], ['Funnel viscosity', read('funnel_viscosity', 'FunnelViscosity'), 'sec']].filter(([, item]) => item != null);
    const insights = [
        suctionTone === 'alarm' ? ['warning', 'Suction pressure outside configured operating limit', 'Check suction line and strainer.'] : null,
        vibrationTone === 'alarm' ? ['warning', 'Vibration above configured operating limit', 'Inspect power end and bearings.'] : null,
        dischargeTone === 'alarm' ? ['warning', 'Discharge pressure above configured limit', 'Review pressure losses and pump operation.'] : null,
        connected && [suctionTone, vibrationTone, dischargeTone].includes('normal') && ![suctionTone, vibrationTone, dischargeTone].includes('alarm') ? ['normal', 'Within the limits that are set', `${[[dischargeTone, 'Discharge pressure'], [suctionTone, 'suction pressure'], [vibrationTone, 'vibration']].filter(([tone]) => tone === 'normal').map(([, name]) => name).join(', ')} checked.`] : null,
        pressureVariation != null && n(limits.maxPressureVariation) != null && pressureVariation <= n(limits.maxPressureVariation) ? ['normal', 'Pressure stable', 'Pressure variation is within configured tolerance.'] : null,
    ].filter(Boolean);

    const save = async event => { event.preventDefault(); const form = new FormData(event.currentTarget); const num = key => form.get(key) === '' ? null : Number(form.get(key)); const next = { ...config, limits: { ...limits, maxDischargePressure: num('maxDischargePressure'), minSuctionPressure: num('minSuctionPressure'), maxSuctionPressure: num('maxSuctionPressure'), maxVibration: num('maxVibration'), maxPowerEndTemperature: num('maxPowerEndTemperature'), minLubricationOilPressure: num('minLubricationOilPressure'), maxLubricationOilPressure: num('maxLubricationOilPressure'), maxPressureVariation: num('maxPressureVariation') }, operating: { ...config.operating, targetDischargePressure: num('targetDischargePressure'), targetSuctionPressure: num('targetSuctionPressure') }, displacement: { ...config.displacement, litersPerStroke: num('litersPerStroke') } }; setSaving(true); try { const saved = await saveMudPumpConfiguration(pumpId, next); setLiveState(state => ({ ...state, data: { ...state.data, configuration: saved } })); setConfigure(false); } finally { setSaving(false); } };

    const statusRows = (rows) => rows.filter(([, item]) => item != null && item !== '').map(([label, item, itemUnit, tone]) => <StatusRow key={label} label={label} displayValue={item} unit={itemUnit} tone={tone} />);
    const powerEnd = statusRows([['Gearbox', read('gearbox_status', 'GearboxStatus'), '', statusTone(read('gearbox_status', 'GearboxStatus'))], ['Crankshaft', read('crankshaft_status', 'CrankshaftStatus'), '', statusTone(read('crankshaft_status', 'CrankshaftStatus'))],
        ['Lubrication', read('lubrication_status', 'lube_pump_status', 'LubricationStatus'), '', statusTone(read('lubrication_status', 'lube_pump_status', 'LubricationStatus'))], ['Bearing temperature', bearingTemp, '°C']]);
    const fluidEnd = statusRows([['Valves', read('valve_status', 'ValveStatus'), '', statusTone(read('valve_status', 'ValveStatus'))], ['Type', config.equipment?.fluidEndType], ['Fluid end temperature', fluidEndTemp, '°C'],
        ['Pressure rating', n(config.equipment?.pressureRating), 'psi'], ['Condition', config.equipment?.fluidEndCondition, '', statusTone(config.equipment?.fluidEndCondition)]]);
    const summary = statusRows([['Strokes today', strokesToday, ''], ['Stroke counter', read('stroke_count', 'StrokeCount', 'TotalStrokes') ?? (own || n(rig?.[`PumpStrokes${unit}`]) == null ? null : Math.round(rig[`PumpStrokes${unit}`])), ''], ['Average stroke rate today', average('spm'), 'SPM'],
        ['Average standpipe pressure today', average('pressure'), 'psi'], ['Average flow today', average('flow'), 'LPM'], ['Volumetric efficiency', efficiency, '%']]);
    const pistonParts = ['a', 'b', 'c'].some(part => [`piston_${part}_status`, `liner_${part}_status`, `liner_${part}_size`, `liner_${part}_temperature`].some(key => read(key) != null)) || read('liner_size') != null;
    const gauges = [['Discharge pressure', discharge, 'psi', dischargeTone, limits.minDischargePressure, limits.maxDischargePressure, config.operating?.targetDischargePressure],
        ['Suction pressure', suction, 'bar', suctionTone, limits.minSuctionPressure, limits.maxSuctionPressure, config.operating?.targetSuctionPressure],
        ['Lube oil pressure', oilPressure, 'bar', oilTone, limits.minLubricationOilPressure, limits.maxLubricationOilPressure],
        ['Power end temperature', powerEndTemp, '°C', tempTone, limits.minPowerEndTemperature, limits.maxPowerEndTemperature],
        ['Vibration RMS', vibration, 'mm/s', vibrationTone, limits.minVibration, limits.maxVibration]].filter(([, reading]) => reading != null);
    // What the page could show and does not receive is said once, instead of a screen full of dashes.
    const missing = [[suction, 'suction pressure'], [flow, 'flow rate'], [power, 'motor power'], [runHours, 'run hours'], [oilPressure, 'lube oil pressure'], [powerEndTemp, 'power end temperature'], [vibration, 'vibration'],
        [powerEnd.length || null, 'power end status'], [pistonParts || null, 'piston and liner condition'], [fluidMud.length || null, 'mud properties']].filter(([item]) => item == null).map(([, name]) => name);
    const link = own ? ['Live from the pump controller', 'normal'] : fromRig ? ['Live from the rig sensors (DAQ-10)', 'normal'] : liveState.loading ? ['Loading', 'none'] : ['No live data', 'alarm'];

    return <div className="mud-pump-page">
        <header className="mp-head">
            <h1>Mud Pump {unit}</h1>
            <div className="mp-switch" role="group" aria-label="Select mud pump">{['MP1', 'MP2'].map(id => <button key={id} type="button" onClick={() => navigate(`/mud-pump/${id === 'MP2' ? '2' : '1'}`)} aria-pressed={pumpId === id}>{id}</button>)}</div>
            <span className={`mp-link ${tones[link[1]]}`}><Dot tone={link[1]} />{link[0]}</span>
            {canConfigure && <button type="button" onClick={() => setConfigure(true)} className="mp-configure"><Settings2 size={15} aria-hidden="true" /> Set limits</button>}
        </header>
        <div className="mp-kpis">
            <Kpi label="Pump status" displayValue={runningStatus} tone={statusTone(runningStatus)} />
            <Kpi label="Stroke rate" displayValue={spm} unit="SPM" min={limits.minSpm ?? 0} max={limits.maxSpm ?? config.equipment?.ratedSpm} />
            <Kpi label="Standpipe pressure" displayValue={discharge} unit="psi" min={limits.minDischargePressure ?? 0} max={limits.maxDischargePressure ?? config.equipment?.pressureRating} />
            {flow != null && <Kpi label="Flow rate" displayValue={flow} unit="LPM" min={limits.minFlowRate ?? 0} max={limits.maxFlowRate ?? config.equipment?.ratedFlowRate} />}
            {power != null && <Kpi label="Motor power" displayValue={power} unit="kW" min={limits.minMotorPower ?? 0} max={limits.maxMotorPower ?? config.equipment?.ratedPower} />}
            {runHours != null && <Kpi label="Run hours" displayValue={runHours} unit="h" />}
            {n(read('pump_availability', 'PumpAvailability')) != null && <Kpi label="Availability" displayValue={n(read('pump_availability', 'PumpAvailability'))} unit="%" min={0} max={100} />}
        </div>
        <div className="mp-body">
            <Panel title="Last hour" icon={Activity} className="mp-wide">{!trend ? <p className="mp-empty">Loading…</p> : !trend.rows.length ? <p className="mp-empty">Nothing was recorded for this pump in the last hour.</p>
                : <StackedTrends rows={trend.rows} start={trend.start} stop={trend.stop} syncId={`pump-${pumpId}`} height={130}
                    channels={[{ key: 'spm', label: 'Stroke rate', unit: 'SPM', digits: 0 }, { key: 'pressure', label: 'Standpipe pressure (common to both pumps)', unit: 'psi', digits: 0 }]} />}</Panel>
            <div className="mp-side">
                {!!gauges.length && <Panel title="Condition against limits" icon={Gauge}><div className="mp-gauges">{gauges.map(([label, reading, itemUnit, tone, min, max, target]) => <LimitGauge key={label} label={label} reading={reading} unit={itemUnit} tone={tone} min={min} max={max} target={target} />)}</div></Panel>}
                {!!insights.length && <Panel title="Findings" icon={AlertTriangle}>{insights.map(([kind, title, action]) => <div key={title} className="mb-2 flex gap-2 text-sm last:mb-0"><span className={kind === 'normal' ? 'text-emerald-400' : 'text-yellow-300'}>{kind === 'normal' ? <CheckCircle2 size={17} /> : <AlertTriangle size={17} />}</span><p className="m-0"><b>{title}</b><br /><span className="text-slate-300">{action}</span></p></div>)}</Panel>}
                {!!summary.length && <Panel title="Operating summary" icon={Timer}>{summary}</Panel>}
            </div>
            {!!powerEnd.length && <Panel title="Power end" icon={Cog}>{powerEnd}</Panel>}
            {!!fluidEnd.length && <Panel title="Fluid end" icon={Droplet}>{fluidEnd}</Panel>}
            {pistonParts && <Panel title="Pistons and liners" icon={Gauge}><PistonTable read={read} /></Panel>}
            {!!fluidMud.length && <Panel title="Mud" icon={Droplet}>{statusRows(fluidMud)}</Panel>}
            {!!maintenanceRows.length && <Panel title="Maintenance" icon={Wrench}>{maintenanceRows.map(([label, date]) => <StatusRow key={label} label={label} displayValue={timestamp(date)} />)}</Panel>}
        </div>
        {!liveState.loading && !!missing.length && <p className="mp-missing"><b>{own ? 'Not reported by this pump\'s controller' : 'No pump controller is connected, so these are not available'}:</b> {missing.join(', ')}.</p>}
        {configure && <div className="fixed inset-0 z-[120] grid place-items-center bg-black/70 p-4"><form onSubmit={save} className="w-full max-w-2xl rounded border border-cyan-400/40 bg-[#061d2c] p-5"><div className="mb-4 flex justify-between"><div><h2 className="text-base font-black text-cyan-200">{pumpId} operating limits</h2><p className="text-xs text-slate-400">Gauges and rule-based recommendations use these saved engineering limits.</p></div><button type="button" onClick={() => setConfigure(false)} className="text-sm text-slate-400">Close</button></div><div className="grid gap-3 sm:grid-cols-3">{[['maxDischargePressure', 'Max discharge pressure', limits.maxDischargePressure], ['targetDischargePressure', 'Target discharge pressure', config.operating?.targetDischargePressure], ['minSuctionPressure', 'Min suction pressure', limits.minSuctionPressure], ['maxSuctionPressure', 'Max suction pressure', limits.maxSuctionPressure], ['targetSuctionPressure', 'Target suction pressure', config.operating?.targetSuctionPressure], ['maxVibration', 'Max vibration', limits.maxVibration], ['maxPowerEndTemperature', 'Max power end temperature', limits.maxPowerEndTemperature], ['minLubricationOilPressure', 'Min lube oil pressure', limits.minLubricationOilPressure], ['maxLubricationOilPressure', 'Max lube oil pressure', limits.maxLubricationOilPressure], ['maxPressureVariation', 'Max pressure variation %', limits.maxPressureVariation], ['litersPerStroke', 'Pump displacement (L/stroke)', config.displacement?.litersPerStroke]].map(([name, label, initial]) => <label key={name} className="text-xs text-slate-300">{label}<input name={name} type="number" step="any" min="0" defaultValue={initial ?? ''} className="mt-1 w-full border border-slate-600 bg-slate-950 p-2 text-white" /></label>)}</div><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setConfigure(false)} className="border border-slate-600 px-3 py-2 text-xs font-bold">Cancel</button><button disabled={saving} className="border border-cyan-300 bg-cyan-400/15 px-3 py-2 text-xs font-black text-cyan-100">{saving ? 'Saving...' : 'Save limits'}</button></div></form></div>}
    </div>;
}
