import React, { useMemo } from 'react';
import { Box, Paper, Typography } from '@mui/material';
import { Activity, Clock, Cpu, Droplets, Fuel, PlugZap, Thermometer, Zap } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useRealtimeData } from '../hooks/useRealtimeData';
import { usePowerPlant, duration } from '../hooks/usePowerPlant';
import { genState, isRunning, STATE_VIEW } from './powerPlant';
import PowerPackTrends from '../components/PowerPackTrends';

const GENERATORS = [
    { id: 'gs-1', title: 'GS-1', color: '#38bdf8' },
    { id: 'gs-2', title: 'GS-2', color: '#22c55e' },
    { id: 'gs-3', title: 'GS-3', color: '#a3e635' },
    { id: 'gs-4', title: 'GS-4', color: '#f59e0b' },
];

// [label, key, unit, colour]
const GAUGES = [
    ['Active Power', 'active_power_in_use', 'kW', '#4ade80'],
    ['Engine Speed', 'speed', 'rpm', '#38bdf8'],
    ['Average Current', 'average_current', 'A', '#a78bfa'],
];
const ELECTRICAL = [
    ['Reactive Power', 'react_power_in_use', 'kVAR', '#fbbf24', Zap],
    ['Frequency', 'frequency', 'Hz', '#34d399', Activity],
    ['Voltage L-L', 'voltage', 'V', '#f472b6', PlugZap],
    ['Power Factor', 'power_factor', '', '#818cf8', Cpu],
    ['Oil Pressure', 'oil_pressure', 'kPa', '#facc15', Droplets],
    ['Fuel Used', 'fuel_consumption', 'L', '#22d3ee', Fuel],
];
const THERMAL = [
    ['Coolant', 'coolant_temp', '#fb923c'],
    ['Bearing 1', 'bearing_1_temp', '#fb7185'],
    ['Bearing 2', 'bearing_2_temp', '#fb7185'],
    ['Winding 1', 'winding_1_temp', '#f97316'],
    ['Winding 2', 'winding_2_temp', '#f97316'],
    ['Winding 3', 'winding_3_temp', '#f97316'],
];
const METRIC_KEYS = [...GAUGES, ...ELECTRICAL].map(m => m[1]).concat(THERMAL.map(m => m[1]));

// E-1400-7 generator tags vary by PLC configuration.  Keep the AHWR names
// first, then accept the common DAQ-10 names so the cards stay populated.
const FIELD_ALIASES = {
    active_power_in_use: ['active_power_in_use', 'active_power', 'kw_output', 'kWOutput', 'power'],
    react_power_in_use: ['react_power_in_use', 'reactive_power', 'total_reactive_power', 'TotalReactivePower'],
    speed: ['speed', 'rpm', 'engine_rpm', 'RPM'],
    average_current: ['average_current', 'current', 'avg_current'],
    coolant_temp: ['coolant_temp', 'jacket_water_temp', 'coolant_temperature', 'CoolantTemp'],
    // The CAT controller reports oil pressure in kPa, which is what is stored and shown.
    oil_pressure: ['oil_pressure_kpa', 'oil_pressure', 'engine_oil_pressure', 'OilPressure'],
    oil_temp: ['oil_temp', 'engine_oil_temp_c', 'OilTemperature'],
    fuel_level: ['fuel_level', 'fuel_level_pct'],
    battery_voltage: ['battery_voltage', 'battery_voltage_v'],
    fuel_consumption: ['fuel_consumption', 'total_fuel_consumption', 'fuel_used', 'TotalFuelCons'],
    bearing_1_temp: ['bearing_1_temp', 'bearing1_temp'],
    bearing_2_temp: ['bearing_2_temp', 'bearing2_temp'],
    winding_1_temp: ['winding_1_temp', 'winding1_temp'],
    winding_2_temp: ['winding_2_temp', 'winding2_temp'],
    winding_3_temp: ['winding_3_temp', 'winding3_temp'],
    run_hours: ['run_hours', 'hour_meter', 'hours_run', 'HoursRun'],
    tot_power_exported: ['tot_power_exported', 'power_exported'],
    online: ['online', 'engine_state', 'running', 'EngineState'],
    frequency: ['frequency', 'freq', 'Frequency', 'gen_frequency'],
    voltage: ['voltage_l1_l2', 'voltage', 'avg_voltage', 'line_voltage', 'voltage_ll'],
    power_factor: ['power_factor', 'pf', 'PowerFactor'],
};

const number = (value) => value == null || value === '' || typeof value === 'boolean' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const read = (data, key) => {
    const candidates = FIELD_ALIASES[key] || [key];
    return candidates.map((candidate) => data?.[candidate]).find((value) => value !== undefined && value !== null);
};
const format = (value) => {
    const parsed = number(value);
    return parsed === null ? '--' : parsed.toFixed(Math.abs(parsed) < 10 ? 2 : 0);
};
// Bar/arc scale comes only from the PLC display range sent with the data; nothing is assumed.
const rangeMax = (data, key) => number(data?.display_ranges?.[key]?.max);
const fraction = (value, max) => (value !== null && max ? Math.min(Math.max(value / max, 0), 1) : null);

// genState comes from powerPlant.js so this page, the Energy Dashboard and the Drilling Overview
// single-line view all report the state the edge server decided, rather than three separate reads
// of the same numbers.

const pulse = {
    '@keyframes gsPulse': { '0%': { boxShadow: '0 0 0 0 rgba(74,222,128,.6)' }, '70%': { boxShadow: '0 0 0 7px rgba(74,222,128,0)' }, '100%': { boxShadow: '0 0 0 0 rgba(74,222,128,0)' } },
};

function StatusPill({ state, size = 'md' }: { state?: any; size?: string }) {
    return (
        <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, px: size === 'sm' ? 1 : 1.25, py: size === 'sm' ? 0.25 : 0.4, borderRadius: 99,
            bgcolor: `${state.color}33`, border: `1px solid ${state.color}99`, boxShadow: isRunning(state) ? `0 0 10px ${state.color}66` : 'none' }}>
            <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: state.color, ...pulse, animation: isRunning(state) ? 'gsPulse 1.8s infinite' : 'none' }} />
            <Typography sx={{ color: state.color, fontSize: size === 'sm' ? '0.62rem' : '0.7rem', fontWeight: 900, letterSpacing: 0.8 }}>{state.label}</Typography>
        </Box>
    );
}

