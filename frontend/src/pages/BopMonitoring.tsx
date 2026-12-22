import type { ReactNode } from 'react';
import React from 'react';
import { useBopOpcUa } from '../hooks/useBopOpcUa';
import { Activity, ClipboardList, Gauge, Layers } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Brush } from 'recharts';
import { useRealtimeData } from '../hooks/useRealtimeData';
import { verifiedPressure } from '../bopPressure';
import './BopMonitoring.css';

export { verifiedPressure };

const channels = [
    ['Annular Control Pressure', ['AnnularPressure'], '#26d4ef'],
    ['Manifold Control Pressure', ['ManifoldPressure', 'ManifoldPress'], '#a878ff'],
    ['Accumulator Pressure', ['AccumulatorPressure', 'AccumulatorPress'], '#f052ac'],
    ['BOP Test Pressure', [], '#ffc249'],
];
const stack = ['Annular Preventer', 'Pipe Ram', 'Blind Ram', 'Shear Ram'];

function Box({ title, icon: Icon, children }: { title?: any; icon?: any; children?: ReactNode }) {
    return <section className="bop-box"><h2>{Icon && <Icon size={17} aria-hidden="true"/>}{title}</h2>{children}</section>;
}

function StackView({ positions }: { positions?: any }) {
    return <div className="bop-stack">
        <svg viewBox="0 0 155 330" role="img" aria-label="Illustrative BOP stack, not a rig configuration">
            <defs><linearGradient id="bop-metal"><stop stopColor="#142035"/><stop offset=".27" stopColor="#53677e"/><stop offset=".47" stopColor="#d7e1eb"/><stop offset=".7" stopColor="#66798b"/><stop offset="1" stopColor="#25384c"/></linearGradient></defs>
            <path d="M63 5h29v320H63z" fill="url(#bop-metal)" stroke="#8193a8"/>
            {[31, 126, 200, 274, 302].map(y => <rect key={y} x="34" y={y} width="87" height="10" rx="2" fill="url(#bop-metal)" stroke="#a8b7c7"/>)}
            <path d="M33 45h89l10 20v31l-10 16H33L23 97V65z" fill="url(#bop-metal)" stroke="#7e93aa"/>
            {[139, 213, 257].map(y => <g key={y}>
                <rect x="10" y={y + 7} width="135" height="20" rx="4" fill="url(#bop-metal)" stroke="#627890"/>
                <rect x="43" y={y} width="69" height="34" rx="4" fill="url(#bop-metal)" stroke="#aebccd"/>
                <rect x="67" y={y + 11} width="22" height="12" rx="3" fill="#2f455a"/>
            </g>)}
        </svg>
        <ul>{stack.map((name, index) => <li key={name}><span>{name}</span><strong>{positions?.[['annular','pipe','blind','shear'][index]] || 'Unknown'}</strong></li>)}</ul>
    </div>;
}

export function BopMonitoringView({ data, section, preview = null, opc }: { data?: any; section?: any; preview?: any; opc?: any }) {
    const values = channels.map(([, keys]) => verifiedPressure(data, keys));
    const timestamps = values.filter(Boolean).map(sample => sample.timestamp);
    const newest = opc?.last_update ? new Date(opc.last_update).toLocaleString()
        : timestamps.length ? new Date(Math.max(...timestamps)).toLocaleString() : 'No verified sample';
    return <div className="bop-review">
        <div className="bop-stat-row">{channels.map(([label, , color]: any, i) => <div className="bop-stat" key={label} style={{ '--accent': color }}>
            <Gauge size={21} aria-hidden="true"/><div><h3>{label}</h3><strong>{(opc?.pressures?.[['AnnularPressure','ManifoldPressure','AccumulatorPressure','BopTestPressure'][i]] ?? values[i]?.value)?.toLocaleString() ?? (i === 3 && preview ? '2,465' : '—')} <small>psi</small></strong></div>
        </div>)}<div className="bop-stat" style={{ '--accent': preview || timestamps.length || opc?.status === 'Reporting' ? '#53d598' : '#94a3b8' }}><Activity size={21} aria-hidden="true"/><div>
            <h3>Sensor Status</h3><strong>{preview ? 'Demo data' : timestamps.length || opc?.status === 'Reporting' ? 'Reporting' : 'Unknown'}</strong><p>Last verified: {newest}</p>
            {opc && <p>OPC UA: {opc.status}</p>}
        </div></div></div>
        <div className="bop-monitor-grid">
            <Box title="BOP Stack (Illustrative)" icon={Layers}><StackView positions={opc?.positions}/><p>Schematic only. Verify rig stack and feedback assignments before use.</p></Box>
            <Box title="BOP Pressure Test — Recorded Trend" icon={Activity}>
                {preview ? <div className="bop-chart"><ResponsiveContainer><LineChart data={preview}>
                    <CartesianGrid stroke="#345372"/><XAxis dataKey="minute" stroke="#a9c2db" unit=" min"/>
                    <YAxis stroke="#a9c2db" domain={[0, 3000]} unit=" psi" width={65}/>
                    <Tooltip contentStyle={{ background: '#15283d', color: '#ebf6ff' }} labelFormatter={m => `${m} min (demo)`}/>
                    <Line type="linear" dataKey="pressure" name="Demo pressure (psi)" dot={false} stroke="#1ddcf2" strokeWidth={3} isAnimationActive={false}/>
                    <Brush dataKey="minute" height={19} stroke="#54a7ca" fill="#132b41"/>
                </LineChart></ResponsiveContainer></div> : <div className="bop-empty"><strong>No recorded test data</strong><span>Dedicated pressure transmitter and Edge Server recorder not configured.</span></div>}
                <p>{preview ? 'Synthetic visualization only. Not a procedure or acceptance reference.' : 'No pressure source substitution or automatic pass result.'}</p>
            </Box>
            <Box title="Test Session" icon={ClipboardList}><dl className="bop-session">
                <dt>Test ID</dt><dd>{preview ? 'DEMO ONLY' : 'Not available'}</dd>
                <dt>Component</dt><dd>Not entered</dd><dt>Transmitter calibration</dt><dd>Not verified</dd>
                <dt>Approved test criteria</dt><dd>Not configured</dd><dt>Review status</dt><dd>Not reviewed</dd>
            </dl><p>{section === 'testing' ? 'Recording and report export are unavailable in this build.' : 'Monitoring only. No PLC control.'}</p></Box>
        </div>
        {section === 'testing' && <Box title="Pressure Test History" icon={ClipboardList}><p>No Edge Server test records are available.</p></Box>}
        <footer>Monitoring only · Acceptance criteria per approved site procedure</footer>
    </div>;
}

export default function BopMonitoring({ section }: { section?: any }) {
    const { data, connectionStatus } = useRealtimeData();
    const opc = useBopOpcUa();
    return <BopMonitoringView data={['connected', 'partial'].includes(connectionStatus) ? data : null} section={section} opc={opc}/>;
}
