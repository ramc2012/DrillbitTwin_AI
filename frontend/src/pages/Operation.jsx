import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
    Activity,
    Anchor,
    ArrowDown,
    ArrowUp,
    Clock3,
    RefreshCw,
    ShieldAlert,
} from 'lucide-react';
import {
    CartesianGrid,
    Legend,
    Line,
    LineChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import { getRigHistory } from '../api';
import { useRealtimeData } from '../hooks/useRealtimeData';
import BOP from './BOP';

const STORAGE_KEY = 'operation_page_state_v3';

const RANGE_OPTIONS = [
    { id: '-1m', label: '1m' },
    { id: '-5m', label: '5m' },
    { id: '-10m', label: '10m' },
    { id: '-15m', label: '15m' },
    { id: '-30m', label: '30m' },
    { id: '-1h', label: '1h' },
    { id: '-6h', label: '6h' },
    { id: '-12h', label: '12h' },
];

const FIELD_ALIASES = {
    // Keep the DAQ-10 raw register names first so Fishing Operation always follows
    // the live Modbus telemetry coming from the DAQ-10 device.
    hookLoad: ['WOH', 'HookLoad', 'WOHLoad'],
    wob: ['WOB', 'WeightOnBit'],
    bitDepth: ['BitDepth', 'BITDEPTH', 'BIT DEPTH'],
    holeDepth: ['Depth', 'DEPTH'],
    blockPosition: ['BH', 'BlockPosition', 'BLOCK_HEIGHT', 'BLOCK_POS', 'BlockHeight', 'BLOCK POSITION', 'BlockHeightMM'],
    standpipePressure: ['STP_PRS', 'StandpipePressure', 'STANDPIPE PRESSURE', 'STANDPIPE PRE', 'PUMPPRESSURE'],
    pumpPressure: ['STP_PRS', 'StandpipePressure', 'PumpPressure', 'PUMP_PRESSURE', 'Pump Pressure', 'PUMP PRESSURE'],
    rpm: ['RPM', 'TopDriveRPM', 'RotaryRPM', 'HTD RPM'],
    torque: ['TORQUE', 'Torque', 'ROTARY TORQ', 'ROTARY TORQUE', 'TopDriveTorque'],
    flowIn: ['FLOW_RT', 'FlowRate', 'FLOW_IN', 'FLOW  IN', 'FLOW IN'],
    rap: ['RAP', 'RigAirPressure', 'AIR_PRESSURE', 'AIR PRESSURE'],
    tongTorque: ['TONG_TRQ', 'Pipe Torque', 'TongTorque', 'TONG TORQUE'],
};

const shellCard = 'rounded-2xl border border-white/10 bg-[#253248] shadow-[0_18px_40px_rgba(0,0,0,0.22)]';
const statCard = 'rounded-2xl border border-white/10 bg-[#334257] shadow-[0_10px_24px_rgba(0,0,0,0.16)]';

function getFieldValue(source, candidates, fallback = null) {
    for (const key of candidates) {
        const value = source?.[key];
        if (value !== undefined && value !== null && value !== '') {
            const numeric = Number(value);
            return Number.isFinite(numeric) ? numeric : fallback;
        }
    }
    return fallback;
}

function getDaqValue(source, aliasKey, fallback = null) {
    return getFieldValue(source, FIELD_ALIASES[aliasKey] || [aliasKey], fallback);
}

function formatValue(value, digits = 1) {
    if (value === '' || value === null || value === undefined) return '--';
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric.toFixed(digits) : '--';
}

function formatShortTime(value) {
    if (!value) return '--:--';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '--:--';
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function formatShortDateTime(value) {
    if (!value) return '--';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '--';
    const day = String(date.getDate()).padStart(2, '0');
    const month = date.toLocaleString('en-US', { month: 'short' });
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${day} ${month}, ${hours}:${minutes}`;
}

function getRangeLabel(range) {
    const option = RANGE_OPTIONS.find((item) => item.id === range);
    if (!option) return 'Last 10 minutes';
    const label = option.label.toLowerCase();
    if (label.endsWith('m')) {
        return `Last ${label.replace('m', '')} minutes`;
    }
    if (label.endsWith('h')) {
        return `Last ${label.replace('h', '')} hours`;
    }
    return `Last ${option.label}`;
}

function OperationTab({ icon: Icon, label, active, onClick }) {
    return (
        <button
            onClick={onClick}
            className={`inline-flex items-center gap-3 border-b-2 px-4 pb-4 pt-2 text-[18px] font-black transition-colors ${
                active
                    ? 'border-sky-400 text-sky-400'
                    : 'border-transparent text-white/75 hover:text-white'
            }`}
        >
            <Icon size={20} />
            <span>{label}</span>
        </button>
    );
}

function RangeButton({ active, icon: Icon, children, onClick }) {
    return (
        <button
            onClick={onClick}
            className={`flex h-10 min-w-[50px] items-center justify-center gap-1.5 rounded-lg border px-3 text-[14px] font-black transition-colors ${
                active
                    ? 'border-sky-400 bg-sky-400 text-slate-950'
                    : 'border-white/12 bg-[#182235] text-white/85 hover:border-sky-400/60 hover:text-white'
            }`}
        >
            {Icon ? <Icon size={16} /> : null}
            {children ? <span>{children}</span> : null}
        </button>
    );
}

function MetricCard({ title, value, unit, tone = 'text-sky-400', subtitle, danger = false }) {
    return (
        <div className={`${statCard} p-4 ${danger ? 'border-red-400/60' : ''}`}>
            <div className={`text-[13px] font-black uppercase tracking-[0.04em] ${danger ? 'text-red-400' : 'text-white/85'}`}>
                {title}
            </div>
            <div className={`mt-3 flex items-end gap-2 ${tone}`}>
                <span className="text-5xl font-black leading-none">{value}</span>
                {unit ? <span className="pb-1 text-[14px] font-bold text-white/85">{unit}</span> : null}
            </div>
            {subtitle ? <div className="mt-4 text-[12px] text-white/80">{subtitle}</div> : null}
            <div className="mt-3 h-2 w-full rounded-full bg-white/8" />
        </div>
    );
}

function SmallMetric({ title, value, unit, color = 'text-sky-400', subtitle }) {
    return (
        <div className={`${statCard} p-3.5`}>
            <div className="text-[12px] font-black uppercase tracking-[0.04em] text-white/85">{title}</div>
            <div className={`mt-2.5 flex items-end gap-2 ${color}`}>
                <span className="text-4xl font-black leading-none">{value}</span>
                {unit ? <span className="pb-1 text-[13px] font-bold text-white/80">{unit}</span> : null}
            </div>
            {subtitle ? <div className="mt-3 text-[11px] text-white/80">{subtitle}</div> : null}
            <div className="mt-3 h-2 w-full rounded-full bg-white/8" />
        </div>
    );
}

function TargetMetric({ title, value, unit, color = 'text-sky-400', subtitle, onChange }) {
    return (
        <div className={`${statCard} p-3.5`}>
            <div className="text-[12px] font-black uppercase tracking-[0.04em] text-white/85">{title}</div>
            <div className={`mt-2 flex items-baseline gap-2 ${color}`}>
                <input type="number" min="0" step="any" value={value ?? ''} onChange={event => onChange(event.target.value)} aria-label={title} className="w-full min-w-0 bg-transparent text-4xl font-black leading-none outline-none" />
                {unit ? <span className="text-[13px] font-bold text-white/80">{unit}</span> : null}
            </div>
            {subtitle ? <div className="mt-3 text-[11px] text-white/80">{subtitle}</div> : null}
            <div className="mt-3 h-2 w-full rounded-full bg-white/8" />
        </div>
    );
}

function InlineValueCard({ title, value, unit, color = 'text-white' }) {
    return (
        <div className={`${statCard} flex items-center justify-between px-4 py-3.5`}>
            <span className="text-[17px] text-white/90">{title}</span>
            <div className={`flex items-end gap-2 ${color}`}>
                <span className="text-4xl font-black leading-none">{value}</span>
                {unit ? <span className="pb-1 text-[13px] font-bold text-white/85">{unit}</span> : null}
            </div>
        </div>
    );
}

function TrendChart({ title, data, lines }) {
    return (
        <div className={`${shellCard} p-5`}>
            <div className="mb-4 text-[18px] text-white/90">{title}</div>
            <div className="h-[340px] w-full rounded-2xl border border-white/10 bg-[#2f3b50] p-4">
                <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data}>
                        <CartesianGrid stroke="rgba(255,255,255,0.12)" strokeDasharray="4 4" />
                        <XAxis dataKey="label" tick={{ fill: '#d8e2f0', fontSize: 12 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: '#d8e2f0', fontSize: 12 }} axisLine={false} tickLine={false} />
                        <Tooltip
                            labelFormatter={(_, payload) => formatShortDateTime(payload?.[0]?.payload?.time)}
                            contentStyle={{
                                background: '#111827',
                                border: '1px solid rgba(255,255,255,0.12)',
                                borderRadius: '14px',
                                color: '#fff',
                            }}
                        />
                        <Legend wrapperStyle={{ color: '#fff' }} />
                        {lines.map((line) => (
                            <Line
                                key={line.key}
                                type="monotone"
                                dataKey={line.key}
                                name={line.name}
                                stroke={line.stroke}
                                strokeWidth={2.5}
                                dot={false}
                                activeDot={{ r: 5 }}
                                connectNulls
                            />
                        ))}
                    </LineChart>
                </ResponsiveContainer>
            </div>
        </div>
    );
}

function SectionTitle({ icon: Icon, title, right }) {
    return (
        <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
                <Icon size={20} className="text-amber-300" />
                <h2 className="text-[18px] font-black text-amber-300">{title}</h2>
            </div>
            {right}
        </div>
    );
}

function FishingOperation({ live, history, range, onRangeChange, onRefresh, settings = {}, setSettings, connectionStatus }) {
    const actualHookLoad = getDaqValue(live, 'hookLoad');
    const bitDepth = getDaqValue(live, 'bitDepth', getDaqValue(live, 'holeDepth'));
    const blockPosition = getDaqValue(live, 'blockPosition');
    const wob = getDaqValue(live, 'wob');
    const pumpPress = getDaqValue(live, 'standpipePressure', getDaqValue(live, 'pumpPressure'));
    const torque = getDaqValue(live, 'torque');
    const flowIn = getDaqValue(live, 'flowIn');

    const s = settings || {};
    const stringWeight = s.stringWeight === '' || s.stringWeight == null ? null : Number(s.stringWeight);
    const tensileLimit = s.tensileLimit === '' || s.tensileLimit == null ? null : Number(s.tensileLimit);
    const fishTop = s.fishTop === '' || s.fishTop == null ? null : Number(s.fishTop);
    const upJars = s.upJars === '' || s.upJars == null ? null : Number(s.upJars);
    const downJars = s.downJars === '' || s.downJars == null ? null : Number(s.downJars);

    const overpull = actualHookLoad == null || stringWeight == null ? null : Math.max(actualHookLoad - stringWeight, 0);
    const tensileUtilized = tensileLimit > 0 && overpull != null ? (overpull / tensileLimit) * 100 : null;
    const distanceToFish = fishTop == null || bitDepth == null ? null : Math.max(fishTop - bitDepth, 0);
    const trendData = useMemo(() => {
        return history.map((row) => {
            const hookLoadValue = getDaqValue(row, 'hookLoad');
            const depthValue = getDaqValue(row, 'bitDepth', getDaqValue(row, 'holeDepth'));
            const rpmValue = getDaqValue(row, 'rpm');
            const pumpValue = getDaqValue(row, 'standpipePressure', getDaqValue(row, 'pumpPressure'));
            return {
                time: row.time,
                label: formatShortTime(row.time),
                hookload: hookLoadValue == null ? null : Number(hookLoadValue.toFixed(2)),
                depth: depthValue == null ? null : Number(depthValue.toFixed(2)),
                overpull: hookLoadValue == null || stringWeight == null ? null : Number(Math.max(hookLoadValue - stringWeight, 0).toFixed(2)),
                rpm: rpmValue == null ? null : Number(rpmValue.toFixed(2)),
                pump: pumpValue == null ? null : Number(pumpValue.toFixed(2)),
            };
        });
    }, [history, stringWeight]);

    const rangeLabel = getRangeLabel(range);

    const updateSetting = (key, value) => {
        setSettings((prev) => ({ ...prev, [key]: value }));
    };

    return (
        <div className="space-y-4">
        <div role="status" className="flex items-center gap-3 rounded-xl border border-amber-400/20 bg-amber-400/10 px-4 py-3 text-[15px] font-bold text-amber-300">
            <span className={`h-3 w-3 shrink-0 rounded-full ${connectionStatus === 'connected' || connectionStatus === 'partial' ? 'bg-emerald-400 shadow-[0_0_12px_#34d399]' : 'bg-amber-400'}`} />
            {connectionStatus === 'connected' || connectionStatus === 'partial'
                ? `Live telemetry ${connectionStatus === 'partial' ? '(partial)' : 'connected'}`
                : 'No live data — alarm state unknown'}
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(220px,0.9fr)_minmax(360px,1.8fr)_minmax(280px,0.9fr)]">
            <div className="space-y-6">
                <SectionTitle icon={ArrowUp} title="Critical Hoisting (Primary)" />
                <MetricCard
                    title="Actual Hook Load"
                    value={formatValue(actualHookLoad)}
                    unit="tons"
                    tone="text-sky-400"
                    subtitle={`String Wt (Tare): ${formatValue(stringWeight)} t`}
                />
                <MetricCard
                    title="String Weight"
                    value={formatValue(stringWeight, 0)}
                    unit="tons"
                    tone="text-violet-400"
                    subtitle="Free / tare weight (input)"
                />
                <MetricCard
                    title="Calculated Overpull"
                    value={formatValue(overpull, 2)}
                    unit="tons"
                    tone="text-red-400"
                    subtitle={`Tensile Limit Utilized ${formatValue(tensileUtilized, 2)}%`}
                    danger
                />
                <div className={`${shellCard} p-4`}>
                    <div className="text-[14px] font-black uppercase tracking-[0.04em] text-white/85">Fishing Settings</div>
                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                        {[
                            ['String Wt (tons)', 'stringWeight'],
                            ['Tensile Limit (tons)', 'tensileLimit'],
                        ].map(([label, key]) => (
                            <label key={key} className="block">
                                <div className="mb-1.5 text-[12px] text-white/80">{label}</div>
                                <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    value={settings[key]}
                                    onChange={(e) => updateSetting(key, e.target.value)}
                                    className="h-12 w-full rounded-lg border border-white/10 bg-[#121b2d] px-3 text-[20px] font-bold text-white outline-none focus:border-sky-400"
                                />
                            </label>
                        ))}
                    </div>
                    <details className="mt-3 rounded-lg border border-white/10 bg-[#121b2d]/70 p-3">
                        <summary className="cursor-pointer text-[12px] font-bold text-white/75">Advanced jarring and safety settings</summary>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            {[
                                ['Up Jars', 'upJars'],
                                ['Down Jars', 'downJars'],
                            ].map(([label, key]) => (
                                <label key={key} className="block">
                                    <div className="mb-1.5 text-[12px] text-white/80">{label}</div>
                                    <input type="number" min="0" step="any" value={settings[key] ?? ''} onChange={event => updateSetting(key, event.target.value)} className="h-10 w-full rounded-lg border border-white/10 bg-[#121b2d] px-3 text-base font-bold text-white outline-none focus:border-sky-400" />
                                </label>
                            ))}
                        </div>
                    </details>
                </div>
            </div>

            <div className="space-y-6">
                <SectionTitle
                    icon={Activity}
                    title="Operation Analytics"
                    right={<div className="text-lg text-white/80">{rangeLabel}</div>}
                />
                <div className="flex flex-wrap items-center gap-3">
                    <RangeButton icon={Clock3} active={false} onClick={() => undefined} />
                    <div className="h-8 w-px bg-white/15" />
                    {RANGE_OPTIONS.map((option) => (
                        <RangeButton
                            key={option.id}
                            active={range === option.id}
                            onClick={() => onRangeChange(option.id)}
                        >
                            {option.label}
                        </RangeButton>
                    ))}
                    <button
                        onClick={onRefresh}
                        className="flex h-10 items-center gap-2 rounded-lg border border-sky-400/60 px-4 text-[14px] font-black text-sky-400 transition-colors hover:bg-sky-400/10"
                    >
                        <RefreshCw size={16} />
                        <span>RESYNC</span>
                    </button>
                </div>

                <TrendChart
                    title="WOH vs DEPTH (Trend)"
                    data={trendData}
                    lines={[
                        { key: 'hookload', name: 'hookload', stroke: '#38bdf8' },
                        { key: 'depth', name: 'depth', stroke: '#fbbf24' },
                    ]}
                />

                <TrendChart
                    title="OVERPULL HISTORY"
                    data={trendData}
                    lines={[
                        { key: 'overpull', name: 'overpull', stroke: '#f87171' },
                        { key: 'rpm', name: 'rotary rpm', stroke: '#8b5cf6' },
                        { key: 'pump', name: 'pump press', stroke: '#34d399' },
                    ]}
                />
            </div>

            <div className="space-y-6">
                <div>
                    <div className="mb-4 text-[16px] font-black uppercase tracking-[0.08em] text-white/80">Hoisting & Position</div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <SmallMetric title="Bit Depth" value={formatValue(bitDepth)} unit="m" color="text-emerald-400" />
                        <TargetMetric title="Fish Top" value={settings.fishTop} unit="m" color="text-amber-300" subtitle="Target input" onChange={value => updateSetting('fishTop', value)} />
                        <SmallMetric title="Block Height" value={formatValue(blockPosition, 0)} unit="m" color="text-cyan-400" />
                        <SmallMetric title="Weight On Bit" value={formatValue(wob)} unit="t" color="text-indigo-300" subtitle="Mill / wash-over" />
                    </div>
                    <div className="mt-4">
                        <InlineValueCard title="Distance to Fish" value={formatValue(distanceToFish, 2)} unit="m" />
                    </div>
                </div>

                <div>
                    <div className="mb-4 text-[16px] font-black uppercase tracking-[0.08em] text-white/80">Jarring Ops</div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <SmallMetric title="Up Jars" value={formatValue(upJars, 0)} color="text-sky-400" subtitle="UP JARS" />
                        <SmallMetric title="Down Jars" value={formatValue(downJars, 0)} color="text-amber-300" subtitle="DOWN JARS" />
                    </div>
                </div>

                <div>
                    <div className="mb-4 text-[16px] font-black uppercase tracking-[0.08em] text-white/80">Pump & Rotation</div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <SmallMetric title="Pump Press" value={formatValue(pumpPress)} unit="psi" color="text-pink-400" />
                        <SmallMetric title="HTD RPM" value={formatValue(getDaqValue(live, 'rpm'), 0)} unit="rpm" color="text-sky-400" />
                        <SmallMetric title="Torque" value={formatValue(torque)} unit="kNm" color="text-violet-400" />
                        <SmallMetric title="Flow In" value={formatValue(flowIn)} unit="L/min" color="text-emerald-400" />
                    </div>
                </div>
            </div>
        </div>
        </div>
    );
}

export default function Operation() {
    const { data, connectionStatus } = useRealtimeData({ pollingInterval: 2000 });
    const [searchParams, setSearchParams] = useSearchParams();
    const [history, setHistory] = useState([]);
    const [pageState, setPageState] = useState(() => {
        let savedState = null;
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) savedState = JSON.parse(raw);
        } catch {
            // ignore parse errors
        }

        const urlTab = searchParams.get('tab');
        const defaultState = {
            activeTab: 'bop',
            range: '-12h',
            fishingSettings: {
                stringWeight: '',
                tensileLimit: '',
                fishTop: '',
                safetyFactor: '',
                upJars: '',
                downJars: '',
            },
        };

        const finalState = savedState ? { ...defaultState, ...savedState } : defaultState;
        if (urlTab === 'bop' || urlTab === 'fishing') {
            finalState.activeTab = urlTab;
        }
        return finalState;
    });

    useEffect(() => {
        const tab = searchParams.get('tab');
        if (tab === 'bop' || tab === 'fishing') {
            setPageState((prev) => (prev.activeTab === tab ? prev : { ...prev, activeTab: tab }));
        }
    }, [searchParams]);

    useEffect(() => {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(pageState));
        if (searchParams.get('tab') !== pageState.activeTab) {
            setSearchParams((prev) => {
                const next = new URLSearchParams(prev);
                next.set('tab', pageState.activeTab);
                return next;
            }, { replace: true });
        }
    }, [pageState, searchParams, setSearchParams]);

    const fetchHistory = async (selectedRange = pageState.range) => {
        const rows = await getRigHistory(selectedRange);
        setHistory(rows || []);
    };

    useEffect(() => {
        if (pageState.activeTab === 'fishing') {
            fetchHistory(pageState.range);
        }
    }, [pageState.activeTab, pageState.range]);

    const setActiveTab = (activeTab) => setPageState((prev) => ({ ...prev, activeTab }));
    const setRange = (range) => setPageState((prev) => ({ ...prev, range }));
    const setFishingSettings = (updater) =>
        setPageState((prev) => ({
            ...prev,
            fishingSettings: typeof updater === 'function' ? updater(prev.fishingSettings || {}) : updater,
        }));

    return (
        <div className="min-h-full bg-[#141c31] px-3 py-4 pb-24 text-white">
            <div className="mx-auto max-w-[1880px]">
                <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-white/10">
                    <OperationTab icon={ShieldAlert} label="Well Control" active={pageState.activeTab === 'bop'} onClick={() => setActiveTab('bop')} />
                    <OperationTab icon={Anchor} label="Fishing Operation" active={pageState.activeTab === 'fishing'} onClick={() => setActiveTab('fishing')} />
                </div>

                {pageState.activeTab === 'bop' && <BOP />}
                {pageState.activeTab === 'fishing' && (
                    <FishingOperation
                        live={data || {}}
                        history={history}
                        range={pageState.range}
                        onRangeChange={setRange}
                        onRefresh={() => fetchHistory(pageState.range)}
                        settings={pageState.fishingSettings}
                        setSettings={setFishingSettings}
                        connectionStatus={connectionStatus}
                    />
                )}
            </div>
        </div>
    );
}
