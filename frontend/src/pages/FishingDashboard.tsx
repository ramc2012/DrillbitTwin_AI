import type { ReactNode } from 'react';
import React, { useRef } from 'react';
import { Activity, Anchor, ArrowDownUp, Crosshair, Gauge, Layers, MoveVertical, RefreshCw, Settings, Waves } from 'lucide-react';
import { Brush, CartesianGrid, Line, LineChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import './FishingDashboard.css';

export const historyFields = ['WOH', 'HookLoad', 'BitDepth', 'BITDEPTH', 'BIT DEPTH'];
const read = (row, ...keys) => {
    for (const key of keys) {
        const value = row?.[key];
        if (typeof value === 'number' && Number.isFinite(value)) return value;
    }
    return null;
};
const input = value => value != null && String(value).trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const fmt = value => Number.isFinite(value) ? value.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—';
const stamp = value => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const chartTooltip = { backgroundColor: '#17263a', borderColor: '#496886', color: '#f1f6ff' };
const axis = { stroke: '#9fb4cc', tick: { fontSize: 11 } };

function Panel({ name, className = '', icon: Icon, controls, children }: { name?: any; className?: string; icon?: any; controls?: any; children?: ReactNode }) {
    return <section className={`fish-panel ${className}`}><header><h2>{Icon && <Icon size={17} aria-hidden="true"/>}{name}</h2>{controls}</header>{children}</section>;
}

function Bore({ depth, fishTop, distance }: { depth?: any; fishTop?: any; distance?: any }) {
    const known = [depth, fishTop].filter(Number.isFinite);
    const min = known.length ? Math.floor(Math.min(...known) - 2) : 0;
    const max = known.length ? Math.ceil(Math.max(...known) + 2) : 10;
    const y = value => 22 + (value - min) / (max - min) * 215;
    return <svg className="fish-bore" viewBox="0 0 280 260" role="img" aria-label="Schematic of fishing tool and fish top measured depths">
        <defs><linearGradient id="fish-steel"><stop stopColor="#354756"/><stop offset=".44" stopColor="#d5e3ed"/><stop offset=".68" stopColor="#8295a5"/><stop offset="1" stopColor="#354756"/></linearGradient></defs>
        <rect x="103" width="60" height="260" fill="#10161f" stroke="#62788c" strokeWidth="3"/>
        <path d="M92 0 L100 34 L93 62 L100 103 L93 144 L99 185 L92 225 L99 260 M172 0 L165 34 L172 62 L166 103 L173 144 L166 185 L172 225 L166 260" fill="none" stroke="#4d535d" strokeWidth="9"/>
        {known.length > 0 && Array.from({length: 6}, (_, i) => {
            const tick = min + (max - min) * i / 5;
            return <g key={i}><line x1="61" x2="70" y1={y(tick)} y2={y(tick)} stroke="#8198ae"/><text x="57" y={y(tick)+4} textAnchor="end">{fmt(tick)}</text></g>;
        })}
        {depth != null && <g className="fish-bore-marker" style={{transform: `translateY(${y(depth)}px)`}}>
            <path d="M128 -250h9V-13h5V0l-9 10-9-10v-13h4z" fill="url(#fish-steel)"/>
            <path d="M142 0h25l12-10" fill="none" stroke="#36d8f1"/><text x="181" y="-10" fill="#5de6fa">Tool {fmt(depth)} m</text>
        </g>}
        {fishTop != null && <g className="fish-bore-marker" style={{transform: `translateY(${y(fishTop)}px)`}}>
            <path d="M124 0h18v260h-18z" fill="url(#fish-steel)"/><path d="M142 0h26l11 13" fill="none" stroke="#c6a0f6"/><text x="181" y="17" fill="#d9b8ff">Fish {fmt(fishTop)} m</text>
        </g>}
        {!known.length && <text x="133" y="123" textAnchor="middle">No depth data</text>}
        <text x="7" y="253">Depth (m)</text>
        {distance != null && <text x="180" y="250" fill="#ffd066">Offset {fmt(distance)} m</text>}
    </svg>;
}

export default function FishingDashboard({ live, history, ranges, range, onRangeChange, onRefresh, settings, setSettings, connectionStatus }: { live?: any; history?: any; ranges?: any; range?: any; onRangeChange?: (...args: any[]) => void; onRefresh?: (...args: any[]) => void; settings?: any; setSettings?: any; connectionStatus?: any }) {
    const dialog = useRef(null);
    const current = ['connected', 'partial'].includes(connectionStatus) && !live._stale ? live : {};
    const hook = read(current, 'WOH', 'HookLoad');
    const depth = read(current, 'BitDepth', 'BITDEPTH', 'BIT DEPTH');
    const reference = input(settings.stringWeight);
    const fishTop = input(settings.fishTop);
    const overpull = hook != null && reference != null ? Math.max(0, hook - reference) : null;
    const slack = hook != null && reference != null && hook < reference ? reference - hook : null;
    const distance = fishTop != null && depth != null ? fishTop - depth : null;
    const recorded = history.map(row => ({ time: Date.parse(row.time || row._time), hook: read(row, 'WOH', 'HookLoad'),
        depth: read(row, 'BitDepth', 'BITDEPTH', 'BIT DEPTH') })).filter(row => Number.isFinite(row.time)).sort((a,b) => a.time-b.time);
    const points = recorded.filter(p => p.hook != null);
    const scatter = points.filter(p => p.depth != null);
    const stats = [
        ['Hook Load', hook, 't', Anchor], ['Reference String Weight', reference, 't', Layers, 'Operator input'],
        ['Overpull', overpull, 't', ArrowDownUp, slack != null ? `Slack-off: ${fmt(slack)} t` : null],
        ['Bit / Tool Depth', depth, 'm', MoveVertical], ['Fish Top', fishTop, 'm', Crosshair],
        ['Distance to Fish', distance, 'm', MoveVertical, distance != null && distance < 0 ? 'Tool deeper than fish top' : null],
    ];
    const pump = [['Standpipe Pressure', read(current, 'STP_PRS', 'StandpipePressure'), 'psi'],
        ['Mud Flow Rate', read(current, 'FLOW_RT'), 'gpm'], ['Rotary RPM', read(current, 'RPM'), 'rpm'],
        ['Rotary Torque', read(current, 'TORQUE'), 'kNm'], ['Weight on Bit', read(current, 'WOB', 'WeightOnBit'), 't'],
        ['Block Height', read(current, 'BH'), 'm'], ['Pump Strokes', read(current, 'TOT_SPM'), 'spm']];
    return <div className="fish-dashboard">
        <div className="fish-status"><span role="status">{current === live ? 'Live telemetry · monitoring only' : 'No fresh telemetry · monitoring only'}</span>
            <button type="button" onClick={() => dialog.current.showModal()}><Settings size={15}/> Fishing Settings</button></div>
        <div className="fish-stats">{stats.map(([label,value,unit,Icon,note]: any) => <div className="fish-stat" key={label}>
            <Icon size={20} aria-hidden="true"/><div><h2>{label}</h2><strong>{fmt(value)} <small>{unit}</small></strong>{note && <p>{note}</p>}</div>
        </div>)}</div>
        <div className="fish-grid fish-top">
            <Panel name="Wellbore Schematic (Depth)" className="fish-schematic"><Bore depth={depth} fishTop={fishTop} distance={distance}/></Panel>
            <Panel name="Hook Load & Overpull Trend" icon={Activity} controls={<div className="fish-controls">
                <select aria-label="Fishing trend time range" value={range} onChange={e=>onRangeChange(e.target.value)}>
                    {ranges.map(r=><option value={r.id} key={r.id}>Last {r.label}</option>)}</select>
                <button type="button" onClick={onRefresh} aria-label="Resync live fishing history" title="Resync live history"><RefreshCw size={15}/></button>
            </div>}>
                {points.length ? <div className="fish-plot"><ResponsiveContainer><LineChart data={recorded}>
                    <CartesianGrid stroke="#304861"/><XAxis {...axis} dataKey="time" tickFormatter={stamp} minTickGap={28}/>
                    <YAxis {...axis} width={48} label={{ value: 't', position: 'insideTopLeft', fill: '#9fb4cc', fontSize: 11 }}/><Tooltip contentStyle={chartTooltip} labelFormatter={t=>new Date(t).toLocaleString()} formatter={v=>`${fmt(v)} t`}/>
                    <Line type="linear" dataKey="hook" name="Hook load" stroke="#32daf3" strokeWidth={2} dot={points.length < 2} connectNulls={false} isAnimationActive={false}/>
                    {recorded.length > 2 && <Brush dataKey="time" tickFormatter={stamp} height={20} stroke="#76a6cb" fill="#162638"/>}
                </LineChart></ResponsiveContainer></div> : <p className="fish-empty">No hook-load history for this period</p>}
                <p className="fish-note">Historical overpull and reference line require time-stamped reference settings.</p>
            </Panel>
            <Panel name="Jarring Summary" icon={ArrowDownUp}><div className="fish-counters"><div>UP JARS<strong>—</strong></div><div>DOWN JARS<strong>—</strong></div></div>
                <p className="fish-note">Confirmed event log unavailable. Manual counts are not recorded jar events.</p></Panel>
        </div>
        <div className="fish-grid fish-bottom">
            <Panel name="Hook Load vs Tool Depth" icon={Activity}>{scatter.length ? <div className="fish-plot"><ResponsiveContainer><ScatterChart>
                <CartesianGrid stroke="#304861"/><XAxis {...axis} dataKey="depth" name="Tool depth" type="number" domain={['auto','auto']} tickFormatter={v=>Math.round(v).toLocaleString('en-IN')} tickCount={6} height={34} label={{ value: 'Tool depth (m)', position: 'insideBottom', offset: 2, fill: '#9fb4cc', fontSize: 11 }}/>
                <YAxis {...axis} dataKey="hook" name="Hook load" type="number" domain={['auto','auto']} tickFormatter={(v: any)=>String(Math.round(v))} width={48} label={{ value: 'Hook load (t)', angle: -90, position: 'insideLeft', fill: '#9fb4cc', fontSize: 11, style: { textAnchor: 'middle' } }}/>
                <Tooltip contentStyle={chartTooltip} formatter={v=>fmt(v)}/><Scatter data={scatter} fill="#32daf3" isAnimationActive={false}/>
            </ScatterChart></ResponsiveContainer></div> : <p className="fish-empty">No paired hook-load and tool-depth samples</p>}</Panel>
            <Panel name="Fishing Activity Timeline" icon={Waves}><div className="fish-unknown">Unknown</div><p className="fish-note">No validated fishing activity history for this period.</p></Panel>
            <Panel name="Pump & Rotary" icon={Gauge}><div className="fish-pump">{pump.map(([label,value,unit])=><div key={label}>{label}<strong>{fmt(value)} <small>{unit}</small></strong></div>)}</div></Panel>
        </div>
        <dialog ref={dialog} className="fish-dialog">
            <form method="dialog"><h2>Fishing Settings</h2><p>Saved in this browser only. Confirm inputs for this well and job before use.</p></form>
            {[['Reference string weight (t)','stringWeight'],['Fish top measured depth (m)','fishTop'],
                ['Approved tensile limit (t)','tensileLimit'],['Approved overpull limit (t)','overpullLimit']].map(([label,key]) =>
                <label key={key}>{label}<input type="number" min="0" step="any" value={settings[key] ?? ''}
                    onChange={e=>setSettings(prev=>({...prev,[key]:e.target.value}))}/></label>)}
            <p>Limits are reference inputs only. No automatic jar detection is active.</p><form method="dialog"><button>Close</button></form>
        </dialog>
    </div>;
}
