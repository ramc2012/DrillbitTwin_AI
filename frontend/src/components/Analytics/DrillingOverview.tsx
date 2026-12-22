import React, { useMemo } from 'react';
import { Activity, Anchor, Droplets, Gauge, RotateCw, Ruler, TrendingDown, Waves, Weight } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AnalyticsLayout, AdvisoryPanel, EmptyAnalytics, KpiStrip, MetricCard, Panel, ScoreGauge, ScoreList, StatusBadge } from './AnalyticsLayout';
import { Distribution } from './AnalyticsWidgets';
import { downsampleTrend, inferRigState, summarizeTrend } from './analyticsData';
import { analyticsChartTheme, analyticsColors as colors } from './analyticsTheme';
import useAnalyticsData from './useAnalyticsData';

const format = (value, digits = 0) => Number.isFinite(value) ? value.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '--';
const modeLabel = (mode) => inferRigState({ operationMode: mode }).label;
const clockLabel = (timestamp) => new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function RigState({ values, live }: { values?: any; live?: any }) {
    const states = ['Drilling', 'Connection', 'Circulating', 'Reaming', 'Trip', 'Static'];
    const inferred = inferRigState(values);
    const current = inferred.code === 'DRILLING' ? 'Drilling' : inferred.code === 'CIRCULATE' ? 'Circulating' : inferred.code === 'REAMING' ? 'Reaming' : inferred.code.startsWith('TRIP') ? 'Trip' : 'Static';
    return (
        <Panel title="CURRENT RIG STATE" className="analytics-state-panel">
            <div className="analytics-state-lead"><div><Anchor size={27} /></div><p><strong>{live ? modeLabel(values.operationMode) : 'UNKNOWN'}</strong><span>{live ? `Unverified source: ${inferred.label}` : '--'}</span></p></div>
            <div className="analytics-state-modes">{states.map((state) => <div className={live && current === state ? 'is-active' : ''} key={state}><i /><span>{state}</span></div>)}</div>
            <div className="analytics-state-details">
                {['Time in Current State', 'On Bottom', 'In Current Stand', 'Depth in Stand'].map((label) => <div key={label}><span>{label}</span><strong>--</strong></div>)}
            </div>
        </Panel>
    );
}

function Events({ active }: { active?: any }) {
    return <Panel title="ACTIVE ANALYTICS EVENTS" action={<StatusBadge tone={active.length ? 'critical' : 'normal'}>{active.length}</StatusBadge>} className="analytics-events">
        {active.length ? active.slice(0, 4).map((alarm) => <div className="analytics-event" key={alarm.id || alarm.label}><i className={`is-${alarm.priority || 'P3'}`} /><span>{alarm.label || alarm.id}</span><em>{alarm.priority}</em></div>) : <EmptyAnalytics compact label="EVENT SOURCE UNAVAILABLE" />}
    </Panel>;
}

