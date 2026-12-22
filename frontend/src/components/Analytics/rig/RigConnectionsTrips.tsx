import React, { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import RigShell, { Badge, Card, Empty, Kpi } from './RigShell';
import { useRigAnalytics, useSeriesRows } from './rigApi';
import { Breakdown, OperationTimeline, SyncTrends, ZoomBar, chartStyle, hasValues } from './charts';
import { STATUS_TONE, fmt, fmtDur, fmtTime, isNum } from './format';

const { GRID, AXIS, TOOLTIP } = chartStyle;

function TripSummary({ trips, direction, label, available = true }: { trips?: any; direction?: any; label?: any; available?: boolean }) {
    const items = trips.filter(t => t.direction === direction);
    const dist = items.reduce((s, t) => s + (t.distance_m || 0), 0);
    const moving = items.reduce((s, t) => s + (t.moving_s || 0), 0);
    const stationary = items.reduce((s, t) => s + (t.stationary_s || 0), 0);
    const stands = items.reduce((s, t) => s + (t.stands || 0), 0);
    const cycles = items.map(t => t.median_stand_cycle_s).filter(isNum);
    return <div className="ra-kpis ra-kpis-4">
        <Kpi label={`${label}: trips`} value={available ? String(items.length) : '--'} sub={!available ? 'Trip analysis unavailable' : items.length ? `${fmt(dist, 0)} m total` : 'None detected'} />
        <Kpi label="Trip speed" value={moving + stationary > 0 ? fmt(dist / ((moving + stationary) / 3600), 0) : '--'} unit="m/hr"
            info="Net bit-depth change ÷ (moving + stationary trip time). Long stationary periods are excluded." />
        <Kpi label="Moving / stationary" value={items.length ? `${fmtDur(moving)} / ${fmtDur(stationary)}` : '--'} sub={moving + stationary > 0 ? `${fmt(100 * moving / (moving + stationary), 0)}% moving` : undefined} />
        <Kpi label="Stands / cycle" value={stands ? `${stands}` : '--'} sub={cycles.length ? `median cycle ${fmtDur(cycles.sort((a, b) => a - b)[Math.floor(cycles.length / 2)])}` : 'Stand count needs clear movement legs'} />
    </div>;
}

export default function RigConnectionsTrips({ part = 'all' }: { part?: string }) {
    const PARTS = { connection: ['ckpi', 'conn', 'timeline'], trip: ['trip', 'hoist'], torque: ['hoist'] };
    const show = k => part === 'all' || (PARTS[part] || []).includes(k);
    const { data, loading, error, refresh, selection } = useRigAnalytics();
    const rows = useSeriesRows(data);
    const [zoom, setZoom] = useState(null);
    const hoistKeys = ['bit_depth', 'hookload', 'block', 'rpm', 'spm'].filter(k => hasValues(rows, k));
    const conn = data?.connections;
    const trips = data?.trips?.items || [];
    const target = conn?.target_min;
    const bars = (conn?.items || []).map((c, i) => ({
        n: i + 1, label: fmtTime(c.start), minutes: c.duration_s / 60, depth: c.depth,
        before: c.phases ? c.phases.bottom_to_slips_s / 60 : null, slips: c.phases ? c.phases.in_slips_s / 60 : null, after: c.phases ? c.phases.slips_to_bottom_s / 60 : null,
    }));
    const phases = conn?.phases_available;

    return <RigShell title="Operations — connections & trips" data={data} loading={loading} error={error} refresh={refresh} selection={selection}>
        {!data && !error && <Empty>{loading ? 'Loading analytics…' : 'No data'}</Empty>}
        {data && <>
            {show('ckpi') && <>
            <div className="ra-kpis">
                <Kpi label="Connections" value={conn && isNum(conn.count) ? conn.count : '--'} sub="Bottom-to-bottom, selected period" info={`Off-bottom interval between two drilling periods, ${fmtDur(data.config.connection_min_s)}–${fmtDur(data.config.connection_max_s)}, bit within ${data.config.connection_max_offbottom_m} m of bottom.`} />
                <Kpi label="Median connection" value={fmtDur(conn?.median_s)} sub={`Mean ${fmtDur(conn?.mean_s)}`} />
                <Kpi label="Connection time" value={fmtDur(conn?.total_s)} />
                <Kpi label="Target" value={target ? `${fmt(target, 0)} min` : 'Not set'} sub={target && conn?.count ? `${conn.above_target} of ${conn.count} above target` : 'Set in Configure'} tone={target && conn?.above_target ? 'warn' : undefined} />
                <Kpi label="Connection phases" value={phases ? 'Available' : 'Not available'} sub={phases ? `From ${conn.phase_source}` : 'Needs slips status codes or a hook-load threshold'} tone={phases ? undefined : 'muted'} />
            </div>
            </>}

            <div className={part === 'all' ? 'ra-grid ra-grid-2' : 'ra-grid'}>
                {show('conn') && <>
                <Card title="Individual connection durations" info="Bottom-to-bottom duration of each connection in time order. Dashed line: configured target.">
                    {bars.length ? <div style={{ height: 240 }}><ResponsiveContainer width="100%" height="100%">
                        <BarChart data={bars} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                            <CartesianGrid stroke={GRID} vertical={false} />
                            <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} minTickGap={20} />
                            <YAxis width={40} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} label={{ value: 'min', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: 10 }} />
                            <Tooltip contentStyle={TOOLTIP} formatter={(v, n) => [`${fmt(v, 1)} min`, n]} labelFormatter={(l, p) => `${l}${p?.[0]?.payload?.depth != null ? ` · ${fmt(p[0].payload.depth, 1)} m` : ''}`} isAnimationActive={false} />
                            {phases ? <>
                                <Bar dataKey="before" stackId="p" name="Bottom → slips" fill="#7aa7f7" isAnimationActive={false} />
                                <Bar dataKey="slips" stackId="p" name="In slips" fill="#e0a53a" isAnimationActive={false} />
                                <Bar dataKey="after" stackId="p" name="Slips → bottom" fill="#2bb7c9" isAnimationActive={false} />
                                <Legend wrapperStyle={{ fontSize: 11 }} />
                            </> : <Bar dataKey="minutes" name="Duration" fill="#e0a53a" isAnimationActive={false} />}
                            {isNum(target) && <ReferenceLine y={target} stroke="#f87171" strokeDasharray="4 3" label={{ value: 'Target', fill: '#f87171', fontSize: 10, position: 'insideTopRight' }} />}
                        </BarChart>
                    </ResponsiveContainer></div> : <Empty>No connections detected. Connections need drilling periods on both sides with bit and hole depth available.</Empty>}
                </Card>
                </>}
                {show('conn') && <>
                <Card title="Connection list">
                    {conn?.items?.length ? <div className="ra-table-wrap ra-scroll-240"><table className="ra-table">
                        <thead><tr><th>Start</th><th>Depth</th><th>Duration</th>{phases && <th>In slips</th>}<th>Status</th></tr></thead>
                        <tbody>{[...conn.items].reverse().map((c, i) => <tr key={i}>
                            <td>{fmtTime(c.start, true)}</td><td>{fmt(c.depth, 1)} m</td><td>{fmtDur(c.duration_s)}</td>
                            {phases && <td>{c.phases ? fmtDur(c.phases.in_slips_s) : '--'}</td>}
                            <td><Badge tone={STATUS_TONE[c.status || 'No target set']}>{c.status || 'No target set'}</Badge></td>
                        </tr>)}</tbody>
                    </table></div> : <Empty>None in this period.</Empty>}
                </Card>
                </>}
            </div>

            <div className={part === 'all' ? 'ra-grid ra-grid-ov' : 'ra-grid'}>
                {show('hoist') && <>
                <Card title="Hoisting & rotation" info="Bit depth, hook load, block position, RPM and pumps on aligned axes. Drag to zoom." action={<ZoomBar zoom={zoom} setZoom={setZoom} />}>
                    {hoistKeys.length ? <SyncTrends data={data} rows={rows} params={hoistKeys} zoom={zoom} setZoom={setZoom} panelHeight={58} /> : <Empty>No hoisting data in this period.</Empty>}
                </Card>
                </>}
                {show('timeline') && <>
                <Card title="Operation timeline"><OperationTimeline data={data} zoom={zoom} /><Breakdown data={data} /></Card>
                </>}
            </div>

            {show('trip') && <>
            <Card title="Tripping" info={`A trip is an off-bottom period of at least ${fmtDur(data.config.trip_min_s)} with the bit over ${data.config.trip_offbottom_m} m off bottom. Trip-out and trip-in are split at the shallowest bit position. Stationary periods over ${fmtDur(data.config.long_stationary_s)} are not trip time.`}>
                <TripSummary trips={trips} direction="TRIP_OUT" label="Trip out" available={!!data?.trips} />
                <TripSummary trips={trips} direction="TRIP_IN" label="Trip in" available={!!data?.trips} />
                {trips.length ? <div className="ra-table-wrap"><table className="ra-table">
                    <thead><tr><th>Direction</th><th>Start</th><th>Duration</th><th>Bit depth</th><th>Distance</th><th>Trip speed</th><th>Moving speed</th><th>Moving / stationary</th><th>Stands</th><th>Median cycle</th></tr></thead>
                    <tbody>{trips.map((t, i) => <tr key={i}>
                        <td>{t.direction === 'TRIP_IN' ? 'Trip in' : 'Trip out'}</td><td>{fmtTime(t.start, true)}</td><td>{fmtDur(t.duration_s)}</td>
                        <td>{fmt(t.bit_start, 0)} → {fmt(t.bit_end, 0)} m</td><td>{fmt(t.distance_m, 0)} m</td><td>{fmt(t.trip_speed_mph, 0)} m/hr</td>
                        <td>{fmt(t.moving_speed_mpm, 1)} m/min</td><td>{fmtDur(t.moving_s)} / {fmtDur(t.stationary_s)}</td><td>{t.stands ?? '--'}</td><td>{fmtDur(t.median_stand_cycle_s)}</td>
                    </tr>)}</tbody>
                </table></div> : <Empty>No trips detected in this period.</Empty>}
            </Card>
            </>}
        </>}
    </RigShell>;
}
