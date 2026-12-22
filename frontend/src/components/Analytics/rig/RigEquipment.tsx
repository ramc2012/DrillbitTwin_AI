import React from 'react';
import RigShell, { Badge, Card, Empty, Kpi, Loading } from './RigShell';
import { useRigAnalytics } from './rigApi';
import { STATUS_TONE, fmt, fmtDur, fmtTime } from './format';

const GROUPS = [
    ['Drawworks / hoisting', ['hookload', 'block', 'bit_depth', 'depth']],
    ['Top drive / rotary', ['rpm', 'torque']],
    ['Mud pumps', ['spm1', 'spm2', 'spm', 'spp', 'flow_in', 'flow_out_pct']],
    ['Tanks', ['tank1', 'tank2', 'tank3', 'trip_tank', 'total_vol']],
    ['Drilling sensors', ['wob', 'rop', 'slips', 'activity']],
];

export default function RigEquipment() {
    const { data, loading, error, refresh, selection } = useRigAnalytics();
    const u = data?.equipment_usage || {};
    const tags = Object.fromEntries((data?.quality?.tags || []).map(t => [t.key, t]));
    const strokes = (a, b) => (a == null && b == null ? '--' : `${fmt(a, 0)} / ${fmt(b, 0)}`);
    return <RigShell title="Equipment usage & sensor status" data={data} loading={loading} error={error} refresh={refresh} selection={selection}>
        <Loading data={data} loading={loading} error={error} />
        {data && <>
            <div className="ra-note ra-banner-note">Measured usage and sensor status only. No health scores, failure predictions or remaining-life estimates are calculated.</div>
            <div className="ra-kpis">
                <Kpi label="Pumps running (total)" value={fmtDur(u.pumps_running_s)} sub={`P1 ${fmtDur(u.pump1_running_s)} · P2 ${fmtDur(u.pump2_running_s)}`} />
                <Kpi label="Pump strokes P1 / P2" value={strokes(u.pump1_strokes, u.pump2_strokes)} sub="∫ SPM dt over the period" />
                <Kpi label="Pump rate difference" value={u.pump_imbalance_median_pct == null ? '--' : `${fmt(u.pump_imbalance_median_pct, 1)} %`} sub="Median |P1−P2| / mean, both running" />
                <Kpi label="Top drive rotating" value={fmtDur(u.top_drive_rotating_s)} sub={u.torque_rotating_p50 != null ? `Torque P50 ${fmt(u.torque_rotating_p50, 1)} · P95 ${fmt(u.torque_rotating_p95, 1)} (${data.config.torque_unit || 'units unverified'})` : 'Torque not available'} />
                <Kpi label="SPP while pumping" value={u.spp_pumping_p50 == null ? '--' : `${fmt(u.spp_pumping_p50, 0)}`} unit="psi" sub={u.spp_pumping_p95 != null ? `P95 ${fmt(u.spp_pumping_p95, 0)} psi` : ''} />
                <Kpi label="Block travel" value={u.block_travel_m == null ? '--' : fmt(u.block_travel_m, 0)} unit="m" sub="Sum of block movement" />
            </div>
            <div className="ra-grid ra-grid-2">
                {GROUPS.map(([title, keys]: any) => <Card key={title} title={title}>
                    <div className="ra-table-wrap"><table className="ra-table">
                        <thead><tr><th>Signal</th><th>Status</th><th>Availability</th><th>Last value time</th><th>Notes</th></tr></thead>
                        <tbody>{keys.filter(k => tags[k]).map(k => { const t = tags[k]; return <tr key={k}>
                            <td>{t.label}</td><td><Badge tone={STATUS_TONE[t.status]}>{t.status}</Badge></td>
                            <td>{t.availability_pct == null ? '--' : `${fmt(t.availability_pct, 1)} %`}</td><td>{t.last_t ? fmtTime(t.last_t, true) : '--'}</td>
                            <td className="ra-evidence">{[t.flatline ? 'constant value – possible frozen sensor' : null, t.longest_gap_s > 300 ? `longest gap ${fmtDur(t.longest_gap_s)}` : null, t.unit === 'raw' ? 'units unverified' : null].filter(Boolean).join('; ') || '—'}</td>
                        </tr>; })}</tbody></table></div>
                </Card>)}
            </div>
            {!data.series?.t?.length && <Empty>No samples in this period.</Empty>}
        </>}
    </RigShell>;
}