// Illustrated diesel genset (radiator + engine + alternator on a skid). Fan spins, exhaust puffs and LED blinks only while running.
function GensetArt({ color, state, size = 150, uid }: { color?: any; state?: any; size?: number | string; uid?: any }) {
    const on = isRunning(state);
    const dim = state.code === 'unknown';
    const body = dim ? '#334155' : '#1e3a5f';
    const edge = dim ? '#475569' : color;
    const id = `ga-${uid}`;
    return (
        <svg viewBox="0 0 200 120" width={size} style={{ display: 'block', overflow: 'visible', opacity: state.code === 'stop' ? 0.7 : 1, filter: state.code === 'stop' ? 'saturate(0.55)' : 'none' }} aria-hidden="true">
            <defs>
                <linearGradient id={`${id}-alt`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={dim ? '#475569' : color} stopOpacity="0.95" /><stop offset="100%" stopColor={dim ? '#1e293b' : color} stopOpacity="0.35" /></linearGradient>
                <linearGradient id={`${id}-eng`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#334155" /><stop offset="100%" stopColor="#0f172a" /></linearGradient>
                <radialGradient id={`${id}-glow`}><stop offset="0%" stopColor={color} stopOpacity="0.75" /><stop offset="100%" stopColor={color} stopOpacity="0" /></radialGradient>
            </defs>
            <style>{`@keyframes ${id}spin{to{transform:rotate(360deg)}}@keyframes ${id}puff{0%{opacity:.55;transform:translate(0,0) scale(.6)}100%{opacity:0;transform:translate(6px,-26px) scale(1.6)}}
                .${id}fan{transform-origin:30px 62px;animation:${id}spin .45s linear infinite}.${id}p1{animation:${id}puff 1.6s ease-out infinite}.${id}p2{animation:${id}puff 1.6s ease-out .55s infinite}.${id}p3{animation:${id}puff 1.6s ease-out 1.1s infinite}`}</style>
            {on && <ellipse cx="100" cy="64" rx="96" ry="52" fill={`url(#${id}-glow)`} />}
            {/* skid */}
            <rect x="6" y="100" width="188" height="9" rx="2" fill="#0b1220" stroke={edge} strokeOpacity="0.6" />
            <rect x="14" y="109" width="10" height="6" fill="#0b1220" /><rect x="176" y="109" width="10" height="6" fill="#0b1220" />
            {/* exhaust stack + smoke */}
            <rect x="92" y="10" width="8" height="26" rx="2" fill="#475569" /><rect x="90" y="8" width="12" height="4" rx="1" fill="#64748b" />
            {on && <g fill="#94a3b8"><circle className={`${id}p1`} cx="96" cy="6" r="4" /><circle className={`${id}p2`} cx="96" cy="6" r="4" /><circle className={`${id}p3`} cx="96" cy="6" r="4" /></g>}
            {/* radiator with fan */}
            <rect x="10" y="32" width="40" height="68" rx="4" fill={body} stroke={edge} strokeOpacity="0.7" strokeWidth="1.5" />
            {[40, 47, 54, 61, 68, 75, 82, 89].map(y => <line key={y} x1="14" x2="46" y1={y} y2={y} stroke="#0f172a" strokeWidth="2" />)}
            <circle cx="30" cy="62" r="15" fill="#0f172a" stroke={edge} strokeOpacity="0.8" />
            <g className={on ? `${id}fan` : undefined}>
                {[0, 90, 180, 270].map(a => <path key={a} d="M30 62 L30 49 Q36 52 33 62 Z" fill={dim ? '#475569' : color} opacity="0.9" transform={`rotate(${a} 30 62)`} />)}
                <circle cx="30" cy="62" r="3" fill="#e2e8f0" />
            </g>
            {/* engine block */}
            <rect x="52" y="36" width="76" height="64" rx="4" fill={`url(#${id}-eng)`} stroke={edge} strokeOpacity="0.55" />
            {[58, 74, 90, 106].map(x => <rect key={x} x={x} y="40" width="14" height="12" rx="2" fill="#475569" stroke="#64748b" strokeWidth="0.8" />)}
            <rect x="58" y="58" width="62" height="5" rx="2" fill={dim ? '#475569' : color} opacity="0.55" />
            <rect x="58" y="70" width="62" height="22" rx="3" fill="#0f172a" opacity="0.8" />
            {[64, 74, 84, 94, 104, 114].map(x => <line key={x} x1={x} x2={x} y1="72" y2="90" stroke="#1e293b" strokeWidth="2" />)}
            {/* alternator */}
            <rect x="130" y="40" width="58" height="60" rx="10" fill={`url(#${id}-alt)`} stroke={edge} strokeWidth="1.5" />
            {[50, 62, 74, 86].map(y => <line key={y} x1="136" x2="182" y1={y} y2={y} stroke="#0f172a" strokeOpacity="0.45" strokeWidth="3" />)}
            {/* control panel + LED */}
            <rect x="150" y="18" width="34" height="22" rx="3" fill="#0f172a" stroke="#475569" />
            <rect x="154" y="22" width="18" height="8" rx="1" fill={on ? color : '#1e293b'} opacity={on ? 0.7 : 1} />
            <circle cx="178" cy="26" r="3" fill={state.color}>{on && <animate attributeName="opacity" values="1;0.25;1" dur="1.2s" repeatCount="indefinite" />}</circle>
            <line x1="167" y1="40" x2="167" y2="44" stroke="#475569" strokeWidth="2" />
        </svg>
    );
}

function MiniRing({ value, max, color, label, unit }: { value?: any; max?: any; color?: any; label?: any; unit?: any }) {
    const f = fraction(value, max);
    const r = 16, c = 2 * Math.PI * r;
    return (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
            <svg width="24" height="24" viewBox="0 0 40 40" aria-hidden="true" style={{ flexShrink: 0 }}>
                <circle cx="20" cy="20" r={r} fill="none" stroke="rgba(100,116,139,0.3)" strokeWidth="4" />
                {f !== null && <circle cx="20" cy="20" r={r} fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 20 20)" style={{ transition: 'stroke-dasharray .4s' }} />}
            </svg>
            <Box>
                <Typography sx={{ color: '#64748b', fontSize: '0.69rem', fontWeight: 900, letterSpacing: 0.4, textTransform: 'uppercase', lineHeight: 1.1, whiteSpace: 'nowrap' }}>{label}</Typography>
                <Typography sx={{ color: '#e2e8f0', fontFamily: DIGI, fontWeight: 900, fontSize: '0.78rem', lineHeight: 1.2, whiteSpace: 'nowrap' }}>{format(value)}<Box component="span" sx={{ color: '#64748b', fontSize: '0.69rem', ml: 0.3, fontFamily: 'inherit' }}>{unit}</Box></Typography>
            </Box>
        </Box>
    );
}

function FleetCard({ gen, data, active, onClick }: { gen?: any; data?: any; active?: any; onClick?: (...args: any[]) => void }) {
    const state = genState(data);
    const kw = number(read(data, 'active_power_in_use'));
    return (
        <Box role="button" tabIndex={0} onClick={onClick} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && onClick()}
            sx={{ position: 'relative', cursor: 'pointer', borderRadius: 3.5, overflow: 'hidden', outline: 'none',
                background: active ? `linear-gradient(160deg, ${gen.color}55 0%, ${gen.color}18 45%, rgba(15,23,42,0.97) 75%)` : isRunning(state) ? `linear-gradient(160deg, ${gen.color}2e 0%, rgba(15,23,42,0.97) 60%)` : 'linear-gradient(160deg, rgba(51,65,85,0.5) 0%, rgba(15,23,42,0.97) 60%)',
                border: `1px solid ${active ? gen.color : isRunning(state) ? `${gen.color}88` : '#334155'}`, boxShadow: active ? `0 0 0 1px ${gen.color}, 0 0 28px ${gen.color}77, 0 14px 34px -10px ${gen.color}` : isRunning(state) ? `0 0 18px ${gen.color}40` : '0 6px 18px -12px #000',
                transition: 'all .25s ease', '&:hover': { borderColor: gen.color, transform: 'translateY(-3px)', boxShadow: `0 14px 30px -14px ${gen.color}` }, '&:focus-visible': { borderColor: gen.color } }}>
            <Box sx={{ height: 5, background: `linear-gradient(90deg, ${gen.color}, ${gen.color}55)`, boxShadow: isRunning(state) ? `0 0 12px ${gen.color}` : 'none' }} />
            <Box sx={{ px: 1.25, py: 1 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                    <Typography sx={{ color: '#f8fafc', fontWeight: 900, fontSize: '1rem', letterSpacing: 1 }}>{gen.title}</Typography>
                    <StatusPill state={state} size="sm" />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
                    <Box sx={{ flex: '0 0 36%', maxWidth: 115 }}><GensetArt color={gen.color} state={state} size="100%" uid={gen.id} /></Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ color: '#64748b', fontSize: '0.69rem', fontWeight: 900, letterSpacing: 1, textTransform: 'uppercase' }}>Active power</Typography>
                        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.5 }}>
                            <Typography sx={{ color: state.code === 'unknown' ? '#64748b' : gen.color, fontFamily: DIGI, fontSize: '1.45rem', fontWeight: 900, lineHeight: 1.05, textShadow: `0 0 18px ${gen.color}, 0 0 4px ${gen.color}aa` }}>{format(kw)}</Typography>
                            <Typography sx={{ color: '#94a3b8', fontWeight: 800, fontSize: '0.8rem' }}>kW</Typography>
                        </Box>
                        <Box sx={{ mt: 0.75, height: 6, borderRadius: 99, bgcolor: 'rgba(100,116,139,0.3)', overflow: 'hidden' }}>
                            <Box sx={{ height: '100%', width: `${(fraction(kw, rangeMax(data, 'active_power_in_use')) || 0) * 100}%`, background: `linear-gradient(90deg, ${gen.color}aa, ${gen.color})`, boxShadow: `0 0 10px ${gen.color}`, borderRadius: 99, transition: 'width .4s ease' }} />
                        </Box>
                    </Box>
                </Box>
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 0.5, mt: 0.75, pt: 0.75, borderTop: '1px solid #1e293b' }}>
                    <MiniRing label="Speed" unit="rpm" color="#38bdf8" value={number(read(data, 'speed'))} max={rangeMax(data, 'speed')} />
                    <MiniRing label="Amps" unit="A" color="#a78bfa" value={number(read(data, 'average_current'))} max={rangeMax(data, 'average_current')} />
                    <MiniRing label="Cool." unit="°C" color="#fb923c" value={number(read(data, 'coolant_temp'))} max={rangeMax(data, 'coolant_temp')} />
                    <MiniRing label="Oil" unit="kPa" color="#facc15" value={number(read(data, 'oil_pressure'))} max={rangeMax(data, 'oil_pressure')} />
                </Box>
            </Box>
        </Box>
    );
}

