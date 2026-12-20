import React, { useState, useEffect, useRef, useMemo } from 'react';
import { AreaChart, Area, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, BarChart, Bar, Cell, PieChart, Pie, Legend, LabelList } from 'recharts';
import { Flame, AlertTriangle, Zap, Target, X, RefreshCw, ChevronRight, Activity, Settings, ArrowDownCircle, MapPin } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getRigData, peekRigData, getRigHistory, getRigHistoryRange, getModbusDevices, getPreference, setPreference, writeModbusCoil, writeModbusFloat } from '../api';
import RadialGauge from '../components/RadialGauge';
import { availableTelemetry, formatReading, slipsState, withHistoryGaps } from '../telemetry';
import { ResponsiveGridLayout } from 'react-grid-layout';
import SinglePointModal from '../components/SinglePointModal';
import ParameterSettingsModal, { getAlarmColorClass } from '../components/ParameterSettingsModal';
import NumericKeypad from '../components/NumericKeypad';
import { canAccessCalibration, getStoredRole, isViewer } from '../auth';
import { formatPressure, readBarrierStatus, readLiveNumber } from '../bopStatus';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import './ViewerTwinPolish.css';

// Reusable Card component (dark glass panel with a lit title bar)
const CARD_STYLE = {
    background: 'linear-gradient(165deg, #16223b 0%, #0f172a 48%, #0b1120 100%)',
    border: '1px solid rgba(56,189,248,0.18)',
    borderRadius: 16,
    boxShadow: '0 12px 28px -14px rgba(0,0,0,0.85), 0 0 0 1px rgba(15,23,42,0.6), inset 0 1px 0 rgba(255,255,255,0.05)',
};
const Card = React.forwardRef(({ title, children, className = '', contentClassName = '', style, customHeader, dragEnabled = false, ...props }, ref) => (
    <div ref={ref} style={{ ...CARD_STYLE, ...style }} className={`vt-card flex flex-col overflow-hidden ${className}`} {...props}>
        <div aria-hidden="true" style={{ position: 'absolute', top: 0, left: '12%', right: '12%', height: 1, background: 'linear-gradient(90deg, transparent, rgba(56,189,248,0.75), transparent)', pointerEvents: 'none' }} />
        {title && (
            <div className="vt-card-head flex items-center justify-center gap-2.5 relative group" style={{ padding: '8px 10px',
                background: 'linear-gradient(90deg, rgba(56,189,248,0.10), rgba(56,189,248,0.02) 30%, rgba(56,189,248,0.02) 70%, rgba(56,189,248,0.10))',
                borderBottom: '1px solid rgba(56,189,248,0.16)' }}>
                <span aria-hidden="true" style={{ width: 22, height: 2, borderRadius: 2, background: 'linear-gradient(90deg, transparent, #38bdf8)', boxShadow: '0 0 6px #38bdf8' }} />
                <span style={{ color: '#dbeafe', fontSize: 15, fontWeight: 800, letterSpacing: '0.2em', textTransform: 'uppercase', textShadow: '0 0 10px rgba(56,189,248,0.35)' }}>{title}</span>
                <span aria-hidden="true" style={{ width: 22, height: 2, borderRadius: 2, background: 'linear-gradient(270deg, transparent, #38bdf8)', boxShadow: '0 0 6px #38bdf8' }} />
            </div>
        )}
        <div className={`p-4 flex-1 flex flex-col min-h-0 relative ${contentClassName}`}>
            {children}
        </div>
    </div>
));

// KPI Card for the left column, supports grid layout props
const KPICard = React.forwardRef(({ title, value, subtitle, valueColor = 'text-white', className = '', style, ...props }, ref) => (
    <div ref={ref} style={style} className={`bg-[#1a1c23] border border-white/5 rounded-xl flex flex-col items-center justify-center shadow-lg transition-colors ${className}`} {...props}>
        <span className="text-sm text-gray-400 font-bold mb-2 text-center uppercase">{title}</span>
        <span className={`text-4xl font-bold font-sans tabular-nums ${valueColor}`}>{value}</span>
        {subtitle && <span className="text-xs text-gray-500 mt-1">{subtitle}</span>}
    </div>
));