export default function DrillingOverview() {
    const { values, trend, live, gto }: any = useAnalyticsData();
    const active = [];
    const chartData = useMemo(() => downsampleTrend(trend).map((row) => ({ ...row, time: clockLabel(row.timestamp) })), [trend]);
    const summary = useMemo(() => summarizeTrend(trend), [trend]);
    const hasRop = chartData.some((point) => Number.isFinite(point.rop));
    const hasDepth = chartData.some((point) => Number.isFinite(point.bitDepth) || Number.isFinite(point.wellDepth));
    const topMetrics = [
        ['WELL DEPTH', values.wellDepth, 'm', colors.cyan, Ruler, 1], ['BIT DEPTH', values.bitDepth, 'm', colors.blue, Anchor, 1],
        ['ROP', values.rop, 'm/hr', colors.green, TrendingDown, 1], ['WOB', values.wob, 't', colors.purple, Weight, 1],
        ['HOOK LOAD', values.hookLoad, 't', colors.amber, Gauge, 1], ['RPM', values.rpm, 'rpm', colors.blue, RotateCw, 0],
        ['TORQUE', values.torque, 'kNm', colors.red, Activity, 1], ['SPP', values.spp, 'psi', colors.cyan, Waves, 0],
        ['FLOW IN', values.flowIn, 'gpm', colors.green, Droplets, 0], ['SPM', values.spm, 'spm', colors.cyan, Gauge, 0],
    ];
    const scores = ['Drilling Performance', 'Well Balance', 'Hole Cleaning', 'Wellbore Health', 'Drillstring Condition', 'Rig Efficiency', 'Data Confidence'].map((label) => ({ label, value: null }));

    return (
        <AnalyticsLayout title="Drilling Overview" subtitle="Real-time rig analytics. Turning data into better decisions." live={live} gto={gto}>
            <div className="analytics-metric-row">{topMetrics.map(([label, value, unit, color, icon, digits]) => <MetricCard key={label} label={label} value={format(value, digits)} unit={unit} color={color} icon={icon} noData={!live || value == null} />)}</div>

            <div className="analytics-main-grid">
                <Panel title="DRILLING INTELLIGENCE INDEX" className="analytics-intelligence">
                    <ScoreGauge noData />
                    <ScoreList items={scores} />
                </Panel>
                <RigState values={values} live={live} />
                <div className="analytics-side-stack"><AdvisoryPanel live={live} /><Events active={active} /></div>
            </div>

            <div className="analytics-chart-grid">
                <Panel title="ROP TREND" trendRange>
                    {hasRop ? <ResponsiveContainer width="100%" height={150}><LineChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}><CartesianGrid stroke={analyticsChartTheme.grid} vertical={false} /><XAxis dataKey="time" stroke={analyticsChartTheme.axis} tick={{ fontSize: 10 }} minTickGap={35} /><YAxis stroke={analyticsChartTheme.axis} tick={{ fontSize: 10 }} width={42} /><Tooltip contentStyle={analyticsChartTheme.tooltip} /><Line type="monotone" dataKey="rop" stroke={colors.cyan} dot={false} strokeWidth={2} connectNulls={false} /></LineChart></ResponsiveContainer> : <EmptyAnalytics />}
                </Panel>
                <Panel title="DEPTH PROGRESS" trendRange>
                    {hasDepth ? <ResponsiveContainer width="100%" height={150}><AreaChart data={chartData} margin={{ top: 8, right: 12, left: -4, bottom: 0 }}><defs><linearGradient id="depthFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={colors.green} stopOpacity=".25"/><stop offset="1" stopColor={colors.green} stopOpacity="0"/></linearGradient></defs><CartesianGrid stroke={analyticsChartTheme.grid} vertical={false}/><XAxis dataKey="time" stroke={analyticsChartTheme.axis} tick={{ fontSize: 10 }} minTickGap={35}/><YAxis reversed stroke={analyticsChartTheme.axis} tick={{ fontSize: 10 }} width={48}/><Tooltip contentStyle={analyticsChartTheme.tooltip}/><Area type="monotone" dataKey="wellDepth" stroke={colors.cyan} fill="none" dot={false} connectNulls={false}/><Area type="monotone" dataKey="bitDepth" stroke={colors.green} fill="url(#depthFill)" dot={false} connectNulls={false}/></AreaChart></ResponsiveContainer> : <EmptyAnalytics />}
                </Panel>
                <Distribution title="RIG ACTIVITY DISTRIBUTION" items={summary.distribution}/>
            </div>

            <Panel title="SELECTED RANGE" className="analytics-kpi-panel"><KpiStrip items={[
                { label: 'METERS DRILLED', value: format(summary.drilledDepth, 1), unit: 'm' }, { label: 'AVG ROP', value: format(summary.avgRop, 1), unit: 'm/hr', color: colors.green },
                { label: 'MAX ROP', value: format(summary.maxRop, 1), unit: 'm/hr' }, { label: 'RIG EFFICIENCY', value: format(NaN, 0), unit: '%' },
                { label: 'CONNECTION EFFICIENCY', value: '--', unit: '%' }, { label: 'TRIP EFFICIENCY', value: '--', unit: '%' },
                { label: 'ILT', value: '--', unit: 'min', color: colors.cyan }, { label: 'NPT', value: '--', unit: 'min', color: colors.red },
            ]} /></Panel>
        </AnalyticsLayout>
    );
}