function FleetCardSlim({ gen, data, active, onClick }: { gen?: any; data?: any; active?: any; onClick?: (...args: any[]) => void }) {
    const state = genState(data);
    const kw = number(read(data, 'active_power_in_use'));
    const on = isRunning(state);
    return (
        <Box role="button" tabIndex={0} onClick={onClick} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && onClick()} aria-pressed={active}
            sx={{ position: 'relative', cursor: 'pointer', borderRadius: 3, overflow: 'hidden', outline: 'none', px: 1.5, py: 0.9,
                background: active ? `linear-gradient(120deg, ${gen.color}55 0%, ${gen.color}18 45%, rgba(15,23,42,0.97) 80%)` : on ? `linear-gradient(120deg, ${gen.color}2a 0%, rgba(15,23,42,0.97) 60%)` : 'linear-gradient(120deg, rgba(51,65,85,0.45) 0%, rgba(15,23,42,0.97) 60%)',
                border: `1px solid ${active ? gen.color : on ? `${gen.color}88` : '#334155'}`, borderLeft: `5px solid ${gen.color}`,
                boxShadow: active ? `0 0 0 1px ${gen.color}, 0 0 24px ${gen.color}66` : on ? `0 0 14px ${gen.color}33` : 'none',
                transition: 'all .2s ease', '&:hover': { borderColor: gen.color, transform: 'translateY(-2px)' }, '&:focus-visible': { borderColor: gen.color } }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', alignItems: 'center', columnGap: 1.5 }}>
                <Box>
                    <Typography sx={{ color: '#f8fafc', fontWeight: 900, fontSize: '1.05rem', letterSpacing: 1, lineHeight: 1.1 }}>{gen.title}</Typography>
                    <Box sx={{ mt: 0.4 }}><StatusPill state={state} size="sm" /></Box>
                </Box>
                <Box sx={{ minWidth: 0 }}>
                    <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'flex-end', gap: 0.5 }}>
                        <Typography sx={{ color: '#64748b', fontSize: '0.69rem', fontWeight: 900, letterSpacing: 1, textTransform: 'uppercase', mr: 'auto' }}>Active power</Typography>
                        <Typography sx={{ color: state.code === 'unknown' ? '#64748b' : gen.color, fontFamily: DIGI, fontSize: '1.5rem', fontWeight: 900, lineHeight: 1, textShadow: on ? `0 0 14px ${gen.color}` : 'none' }}>{format(kw)}</Typography>
                        <Typography sx={{ color: '#94a3b8', fontWeight: 800, fontSize: '0.75rem' }}>kW</Typography>
                    </Box>
                    <Box sx={{ mt: 0.5, height: 5, borderRadius: 99, bgcolor: 'rgba(100,116,139,0.3)', overflow: 'hidden' }}>
                        <Box sx={{ height: '100%', width: `${(fraction(kw, rangeMax(data, 'active_power_in_use')) || 0) * 100}%`, background: `linear-gradient(90deg, ${gen.color}aa, ${gen.color})`, boxShadow: `0 0 8px ${gen.color}`, borderRadius: 99, transition: 'width .4s ease' }} />
                    </Box>
                </Box>
            </Box>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 0.5, mt: 0.7, pt: 0.6, borderTop: '1px solid #1e293b' }}>
                <MiniRing label="Speed" unit="rpm" color="#38bdf8" value={number(read(data, 'speed'))} max={rangeMax(data, 'speed')} />
                <MiniRing label="Amps" unit="A" color="#a78bfa" value={number(read(data, 'average_current'))} max={rangeMax(data, 'average_current')} />
                <MiniRing label="Cool." unit="°C" color="#fb923c" value={number(read(data, 'coolant_temp'))} max={rangeMax(data, 'coolant_temp')} />
                <MiniRing label="Oil" unit="kPa" color="#facc15" value={number(read(data, 'oil_pressure'))} max={rangeMax(data, 'oil_pressure')} />
            </Box>
        </Box>
    );
}