// Animated progress bar with high-fidelity glow effect
const ProgressBar = ({ title, value, max, displayValue, gradient, glowColor = 'rgba(6,182,212,0.3)' }) => {
    const percent = Math.min(100, Math.max(0, (value / max) * 100));
    const isActive = value > 0;
    return (
        <div className="w-full mb-1 group">
            <div className="flex justify-between items-baseline mb-1 px-1">
                <span className="text-[9px] font-black text-gray-500 uppercase tracking-[0.2em]">{title}</span>
                <span className={`text-xl font-sans tabular-nums font-black text-white ${isActive ? 'text-glow-green' : ''} drop-shadow-lg`}>{displayValue}</span>
            </div>
            <div className="h-2.5 w-full bg-slate-900/90 rounded-full overflow-hidden relative border border-white/5">
                <div 
                    className={`h-full bg-gradient-to-r ${gradient} rounded-full transition-all duration-1000 ease-in-out relative`}
                    style={{ 
                        width: `${percent}%`,
                        boxShadow: isActive ? `0 0 15px ${glowColor}, 0 0 5px ${glowColor}` : 'none'
                    }}
                >
                    {isActive && (
                        <>
                            <div className="absolute inset-0 bg-gradient-to-r from-white/0 via-white/20 to-white/0 animate-pulse rounded-full" />
                            <div className="absolute right-0 top-0 bottom-0 w-1 bg-white/60 blur-[2px]" />
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

function useActualContainerDimensions() {
    const [dimensions, setDimensions] = useState(() => ({
        width: typeof window === 'undefined' ? 1200 : Math.max(320, window.innerWidth),
        height: typeof window === 'undefined' ? 700 : Math.max(480, window.innerHeight),
    }));
    const ref = useRef(null);
    const [isMeasured, setIsMeasured] = useState(false);
    useEffect(() => {
        if (!ref.current) return;
        const observer = new ResizeObserver((entries) => {
            if (entries && entries.length > 0) {
                setDimensions({
                    width: Math.max(320, Math.floor(entries[0].contentRect.width)),
                    height: Math.max(320, Math.floor(entries[0].contentRect.height)),
                });
                setIsMeasured(true);
            }
        });
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, []);
    return { ref, isMeasured, ...dimensions };
}

const TWIN_LAYOUT_STORAGE_KEY = 'drillingTwinLayout_viewer_v5';
const TWIN_UNIT_STORAGE_KEY = 'drillingTwinUnits_v1';
const TWIN_TREND_SELECTION_KEY = 'drillingTwinTrendSelection_v1';
const UNIT_FAMILIES = {
    pressure: [
        { unit: 'psi', factor: 1 },
        { unit: 'bar', factor: 1 / 14.5037738 },
        { unit: 'kPa', factor: 6.89475729 },
    ],
    length: [
        { unit: 'm', factor: 1 },
        { unit: 'ft', factor: 3.280839895 },
    ],
    rate: [
        { unit: 'm/hr', factor: 1 },
        { unit: 'ft/hr', factor: 3.280839895 },
    ],
    hookload: [
        { unit: 'ton', factor: 1 },
        { unit: 'klbf', factor: 2.20462262 },
    ],
    flow: [
        { unit: 'L/min', factor: 1 },
        { unit: 'gpm', factor: 0.264172052 },
    ],
    torque: [
        { unit: 'ft-lbf', factor: 1 },
        { unit: 'kN·m', factor: 737.562149 },
    ],
    volume: [
        { unit: 'm³', factor: 1 },
        { unit: 'bbl', factor: 6.28981077 },
    ],
};

function getUnitFamily(unit) {
    const normalized = String(unit || '').toLowerCase().replaceAll(' ', '');
    if (['psi', 'bar', 'kpa'].includes(normalized)) return UNIT_FAMILIES.pressure;
    if (['m', 'ft'].includes(normalized)) return UNIT_FAMILIES.length;
    if (['m/hr', 'ft/hr', 'm/h', 'ft/h'].includes(normalized)) return UNIT_FAMILIES.rate;
    if (['ton', 'tons', 't', 'klbf'].includes(normalized)) return UNIT_FAMILIES.hookload;
    if (['l/min', 'lpm', 'gpm'].includes(normalized)) return UNIT_FAMILIES.flow;
    if (['m3', 'm³', 'bbl'].includes(normalized)) return UNIT_FAMILIES.volume;
    if (['ft-lbf', 'kn·m', 'knm'].includes(normalized)) return UNIT_FAMILIES.torque;
    return [];
}

function convertUnitValue(value, sourceUnit, targetUnit) {
    if (value == null || !Number.isFinite(Number(value)) || !targetUnit) return value;
    const family = getUnitFamily(sourceUnit);
    const normalize = unit => String(unit).toLowerCase().replaceAll(' ', '').replace('m3', 'm³').replace('lpm', 'l/min').replace('m/h', 'm/hr').replace('ft/h', 'ft/hr');
    const source = family.find(option => normalize(option.unit) === normalize(sourceUnit));
    const target = family.find(option => normalize(option.unit) === normalize(targetUnit));
    if (!source || !target) return Number(value);
    return Number(value) / source.factor * target.factor;
}

function UnitMenu({ sourceUnit, value, onChange, onClose }) {
    const options = getUnitFamily(sourceUnit);
    if (options.length < 2) return null;
    return (
        <div className="absolute right-2 top-2 z-40 min-w-28 rounded-lg border border-cyan-500/40 bg-[#07111d] p-2 shadow-2xl" onClick={event => event.stopPropagation()}>
            <label className="mb-1 block text-[9px] font-black uppercase tracking-wider text-slate-400">Display unit</label>
            <select
                autoFocus
                value={value || sourceUnit}
                onChange={event => { onChange(event.target.value); onClose(); }}
                onBlur={onClose}
                className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs font-bold text-cyan-200 outline-none focus:border-cyan-400"
            >
                {options.map(option => <option key={option.unit} value={option.unit}>{option.unit}</option>)}
            </select>
        </div>
    );
}

// Keep the Viewer Twin warm while the user navigates to other pages. The live
// requests still refresh normally; this only prevents an empty dashboard flash.
const viewerTwinCache = {
    data: {},
    history: [],
    widgets: null,
};

function getHistoryNumber(row, keys) {
    for (const key of keys) {
        const value = row?.[key];
        if (value != null && value !== '' && !Number.isNaN(Number(value))) {
            return Number(value);
        }
    }
    return null;
}

function withLivePoint(points, livePoint) {
    const base = Array.isArray(points) ? points.slice(-299) : [];
    return [...base, { idx: base.length, ...livePoint }];
}

function reindexTrend(points) {
    return points.map((point, index) => ({ ...point, idx: index }));
}

function nearlyEqual(a, b, epsilon = 0.15) {
    return Math.abs(Number(a || 0) - Number(b || 0)) <= epsilon;
}

function normalizeTrendValue(value, digits = 1) {
    const num = value == null ? NaN : Number(value);
    if (!Number.isFinite(num)) return null;
    return Number(num.toFixed(digits));
}

function formatTrendTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Time unavailable';
    return date.toLocaleString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
}

function TrendTooltip({ active, payload, metricLabel }) {
    if (!active || !payload?.length) return null;

    const point = payload[0].payload;
    const reading = Number(payload[0].value || 0).toLocaleString();
    const metric = metricLabel?.replace(' - Last 6 Hours', '') || 'Reading';

    return (
        <div className="min-w-[142px] rounded-lg border border-emerald-400/20 bg-[#07111d]/95 px-2.5 py-1.5 text-[11px] shadow-xl">
            <div className="flex items-center justify-between gap-3">
                <span className="font-black uppercase tracking-[0.12em] text-slate-500">Time</span>
                <span className="font-bold text-slate-200">{formatTrendTime(point?.time)}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
                <span className="font-black uppercase tracking-[0.08em] text-slate-500">{metric}</span>
                <span className="font-black" style={{ color: payload[0].color || '#38bdf8' }}>{reading}</span>
            </div>
        </div>
    );
}

function getHookloadValue(row) {
    return normalizeTrendValue(getHistoryNumber(row, ['HookLoad', 'WOH', 'HOOKLOAD', 'WeightOnHook']), 1);
}

function getWobValue(row) {
    return normalizeTrendValue(getHistoryNumber(row, ['WeightOnBit', 'WOB', 'WEIGHTONBIT']), 1);
}

function getStandpipePressureValue(row) {
    return normalizeTrendValue(getHistoryNumber(row, ['StandpipePressure', 'STP_PRS', 'Standpipe Pressure', 'PUMPPRESSURE', 'PumpPressure']), 0);
}

function stabilizeTrendSeries(points) {
    return withHistoryGaps(points.map(point => ({ ...point, timestamp: Date.parse(point.time) })), 45000)
        .map((point, idx) => ({ ...point, idx, time: new Date(point.timestamp).toISOString() }));
}

function areSimpleObjectsEqual(prev, next) {
    if (prev === next) return true;
    if (!prev || !next) return false;

    const prevKeys = Object.keys(prev);
    const nextKeys = Object.keys(next);

    if (prevKeys.length !== nextKeys.length) return false;

    for (const key of prevKeys) {
        if (!(key in next)) return false;
        if (prev[key] !== next[key]) return false;
    }

    return true;
}

function areHistoryRowsEqual(prev, next) {
    if (prev === next) return true;
    if (!Array.isArray(prev) || !Array.isArray(next)) return false;
    if (prev.length !== next.length) return false;

    for (let i = 0; i < prev.length; i += 1) {
        if (!areSimpleObjectsEqual(prev[i], next[i])) return false;
    }

    return true;
}

function getCurrentHookload(row) {
    return getHookloadValue(row);
}

function getCurrentStandpipePressure(row) {
    return getStandpipePressureValue(row);
}

const VIEWER_TREND_HISTORY_FIELDS = [
    'HookLoad', 'WOH', 'HOOKLOAD', 'WeightOnHook',
    'WeightOnBit', 'WOB', 'WEIGHTONBIT',
    'StandpipePressure', 'STP_PRS', 'Standpipe Pressure', 'PUMPPRESSURE', 'PumpPressure',
    'RPM', 'RotaryRPM', 'ROT_RPM', 'Torque', 'ROT_TORQUE', 'RotaryTorque',
    'ROP', 'RateOfPenetration'
];

function MiniTrend({ data, dataKey, lineColor, glowColor, label, className = '', compact = false }) {
    return (
        <div className={`relative ${compact ? 'h-[54px] rounded-xl px-1 py-1' : 'h-[72px] rounded-2xl px-1.5 py-1.5'} border border-emerald-400/15 overflow-hidden shadow-[inset_0_0_32px_rgba(34,197,94,0.06),0_0_18px_rgba(15,23,42,0.35)] ${className}`}>
            <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(255,255,255,0.02),rgba(255,255,255,0))]" />
            {label && (
                <div className={`pointer-events-none absolute left-3 ${compact ? 'top-1' : 'top-2'} z-10 text-[9px] font-black uppercase tracking-[0.15em] text-slate-400`}>
                    {label}
                </div>
            )}
            <div className={`h-full ${compact ? 'pt-3' : 'pt-4'}`}>
            <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data} margin={{ top: 4, right: 2, left: 2, bottom: 1 }}>
                    <defs>
                        <filter id={`trendGlow-${dataKey}`} x="-50%" y="-50%" width="200%" height="200%">
                            <feGaussianBlur stdDeviation="2.8" result="blur" />
                            <feMerge>
                                <feMergeNode in="blur" />
                                <feMergeNode in="SourceGraphic" />
                            </feMerge>
                        </filter>
                        <linearGradient id={`trendFill-${dataKey}`} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={lineColor} stopOpacity={0.24} />
                            <stop offset="70%" stopColor={lineColor} stopOpacity={0.06} />
                            <stop offset="100%" stopColor={lineColor} stopOpacity={0} />
                        </linearGradient>
                    </defs>
                    <XAxis dataKey="idx" hide />
                    <YAxis hide domain={['auto', 'auto']} />
                    <Tooltip
                        content={<TrendTooltip metricLabel={label} />}
                    />
                    <Area
                        type="monotone"
                        dataKey={dataKey}
                        stroke="none"
                        fill={`url(#trendFill-${dataKey})`}
                        isAnimationActive={false}
                    />
                    <Line
                        type="monotone"
                        dataKey={dataKey}
                        stroke={lineColor}
                        strokeWidth={2.4}
                        dot={false}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        style={{ filter: `drop-shadow(0 0 8px ${glowColor || lineColor})` }}
                        isAnimationActive={false}
                        activeDot={{ r: 3.5, fill: lineColor, stroke: '#dcfce7', strokeWidth: 1.2 }}
                    />
                </LineChart>
            </ResponsiveContainer>
            </div>
        </div>
    );
}

function mergeWidgetsWithSavedLayout(defaultWidgets) {
    // Viewer layout is read-only; use one canonical arrangement so stale saved
    // coordinates cannot overlap or strand cards after dashboard updates.
    return defaultWidgets;
}

export default function ViewerTwin() {
    const navigate = useNavigate();
    const [displayUnits, setDisplayUnits] = useState(() => {
        try { return JSON.parse(localStorage.getItem(TWIN_UNIT_STORAGE_KEY) || '{}'); }
        catch { return {}; }
    });
    const [activeUnitMenu, setActiveUnitMenu] = useState(null);
    const [realData, setRealData] = useState(() => viewerTwinCache.data || peekRigData());
    const [history, setHistory] = useState(viewerTwinCache.history);
    const [hookloadLiveTrend, setHookloadLiveTrend] = useState([]);
    const [pressureLiveTrend, setPressureLiveTrend] = useState([]);
    const [drillingTrendRange, setDrillingTrendRange] = useState('1h');
    const [trendSettingsOpen, setTrendSettingsOpen] = useState(false);
    const [customTrendStart, setCustomTrendStart] = useState('');
    const [customTrendEnd, setCustomTrendEnd] = useState('');
    const [customTrendRange, setCustomTrendRange] = useState(null);
    const [customTrendError, setCustomTrendError] = useState('');
    const [visibleDrillingTrends, setVisibleDrillingTrends] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(TWIN_TREND_SELECTION_KEY));
            if (saved && typeof saved === 'object' && !Array.isArray(saved)) return saved;
        } catch { /* Use the default selection if saved settings are invalid. */ }
        return { rpm: true, torque: true, wob: true, rop: true };
    });
    useEffect(() => {
        try { localStorage.setItem(TWIN_TREND_SELECTION_KEY, JSON.stringify(visibleDrillingTrends)); }
        catch { /* The chart remains usable if browser storage is unavailable. */ }
    }, [visibleDrillingTrends]);
    const [daqTrendRegisters, setDaqTrendRegisters] = useState([]);
    const [selectedTrendHistory, setSelectedTrendHistory] = useState([]);
    const [trendConfigError, setTrendConfigError] = useState('');
    useEffect(() => {
        let active = true;
        const load = () => getModbusDevices().then(devices => {
            if (!active) return;
            const daq = (Array.isArray(devices) ? devices : []).filter(device => String(device.device_type || device.type || '').toLowerCase().replace(/[^a-z0-9]/g, '') === 'daq10');
            setDaqTrendRegisters(daq.flatMap(device => device.registers || []).filter(register => register.field_name));
            setTrendConfigError(daq.length ? '' : 'No DAQ-10 device configured.');
        }).catch(() => { if (active) setTrendConfigError('DAQ-10 configuration unavailable'); });
        load();
        const timer = setInterval(load, 30000);
        return () => { active = false; clearInterval(timer); };
    }, []);
    const trendMetrics = useMemo(() => {
        const base = [
            { key: 'rpm', label: 'Rot. RPM', unit: 'rpm', color: '#22d3ee', aliases: ['RPM', 'RotaryRPM', 'ROT_RPM'] },
            { key: 'torque', label: 'Rot. Torque', unit: 'kN·m', color: '#facc15', aliases: ['Torque', 'ROT_TORQUE', 'RotaryTorque'] },
            { key: 'wob', label: 'WOB', unit: 'ton', color: '#22c55e', aliases: ['WeightOnBit', 'WOB', 'WEIGHTONBIT'] },
            { key: 'rop', label: 'ROP', unit: 'm/hr', color: '#e879f9', aliases: ['ROP', 'RateOfPenetration'] },
        ];
        const known = new Set(base.flatMap(metric => metric.aliases.map(alias => alias.toUpperCase())));
        const colors = ['#fb923c', '#a78bfa', '#2dd4bf', '#fb7185', '#60a5fa', '#a3e635'];
        daqTrendRegisters.forEach(reg => { const name = reg.field_name.trim(); if (name && !known.has(name.toUpperCase())) { known.add(name.toUpperCase()); base.push({ key: `daq:${name}`, label: name, unit: reg.unit || '', color: colors[base.length % colors.length], aliases: [name] }); } });
        return base;
    }, [daqTrendRegisters]);
    const [isSinglePointModalOpen, setIsSinglePointModalOpen] = useState(false);
    const [bgTheme, setBgTheme] = useState(() => {
        return localStorage.getItem('drillbit_twin_bg_theme') || '#0b0c10';
    });
    const latestDataRef = useRef(viewerTwinCache.data);
    const latestHistoryRef = useRef(viewerTwinCache.history);
    const liveFetchInFlightRef = useRef(false);
    const historyFetchInFlightRef = useRef(false);

    useEffect(() => {
        const handleThemeChange = () => {
            setBgTheme(localStorage.getItem('drillbit_twin_bg_theme') || '#0b0c10');
        };
        window.addEventListener('bg_theme_changed', handleThemeChange);
        return () => window.removeEventListener('bg_theme_changed', handleThemeChange);
    }, []);

    const data = availableTelemetry(realData) || {};
    const selectedUnit = (key, sourceUnit) => displayUnits[key] || sourceUnit;
    const valueInUnit = (key, value, sourceUnit) => convertUnitValue(value, sourceUnit, selectedUnit(key, sourceUnit));
    const updateDisplayUnit = (key, unit) => {
        setDisplayUnits(current => {
            const next = { ...current, [key]: unit };
            localStorage.setItem(TWIN_UNIT_STORAGE_KEY, JSON.stringify(next));
            return next;
        });
    };

    // Twinstop and Air Pressure Safety Alarms
    const livePopups = [];
    const bhVal = data.BlockPosition || data.BLOCK_POS || data.BLOCK_HEIGHT || 0;
    const crownLimitVal = data.Crownomatic || 0;
    const floorLimitVal = data.Flooromatic || 0;
    const offsetVal = data.AlarmOffset || 0;
    const airPressureVal = data.rap || 0;
    const airPressureSetPointVal = data.AirPressureSetPoint || 0;

    // 1. Crownomatic Setpoint => BH (Crown saver ON)
    if (crownLimitVal > 0 && bhVal >= crownLimitVal) {
        livePopups.push({
            id: 'crown_on',
            type: 'critical',
            title: 'Crown saver ON',
            message: `Block Height (${bhVal.toFixed(2)}m) has reached or exceeded the Crownomatic setpoint (${crownLimitVal.toFixed(2)}m)!`
        });
    }
    // 2. Alarm Offset => BH (CROWN SAVER alert)
    else if (crownLimitVal > 0 && offsetVal > 0 && bhVal >= (crownLimitVal - offsetVal)) {
        livePopups.push({
            id: 'crown_alert',
            type: 'warning',
            title: 'CROWN SAVER alert',
            message: `Block Height (${bhVal.toFixed(2)}m) has reached the warning zone (${(crownLimitVal - offsetVal).toFixed(2)}m)!`
        });
    }

    // 3. Flooromatic Setpoint =< BH (Floor saver ON)
    if (floorLimitVal > 0 && bhVal <= floorLimitVal) {
        livePopups.push({
            id: 'floor_on',
            type: 'critical',
            title: 'Floor saver ON',
            message: `Block Height (${bhVal.toFixed(2)}m) has reached or fallen below the Flooromatic setpoint (${floorLimitVal.toFixed(2)}m)!`
        });
    }
    // 4. Alarm Offset =< BH (Floor saver alert)
    else if (floorLimitVal > 0 && offsetVal > 0 && bhVal <= (floorLimitVal + offsetVal)) {
        livePopups.push({
            id: 'floor_alert',
            type: 'warning',
            title: 'Floor saver alert',
            message: `Block Height (${bhVal.toFixed(2)}m) has reached the warning zone (${(floorLimitVal + offsetVal).toFixed(2)}m)!`
        });
    }

    // 5. Air Pressure Setpoint =< Air Pressure (Rig air pressure low)
    if (airPressureSetPointVal > 0 && airPressureVal > 0 && airPressureVal <= airPressureSetPointVal) {
        livePopups.push({
            id: 'air_low',
            type: 'critical',
            title: 'Rig air pressure low',
            message: `Air Pressure (${airPressureVal.toFixed(1)} psi) is below or equal to setpoint (${airPressureSetPointVal.toFixed(1)} psi)!`
        });
    }

    const activePopupsToShow = livePopups;
    // Universal alarm config popup G set to { paramKey, label, unit, defaultMax } to open
    const [activeConfigParam, setActiveConfigParam] = useState(null);
    const role = getStoredRole();
    const calibrationEnabled = canAccessCalibration(role);
    const canConfigure = !isViewer(role); // viewer: read-only, cannot set alarm thresholds
    const canEditLayout = false;
    const { ref: containerRef, isMeasured: isGridMeasured, width: containerWidth, height: containerHeight } = useActualContainerDimensions();
    const calculatedRowHeight = useMemo(() => {
        const isCompact = containerWidth < 768;
        const layoutRows = isCompact ? 25 : containerWidth < 1200 ? 20 : 10;
        const availableHeight = Math.max(320, containerHeight - (layoutRows - 1) * 4);
        const calculated = Math.floor(availableHeight / layoutRows);
        // Keep a readable minimum and scroll vertically on smaller displays.
        return isCompact
            ? Math.max(48, Math.min(64, calculated))
            : Math.max(56, Math.min(96, calculated));
    }, [containerHeight, containerWidth]);
    
    // Initial default widget configuration - perfectly matching the requested layout proportions
    const defaultWidgets = [
        { id: 'twinstop', i: 'twinstop', type: 'Graphic', title: 'TWINSTOP', x: 0, y: 0, w: 2, h: 4, minW: 2, minH: 3 },
        { id: 'mudPump', i: 'mudPump', type: 'PumpPanel', title: 'MUD PUMP', x: 2, y: 0, w: 6, h: 4, minW: 3, minH: 3 },
        { id: 'hookload', i: 'hookload', type: 'Gauge', title: 'HOOKLOAD', x: 8, y: 0, w: 4, h: 4, minW: 2, minH: 3, dataKey: 'HookLoad', subKey: 'WOV' },
        
        { id: 'bop', i: 'bop', type: 'BOPStatus', title: 'BOP STATUS', x: 3, y: 7, w: 4, h: 3, minW: 2, minH: 2,
          params: [
              { label: 'ANNULAR', key: 'AnnularPressure', color: 'purple', unit: 'psi' },
              { label: 'ACCUM', key: 'AccumPressure', color: 'sky', unit: 'psi' },
              { label: 'MANIFOLD', key: 'ManifoldPressure', color: 'violet', unit: 'psi' }
          ]
        },
        { id: 'drillingTrend', i: 'drillingTrend', type: 'DrillingTrend', title: 'DRILLING TRENDS', x: 7, y: 4, w: 5, h: 6, minW: 3, minH: 2 },
        { id: 'keyParams', i: 'keyParams', type: 'StatusGrid', title: 'KEY PARAMETERS', x: 3, y: 4, w: 4, h: 3, minW: 2, minH: 2, 
          params: [
              { label: 'ROT.RPM', key: 'RPM', color: 'cyan', icon: 'Activity', unit: '' },
              { label: 'ROT.TORQUE', key: 'Torque', color: 'amber', icon: 'Settings', unit: 'kNm' },
              { label: 'Air Pressure', key: 'rap', color: 'violet', icon: 'Zap', unit: 'psi' },
              { label: 'TLP TORQUE', key: 'Pipe Torque', color: 'rose', icon: 'Settings', unit: 'ft-lbf', defaultMax: 5000 },
              { label: 'TRIP TANK', key: 'TripTank1', color: 'rose', unit: 'm³', defaultMax: 20 },
              { label: 'TOTAL VOL.', key: 'TotalVolume', color: 'blue', unit: 'm³', defaultMax: 800 },
              { label: 'GAIN/LOSS', key: 'GainLoss', color: 'amber', unit: 'bbl', defaultMax: 50 },
              { label: 'FLOW IN', key: 'FlowRate', color: 'sky', unit: 'gpm', defaultMax: 1200 },
              { label: 'FLOW OUT', key: 'FlowOutPercent', color: 'emerald', unit: '%', defaultMax: 100 }
          ]
        },

        { id: 'powerPack', i: 'powerPack', type: 'PowerGrid', title: 'POWER PACK', x: 0, y: 7, w: 3, h: 3, minW: 2, minH: 2 },
        { id: 'gas', i: 'gas', type: 'StatusGrid', title: 'GAS MONITORING', x: 0, y: 4, w: 3, h: 3, minW: 2, minH: 2,
          params: [
              { label: 'LEL SS', key: 'LELGasSS', color: 'cyan', icon: 'Flame', unit: '%' },
              { label: 'LEL BN', key: 'LELGasBN', color: 'emerald', icon: 'Flame', unit: '%' },
              { label: 'H2S SS', key: 'H2SGasSS', color: 'amber', icon: 'AlertTriangle', unit: 'ppm' },
              { label: 'H2S BN', key: 'H2SGasBN', color: 'rose', icon: 'AlertTriangle', unit: 'ppm' }
          ]
        }
    ];

    console.log("= MISSION CONTROL UI v22 ACTIVE");
    
    const [widgets, setWidgets] = useState(() => viewerTwinCache.widgets || defaultWidgets);
    const isLayoutLoadedRef = useRef(false);

    useEffect(() => {
        const loadLayout = async () => {
            try {
                const saved = await getPreference(TWIN_LAYOUT_STORAGE_KEY);
                if (saved && Array.isArray(saved)) {
                    const nextWidgets = mergeWidgetsWithSavedLayout(defaultWidgets, saved);
                    viewerTwinCache.widgets = nextWidgets;
                    setWidgets(nextWidgets);
                }
            } catch (e) {
                console.error('Failed to fetch viewer layout from server', e);
            } finally {
                isLayoutLoadedRef.current = true;
            }
        };

        loadLayout();
    }, []);

    useEffect(() => {
        let ws;
        let reconnectTimeout;
        let isDestroyed = false;

        const connect = () => {
            if (isDestroyed) return;
            const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const host = window.location.host;
            const token = localStorage.getItem('token');
            if (!token) return;

            ws = new WebSocket(`${protocol}//${host}/ws/realtime?token=${token}`);

            ws.onmessage = (event) => {
                try {
                    const message = JSON.parse(event.data);
                    if (message._type === 'preference_updated' && message.key === TWIN_LAYOUT_STORAGE_KEY) {
                        const nextWidgets = mergeWidgetsWithSavedLayout(defaultWidgets, message.value);
                        viewerTwinCache.widgets = nextWidgets;
                        setWidgets(nextWidgets);
                    }
                } catch (err) {
                    // Ignore parse errors
                }
            };

            ws.onclose = () => {
                if (!isDestroyed) {
                    reconnectTimeout = setTimeout(connect, 3000);
                }
            };

            ws.onerror = () => {
                if (ws) ws.close();
            };
        };

        connect();

        return () => {
            isDestroyed = true;
            if (ws) ws.close();
            if (reconnectTimeout) clearTimeout(reconnectTimeout);
        };
    }, []);

    const gridLayoutItems = widgets.map(widget => ({
        ...widget,
        static: !canEditLayout,
        isDraggable: canEditLayout,
        isResizable: canEditLayout,
        resizeHandles: canEditLayout ? ['s', 'e', 'se'] : [],
    }));

    const responsiveLayouts = useMemo(() => {
        const byId = new Map(gridLayoutItems.map((item) => [item.i, item]));
        const item = (id, x, y, w, h) => ({ ...byId.get(id), x, y, w, h });

        const tablet = [
            item('twinstop', 0, 0, 2, 4),
            item('hookload', 2, 0, 4, 4),
            item('mudPump', 0, 4, 6, 4),
            item('bop', 3, 16, 3, 4),
            item('keyParams', 3, 8, 3, 4),
            item('drillingTrend', 0, 12, 6, 4),
            item('powerPack', 0, 16, 3, 4),
            item('gas', 0, 8, 3, 2),
        ];

        const compact = [
            item('twinstop', 0, 0, 4, 4),
            item('hookload', 0, 4, 4, 4),
            item('mudPump', 0, 8, 4, 4),
            item('bop', 0, 23, 4, 2),
            item('keyParams', 0, 14, 4, 3),
            item('drillingTrend', 0, 17, 4, 4),
            item('powerPack', 0, 21, 4, 2),
            item('gas', 0, 12, 4, 2),
        ];

        return {
            lg: gridLayoutItems,
            md: tablet,
            sm: tablet,
            xs: compact,
            xxs: compact,
        };
    }, [gridLayoutItems]);

    const onLayoutChange = (currentLayout, allLayouts) => {
        setWidgets((prev) => {
            const targetLayout = allLayouts?.lg || currentLayout;
            const nextWidgets = prev.map((w) => {
                const layoutItem = targetLayout.find((l) => l.i === w.i);
                return layoutItem ? { ...w, ...layoutItem } : w;
            });

            if (canEditLayout && isLayoutLoadedRef.current) {
                const layoutSnapshot = nextWidgets.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }));
                setPreference(TWIN_LAYOUT_STORAGE_KEY, layoutSnapshot).catch((e) => console.error('Failed to sync viewer layout', e));
            }

            viewerTwinCache.widgets = nextWidgets;

            return nextWidgets;
        });
    };

    useEffect(() => {
        const fetch = async () => {
            if (liveFetchInFlightRef.current) return;
            liveFetchInFlightRef.current = true;
            try {
                const rigData = await getRigData();
                if (rigData && !rigData.error) {
                    if (!areSimpleObjectsEqual(latestDataRef.current, rigData)) {
                        latestDataRef.current = rigData;
                        viewerTwinCache.data = rigData;
                        setRealData(rigData);
                    }
                }
            } catch (error) {
                // handle error
            } finally {
                liveFetchInFlightRef.current = false;
            }
        };
        fetch();
        const interval = setInterval(fetch, 1000);
        return () => clearInterval(interval);
    }, []);

    useEffect(() => {
        const fetchHistory = async () => {
            if (historyFetchInFlightRef.current) return;
            historyFetchInFlightRef.current = true;
            try {
                // The Hookload and Mud Pump panels share one compact six-hour
                // history query. The backend down-samples it for fast loading.
                const rows = await getRigHistory('-6h', VIEWER_TREND_HISTORY_FIELDS);
                const nextRows = Array.isArray(rows) ? rows : [];
                if (!areHistoryRowsEqual(latestHistoryRef.current, nextRows)) {
                    latestHistoryRef.current = nextRows;
                    viewerTwinCache.history = nextRows;
                    setHistory(nextRows);
                }
            } catch (error) {
                if (latestHistoryRef.current.length) {
                    latestHistoryRef.current = [];
                    viewerTwinCache.history = [];
                    setHistory([]);
                }
            } finally {
                historyFetchInFlightRef.current = false;
            }
        };

        fetchHistory();
        const interval = setInterval(fetchHistory, 15000);
        return () => clearInterval(interval);
    }, []);

    const hookloadTrend = useMemo(() => {
        const historyPoints = (history || []).map((row, index) => ({
            idx: index,
            time: row.time || row.timestamp || row._time,
            woh: getHookloadValue(row),
            wob: getWobValue(row),
        }));

        return stabilizeTrendSeries(withLivePoint(historyPoints, {
            time: new Date().toISOString(),
            woh: getHookloadValue(data),
            wob: getWobValue(data),
        }), ['woh', 'wob'], 0.2);
    }, [history, data]);

    const pressureTrend = useMemo(() => {
        const historyPoints = (history || []).map((row, index) => ({
            idx: index,
            time: row.time || row.timestamp || row._time,
            pressure: getStandpipePressureValue(row),
        }));

        return stabilizeTrendSeries(withLivePoint(historyPoints, {
            time: new Date().toISOString(),
            pressure: getStandpipePressureValue(data),
        }), ['pressure'], 2);
    }, [history, data]);

    useEffect(() => {
        if (!hookloadTrend.length) return;
        setHookloadLiveTrend(reindexTrend(hookloadTrend));
    }, [history]);

    useEffect(() => {
        if (!pressureTrend.length) return;
        setPressureLiveTrend(reindexTrend(pressureTrend));
    }, [history]);

    useEffect(() => {
        const woh = getHookloadValue(data);
        const wob = getWobValue(data);
        setHookloadLiveTrend((prev) => {
            if (!prev.length) return [{ idx: 0, time: data._source_time || new Date().toISOString(), woh, wob }];
            const last = prev[prev.length - 1];
            if (nearlyEqual(last.woh, woh, 0.2) && nearlyEqual(last.wob, wob, 0.2)) return prev;
            const next = [...prev];
            next[next.length - 1] = { ...last, time: data._source_time || new Date().toISOString(), woh, wob };
            return reindexTrend(stabilizeTrendSeries(next, ['woh', 'wob'], 0.2));
        });

        const pressure = getStandpipePressureValue(data);
        setPressureLiveTrend((prev) => {
            if (!prev.length) return [{ idx: 0, time: data._source_time || new Date().toISOString(), pressure }];
            const last = prev[prev.length - 1];
            if (nearlyEqual(last.pressure, pressure, 2)) return prev;
            const next = [...prev];
            next[next.length - 1] = { ...last, time: data._source_time || new Date().toISOString(), pressure };
            return reindexTrend(stabilizeTrendSeries(next, ['pressure'], 2));
        });
    }, [data]);


    const checkCalibrationEnabled = () => {
        if (!calibrationEnabled) {
            alert('Viewer access is read-only. Sign in as operator or admin to use calibration controls.');
            return false;
        }
        return true;
    };

    useEffect(() => {
        if (drillingTrendRange === 'custom' && !customTrendRange) return;
        let active = true;
        const fields = [...new Set(trendMetrics.filter(metric => visibleDrillingTrends[metric.key]).flatMap(metric => metric.aliases))];
        const load = () => {
            if (!fields.length) { setSelectedTrendHistory([]); return; }
            const request = drillingTrendRange === 'custom'
                ? getRigHistoryRange(new Date(customTrendRange.start).toISOString(), new Date(customTrendRange.end).toISOString(), fields)
                : getRigHistory(`-${drillingTrendRange}`, fields);
            request.then(rows => { if (active) setSelectedTrendHistory(Array.isArray(rows) ? rows : []); });
        };
        setSelectedTrendHistory([]);
        load();
        const timer = drillingTrendRange === 'custom' ? null : setInterval(load, 15000);
        return () => { active = false; if (timer) clearInterval(timer); };
    }, [drillingTrendRange, customTrendRange, trendMetrics, visibleDrillingTrends]);

    const drillingTrendData = useMemo(() => {
        const rangeMs = ({ '5m': 5, '15m': 15, '1h': 60, '6h': 360, '12h': 720, '24h': 1440 }[drillingTrendRange] || 60) * 60_000;
        const cutoff = drillingTrendRange === 'custom' && customTrendRange ? Date.parse(customTrendRange.start) : Date.now() - rangeMs;
        const end = drillingTrendRange === 'custom' && customTrendRange ? Date.parse(customTrendRange.end) : Infinity;
        const readMetric = (row, keys) => getHistoryNumber(row, keys);
        const points = selectedTrendHistory.map((row) => {
            const time = row.time || row.timestamp || row._time;
            const timestamp = Date.parse(time);
            return {
                timestamp,
                time,
                ...Object.fromEntries(trendMetrics.map(metric => [metric.key, readMetric(row, metric.aliases)])),
            };
        }).filter((point) => Number.isFinite(point.timestamp) && point.timestamp >= cutoff && point.timestamp <= end);

        const livePoint = {
            timestamp: Date.now(),
            time: data._source_time || new Date().toISOString(),
            ...Object.fromEntries(trendMetrics.map(metric => [metric.key, readMetric(data, metric.aliases)])),
        };
        if (drillingTrendRange !== 'custom' && trendMetrics.some(metric => visibleDrillingTrends[metric.key] && livePoint[metric.key] != null) && livePoint.timestamp >= cutoff) {
            points.push(livePoint);
        }

        const sorted = points.sort((a, b) => a.timestamp - b.timestamp);
        const stride = Math.max(1, Math.ceil(sorted.length / 420));
        return sorted.filter((_, index) => index % stride === 0 || index === sorted.length - 1);
    }, [data, drillingTrendRange, customTrendRange, selectedTrendHistory, trendMetrics, visibleDrillingTrends]);

    // Mud Volumes mapped to telemetry keys
    const mudVolumes = [
        { name: 'Tank 1', value: data.PitVolume1 || data.TANK1_VOL || 0, fill: '#60A5FA' },
        { name: 'Tank 2', value: data.PitVolume2 || data.TANK2_VOL || 0, fill: '#34D399' },
        { name: 'Tank 3', value: data.PitVolume3 || data.TANK3_VOL || 0, fill: '#FBBF24' },
        { name: 'Trip Tank', value: data.TripTank1 || data.TT1_VOL || 0, fill: '#F87171' }
    ];

    // Pump Data mapped to telemetry keys
    const spm1 = data.SPM1 ?? data.MP1_SPM ?? null;
    const spm2 = data.SPM2 ?? data.MP2_SPM ?? null;
    const totalSpm = data.TotalSPM ?? data.TOT_SPM ?? (spm1 != null && spm2 != null ? spm1 + spm2 : null);
    const pumpPressure = data.StandpipePressure ?? data['Standpipe Pressure'] ?? null;
    const pump1Status = spm1 > 0 ? "ON" : "OFF";
    const pump2Status = spm2 > 0 ? "ON" : "OFF";

    // Power Pack Engines Status
    const powerPacks = [1, 2, 3, 4].map(id => {
        const rawRpm = data[`PP${id}_RPM`] ?? null;
        const rpm = rawRpm == null ? null : Math.floor(rawRpm);
        return {
            id,
            name: `Eng ${id}`,
            rpm,
            isOn: rpm > 500,
        };
    });

    const activeEngines = powerPacks.filter(p => p.isOn).length;

    // GG Live Alarm Scanner GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG
    // Scans all stored alarm configs and checks current data values.
    // Returns an array of active alarm events with severity.
    const [alarmsAck, setAlarmsAck] = useState(false);

    // Global Alarm State Listener
    const [globalAlarmsEnabled, setGlobalAlarmsEnabled] = useState(() => {
        return localStorage.getItem('global_alarms_enabled') !== 'false';
    });

    useEffect(() => {
        const handleToggle = () => {
            setGlobalAlarmsEnabled(localStorage.getItem('global_alarms_enabled') !== 'false');
        };
        window.addEventListener('global_alarms_toggled', handleToggle);
        return () => window.removeEventListener('global_alarms_toggled', handleToggle);
    }, []);

    // hasData: true only when the backend actually sent a numeric value (not a fallback 0)
    const allMonitoredParams = [
        // Hook Load / WOB
        { paramKey: 'WOH',        label: 'HOOK LOAD',         value: data.WOH  || data.HookLoad || 0, hasData: data.WOH != null || data.HookLoad != null },
        { paramKey: 'WOB',        label: 'WEIGHT ON BIT',     value: data.WOB  || 0,                  hasData: data.WOB != null },
        // Mud Pump
        { paramKey: 'MP1_SPM',    label: 'PUMP 1 SPM',        value: data.SPM1 || data.MP1_SPM || 0,  hasData: data.SPM1 != null || data.MP1_SPM != null },
        { paramKey: 'MP2_SPM',    label: 'PUMP 2 SPM',        value: data.SPM2 || data.MP2_SPM || 0,  hasData: data.SPM2 != null || data.MP2_SPM != null },
        { paramKey: 'STP_PRS',    label: 'STANDPIPE PRESSURE',value: data.StandpipePressure || 0,      hasData: data.StandpipePressure != null },
        // Rotary
        { paramKey: 'RPM',        label: 'ROTARY RPM',        value: data.RPM  || 0,                  hasData: data.RPM != null },
        { paramKey: 'Torque',     label: 'TORQUE',            value: data.Torque || 0,                hasData: data.Torque != null },
        { paramKey: 'rap',        label: 'Air Pressure',      value: data.rap  || 0,                  hasData: data.rap != null },
        // Gas
        { paramKey: 'LELGasSS',   label: 'LEL (SS)',          value: data.LELGasSS || 0,              hasData: data.LELGasSS != null },
        { paramKey: 'LELGasBN',   label: 'LEL (BN)',          value: data.LELGasBN || 0,              hasData: data.LELGasBN != null },
        { paramKey: 'H2SGasSS',   label: 'H2S (SS)',          value: data.H2SGasSS || 0,              hasData: data.H2SGasSS != null },
        { paramKey: 'H2SGasBN',   label: 'H2S (BN)',          value: data.H2SGasBN || 0,              hasData: data.H2SGasBN != null },
        // Mud Volume
        { paramKey: 'PitVolume1', label: 'TANK 1',            value: data.PitVolume1 || 0,            hasData: data.PitVolume1 != null },
        { paramKey: 'PitVolume2', label: 'TANK 2',            value: data.PitVolume2 || 0,            hasData: data.PitVolume2 != null },
        { paramKey: 'PitVolume3', label: 'TANK 3',            value: data.PitVolume3 || 0,            hasData: data.PitVolume3 != null },
        { paramKey: 'TripTank1',  label: 'TRIP TANK',         value: data.TripTank1  || 0,            hasData: data.TripTank1 != null },
        { paramKey: 'FlowRate',   label: 'FLOW RATE',         value: data.FlowRate   || 0,            hasData: data.FlowRate != null },
        { paramKey: 'GainLoss',   label: 'GAIN/LOSS',         value: data.GainLoss   || 0,            hasData: data.GainLoss != null },
    ];

    const activeAlarms = allMonitoredParams.reduce((acc, { paramKey, label, value, hasData }) => {
        if (!globalAlarmsEnabled) return acc;
        // Skip all alarm checks when no real data has arrived from the source.
        // This prevents false Low/LowLow alarms caused by the fallback 0 value
        // when no sensor/modbus input is connected.
        if (!hasData) return acc;

        const cfg = (() => { 
            try { 
                const stored = localStorage.getItem(`alarm_config_${paramKey}`);
                if (stored) return JSON.parse(stored);
                return null; 
            } catch { 
                return null; 
            } 
        })();
        if (!cfg) return acc;
        let severity = null;
        if (value >= cfg.highHigh && !['rap'].includes(paramKey))    severity = 'HH';
        else if (value >= cfg.high && !['rap'].includes(paramKey))   severity = 'H';
        // LOW-side alarms: skip when value is exactly 0 G this means the sensor
        // is offline / no signal received. A genuine 0 reading is indistinguishable
        // from "no data" at this layer, so we suppress to avoid false alarms.
        // Also bypass low alarms for gas, WOH, HookLoad, and WOB monitoring parameters.
        else if (value !== 0 && value <= cfg.lowLow && !['LELGasSS', 'LELGasBN', 'H2SGasSS', 'H2SGasBN', 'WOB'].includes(paramKey)) severity = 'LL';
        else if (value !== 0 && value <= cfg.low && !['LELGasSS', 'LELGasBN', 'H2SGasSS', 'H2SGasBN', 'WOB'].includes(paramKey))    severity = 'L';
        if (severity) acc.push({ paramKey, label, value, severity });
        return acc;
    }, []);


    // Reset ack when all alarms clear
    useEffect(() => {
        if (activeAlarms.length === 0) setAlarmsAck(false);
    }, [activeAlarms.length]);

    // GG Alarm Audio Engine (Web Audio API G no external files needed) GGGGGGGGGG
    const alarmAudioRef = useRef(null);   // holds the repeating interval ID

    const playAlarmTone = (isCritical) => {
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const beep = (startTime, freq, duration) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.type = 'square';
                osc.frequency.setValueAtTime(freq, startTime);
                gain.gain.setValueAtTime(0.18, startTime);
                gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
                osc.start(startTime);
                osc.stop(startTime + duration);
            };

            const now = ctx.currentTime;
            if (isCritical) {
                // Two short urgent beeps G HH / LL
                beep(now,        1200, 0.12);
                beep(now + 0.18, 1200, 0.12);
            } else {
                // Single soft beep G H / L
                beep(now, 800, 0.18);
            }
        } catch (e) {
            // AudioContext blocked or unavailable G silently skip
        }
    };

    useEffect(() => {
        // Clear any previous alarm interval
        if (alarmAudioRef.current) {
            clearInterval(alarmAudioRef.current);
            alarmAudioRef.current = null;
        }

        if (activeAlarms.length === 0 || alarmsAck) return;

        const hasCritical = activeAlarms.some(a => a.severity === 'HH' || a.severity === 'LL');

        // Play immediately then repeat
        playAlarmTone(hasCritical);
        alarmAudioRef.current = setInterval(() => playAlarmTone(hasCritical), hasCritical ? 1500 : 4000);

        return () => {
            if (alarmAudioRef.current) clearInterval(alarmAudioRef.current);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeAlarms.length, alarmsAck]);

    // GG Physical Hardware Hooter Synchronization GGGGGGGGGGGGGGGGGGGGGGGGGG
    const physicalHooterStateRef = useRef(false);

    useEffect(() => {
        const isAlarmActive = activeAlarms.length > 0 && !alarmsAck;
        
        // Only send update if the state has changed locally
        if (isAlarmActive !== physicalHooterStateRef.current) {
            const syncHooter = async () => {
                try {
                    const response = await fetch('/api/modbus/twinstop/hooter-sync', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ active: isAlarmActive })
                    });
                    const result = await response.json();
                    if (result.status === 'ok') {
                        physicalHooterStateRef.current = isAlarmActive;
                    }
                } catch (error) {
                    console.error('Failed to sync physical hooter:', error);
                }
            };
            syncHooter();
        }
    }, [activeAlarms.length, alarmsAck]);

    // Helper to render widget content based on type
    const renderWidgetContent = (w) => {
        switch(w.type) {
            case 'DrillingTrend': {
                const metrics = trendMetrics;
                const ranges = ['5m', '15m', '1h', '6h', '12h', '24h'];
                const endTime = drillingTrendRange === 'custom' && customTrendRange ? Date.parse(customTrendRange.end) : Date.now();
                const startTime = drillingTrendRange === 'custom' && customTrendRange ? Date.parse(customTrendRange.start) : endTime - ({ '5m': 5, '15m': 15, '1h': 60, '6h': 360, '12h': 720, '24h': 1440 }[drillingTrendRange] || 60) * 60000;
                return (
                    <div className="flex h-full min-h-0 w-full flex-col gap-1">
                        <div className="flex shrink-0 flex-wrap items-center justify-start gap-1">
                            <span className="text-[10px] font-bold text-slate-300">Time:</span>
                            <div className="flex flex-wrap justify-start gap-1">
                                {ranges.map((range) => (
                                    <button key={range} type="button" onClick={() => setDrillingTrendRange(range)}
                                        className={`rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${drillingTrendRange === range ? 'bg-cyan-400 text-slate-950' : 'border border-slate-600/70 bg-slate-900/60 text-slate-300 hover:border-cyan-500/60'}`}>
                                        {range}
                                    </button>
                                ))}
                                <button type="button" onClick={() => setDrillingTrendRange('custom')} className={`rounded px-1.5 py-0.5 text-[9px] font-black ${drillingTrendRange === 'custom' ? 'bg-cyan-400 text-slate-950' : 'border border-slate-600 text-slate-300'}`}>CUSTOM</button>
                                <button type="button" aria-label="Choose trend parameters" aria-expanded={trendSettingsOpen} onClick={() => setTrendSettingsOpen(open => !open)} className="rounded border border-slate-600 p-1 text-cyan-300 hover:bg-slate-700"><Settings size={15} /></button>
                            </div>
                        </div>
                        {trendSettingsOpen && <div className="absolute z-50 inset-x-2 top-10 max-h-[75%] overflow-y-auto rounded border border-cyan-700 bg-slate-950 p-3 shadow-xl"><div className="mb-2 flex justify-between text-xs font-bold text-cyan-300"><span>SELECT PARAMETERS</span><button type="button" onClick={() => setTrendSettingsOpen(false)}>CLOSE</button></div>{trendConfigError && <div role="alert" className="mb-2 text-xs text-amber-300">{trendConfigError}. Sign in and check User Management.</div>}<div className="grid grid-cols-2 gap-2">{metrics.map(metric => <label key={metric.key} className="flex items-center gap-1 text-xs text-slate-200"><input type="checkbox" checked={!!visibleDrillingTrends[metric.key]} onChange={() => setVisibleDrillingTrends(current => ({ ...current, [metric.key]: !current[metric.key] }))} />{metric.label} {metric.unit && `(${metric.unit})`}</label>)}</div></div>}
                        {drillingTrendRange === 'custom' && <div className="flex flex-wrap items-end gap-1 text-[10px] text-slate-300">
                            <label>From <input aria-label="Trend start" type="datetime-local" value={customTrendStart} onChange={event => setCustomTrendStart(event.target.value)} className="block rounded bg-slate-900 p-1 text-white" /></label>
                            <label>To <input aria-label="Trend end" type="datetime-local" value={customTrendEnd} onChange={event => setCustomTrendEnd(event.target.value)} className="block rounded bg-slate-900 p-1 text-white" /></label>
                            <button type="button" className="rounded bg-cyan-500 px-2 py-1 font-bold text-slate-950" onClick={() => { if (!customTrendStart || !customTrendEnd || Date.parse(customTrendStart) >= Date.parse(customTrendEnd)) { setCustomTrendError('Choose a valid start and end time.'); return; } setCustomTrendError(''); setCustomTrendRange({ start: customTrendStart, end: customTrendEnd }); }}>Apply</button>
                            {customTrendError && <span role="alert" className="text-rose-400">{customTrendError}</span>}
                        </div>}
                        <div className="min-h-0 flex-1 overflow-y-auto px-1">
                            {metrics.filter(metric => visibleDrillingTrends[metric.key]).map(metric => {
                                const latest = [...drillingTrendData].reverse().find(point => point[metric.key] != null);
                                return <div key={metric.key} className="relative flex h-14 min-h-14 items-center gap-1 border-b border-white/5">
                                    <span className="w-20 shrink-0 truncate text-[10px] font-bold uppercase text-slate-300" title={metric.label}>{metric.label}</span>
                                    <div className="h-full min-w-0 flex-1">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <LineChart data={drillingTrendData} margin={{ top: 7, right: 0, bottom: 7, left: 0 }}>
                                                <CartesianGrid stroke="rgba(148,163,184,0.25)" horizontal={false} />
                                                <XAxis dataKey="timestamp" type="number" scale="time" domain={[startTime, endTime]} allowDataOverflow hide />
                                                <YAxis domain={['auto', 'auto']} width={0} hide />
                                                <Tooltip allowEscapeViewBox={{ x: false, y: true }} offset={16} wrapperStyle={{ zIndex: 50, pointerEvents: 'none' }} cursor={{ stroke: '#67e8f9', strokeDasharray: '4 3' }} labelFormatter={value => `Time: ${drillingTrendRange === 'custom' ? new Date(value).toLocaleString() : new Date(value).toLocaleTimeString()}`} formatter={value => [`${Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${metric.unit}`, metric.label]} contentStyle={{ background: '#07111d', border: '1px solid #22d3ee', borderRadius: 8, fontSize: 11 }} labelStyle={{ color: '#e2e8f0' }} />
                                                <Line type="monotone" dataKey={metric.key} stroke={metric.color} strokeWidth={2} dot={false} activeDot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
                                            </LineChart>
                                        </ResponsiveContainer>
                                    </div>
                                    <span className="w-10 shrink-0 text-right text-[10px] font-bold tabular-nums" style={{ color: metric.color }} title="Latest recorded value in selected range">{latest ? formatReading(latest[metric.key], 1) : '--'}</span>
                                </div>;
                            })}
                            {!metrics.some(metric => visibleDrillingTrends[metric.key]) && <div className="p-3 text-xs text-slate-400">Choose parameters using settings.</div>}
                        </div>
                    </div>
                );
            }
            case 'Gauge':
                const isHookload = w.id === 'hookload';
                const wohCfg = JSON.parse(localStorage.getItem('alarm_config_WOH') || localStorage.getItem('hookload_config') || '{}');
                const sourceGaugeUnit = isHookload ? 'ton' : (w.unit || '');
                const gaugeUnit = selectedUnit(isHookload ? 'WOH' : w.dataKey, sourceGaugeUnit);
                const maxScale = valueInUnit(isHookload ? 'WOH' : w.dataKey, isHookload ? (wohCfg.scaleMax || 200) : (w.max || 100), sourceGaugeUnit);
                const wohAlarm = isHookload ? activeAlarms.find(a => a.paramKey === 'WOH' && (a.severity === 'HH' || a.severity === 'H')) : null;

                return (
                    <div className="w-full h-full flex flex-col items-center justify-start relative gap-0">
                        {activeUnitMenu === (isHookload ? 'WOH' : w.dataKey) && <UnitMenu sourceUnit={sourceGaugeUnit} value={gaugeUnit} onChange={unit => updateDisplayUnit(isHookload ? 'WOH' : w.dataKey, unit)} onClose={() => setActiveUnitMenu(null)} />}
                        {/* Demo Mode Button Removed */}
                        {wohAlarm && (
                            <div className="absolute top-1.5 inset-x-0 z-30 flex flex-col items-center pointer-events-none px-2">
                                <div className={`${wohAlarm.severity === 'HH' ? 'bg-red-600 border border-red-500 text-white' : 'bg-amber-500 border border-amber-400 text-black'} font-black text-[8px] px-2.5 py-0.5 rounded shadow tracking-wider animate-pulse flex items-center gap-1`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${wohAlarm.severity === 'HH' ? 'bg-white' : 'bg-black'} animate-ping`} />
                                    HOOK LOAD {wohAlarm.severity === 'HH' ? 'HIGH HIGH ALARM' : 'HIGH ALARM'}
                                </div>
                            </div>
                        )}
                        <div className="w-full flex-1 min-h-0 flex items-center justify-center px-0 pt-0 pb-0">
                            <div className="w-full h-full">
                                <RadialGauge 
                                    value={valueInUnit(isHookload ? 'WOH' : w.dataKey, isHookload ? getCurrentHookload(data) : (data[w.dataKey] ?? null), sourceGaugeUnit)} 
                                    min={0} max={maxScale} 
                                    majorStep={isHookload ? (maxScale / 10) : 10}
                                    minorStep={isHookload ? (maxScale / 50) : 2}
                                    label={isHookload ? 'WOH' : w.title} 
                                    unit={gaugeUnit} 
                                    size="lg"
                                    subValue={isHookload ? valueInUnit('WOH', data['WOB'] ?? null, 'ton') : (w.subKey ? data[w.subKey] : null)}
                                    subLabel={isHookload ? 'WOB' : w.subLabel}
                                    subUnit={isHookload ? gaugeUnit : undefined}
                                    onUnitClick={getUnitFamily(sourceGaugeUnit).length > 1 ? () => setActiveUnitMenu(isHookload ? 'WOH' : w.dataKey) : undefined}
                                    onLabelClick={isHookload && canConfigure ? () => setActiveConfigParam({ paramKey:'WOH', label:'HOOK LOAD', unit:'ton', defaultMax:200 }) : undefined}
                                    onSubLabelClick={isHookload && canConfigure ? () => setActiveConfigParam({ paramKey:'WOB', label:'WEIGHT ON BIT', unit:'ton', defaultMax:100 }) : undefined}
                                />
                            </div>
                        </div>
                    </div>
                );
            case 'MudVolume':
                const mudVolumes = [
                    { key: 'TripTank1',  name: 'Trip Tank', value: data.TripTank1 ?? null, unit: 'M3', color: 'text-rose-400', fill: 'bg-rose-400', defaultMax: 20 }
                ];
                const mudVolumeStats = [
                    { key: 'TotalVolume', label: 'TOTAL VOL.', val: data.TotalVolume ?? null, unit: 'm³', color: 'text-blue-400', fill: 'bg-blue-400', defaultMax: 800 },
                    { key: 'GainLoss', label: 'GAIN/LOSS', val: data.GainLoss ?? null, unit: 'bbl', color: 'text-amber-400', fill: 'bg-amber-400', defaultMax: 50 },
                    { key: 'FlowRate', label: 'FLOW IN', val: data.FlowRate ?? null, unit: 'gpm', color: 'text-sky-400', fill: 'bg-sky-400', defaultMax: 1200 },
                    { key: 'FlowOutPercent', label: 'FLOW OUT', val: data.FlowOutPercent ?? null, unit: '%', color: 'text-emerald-400', fill: 'bg-emerald-400', defaultMax: 100 }
                ];
                const renderMudVolumeStat = (stat, value) => {
                    let tankCfg = {};
                    try {
                        tankCfg = JSON.parse(localStorage.getItem(`alarm_config_${stat.key}`) || '{}');
                    } catch (e) {}
                    const displayUnit = selectedUnit(stat.key, stat.unit);
                    const displayValue = valueInUnit(stat.key, value, stat.unit);
                    const displayMax = valueInUnit(stat.key, tankCfg.scaleMax || stat.defaultMax, stat.unit);
                    const label = stat.name || stat.label;
                    const alarmClass = getAlarmColorClass(value, stat.key, stat.color);

                    return (
                        <div key={stat.key}
                            className={`relative flex min-w-0 flex-col justify-between rounded-lg border border-white/10 bg-white/[0.035] p-2 transition-colors ${canConfigure ? 'cursor-pointer hover:bg-white/[0.08]' : 'cursor-default'}`}
                            onClick={canConfigure ? () => setActiveConfigParam({ paramKey: stat.key, label, unit: stat.unit, defaultMax: stat.defaultMax }) : undefined}>
                            {activeUnitMenu === stat.key && <UnitMenu sourceUnit={stat.unit} value={displayUnit} onChange={unit => updateDisplayUnit(stat.key, unit)} onClose={() => setActiveUnitMenu(null)} />}
                            <span className="truncate text-[9px] font-black uppercase tracking-wider text-slate-400">{label}</span>
                            <div className="flex min-w-0 items-baseline gap-1">
                                <span className={`truncate text-lg font-black tabular-nums leading-tight ${alarmClass}`}>{formatReading(displayValue, 1)}</span>
                                <button type="button" onClick={event => { event.stopPropagation(); if (getUnitFamily(stat.unit).length > 1) setActiveUnitMenu(stat.key); }} className={`shrink-0 text-[8px] font-black uppercase ${getUnitFamily(stat.unit).length > 1 ? 'cursor-pointer text-cyan-300 hover:text-white' : 'cursor-default text-gray-500'}`}>{displayUnit}</button>
                            </div>
                            <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
                                <div className={`${stat.fill} h-full rounded-full transition-all duration-500`} style={{ width: `${displayValue == null || !Number.isFinite(Number(displayValue)) ? 0 : Math.max(3, Math.min(100, (Number(displayValue) / displayMax) * 100))}%` }} />
                            </div>
                        </div>
                    );
                };
                return (
                    <div className="grid h-full w-full grid-cols-[repeat(5,minmax(72px,1fr))] grid-rows-1 gap-1 overflow-x-auto p-1">
                        {mudVolumes.map(stat => renderMudVolumeStat(stat, stat.value))}
                        {mudVolumeStats.map(stat => renderMudVolumeStat(stat, stat.val))}
                    </div>
                );
            case 'StatusGrid':
                const gridClass = (w.params || []).length > 6 ? 'grid-cols-3 grid-rows-3' : (w.params || []).length > 4 ? 'grid-cols-3 grid-rows-2' : 'grid-cols-2 grid-rows-2';
                const lelAlarms = w.id === 'gas' ? activeAlarms.filter(a => ['LELGasSS', 'LELGasBN'].includes(a.paramKey) && (a.severity === 'HH' || a.severity === 'H')) : [];
                const h2sAlarms = w.id === 'gas' ? activeAlarms.filter(a => ['H2SGasSS', 'H2SGasBN'].includes(a.paramKey) && (a.severity === 'HH' || a.severity === 'H')) : [];

                return (
                    <div className="w-full h-full relative">
                        {/* LEL Alarms - Upper side (between Gas Monitoring title and LEL boxes) */}
                        {lelAlarms.length > 0 && (
                            <div className="absolute top-0.5 inset-x-0 z-30 flex flex-col items-center pointer-events-none gap-0.5 px-2">
                                {lelAlarms.map((alarm, idx) => {
                                    const cleanLabel = alarm.paramKey === 'LELGasSS' ? 'LEL SS' : 'LEL BN';
                                    const isHighHigh = alarm.severity === 'HH';
                                    const alarmText = `${cleanLabel} ${isHighHigh ? 'HIGH HIGH ALARM' : 'HIGH ALARM'}`;
                                    const bgColor = isHighHigh ? 'bg-red-600 border border-red-500 text-white' : 'bg-amber-500 border border-amber-400 text-black';
                                    const dotColor = isHighHigh ? 'bg-white' : 'bg-black';

                                    return (
                                        <div key={idx} className={`${bgColor} font-black text-[8px] px-2.5 py-0.5 rounded shadow tracking-wider animate-pulse flex items-center gap-1`}>
                                            <span className={`w-1.5 h-1.5 rounded-full ${dotColor} animate-ping`} />
                                            {alarmText}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {/* H2S Alarms - Lower side (below H2S boxes) */}
                        {h2sAlarms.length > 0 && (
                            <div className="absolute bottom-0.5 inset-x-0 z-30 flex flex-col items-center pointer-events-none gap-0.5 px-2">
                                {h2sAlarms.map((alarm, idx) => {
                                    const cleanLabel = alarm.paramKey === 'H2SGasSS' ? 'H2S SS' : 'H2S BN';
                                    const isHighHigh = alarm.severity === 'HH';
                                    const alarmText = `${cleanLabel} ${isHighHigh ? 'HIGH HIGH ALARM' : 'HIGH ALARM'}`;
                                    const bgColor = isHighHigh ? 'bg-red-600 border border-red-500 text-white' : 'bg-amber-500 border border-amber-400 text-black';
                                    const dotColor = isHighHigh ? 'bg-white' : 'bg-black';

                                    return (
                                        <div key={idx} className={`${bgColor} font-black text-[8px] px-2.5 py-0.5 rounded shadow tracking-wider animate-pulse flex items-center gap-1`}>
                                            <span className={`w-1.5 h-1.5 rounded-full ${dotColor} animate-ping`} />
                                            {alarmText}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        <div className={`grid ${gridClass} gap-1 h-full pb-0.5 px-0.5`}>
                            {(w.params || []).map((p, idx) => {
                                let val = typeof data[p.key] === 'number' ? data[p.key] : null;
                                if (val == null && p.fallbackKey && typeof data[p.fallbackKey] === 'number') {
                                    val = data[p.fallbackKey];
                                }
                                const colorMap = { cyan: 'text-cyan-400', amber: 'text-amber-500', emerald: 'text-emerald-400', violet: 'text-violet-400', rose: 'text-rose-400', sky: 'text-sky-400', blue: 'text-blue-400', pink: 'text-pink-400', teal: 'text-teal-400' };
                                const colorClass = colorMap[p.color] || 'text-cyan-400';
                                const alarmClass = getAlarmColorClass(val, p.key, colorClass);
                                const paramLabel = p.label;
                                const sourceUnit = p.unit;
                                const paramUnit = selectedUnit(p.key, sourceUnit);
                                const displayVal = valueInUnit(p.key, val, sourceUnit);
                                const decimalPlaces = p.key === 'Pipe Torque' || p.key.includes('TORQUE') || p.key.includes('Trq') ? 0 : (p.key === 'BlockPosition' || p.key === 'ROP' ? 2 : 1);
                                const sourceMax = p.defaultMax || (sourceUnit === '%' ? 100 : p.key.includes('Pressure') ? 5000 : p.key.includes('RPM') ? 250 : p.key.includes('TORQUE') ? 500 : p.key.includes('Gas') ? 100 : 100);
                                const statMax = valueInUnit(p.key, sourceMax, sourceUnit);
                                const fillPercent = Math.max(0, Math.min(100, statMax > 0 ? (displayVal / statMax) * 100 : 0));
                                
                                return (
                                    <div key={idx}
                                         className={`bg-white/[0.03] border border-white/5 rounded-xl p-2 flex flex-col items-start justify-between relative transition-all group overflow-visible ${p.key === 'BlockPosition' ? (calibrationEnabled ? 'cursor-pointer hover:bg-white/10' : 'cursor-default') : (canConfigure ? 'cursor-pointer hover:bg-white/10' : 'cursor-default')}`}
                                         onClick={() => {
                                             if (p.key === 'BlockPosition') {
                                                 if (checkCalibrationEnabled()) setIsSinglePointModalOpen(true);
                                             } else if (canConfigure) {
                                                 setActiveConfigParam({ paramKey: p.key, label: paramLabel, unit: paramUnit, defaultMax: p.defaultMax || 500 });
                                             }
                                         }}>
                                        <span className="text-[8px] sm:text-[9px] text-gray-400 font-bold uppercase tracking-wide mb-0 z-10 w-full text-left leading-tight">{paramLabel}</span>
                                        <div className="flex items-baseline gap-1 z-10">
                                            <span className={`text-xl leading-none font-sans tabular-nums font-black ${alarmClass}`}>
                                                {val == null ? '--' : p.type === 'status'
                                                    ? (val > 0 ? 'ON' : 'OFF')
                                                : formatReading(displayVal, decimalPlaces)
                                                }
                                            </span>
                                            {(!p.type && paramUnit) && <button type="button" title={getUnitFamily(sourceUnit).length > 1 ? 'Change display unit' : ''} onClick={event => { event.stopPropagation(); if (getUnitFamily(sourceUnit).length > 1) setActiveUnitMenu(p.key); }} className={`text-[10px] font-bold uppercase tracking-wide ${getUnitFamily(sourceUnit).length > 1 ? 'cursor-pointer text-cyan-300 hover:text-white' : 'cursor-default text-gray-500'}`}>{paramUnit}</button>}
                                        </div>
                                        {activeUnitMenu === p.key && <UnitMenu sourceUnit={sourceUnit} value={paramUnit} onChange={unit => updateDisplayUnit(p.key, unit)} onClose={() => setActiveUnitMenu(null)} />}
                                        <div className="relative z-10 mt-1 w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                                            <div className={`${colorClass.replace('text-', 'bg-')} h-full rounded-full transition-all duration-700`} style={{ width: `${Math.max(0, fillPercent)}%` }} />
                                        </div>
                                        {/* Hover hint */}
                                        <div className="absolute bottom-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                            <svg width="10" height="10" viewBox="0 0 24 24" fill="#6B7280"><path d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" stroke="#6B7280" strokeWidth="2" fill="none"/></svg>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            case 'Graphic':
                if (w.id === 'twinstop') {
                    const rawHeight = data.BlockPosition || data.BLOCK_POS || data.BLOCK_HEIGHT || 0;
                    const bh = data.BlockPosition || data.BLOCK_HEIGHT || 0;
                    const hasValidBh = Number.isFinite(bh) && bh > 0;
                    const crownLimit = data.Crownomatic || 0;
                    const floorLimit = data.Flooromatic || 0;
                    const alarmOffset = data.AlarmOffset || 0;
                    const isCrownSaverOn = hasValidBh && crownLimit > 0 && bh >= crownLimit;
                    const isCrownAlarm = !isCrownSaverOn && hasValidBh && crownLimit > 0 && alarmOffset > 0 && bh >= (crownLimit - alarmOffset);
                    const isFloorSaverOn = hasValidBh && floorLimit > 0 && bh <= floorLimit;
                    const isFloorAlarm = !isFloorSaverOn && hasValidBh && floorLimit > 0 && alarmOffset > 0 && bh <= (floorLimit + alarmOffset);
                    const isCrownActive = isCrownSaverOn || isCrownAlarm;
                    const isFloorActive = isFloorSaverOn || isFloorAlarm;
                    const airPressure = data.rap || 0;
                    const airPressureSP = data.AirPressureSetPoint || 0;
                    const isAirPressureLow = airPressureSP > 0 && airPressure > 0 && airPressure <= airPressureSP;
                    const maxLimit = data.Crownomatic || 34;
                    const travelY = 220 - (Math.max(0, Math.min(1, rawHeight / maxLimit)) * 190);
                    const rawSlip = data.SLIPS_STAT ?? null;
                    const slips = slipsState(rawSlip);
                    const isSlipIn = slips.code === 'SLIP_IN';
                    const isSlipOut = slips.code === 'SLIP_OUT';
                    const showStatus = slips.label.toUpperCase();
                    const toneClass = isSlipIn
                        ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400'
                        : isSlipOut
                            ? 'border-amber-500/25 bg-amber-500/10 text-amber-400'
                            : 'border-white/10 bg-white/5 text-gray-400';
                    const dotClass = isSlipIn ? 'bg-emerald-400' : isSlipOut ? 'bg-amber-400' : 'bg-gray-500';

                    return (
                        <div className="w-full h-full flex flex-col transition-colors group relative">
                            {/* Demo Mode Button Removed */}



                            <div className="flex-1 min-h-0 flex items-center justify-center pointer-events-none relative overflow-hidden px-1 py-1">
                                {/* Floating Alarm HTML Overlays */}
                                <div className="absolute inset-0 z-30 flex flex-col justify-between items-center pointer-events-none py-10 px-4">
                                    {/* Top Crown Alarms */}
                                    <div className="flex flex-col items-center gap-1.5 w-full">
                                        {isCrownSaverOn && (
                                            <div className="bg-red-600/90 border border-red-500 text-white font-black text-[10px] px-3 py-1.5 rounded-lg shadow-lg tracking-widest animate-pulse flex items-center gap-1.5 backdrop-blur-sm whitespace-nowrap">
                                                <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                                                CROWN SAVER ON
                                            </div>
                                        )}
                                        {isCrownAlarm && (
                                            <div className="bg-amber-500 border border-amber-400 text-black font-black text-[10px] px-3 py-1.5 rounded-lg shadow-lg tracking-widest animate-pulse flex items-center gap-1.5 backdrop-blur-sm whitespace-nowrap">
                                                <span className="w-2 h-2 rounded-full bg-black animate-ping" />
                                                CROWN ALARM
                                            </div>
                                        )}
                                    </div>

                                    {/* Middle Air Pressure Alarms */}
                                    <div className="flex flex-col items-center gap-1.5 w-full">
                                        {isAirPressureLow && (
                                            <div className="bg-red-600/90 border border-red-500 text-white font-black text-[10px] px-3 py-1.5 rounded-lg shadow-lg tracking-widest animate-pulse flex items-center gap-1.5 backdrop-blur-sm whitespace-nowrap">
                                                <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                                                AIR PRESSURE LOW
                                            </div>
                                        )}
                                    </div>

                                    {/* Bottom Floor Alarms */}
                                    <div className="flex flex-col items-center gap-1.5 w-full">
                                        {isFloorSaverOn && (
                                            <div className="bg-red-600/90 border border-red-500 text-white font-black text-[10px] px-3 py-1.5 rounded-lg shadow-lg tracking-widest animate-pulse flex items-center gap-1.5 backdrop-blur-sm whitespace-nowrap">
                                                <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                                                FLOOR SAVER ON
                                            </div>
                                        )}
                                        {isFloorAlarm && (
                                            <div className="bg-amber-500 border border-amber-400 text-black font-black text-[10px] px-3 py-1.5 rounded-lg shadow-lg tracking-widest animate-pulse flex items-center gap-1.5 backdrop-blur-sm whitespace-nowrap">
                                                <span className="w-2 h-2 rounded-full bg-black animate-ping" />
                                                FLOOR ALARM
                                            </div>
                                        )}
                                    </div>
                                </div>

                                <svg viewBox="20 10 160 275" className="w-full h-full max-h-full drop-shadow-2xl" preserveAspectRatio="xMidYMid meet">
                                    <defs>
                                        <style>{`
                                            @keyframes alarmBlink {
                                                0%, 100% { opacity: 1; }
                                                50% { opacity: 0.3; }
                                            }
                                            @keyframes hudScanline {
                                                0% { transform: translateY(-100%); }
                                                100% { transform: translateY(100%); }
                                            }
                                            @keyframes hudGlow {
                                                0%, 100% { opacity: 0.4; filter: brightness(1); }
                                                50% { opacity: 0.8; filter: brightness(1.5); }
                                            }
                                            @keyframes textGlitch {
                                                0%, 90% { transform: skew(0deg); opacity: 1; }
                                                92% { transform: skew(10deg); opacity: 0.8; }
                                                94% { transform: skew(-10deg); opacity: 0.9; }
                                                96%, 100% { transform: skew(0deg); opacity: 1; }
                                            }
                                            .alarm-blink { animation: alarmBlink 0.8s ease-in-out infinite; }
                                            .hud-scanline { animation: hudScanline 4s linear infinite; }
                                            .hud-glow { animation: hudGlow 3s ease-in-out infinite; }
                                            .text-glitch { animation: textGlitch 5s ease-in-out infinite; }
                                        `}</style>
                                    </defs>
                                    {/* 1. Derrick Background Fill */}
                                    <polygon points="35,280 165,280 125,25 75,25" fill="#334155" />

                                    {/* Demo Mode Indicator Removed */}
                                    
                                    {/* 2. Top Safety Zones (Crown Saver) */}
                                    {/* Top Red Zone */}
                                    <polygon points="75,25 125,25 119,65 81,65" fill={isCrownActive ? "#dc2626" : "#ef4444"} />
                                    {/* Top Yellow Zone */}
                                    <polygon points="81,65 119,65 113,95 87,95" fill={isCrownAlarm ? "#f59e0b" : "#fbbf24"} />

                                    {/* 3. Bottom Safety Zones (Floor Saver) */}
                                    {/* Bottom Yellow Zone */}
                                    <polygon points="41,240 159,240 155,265 45,265" fill="#fbbf24" />
                                    {/* Bottom Red Zone */}
                                    <polygon points="45,265 155,265 151,280 49,280" fill={isFloorActive ? "#dc2626" : "#ef4444"} />


                                    {/* Crown Block with Dual Pulleys */}
                                    <rect x="70" y="10" width="60" height="15" rx="4" fill="#1e293b" stroke="#475569" strokeWidth="2" />
                                    <circle cx="85" cy="18" r="4" fill="none" stroke="#94a3b8" strokeWidth="1.5" />
                                    <circle cx="115" cy="18" r="4" fill="none" stroke="#94a3b8" strokeWidth="1.5" />

                                    {/* Vertical Rope Lines */}
                                    <line x1="85" y1="20" x2="85" y2="280" stroke="#1e293b" strokeWidth="1.5" />
                                    <line x1="115" y1="20" x2="115" y2="280" stroke="#1e293b" strokeWidth="1.5" />

                                    {/* Main Derrick Frame */}
                                    <line x1="75" y1="25" x2="35" y2="280" stroke="#1e293b" strokeWidth="4" />
                                    <line x1="125" y1="25" x2="165" y2="280" stroke="#1e293b" strokeWidth="4" />
                                    {/* Cross Bars */}
                                    {[80, 130, 180, 230].map((y, i) => {
                                        const t = (y - 25) / (280 - 25);
                                        const lx = 75 - t * (75 - 35);
                                        const rx = 125 + t * (165 - 125);
                                        return <line key={i} x1={lx} y1={y} x2={rx} y2={y} stroke="rgba(255,255,255,0.1)" strokeWidth="1.5" />;
                                    })}

                                    {/* Traveling Block (Moving) */}
                                    <g style={{ transform: `translateY(${travelY}px)`, transition: 'transform 0.5s ease-out' }}>
                                        <line x1="85" y1="-10" x2="85" y2="10" stroke="#94a3b8" strokeWidth="1.5" />
                                        <line x1="115" y1="-10" x2="115" y2="10" stroke="#94a3b8" strokeWidth="1.5" />
                                        <rect x="75" y="0" width="50" height="25" rx="6" fill="#f59e0b" stroke="#92400e" strokeWidth="1.5" className="shadow-lg" />
                                        <rect x="80" y="5" width="40" height="15" rx="3" fill="rgba(146, 64, 14, 0.2)" />
                                        
                                        {/* Block Position Display Pill (Attached to block) */}
                                        <g transform="translate(100, 32)">
                                            <rect x="-60" y="0" width="120" height="24" rx="6" fill="#0f172a" fillOpacity="0.85" stroke="#0ea5e9" strokeWidth="2" />
                                            <text x="-52" y="12" textAnchor="start" dominantBaseline="middle" fill="#9ca3af" fontSize="10" fontWeight="bold" letterSpacing="1">
                                                HEIGHT:
                                            </text>
                                            <text x="52" y="12" textAnchor="end" dominantBaseline="middle" fill="#0ea5e9" fontSize="13" fontWeight="900" fontFamily="sans-serif">
                                                {formatReading(data.BlockPosition ?? data.BLOCK_POS ?? data.BLOCK_HEIGHT ?? null, 2)}m
                                            </text>
                                        </g>
                                    </g>

                                    {/* Drill Floor / Base Line */}
                                    <line x1="25" y1="280" x2="175" y2="280" stroke="#1e293b" strokeWidth="6" strokeLinecap="round" />
                                </svg>
                            </div>
                            <div className="grid grid-cols-2 gap-1 px-0.5 pb-0.5 w-full shrink-0 min-h-[42px]">
                                <div className={`min-w-0 rounded-xl border flex items-center justify-center gap-1 px-1 py-1 ${toneClass} shadow-inner`}>
                                    <span className={`w-2 h-2 shrink-0 rounded-full ${dotClass}`} />
                                    <span className="text-[9px] text-gray-400 font-black uppercase">SLIPS:</span>
                                    <span className="text-[10px] font-black font-mono">{isSlipIn ? 'IN' : isSlipOut ? 'OUT' : showStatus}</span>
                                </div>
                                <div className="min-w-0 rounded-xl border border-sky-500/25 bg-sky-500/10 flex items-center justify-center gap-1 px-1 py-1 shadow-inner">
                                    <span className="text-[9px] text-gray-400 font-black uppercase">ROP:</span>
                                    <span className="text-base leading-tight font-black tabular-nums text-sky-400">{formatReading(valueInUnit('ROP', data.ROP ?? null, 'm/hr'), 1)} <span className="text-[9px] font-bold">{selectedUnit('ROP', 'm/hr')}</span></span>
                                </div>
                            </div>
                        </div>
                    );
                }
                return null;
            case 'StatCard':
                const statSourceUnit = w.unit || '';
                const statUnit = selectedUnit(w.dataKey, statSourceUnit);
                const statValue = valueInUnit(w.dataKey, data[w.dataKey], statSourceUnit);
                return (
                    <div 
                        className={`h-full flex flex-col items-center justify-center p-2 transition-colors group relative ${calibrationEnabled ? 'cursor-pointer hover:bg-white/5' : 'cursor-default'}`}
                        onClick={() => calibrationEnabled && checkCalibrationEnabled() && setIsSinglePointModalOpen(true)}
                    >
                         {activeUnitMenu === w.dataKey && <UnitMenu sourceUnit={statSourceUnit} value={statUnit} onChange={unit => updateDisplayUnit(w.dataKey, unit)} onClose={() => setActiveUnitMenu(null)} />}
                         <div className="flex items-baseline gap-2">
                             <span className="text-4xl font-black text-[#0ea5e9] font-sans tabular-nums leading-none drop-shadow-md group-hover:scale-110 transition-transform">
                                 {formatReading(statValue, 2)}
                             </span>
                             <button type="button" onClick={event => { event.stopPropagation(); if (getUnitFamily(statSourceUnit).length > 1) setActiveUnitMenu(w.dataKey); }} className={`text-sm font-bold uppercase ${getUnitFamily(statSourceUnit).length > 1 ? 'cursor-pointer text-cyan-300 hover:text-white' : 'cursor-default text-gray-500'}`}>{statUnit}</button>
                         </div>
                         <div className="mt-2 text-[10px] text-gray-600 font-bold opacity-0 group-hover:opacity-100 transition-opacity uppercase tracking-tighter">
                            Click to Calibrate
                         </div>
                    </div>
                );
            case 'DualStatCard':
                return (
                    <div 
                        className="grid grid-cols-2 gap-2 h-full pb-1 px-1 w-full drag-handle"
                    >
                         {/* Block Height */}
                         <div 
                             className={`bg-slate-800/30 flex flex-col items-center justify-center rounded-xl border border-white/5 p-1 sm:p-2 transition-colors relative overflow-hidden group ${calibrationEnabled ? 'cursor-pointer hover:bg-white/5' : 'cursor-default'}`}
                             onClick={() => calibrationEnabled && checkCalibrationEnabled() && setIsSinglePointModalOpen(true)}
                         >
                             {activeUnitMenu === 'BlockPosition' && <UnitMenu sourceUnit="m" value={selectedUnit('BlockPosition', 'm')} onChange={unit => updateDisplayUnit('BlockPosition', unit)} onClose={() => setActiveUnitMenu(null)} />}
                             <span className="text-[9px] sm:text-[10px] text-[#0ea5e9] opacity-80 font-black uppercase tracking-wider mb-1 text-center leading-tight">BH</span>
                             <div className="flex items-baseline gap-1">
                                 <span className="text-xl sm:text-2xl font-black text-[#0ea5e9] font-sans tabular-nums leading-none drop-shadow-md">
                                     {formatReading(valueInUnit('BlockPosition', data.BlockPosition ?? data.BLOCK_HEIGHT ?? null, 'm'), 2)}
                                 </span>
                                 <button type="button" onClick={event => { event.stopPropagation(); setActiveUnitMenu('BlockPosition'); }} className="cursor-pointer text-[8px] sm:text-[10px] font-bold uppercase text-cyan-300 hover:text-white">{selectedUnit('BlockPosition', 'm')}</button>
                             </div>
                         </div>
                         {/* ROP */}
                         <div className="bg-slate-800/30 flex flex-col items-center justify-center rounded-xl border border-white/5 p-1 sm:p-2 hover:bg-white/5 transition-colors relative overflow-hidden">
                             {activeUnitMenu === 'ROP' && <UnitMenu sourceUnit="m/hr" value={selectedUnit('ROP', 'm/hr')} onChange={unit => updateDisplayUnit('ROP', unit)} onClose={() => setActiveUnitMenu(null)} />}
                             <span className="text-[9px] sm:text-[10px] text-[#4ade80] opacity-80 font-black uppercase tracking-wider mb-1 text-center leading-tight">ROP</span>
                             <div className="flex items-baseline gap-1">
                                 <span className="text-xl sm:text-2xl font-black text-[#4ade80] font-sans tabular-nums leading-none drop-shadow-md">
                                     {formatReading(valueInUnit('ROP', data.ROP ?? null, 'm/hr'), 2)}
                                 </span>
                                 <button type="button" onClick={() => setActiveUnitMenu('ROP')} className="cursor-pointer text-[8px] sm:text-[10px] font-bold uppercase text-cyan-300 hover:text-white">{selectedUnit('ROP', 'm/hr')}</button>
                             </div>
                         </div>
                    </div>
                );

            case 'PumpPanel':
                const pressure = getCurrentStandpipePressure(data);
                const pressureDisplay = valueInUnit('STP_PRS', pressure, 'psi');
                const pressureUnit = selectedUnit('STP_PRS', 'psi');
                const pressureMaxDisplay = valueInUnit('STP_PRS', 5000, 'psi');
                const spm1Val = data.SPM1 ?? null;
                const spm2Val = data.SPM2 ?? null;
                const totalSpmVal = data.TotalSPM ?? (spm1Val != null && spm2Val != null ? spm1Val + spm2Val : null);
                return (
                    <div className="flex flex-col h-full min-h-0 px-1 gap-1.5 overflow-y-auto">
                        <div className="flex gap-2 shrink-0">
                            {[
                                { id: 1, spm: spm1Val, spmKey: 'MP1_SPM' },
                                { id: 2, spm: spm2Val, spmKey: 'MP2_SPM' },
                            ].map(({ id, spm, spmKey }) => {
                                const isOn = spm > 0;
                                const cardBgBorder = isOn
                                    ? 'bg-emerald-500/10 border-emerald-500/30 shadow-[inset_0_0_12px_rgba(16,185,129,0.05)] shadow-emerald-500/5'
                                    : 'bg-red-500/10 border-red-500/30 shadow-[inset_0_0_12px_rgba(239,68,68,0.03)] shadow-red-500/5';
                                const dotStyle = isOn
                                    ? 'bg-emerald-500 shadow-[0_0_10px_#10b981]'
                                    : 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.6)]';
                                const statusStyle = isOn ? 'text-emerald-400 font-bold' : 'text-red-400 font-bold';
                                const spmAlarm = getAlarmColorClass(spm, spmKey, isOn ? 'text-emerald-400' : 'text-gray-400/80');

                                return (
                                    <div
                                        key={id}
                                        className={`flex-1 p-2.5 rounded-xl border flex items-center gap-3 transition-all duration-500 shadow-inner ${canConfigure ? 'cursor-pointer hover:brightness-110' : 'cursor-default'} ${cardBgBorder}`}
                                        onClick={canConfigure ? () => setActiveConfigParam({ paramKey: spmKey, label: `PUMP ${id} SPM`, unit: 'spm', defaultMax: 120 }) : undefined}
                                    >
                                        <div className="relative">
                                            <div className={`w-2.5 h-2.5 rounded-full ${dotStyle}`}></div>
                                            {isOn && <div className="absolute inset-0 w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping opacity-40" />}
                                        </div>
                                        <div className="flex flex-col">
                                            <span className="text-xs font-black uppercase tracking-widest text-white/60">PUMP {id}</span>
                                            <span className={`text-sm font-black uppercase ${statusStyle}`}>{spm == null ? 'UNKNOWN' : isOn ? 'Active' : 'OFF'}</span>
                                        </div>
                                        <div className="ml-auto flex items-baseline gap-1">
                                            <span className={`text-4xl font-sans tabular-nums font-black transition-all ${spmAlarm}`}>{formatReading(spm, 0)}</span>
                                            <span className="text-[10px] font-black uppercase text-gray-400">spm</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <div className="flex gap-2 shrink-0">
                            {[
                                { id: 1, val: data.PumpStrokes1 ?? null, accent: '#38bdf8', border: 'border-sky-500/30', bg: 'bg-sky-500/5', label: 'STROKES 1' },
                                { id: 2, val: data.PumpStrokes2 ?? null, accent: '#a78bfa', border: 'border-violet-500/30', bg: 'bg-violet-500/5', label: 'STROKES 2' },
                            ].map((item) => (
                                <div key={item.id} className={`flex-1 flex items-center justify-between ${item.bg} border ${item.border} rounded-xl px-3 py-1.5`}>
                                    <span className="text-[10px] font-black uppercase tracking-widest" style={{ color: item.accent }}>{item.label}</span>
                                    <span className="text-2xl font-sans tabular-nums font-black" style={{ color: item.val > 0 ? item.accent : '#4b5563' }}>
                                        {formatReading(item.val, 0)}
                                    </span>
                                </div>
                            ))}
                        </div>

                        <div
                            className={`flex-1 shrink-0 min-h-[108px] bg-[#0b1220] border border-white/5 rounded-2xl px-3 py-2 flex flex-col justify-center relative overflow-visible group ${canConfigure ? 'cursor-pointer hover:border-white/10' : 'cursor-default'}`}
                            onClick={canConfigure ? () => setActiveConfigParam({ paramKey: 'STP_PRS', label: 'STANDPIPE PRESSURE', unit: 'psi', defaultMax: 5000 }) : undefined}
                        >
                            {activeUnitMenu === 'STP_PRS' && <UnitMenu sourceUnit="psi" value={pressureUnit} onChange={unit => updateDisplayUnit('STP_PRS', unit)} onClose={() => setActiveUnitMenu(null)} />}
                            {pressure > 3000 && <div className="absolute inset-x-0 bottom-0 h-1/2 bg-sky-500/5 animate-pulse" />}
                            <div className="flex justify-between items-center mb-1 relative z-10 min-w-0">
                                <span className="text-[10px] sm:text-[11px] text-gray-400 font-black uppercase tracking-[0.18em] truncate">STANDPIPE PRESSURE</span>
                                <div className="flex items-baseline gap-1.5 shrink-0">
                                    <span className={`text-2xl sm:text-3xl font-sans tabular-nums font-black tracking-tighter ${pressure > 4000 ? 'text-rose-500' : 'text-sky-400'}`}>
                                        {formatReading(pressureDisplay, pressureUnit === 'psi' ? 0 : 1)}
                                    </span>
                                    <button type="button" onClick={event => { event.stopPropagation(); setActiveUnitMenu('STP_PRS'); }} className="cursor-pointer text-xs font-black text-cyan-300 uppercase tracking-widest hover:text-white">{pressureUnit}</button>
                                </div>
                            </div>
                            <div className="w-1/3 h-2 rounded-full bg-slate-800 overflow-hidden" aria-label="Standpipe pressure relative to 5000 psi">
                                <div className="h-full rounded-full bg-sky-400" style={{ width: `${pressure != null && pressureMaxDisplay > 0 ? Math.max(0, Math.min(100, pressureDisplay / pressureMaxDisplay * 100)) : 0}%` }} />
                            </div>
                            <div className="grid grid-cols-2 mt-1.5 pt-1.5 border-t border-white/10 text-center">
                                <div className="border-r border-white/5">
                                    <div className="text-xs font-black uppercase tracking-widest text-gray-400">TOTAL STROKES</div>
                                    <div className="text-2xl font-black tabular-nums text-emerald-400">{formatReading(data.TotalStrokes, 0)}</div>
                                </div>
                                <div>
                                    <div className="text-xs font-black uppercase tracking-widest text-gray-400">TOTAL SPM</div>
                                    <div className="text-2xl font-black tabular-nums text-emerald-400">{formatReading(totalSpmVal, 0)}</div>
                                </div>
                            </div>
                        </div>
                    </div>
                );

            case 'PowerGrid':
                return (
                    <div className="grid grid-cols-2 grid-rows-2 gap-1.5 h-full p-1">
                        {powerPacks.map((p, idx) => {
                            const isRunning = p.rpm > 500;
                            const statusOpacity = isRunning ? 'opacity-100' : 'opacity-90';
                            const textColor = 'text-white';
                            const labelColor = 'text-gray-400';
                            const rpmValue = p.rpm == null ? null : Math.max(0, Number(p.rpm));
                            const rpmFillPercent = 0; // No commissioned engine rating for a load percentage.
                            const rpmColors = ['text-cyan-400', 'text-emerald-400', 'text-amber-400', 'text-violet-400'];
                            const rpmBarColors = ['bg-cyan-400', 'bg-emerald-400', 'bg-amber-400', 'bg-violet-400'];
                            const rpmColor = rpmColors[idx] || 'text-cyan-400';
                            const rpmBarColor = rpmBarColors[idx] || 'bg-cyan-400';
                            
                            return (
                                <div 
                                    key={p.id} 
                                    className={`bg-white/[0.03] ${statusOpacity} ${textColor} rounded-xl flex flex-col shadow-lg transition-all duration-1000 border border-white/5 cursor-pointer p-3 overflow-hidden`}
                                    onClick={() => navigate(`/engine/${p.id}`)}
                                >
                                    <div className="flex items-start justify-between w-full">
                                        <div className="flex flex-col items-start">
                                            <span className={`${labelColor} text-[10px] font-black uppercase tracking-widest`}>{p.name.toUpperCase()}</span>
                                        </div>
                                        <span className={`text-lg leading-none font-black font-sans tabular-nums ${isRunning ? 'text-emerald-400' : 'text-red-400'}`}>
                                            {isRunning ? 'ON' : 'OFF'}
                                        </span>
                                    </div>
                                    <div className="flex-1" />
                                    <div className="w-full flex items-baseline gap-1">
                                        <span className={`text-2xl leading-none font-black font-sans tabular-nums ${rpmColor}`}>
                                            {formatReading(rpmValue, 0)}
                                        </span>
                                        <span className="text-[10px] font-black uppercase tracking-wider text-gray-500">RPM</span>
                                    </div>
                                    <div className="relative mt-1 w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                                        <div className={`h-full rounded-full ${rpmBarColor} transition-all duration-700`} style={{ width: `${rpmFillPercent}%` }} />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                );
            case 'BOPStatus':
                const rams = [
                    { label: 'PIPE', status: readBarrierStatus(data, ['PipeRamStatus', 'PipeRamUpperStatus', 'PIPE_RAM_UPPER_STATUS']) },
                    { label: 'BLIND', status: readBarrierStatus(data, ['BlindRamStatus', 'BLIND_RAM_STATUS', 'BLIND_STATUS']) },
                    { label: 'ANNLR', status: readBarrierStatus(data, ['AnnularStatus', 'ANNULAR_STATUS']) },
                    { label: 'ANNULAR', val: readLiveNumber(data, ['AnnularPressure', 'ANNULAR PRESSURE']), unit: 'PSI', color: 'text-cyan-400', defaultMax: 5000 },
                    { label: 'ACCUM', val: readLiveNumber(data, ['AccumPressure', 'AccumulatorPressure', 'AccumulatorPress']), unit: 'PSI', color: 'text-amber-400', defaultMax: 5000 },
                    { label: 'MANIFOLD', val: readLiveNumber(data, ['ManifoldPressure', 'ManifoldPress']), unit: 'PSI', color: 'text-emerald-400', defaultMax: 5000 }
                ];

                return (
                    <div className="grid grid-cols-3 grid-rows-2 gap-2 h-full pb-1 px-1">
                        {rams.map((r, i) => {
                            const statusTone = r.status === 'CLOSED' ? 'text-red-400' : r.status === 'OPEN' ? 'text-emerald-400' : 'text-amber-300';
                            const fill = r.val == null ? 0 : Math.max(6, Math.min(100, (r.val / r.defaultMax) * 100));
                            return (
                            <div key={i} className="bg-white/[0.03] border border-white/5 rounded-xl p-2 flex flex-col items-start justify-between overflow-hidden">
                                <span className="text-[9px] text-gray-500 font-black uppercase mb-0.5 w-full text-left">{r.label}</span>
                                {r.status ? (
                                    <span className={`text-sm leading-none font-black ${statusTone}`}>{r.status}</span>
                                ) : (
                                    <>
                                        <div className="flex items-baseline gap-1">
                                            <span className={`text-xl leading-none font-black font-sans tabular-nums ${r.color}`}>{formatPressure(r.val, 0)}</span>
                                            <span className="text-[8px] text-gray-600 font-black uppercase">{r.unit}</span>
                                        </div>
                                        <div className="relative mt-1 w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                                            <div className={`${r.color.replace('text-', 'bg-')} h-full rounded-full transition-all duration-700`} style={{ width: `${fill}%` }} />
                                        </div>
                                    </>
                                )}
                            </div>
                            );
                        })}
                    </div>
                );
            default:
                return null;
        }
    };

    return (
        <div className="w-full flex-1 flex flex-col relative transition-colors duration-500 overflow-hidden min-h-0" style={{ backgroundColor: bgTheme }}>


                        {/* ── LIVE ALARM BAR ─────────────────────────────────────────────── */}
            {activeAlarms.length > 0 && !alarmsAck && (
                <div className="relative overflow-hidden border-b border-red-500/40 bg-black/80 backdrop-blur-sm"
                     style={{ animation: 'none' }}>
                    {/* Red/yellow pulsing background based on worst severity */}
                    <div className={`absolute inset-0 opacity-20 animate-pulse ${
                        activeAlarms.some(a => a.severity === 'HH' || a.severity === 'LL')
                            ? 'bg-red-600'
                            : 'bg-yellow-500'
                    }`} />

                    <div className="flex items-center gap-3 px-3 py-1.5 relative z-10">
                        {/* Bell icon */}
                        <div className={`flex items-center gap-1.5 shrink-0 ${
                            activeAlarms.some(a => a.severity === 'HH' || a.severity === 'LL')
                                ? 'text-red-400' : 'text-yellow-400'
                        }`}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="animate-bounce">
                                <path d="M12 22C13.1 22 14 21.1 14 20H10C10 21.1 10.9 22 12 22ZM18 16V11C18 7.93 16.36 5.36 13.5 4.68V4C13.5 3.17 12.83 2.5 12 2.5C11.17 2.5 10.5 3.17 10.5 4V4.68C7.63 5.36 6 7.92 6 11V16L4 18V19H20V18L18 16Z"/>
                            </svg>
                            <span className="text-[10px] font-black uppercase tracking-widest">
                                {activeAlarms.length} ALARM{activeAlarms.length > 1 ? 'S' : ''}
                            </span>
                        </div>

                        {/* Scrolling alarm ticker */}
                        <div className="flex-1 overflow-hidden">
                            <div className="flex gap-4 items-center flex-wrap">
                                {activeAlarms.map((alarm, i) => (
                                    <div key={i}
                                         className={`flex items-center gap-1.5 group ${canConfigure ? 'cursor-pointer' : 'cursor-default'}`}
                                         onClick={canConfigure ? () => setActiveConfigParam({ paramKey: alarm.paramKey, label: alarm.label, unit: '', defaultMax: 500 }) : undefined}>
                                        {/* Severity badge */}
                                        <span className={`text-[9px] font-black px-1.5 py-0.5 rounded font-mono tracking-widest ${
                                            alarm.severity === 'HH' || alarm.severity === 'LL'
                                                ? 'bg-red-600 text-white'
                                                : 'bg-yellow-500 text-black'
                                        }`}>
                                            {alarm.severity}
                                        </span>
                                        <span className="text-[10px] font-black text-white/80 uppercase tracking-wider group-hover:text-white transition-colors">
                                            {alarm.label}
                                        </span>
                                        <span className={`text-[10px] font-sans tabular-nums font-black ${
                                            alarm.severity === 'HH' || alarm.severity === 'LL' ? 'text-red-400' : 'text-yellow-400'
                                        }`}>
                                            {typeof alarm.value === 'number' ? alarm.value.toFixed(1) : alarm.value}
                                        </span>
                                        {i < activeAlarms.length - 1 && (
                                            <span className="text-gray-600 text-xs ml-1">|</span>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Silence button */}
                        <button
                            onClick={() => setAlarmsAck(true)}
                            className="shrink-0 text-[9px] font-black uppercase tracking-widest bg-white/10 hover:bg-white/20 border border-white/20 px-2 py-1 rounded transition-colors text-white/60 hover:text-white">
                            SILENCE
                        </button>
                    </div>
                </div>
            )}

{/* Silenced indicator */}
            {activeAlarms.length > 0 && alarmsAck && (
                <div className="flex items-center gap-2 px-3 py-1 bg-gray-900/60 border-b border-white/5">
                    <div className="w-2 h-2 rounded-full bg-yellow-500 opacity-50" />
                    <span className="text-[9px] text-gray-500 font-black uppercase tracking-widest">
                        {activeAlarms.length} alarm{activeAlarms.length > 1 ? 's' : ''} silenced
                    </span>
                    <button onClick={() => setAlarmsAck(false)}
                            className="ml-2 text-[9px] text-gray-500 hover:text-white underline transition-colors">
                        show
                    </button>
                </div>
            )}

            <div ref={containerRef} className={`viewer-twin-grid-host flex-1 overflow-x-hidden overflow-y-auto px-2 pt-0 pb-2 custom-scrollbar ${isGridMeasured ? 'opacity-100' : 'opacity-0'}`}>
                <ResponsiveGridLayout
                    key="layout-locked"
                    className="layout viewer-twin-grid"
                    width={containerWidth}
                    layouts={responsiveLayouts}
                    breakpoints={{ lg: 1200, md: 996, sm: 768, xs: 480, xxs: 0 }}
                    cols={{ lg: 12, md: 6, sm: 6, xs: 4, xxs: 4 }}
                    rowHeight={calculatedRowHeight}
                    onLayoutChange={onLayoutChange}
                    isDraggable={canEditLayout}
                    isResizable={canEditLayout}
                    resizeHandles={canEditLayout ? ['s', 'e', 'se'] : []}
                    margin={[6, 4]}
                >
                {gridLayoutItems.map(w => (
                    <div key={w.i} className="h-full">
                        <Card 
                            title={w.title} 
                            dragEnabled={canEditLayout}
                            contentClassName={w.id === 'twinstop' ? '!px-1 !pt-1 !pb-0.5' : ['drillingTrend', 'mudVol'].includes(w.id) ? '!p-1' : w.id === 'mudPump' ? '!p-2' : ''}
                            className="h-full transition-all duration-300 relative group"
                        >
                            {renderWidgetContent(w)}
                        </Card>
                    </div>
                ))}
                </ResponsiveGridLayout>
            </div>



            {/* Legacy Modals */}
            <SinglePointModal isOpen={isSinglePointModalOpen} onClose={() => setIsSinglePointModalOpen(false)} data={data} />
            
            {/* Universal Parameter Alarm Config Modal */}
            {activeConfigParam && (
                <ParameterSettingsModal
                    paramKey={activeConfigParam.paramKey}
                    label={activeConfigParam.label}
                    unit={activeConfigParam.unit}
                    defaultMax={activeConfigParam.defaultMax}
                    address={activeConfigParam.address}
                    deviceId={activeConfigParam.deviceId}
                    liveData={data}
                    onClose={() => setActiveConfigParam(null)}
                />
            )}        </div>
    );
}

const TwinstopSettingsModal = ({ isOpen, onClose, data }) => {
    const [values, setValues] = useState({
        crown: '',
        floor: '',
        offset: '',
        air: ''
    });
    const [isUpdating, setIsUpdating] = useState(false);

    const [keypadOpen, setKeypadOpen] = useState(false);
    const [keypadField, setKeypadField] = useState('');
    const [keypadLabel, setKeypadLabel] = useState('');

    const fieldAddrMap = {
        crown: 2308,
        floor: 2306,
        offset: 2312,
        air: 2318
    };

    // Pre-populate values when modal opens or telemetry data changes
    useEffect(() => {
        if (isOpen) {
            setValues({
                crown: data.Crownomatic !== undefined && data.Crownomatic !== null ? data.Crownomatic.toString() : '',
                floor: data.Flooromatic !== undefined && data.Flooromatic !== null ? data.Flooromatic.toString() : '',
                offset: data.AlarmOffset !== undefined && data.AlarmOffset !== null ? data.AlarmOffset.toString() : '',
                air: data.AirPressureSetPoint !== undefined && data.AirPressureSetPoint !== null ? data.AirPressureSetPoint.toString() : ''
            });
        }
    }, [isOpen, data]);

    if (!isOpen) return null;

    const openKeypad = (field, label) => {
        setKeypadField(field);
        setKeypadLabel(label);
        setKeypadOpen(true);
    };

    const handleKeypadAccept = async (value) => {
        const valStr = value.toString();
        setValues(prev => ({ ...prev, [keypadField]: valStr }));
        setKeypadOpen(false);

        const val = parseFloat(valStr);
        if (isNaN(val)) return alert("Please enter a valid number");

        const address = fieldAddrMap[keypadField];
        setIsUpdating(true);
        try {
            await writeModbusFloat(34, address, val, null);
        } catch (err) {
            console.error(err);
            alert(`Failed to update ${keypadField}: ${err.response?.data?.detail || err.message}`);
        } finally {
            setIsUpdating(false);
        }
    };

    const handleUpdate = async (type, address) => {
        const val = parseFloat(values[type]);
        if (isNaN(val)) return alert("Please enter a valid number");

        setIsUpdating(true);
        try {
            // Using device_id 34 for DAQ-10 PLC
            await writeModbusFloat(34, address, val, null);
            alert(`${type.toUpperCase()} updated successfully!`);
        } catch (err) {
            console.error(err);
            alert(`Failed to update ${type}: ${err.response?.data?.detail || err.message}`);
        } finally {
            setIsUpdating(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-300">
            <div className="bg-nov-card border border-nov-border rounded-2xl w-full max-w-md overflow-hidden shadow-2xl relative">
                <div className="p-4 border-b border-nov-border flex items-center justify-between bg-white/5">
                    <div className="flex items-center gap-2">
                        <Settings className="w-5 h-5 text-cyan-400" />
                        <span className="text-sm font-black text-white uppercase tracking-widest">Twinstop Setpoints</span>
                    </div>
                    <button onClick={onClose} className="p-1 hover:bg-white/10 rounded-lg transition-colors">
                        <X className="w-5 h-5 text-gray-400" />
                    </button>
                </div>
                
                <div className="p-6 space-y-6">
                    {/* Demo Mode Toggle Removed */}
                    {[
                        { id: 'crown', label: 'Crownomatic', addr: 2308, field: 'Crownomatic', unit: 'm' },
                        { id: 'floor', label: 'Flooromatic', addr: 2306, field: 'Flooromatic', unit: 'm' },
                        { id: 'offset', label: 'Alarm Offset', addr: 2312, field: 'AlarmOffset', unit: 'm' },
                        { id: 'air', label: 'Air Pressure Set Point', addr: 2318, field: 'AirPressureSetPoint', unit: 'psi' }
                    ].map((item) => (
                        <div key={item.id} className="space-y-2">
                            <div className="flex justify-between items-center px-1">
                                <span className="text-[10px] text-gray-500 font-black uppercase tracking-widest">{item.label}</span>
                                <span className="text-xs text-cyan-400 font-bold">CURRENT: {formatReading(data[item.field], 2)}{item.unit}</span>
                            </div>
                            <div className="flex gap-2">
                                <input 
                                    type="text"
                                    value={values[item.id]}
                                    placeholder="Enter value"
                                    readOnly
                                    onClick={() => openKeypad(item.id, item.label)}
                                    onFocus={(e) => e.target.blur()}
                                    className="flex-1 bg-[#0f172a] border border-white/5 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-cyan-500/50 transition-colors cursor-pointer select-none font-mono"
                                />
                                <button 
                                    onClick={() => handleUpdate(item.id, item.addr)}
                                    disabled={isUpdating}
                                    className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-[10px] font-black text-white uppercase tracking-wider rounded-lg transition-colors active:scale-95"
                                >
                                    Update
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
                
                <div className="p-4 bg-white/5 border-t border-white/5 text-center">
                    <p className="text-[10px] text-gray-600 font-bold uppercase tracking-tight">Warning: Setpoints affect rig safety shutdown logic.</p>
                </div>
            </div>

            <NumericKeypad
                isOpen={keypadOpen}
                title="TWINSTOP SETPOINTS"
                fieldLabel={keypadLabel}
                initialValue={values[keypadField] || ''}
                unit={keypadField === 'air' ? 'psi' : 'm'}
                onAccept={handleKeypadAccept}
                onCancel={() => setKeypadOpen(false)}
            />
        </div>
    );
};


