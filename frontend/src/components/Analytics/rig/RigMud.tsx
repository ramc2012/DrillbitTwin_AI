import React, { useState } from 'react';
import RigShell, { Card, Empty, Kpi } from './RigShell';
import { useRigAnalytics, useSeriesRows } from './rigApi';
import { EventsTable, SyncTrends, ZoomBar, hasValues } from './charts';
import { fmt, isNum } from './format';

export default function RigMud({ part = 'all' }: { part?: string }) {
    const PARTS = { hydraulics: ['kpi', 'circ', 'vol'], balance: ['vol', 'events'] };
    const show = k => part === 'all' || (PARTS[part] || []).includes(k);
    const { data, loading, error, refresh, selection } = useRigAnalytics();
    const rows = useSeriesRows(data);
    const [zoom, setZoom] = useState(null);
    const mud = data?.mud;
    const tankKeys = ['active_vol', 'tank1', 'tank2', 'tank3', 'trip_tank'].filter(k => hasValues(rows, k));
    const circKeys = ['spp', 'spm', 'spm1', 'spm2'].filter(k => hasValues(rows, k));
    const flowKeys = ['flow_in', 'flow_out_pct'].filter(k => hasValues(rows, k));
    const latest = data?.latest || {};
    const tags = Object.fromEntries((data?.quality?.tags || []).map(t => [t.key, t]));
    const activeLabel = (mud?.active_tanks || []).map(k => data?.signals?.[k]?.label || k).join(' + ');
    const volEvents = (data?.events || []).filter(e => /Surface volume/.test(e.type));

    return <RigShell title="Mud & hydraulics" data={data} loading={loading} error={error} refresh={refresh} selection={selection}>
        {!data && !error && <Empty>{loading ? 'Loading analytics…' : 'No data'}</Empty>}
        {data && <>
            {show('kpi') && <>
            <div className="ra-kpis">
                <Kpi label="Active pit volume" value={fmt(mud?.active_end_m3, 2)} unit="m3" sub={activeLabel ? `Sum of ${activeLabel}` : 'No active tanks configured'}
                    info="Active system = tanks selected in Configure. The trip tank is shown separately unless configured as active." />
                <Kpi label="Change in period" value={isNum(mud?.active_change_m3) ? `${mud.active_change_m3 > 0 ? '+' : ''}${fmt(mud.active_change_m3, 2)}` : '--'} unit="m3"
                    sub="Last − first valid active volume" info="Includes transfers, dilution and displacement. Not a kick/loss diagnosis." />
                <Kpi label="Trip tank" value={fmt(latest.trip_tank, 2)} unit="m3" sub={tags.trip_tank?.status === 'OK' ? 'Latest sample' : tags.trip_tank?.status} />
                <Kpi label="Standpipe pressure" value={fmt(latest.spp, 0)} unit="psi" sub="Latest sample" />
                <Kpi label="Pump rate" value={fmt(latest.spm, 0)} unit="spm" sub={isNum(latest.spm1) || isNum(latest.spm2) ? `P1 ${fmt(latest.spm1, 0)} · P2 ${fmt(latest.spm2, 0)}` : 'Total'} />
                <Kpi label="Flow in / flow out" value={`${fmt(latest.flow_in, 0)} gpm / ${fmt(latest.flow_out_pct, 0)} %`} sub="Different units – not subtracted" />
            </div>
            </>}

            <div className={part === 'all' ? 'ra-grid ra-grid-2' : 'ra-grid'}>
                {show('vol') && <>
                <Card title="Surface volumes" info="Active volume and each tank on separate aligned axes. Gaps are not joined." action={<ZoomBar zoom={zoom} setZoom={setZoom} />}>
                    {tankKeys.length ? <SyncTrends data={data} rows={rows} params={tankKeys} zoom={zoom} setZoom={setZoom} panelHeight={62} /> : <Empty>No tank volume data in this period.</Empty>}
                </Card>
                </>}
                {show('circ') && <>
                <Card title="Circulation and flow" info="Flow in is a volumetric rate (gpm). Flow out is a paddle/percentage indicator. Because the units differ, no flow difference is calculated.">
                    {circKeys.length + flowKeys.length ? <SyncTrends data={data} rows={rows} params={[...circKeys, ...flowKeys]} zoom={zoom} setZoom={setZoom} panelHeight={62} /> : <Empty>No circulation data in this period.</Empty>}
                </Card>
                </>}
            </div>

            {show('events') && <>
            <Card title="Surface volume indicators" info={`Raised when the active volume changes by ≥ ${data.config.volume_change_m3} m3 within ${data.config.volume_window_min} min. Each is checked for opposite changes in other tanks (transfer), single-sample steps (sensor), and the operation at the time.`}>
                <EventsTable events={volEvents} limit={20} />
                <p className="ra-foot">These are surface-data indicators for the crew to verify. They are not confirmed kick or loss diagnoses. Gain/Loss tag: {tags.gain_loss?.samples ? 'present but units unverified – not used' : 'not available'}.</p>
            </Card>
            </>}
        </>}
    </RigShell>;
}