const DIGI = '"Consolas", "JetBrains Mono", "Courier New", monospace';
const gridBg = { backgroundImage: 'linear-gradient(rgba(56,189,248,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(56,189,248,0.05) 1px, transparent 1px)', backgroundSize: '22px 22px' };

// Single-line power-flow view: generators -> breakers -> common busbar -> rig load. Values are the live readings only.
function PowerFlow({ liveData, active, onSelect }: { liveData?: any; active?: any; onSelect?: (...args: any[]) => void }) {
    const xs = [125, 375, 625, 875];
    const gens = GENERATORS.map((g, i) => {
        const d = liveData?.[`gs${g.id.slice(-1)}`] || {};
        return { ...g, x: xs[i], d, st: genState(d), kw: number(read(d, 'active_power_in_use')) };
    });
    const running = gens.filter(g => isRunning(g.st));
    const vals = gens.map(g => g.kw).filter(v => v !== null);
    const total = vals.length ? vals.reduce((a, b) => a + b, 0) : null;
    const busLive = running.length > 0;
    return (
        <Box sx={{ position: 'relative', width: '100%', maxWidth: 760, mx: 'auto' }}>
            <svg viewBox="0 0 1000 300" width="100%" role="img" aria-label="Generator power flow">
                <defs>
                    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
                    <linearGradient id="bus" gradientUnits="userSpaceOnUse" x1="60" y1="0" x2="940" y2="0"><stop offset="0%" stopColor="#0ea5e9" /><stop offset="50%" stopColor="#38bdf8" /><stop offset="100%" stopColor="#0ea5e9" /></linearGradient>
                </defs>
                <style>{`.flow{stroke-dasharray:8 10;animation:gsflow 0.9s linear infinite}@keyframes gsflow{to{stroke-dashoffset:-18}}.gsnode{cursor:pointer}.gsnode:hover circle.ring{stroke-width:4}`}</style>
                {/* busbar */}
                <rect x="60" y="185" width="880" height="10" rx="5" fill={busLive ? 'url(#bus)' : '#334155'} filter={busLive ? 'url(#glow)' : undefined} />
                <text x="64" y="216" fill={busLive ? '#7dd3fc' : '#64748b'} fontSize="12" fontWeight="800" letterSpacing="1.5">MAIN BUSBAR</text>
                {/* to rig load */}
                <line x1="500" y1="190" x2="500" y2="238" stroke={busLive ? '#38bdf8' : '#334155'} strokeWidth="4" className={busLive ? 'flow' : ''} />
                <rect x="400" y="238" width="200" height="50" rx="10" fill="rgba(15,23,42,0.9)" stroke={busLive ? '#38bdf8' : '#334155'} strokeWidth="1.5" />
                <text x="500" y="257" textAnchor="middle" fill="#94a3b8" fontSize="11" fontWeight="800" letterSpacing="1.5">RIG LOAD</text>
                <text x="500" y="280" textAnchor="middle" fill="#f8fafc" fontSize="20" fontWeight="900" fontFamily={DIGI}>{total === null ? '--' : `${format(total)} kW`}</text>
                {gens.map(g => {
                    const on = isRunning(g.st);
                    const sel = g.id === active;
                    return (
                        <g key={g.id} className="gsnode" onClick={() => onSelect(g.id)} role="button" tabIndex={0} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && onSelect(g.id)}>
                            {/* feeder + breaker */}
                            <line x1={g.x} y1="108" x2={g.x} y2="186" stroke={on ? g.color : '#334155'} strokeWidth="4" className={on ? 'flow' : ''} />
                            <rect x={g.x - 11} y="136" width="22" height="22" rx="3" fill={on ? g.color : '#0f172a'} stroke={on ? g.color : '#475569'} strokeWidth="2" />
                            <text x={g.x + 18} y="152" fill="#64748b" fontSize="10" fontWeight="800">{on ? 'CB CLOSED' : 'CB —'}</text>
                            {/* generator symbol */}
                            {sel && <circle cx={g.x} cy="66" r="50" fill="none" stroke={g.color} strokeOpacity="0.35" strokeWidth="2" strokeDasharray="4 5" />}
                            <circle className="ring" cx={g.x} cy="66" r="40" fill="rgba(15,23,42,0.95)" stroke={on ? g.color : '#475569'} strokeWidth={sel ? 4 : 2.5} filter={on ? 'url(#glow)' : undefined} />
                            <text x={g.x} y="58" textAnchor="middle" fill={on ? g.color : '#64748b'} fontSize="20" fontWeight="900">G</text>
                            <path d={`M ${g.x - 13} 70 q 6.5 -10 13 0 t 13 0`} fill="none" stroke={on ? g.color : '#64748b'} strokeWidth="2.2" />
                            <text x={g.x} y="92" textAnchor="middle" fill="#cbd5e1" fontSize="11" fontWeight="900" letterSpacing="1">{g.title}</text>
                            {/* readout */}
                            <text x={g.x - 52} y="22" textAnchor="end" fill={on ? '#f8fafc' : '#64748b'} fontSize="17" fontWeight="900" fontFamily={DIGI}>{format(g.kw)}</text>
                            <text x={g.x - 52} y="36" textAnchor="end" fill="#64748b" fontSize="10" fontWeight="800">kW</text>
                            <circle cx={g.x + 48} cy="22" r="5" fill={g.st.color}>{on && <animate attributeName="opacity" values="1;0.3;1" dur="1.6s" repeatCount="indefinite" />}</circle>
                            <text x={g.x + 58} y="26" fill={g.st.color} fontSize="10" fontWeight="900" letterSpacing="0.8">{g.st.label}</text>
                        </g>
                    );
                })}
            </svg>
        </Box>
    );
}

function FleetKpi({ label, value, unit, color, sub }: { label?: any; value?: any; unit?: any; color?: any; sub?: any }) {
    return (
        <Box sx={{ px: 1.25, py: 0.6, borderRadius: 2, bgcolor: 'rgba(2,6,23,0.55)', border: '1px solid #1e3a5f', boxShadow: `inset 0 0 22px ${color}26, 0 0 14px ${color}1f`, borderColor: `${color}55` }}>
            <Typography sx={{ color: '#64748b', fontSize: '0.69rem', fontWeight: 900, letterSpacing: 1.2, textTransform: 'uppercase' }}>{label}</Typography>
            <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.6 }}>
                <Typography sx={{ color, fontFamily: DIGI, fontSize: '1.25rem', fontWeight: 900, lineHeight: 1.1, textShadow: `0 0 16px ${color}, 0 0 4px ${color}88` }}>{value}</Typography>
                {unit && <Typography sx={{ color: '#94a3b8', fontWeight: 800, fontSize: '0.75rem' }}>{unit}</Typography>}
            </Box>
            {sub && <Typography sx={{ color: '#64748b', fontSize: '0.69rem', fontWeight: 700 }}>{sub}</Typography>}
        </Box>
    );
}

function ArcGauge({ label, value, unit, max, color, compact }: { label?: any; value?: any; unit?: any; max?: any; color?: any; compact?: any }) {
    const R = 62, C = 80, start = -210, sweep = 240;
    const pt = deg => [C + R * Math.cos(deg * Math.PI / 180), C + R * Math.sin(deg * Math.PI / 180)];
    const arc = (a, b) => { const [x1, y1] = pt(a), [x2, y2] = pt(b); return `M ${x1} ${y1} A ${R} ${R} 0 ${b - a > 180 ? 1 : 0} 1 ${x2} ${y2}`; };
    const f = fraction(value, max);
    return (
        <Paper elevation={0} sx={{ p: compact ? 1 : 1.5, borderRadius: 3, textAlign: 'center', background: `radial-gradient(120% 90% at 50% 0%, ${color}40 0%, ${color}10 40%, rgba(15,23,42,0.97) 70%)`, border: `1px solid ${color}66`, boxShadow: `0 0 22px ${color}26, inset 0 1px 0 ${color}55` }}>
            <Typography sx={{ color: '#94a3b8', fontSize: '0.69rem', fontWeight: 900, textTransform: 'uppercase', letterSpacing: 0.8 }}>{label}</Typography>
            <Box sx={{ position: 'relative', width: '100%', maxWidth: compact ? 165 : 190, mx: 'auto' }}>
                {f !== null && f > 0 && <Box sx={{ position: 'absolute', left: '50%', top: '52%', width: '62%', aspectRatio: '1', transform: 'translate(-50%, -50%)', borderRadius: '50%',
                    background: `radial-gradient(circle, ${color}33 0%, transparent 70%)`, '@keyframes gsHalo': { '0%,100%': { opacity: 0.55 }, '50%': { opacity: 1 } }, animation: 'gsHalo 2.6s ease-in-out infinite' }} />}
                <svg viewBox="0 0 160 128" width="100%" role="img" aria-label={`${label} ${format(value)} ${unit}`}>
                    <defs><linearGradient id={`g-${label.replace(/\s/g, '')}`} x1="0" x2="1"><stop offset="0%" stopColor={color} stopOpacity="0.55" /><stop offset="100%" stopColor={color} /></linearGradient></defs>
                    {Array.from({ length: 25 }, (_, i) => { const [x, y] = [C + 74 * Math.cos((start + sweep * i / 24) * Math.PI / 180), C + 74 * Math.sin((start + sweep * i / 24) * Math.PI / 180)];
                        return <circle key={i} cx={x} cy={y} r={i % 6 === 0 ? 1.6 : 0.9} fill={f !== null && i / 24 <= f ? color : '#475569'} opacity={f !== null && i / 24 <= f ? 0.95 : 0.6} />; })}
                    <path d={arc(start, start + sweep)} strokeDasharray={f === null ? '1 20' : undefined} stroke="rgba(100,116,139,0.3)" strokeWidth="11" fill="none" strokeLinecap="round" />
                    {f !== null && f > 0 && <path d={arc(start, start + sweep * Math.max(f, 0.01))} stroke={`url(#g-${label.replace(/\s/g, '')})`} strokeWidth="12" fill="none" strokeLinecap="round"
                        style={{ filter: `drop-shadow(0 0 9px ${color}) drop-shadow(0 0 3px ${color})`, transition: 'all .4s ease' }} />}
                </svg>
                <Box sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pt: 1 }}>
                    <Typography sx={{ color: '#f8fafc', fontFamily: DIGI, fontSize: '1.9rem', fontWeight: 900, lineHeight: 1, textShadow: `0 0 18px ${color}, 0 0 4px ${color}88` }}>{format(value)}</Typography>
                    <Typography sx={{ color, fontWeight: 800, fontSize: '0.8rem', mt: 0.3 }}>{unit}</Typography>
                </Box>
            </Box>
            <Box sx={{ display: 'flex', justifyContent: 'center', gap: 0.75, mt: -0.25, flexWrap: 'wrap' }}>
                <Box sx={{ px: 1, py: 0.2, borderRadius: 99, bgcolor: `${color}26`, border: `1px solid ${color}66` }}>
                    <Typography sx={{ color, fontSize: '0.69rem', fontWeight: 900, letterSpacing: 0.5 }}>{f !== null ? `${Math.round(f * 100)} % of scale` : 'no PLC scale'}</Typography>
                </Box>
                {max ? <Box sx={{ px: 1, py: 0.2, borderRadius: 99, bgcolor: 'rgba(2,6,23,0.6)', border: '1px solid #334155' }}>
                    <Typography sx={{ color: '#94a3b8', fontSize: '0.69rem', fontWeight: 800 }}>0 – {format(max)} {unit}</Typography>
                </Box> : null}
            </Box>
        </Paper>
    );
}

function Tile({ label, value, unit, color, Icon, compact }: { label?: any; value?: any; unit?: any; color?: any; Icon?: any; compact?: any }) {
    return (
        <Paper elevation={0} sx={{ p: compact ? 1.1 : 1.5, borderRadius: 3, display: 'flex', alignItems: 'center', gap: 1.5, minHeight: 0, background: `linear-gradient(110deg, ${color}26 0%, rgba(15,23,42,0.97) 55%)`, border: `1px solid ${color}55`, boxShadow: `0 0 16px ${color}1f`,
            transition: 'border-color .2s', '&:hover': { borderColor: color } }}>
            <Box sx={{ width: compact ? { xs: 38, xl: 48 } : 38, height: compact ? { xs: 38, xl: 48 } : 38, borderRadius: 2.5, display: 'grid', placeItems: 'center', background: `linear-gradient(135deg, ${color}66, ${color}22)`, color: '#fff', flexShrink: 0, boxShadow: `0 0 14px ${color}88` }}><Icon size={21} /></Box>
            <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ color: '#94a3b8', fontSize: '0.69rem', fontWeight: 900, textTransform: 'uppercase', letterSpacing: 0.6 }}>{label}</Typography>
                <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.5 }}>
                    <Typography sx={{ color: '#f8fafc', fontFamily: DIGI, fontSize: compact ? { xs: '1.45rem', xl: '2rem' } : '1.45rem', fontWeight: 900, lineHeight: 1.15, textShadow: `0 0 12px ${color}` }}>{format(value)}</Typography>
                    <Typography sx={{ color, fontWeight: 800, fontSize: '0.78rem' }}>{unit}</Typography>
                </Box>
            </Box>
        </Paper>
    );
}

function ThermalRow({ label, value, max, color }: { label?: any; value?: any; max?: any; color?: any }) {
    const f = fraction(value, max);
    const N = 24;
    const lit = f === null ? 0 : Math.round(f * N);
    return (
        <Box sx={{ display: 'grid', gridTemplateColumns: '86px 1fr 70px', alignItems: 'center', gap: 1.25 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: value !== null ? color : '#475569', boxShadow: value !== null ? `0 0 8px ${color}` : 'none' }} />
                <Typography sx={{ color: '#cbd5e1', fontSize: '0.78rem', fontWeight: 800 }}>{label}</Typography>
            </Box>
            {/* a level strip only against a scale the controller gave */}
            <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${N}, 1fr)`, gap: '3px', height: 14 }}>
                {f !== null && Array.from({ length: N }, (_, i) => {
                    const on = i < lit;
                    return <Box key={i} sx={{ borderRadius: '2px', bgcolor: on ? color : 'rgba(100,116,139,0.22)', opacity: on ? 0.45 + 0.55 * ((i + 1) / Math.max(lit, 1)) : 1,
                        boxShadow: on && i === lit - 1 ? `0 0 10px ${color}, 0 0 3px ${color}` : 'none', transition: 'background-color .3s' }} />;
                })}
            </Box>
            <Box sx={{ justifySelf: 'end', px: 0.9, py: 0.2, borderRadius: 1.5, bgcolor: value !== null ? `${color}22` : 'transparent', border: `1px solid ${value !== null ? `${color}66` : '#334155'}` }}>
                <Typography sx={{ color: '#f8fafc', fontFamily: DIGI, fontWeight: 900, fontSize: '0.92rem', textShadow: `0 0 8px ${color}` }}>{format(value)}<Box component="span" sx={{ color: '#94a3b8', fontSize: '0.69rem', ml: 0.3 }}>°C</Box></Typography>
            </Box>
        </Box>
    );
}

const panelSx = { p: 1.75, borderRadius: 3, bgcolor: 'rgba(30,41,59,0.96)', border: '1px solid #334155' };
const sectionTitle = { display: 'flex', alignItems: 'center', gap: 1, color: '#94a3b8', fontSize: '0.74rem', fontWeight: 900, letterSpacing: 0.9, textTransform: 'uppercase' };

const STATE_ORDER = ['running_loaded', 'running_low_load', 'running_unloaded', 'stopped', 'unknown'];

/** How long this generator has spent in each state, as counted on the edge server. */
function RuntimeLedger({ color, entry, settings }: { color?: any; entry?: any; settings?: any }) {
    if (!entry) return null;
    const totals = entry.totals || {};
    const durations = totals.durations_s || {};
    const observed = Number(totals.observed_s) || 0;
    const energy = Number(totals.energy_kwh);
    const fuel = entry.fuel || {};
    return (
        <Paper elevation={0} sx={{ ...panelSx, px: 1.75, py: 1, flexShrink: 0 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap' }}>
                <Typography sx={sectionTitle}><Clock size={14} color={color} /> Time in each state (edge server)</Typography>
                <Typography sx={{ color: '#64748b', fontSize: '0.69rem', fontWeight: 800 }}>
                    {observed > 0 ? `counted over ${duration(observed)} of observation` : 'nothing counted yet'}
                </Typography>
            </Box>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 0.75, mt: 0.75 }}>
                {STATE_ORDER.map((code) => (
                    <Box key={code} sx={{ px: 0.75, py: 0.5, borderRadius: 1.5, border: `1px solid ${STATE_VIEW[code].color}55`, background: `${STATE_VIEW[code].color}14` }}>
                        <Typography sx={{ color: STATE_VIEW[code].color, fontSize: '0.69rem', fontWeight: 900, letterSpacing: 0.4, textTransform: 'uppercase', lineHeight: 1.2 }}>{STATE_VIEW[code].short}</Typography>
                        <Typography sx={{ color: '#e2e8f0', fontFamily: DIGI, fontWeight: 900, fontSize: '0.8rem', lineHeight: 1.3 }}>{duration(durations[code]) ?? '--'}</Typography>
                    </Box>
                ))}
                <Box sx={{ px: 0.75, py: 0.5, borderRadius: 1.5, border: '1px solid #33415588', background: 'rgba(15,23,42,0.6)' }}>
                    <Typography sx={{ color: '#94a3b8', fontSize: '0.69rem', fontWeight: 900, letterSpacing: 0.4, textTransform: 'uppercase', lineHeight: 1.2 }}>Energy</Typography>
                    <Typography sx={{ color: '#e2e8f0', fontFamily: DIGI, fontWeight: 900, fontSize: '0.8rem', lineHeight: 1.3 }}>
                        {Number.isFinite(energy) ? `${energy.toFixed(energy < 100 ? 2 : 0)} kWh` : '--'}
                    </Typography>
                </Box>
            </Box>
            <Box sx={{ mt: 0.75, display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
                {settings && !settings.low_load_configured && (
                    <Typography sx={{ color: '#fbbf24', fontSize: '0.69rem', fontWeight: 700 }}>
                        Low-load band not reported: no low-load threshold has been entered for this rig.
                    </Typography>
                )}
                {!fuel.available && fuel.reason && (
                    <Typography sx={{ color: '#94a3b8', fontSize: '0.69rem', fontWeight: 700 }}>
                        Fuel use and efficiency not shown: {fuel.reason}
                    </Typography>
                )}
            </Box>
        </Paper>
    );
}


const GENSET_TRENDS = ['active_power_in_use', 'speed', 'generator_current', 'load_percent', 'coolant_temp'];
export default function GenSetHub() {
    const [searchParams, setSearchParams] = useSearchParams();
    const requested = searchParams.get('tab');
    const active = GENERATORS.some((generator) => generator.id === requested) ? requested : 'gs-1';
    const selected = GENERATORS.find((generator) => generator.id === active) || GENERATORS[0];
    const { data: liveData, connectionStatus } = useRealtimeData({ pollingInterval: 2000 });
    const { generators: plantGenerators, settings: plantSettings } = usePowerPlant();
    const data = liveData?.[`gs${active.slice(-1)}`] || {};
    const plantEntry = plantGenerators?.[`gs${active.slice(-1)}`] || null;
    const state = genState(data);
    const liveValues = useMemo(() => Object.entries(data).filter(([key]) => !key.startsWith('_') && key !== 'display_ranges').slice(0, 32), [data]);
    const plcOk = connectionStatus === 'connected';
    const fleet = useMemo(() => {
        const ds = GENERATORS.map(g => liveData?.[`gs${g.id.slice(-1)}`] || {});
        const sum = key => { const v = ds.map(d => number(read(d, key))).filter(x => x !== null); return { v: v.length ? v.reduce((a, b) => a + b, 0) : null, n: v.length }; };
        const kw = sum('active_power_in_use'), kvar = sum('react_power_in_use');
        const states = ds.map(genState);
        return { kw: kw.v, kwN: kw.n, kvar: kvar.v, running: states.filter(isRunning).length, noData: states.filter(x => x.code === 'unknown').length };
    }, [liveData]);
    const selectGenerator = (id) => setSearchParams({ tab: id }, { replace: true });

    const shown = new Set(Object.values(FIELD_ALIASES).flat());
    const others = liveValues.filter(([key, value]) => !shown.has(key) && (typeof value === 'number' || typeof value === 'string')).slice(0, 8);

    // One-screen layout: everything for the selected generator fits the window on a desktop; smaller screens scroll as before.
    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, height: { lg: 'calc(100vh - 150px)' }, minHeight: { lg: 640 } }}>
            {/* generator selector cards (click to select) */}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' }, gap: 1.25, flexShrink: 0 }}>
                {GENERATORS.map((g) => <FleetCardSlim key={g.id} gen={g} data={liveData?.[`gs${g.id.slice(-1)}`] || {}} active={active === g.id} onClick={() => selectGenerator(g.id)} />)}
            </Box>

            <Box sx={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 430px' }, gap: 1.25 }}>
                <Box sx={{ minHeight: 0, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                    {/* selected generator strip */}
                    <Paper elevation={0} sx={{ px: 1.75, py: 1, borderRadius: 3, flexShrink: 0, border: `1px solid ${selected.color}aa`, boxShadow: `0 0 24px ${selected.color}2e`,
                        background: `linear-gradient(100deg, ${selected.color}55 0%, ${selected.color}14 35%, rgba(15,23,42,0.97) 75%)`, ...gridBg,
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap' }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                            <Box sx={{ width: 6, alignSelf: 'stretch', borderRadius: 3, bgcolor: selected.color, boxShadow: `0 0 12px ${selected.color}` }} />
                            <Typography sx={{ color: '#f8fafc', fontSize: '1.7rem', fontWeight: 900, letterSpacing: 1, lineHeight: 1 }}>{selected.title}</Typography>
                            <StatusPill state={state} />
                            <Typography role="status" sx={{ color: plcOk ? '#4ade80' : '#94a3b8', fontSize: '0.7rem', fontWeight: 900, letterSpacing: 0.8 }}>{`PLC ${plcOk ? 'CONNECTED' : 'OFFLINE'}`}</Typography>
                            {(plantEntry?.why || state.why) && (
                                <Typography sx={{ color: '#94a3b8', fontSize: '0.69rem', fontWeight: 700, fontStyle: 'italic' }}>
                                    {plantEntry?.why || state.why}
                                </Typography>
                            )}
                        </Box>
                        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                            {[['Active Power', format(read(data, 'active_power_in_use')), 'kW', Zap, selected.color], ['Frequency', format(read(data, 'frequency')), 'Hz', Activity, selected.color],
                              ['Run Hours', format(read(data, 'run_hours')), 'h', Clock, null], ['Power Exported', format(read(data, 'tot_power_exported')), '', Zap, null]].map(([l, v, u, Icon, c]: any) => (
                                <Box key={l} sx={{ px: 1.25, py: 0.5, borderRadius: 2, minWidth: 118, border: `1px solid ${c ? `${c}77` : '#334155'}`,
                                    background: c ? `linear-gradient(135deg, ${c}30, rgba(15,23,42,0.7))` : 'rgba(15,23,42,0.6)' }} title={l === 'Power Exported' ? 'unit not verified' : undefined}>
                                    <Typography sx={{ ...sectionTitle, fontSize: '0.69rem', gap: 0.5, color: '#cbd5e1' }}><Icon size={12} color={c || '#94a3b8'} />{l}</Typography>
                                    <Typography sx={{ color: '#f8fafc', fontFamily: DIGI, fontWeight: 900, fontSize: '1.1rem', lineHeight: 1.2, textShadow: c ? `0 0 10px ${c}` : 'none' }}>{v}{u && <Box component="span" sx={{ color: '#94a3b8', fontSize: '0.7rem', ml: 0.4 }}>{u}</Box>}</Typography>
                                </Box>
                            ))}
                        </Box>
                    </Paper>

                    <RuntimeLedger color={selected.color} entry={plantEntry} settings={plantSettings} />

                    {/* primary gauges */}
                    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 1fr))' }, gap: 1.25, flexShrink: 0 }}>
                        {GAUGES.map(([label, key, unit, color]) => <ArcGauge key={key} compact label={label} unit={unit} color={color} value={number(read(data, key))} max={rangeMax(data, key)} />)}
                    </Box>

                    {/* electrical / engine tiles + temperatures */}
                    <Box sx={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) minmax(0, 1.15fr)' }, gap: 1.25 }}>
                        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gridAutoRows: '1fr', gap: 1 }}>
                            {ELECTRICAL.map(([label, key, unit, color, Icon]: any) => <Tile key={key} compact label={label} unit={unit} color={color} Icon={Icon} value={number(read(data, key))} />)}
                        </Box>
                        <Paper elevation={0} sx={{ ...panelSx, p: 1.5, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                            <Typography sx={sectionTitle}><Thermometer size={16} color="#fb923c" /> Temperatures</Typography>
                            <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', gap: 0.75, mt: 1.5 }}>
                                {THERMAL.filter(([, key]) => number(read(data, key)) !== null).map(([label, key, color]) => <ThermalRow key={key} label={label} color={color} value={number(read(data, key))} max={rangeMax(data, key)} />)}
                            </Box>
                            {THERMAL.some(([, key]) => number(read(data, key)) === null) && <Typography sx={{ color: '#94a3b8', fontSize: '0.75rem', mt: 0.75 }}>
                                Not reported by this controller: {THERMAL.filter(([, key]) => number(read(data, key)) === null).map(([label]) => label.toLowerCase()).join(', ')}.</Typography>}
                            {others.length > 0 && <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 0.75, pt: 0.75, borderTop: '1px solid #334155' }}>
                                {others.map(([key, value]: any) => <Typography key={key} sx={{ color: '#94a3b8', fontSize: '0.69rem', fontWeight: 800 }}>
                                    {key.replace(/_/g, ' ').replace('apparant', 'apparent')}: <Box component="span" sx={{ color: '#f1f5f9', fontFamily: DIGI }}>{typeof value === 'number' ? format(value) : value}</Box></Typography>)}
                            </Box>}
                        </Paper>
                    </Box>
                </Box>

                {/* Recorded trend of the selected generator, read from its own controller's history */}
                <Box sx={{ minHeight: { xs: 460, lg: 0 }, overflowY: 'auto' }}><PowerPackTrends key={active} id={active.slice(-1)} title={`${selected.title} trends`} defaults={GENSET_TRENDS} /></Box>
            </Box>
        </Box>
    );
}
