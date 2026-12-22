import React, { useState } from 'react';
import RigShell, { Card, Empty, Kpi, Loading } from './RigShell';
import { useRigAnalytics, useSeriesRows } from './rigApi';
import { ParamPicker, SyncTrends, ZoomBar, useDefaultParams } from './charts';
import { fmt, fmtDur, signalMeta } from './format';

export default function RigTrends() {
    const { data, loading, error, refresh, selection } = useRigAnalytics();
    const rows = useSeriesRows(data);
    const defaults = useDefaultParams(rows);
    const [params, setParams] = useState(null);
    const [zoom, setZoom] = useState(null);
    const dev = data?.trend_deviations || [];
    const op = dev[0]?.operation;
    return <RigShell title="Trends & deviations" data={data} loading={loading} error={error} refresh={refresh} selection={selection}>
        <Loading data={data} loading={loading} error={error} />
        {data && <>
            <div className="ra-note ra-banner-note">This page compares recent behaviour with earlier behaviour <b>in the same operation</b>. It does not forecast, score risk or predict failures.</div>
            <div className="ra-kpis">
                <Kpi label="Compared operation" value={op ? (data.operation_labels?.[op] || op) : '--'} sub="Dominant state in the last 30 min" />
                <Kpi label="Recent window" value="30 min" sub="vs. rest of the selected period" />
                <Kpi label="Largest change" value={dev.filter(d => d.change_pct != null).length ? `${fmt(Math.max(...dev.filter(d => d.change_pct != null).map(d => Math.abs(d.change_pct))), 0)} %` : '--'} sub="Median vs median" />
                <Kpi label="Period" value={fmtDur(data.stop - data.start)} />
            </div>
            <Card title="Recent vs earlier (same operation)" info="Median of the last 30 minutes vs median of earlier samples in the same operation. Baseline spread = P90 − P10 of the earlier samples, to judge whether a change is unusual.">
                {dev.length ? <div className="ra-table-wrap"><table className="ra-table">
                    <thead><tr><th>Parameter</th><th>Recent median</th><th>Earlier median</th><th>Change</th><th>Earlier spread (P10–P90)</th><th>Samples recent / earlier</th><th>Note</th></tr></thead>
                    <tbody>{dev.map(d => {
                        const m = signalMeta(data, d.key);
                        const outside = d.baseline_spread != null && d.recent_median != null && d.baseline_median != null && Math.abs(d.recent_median - d.baseline_median) > d.baseline_spread;
                        return <tr key={d.key}><td>{m.label}</td><td>{fmt(d.recent_median, 1)} {m.unit}</td><td>{fmt(d.baseline_median, 1)} {m.unit}</td>
                            <td>{d.change_pct == null ? '--' : `${d.change_pct > 0 ? '+' : ''}${fmt(d.change_pct, 1)} %`}</td><td>{fmt(d.baseline_spread, 1)} {m.unit}</td>
                            <td>{d.recent_n} / {d.baseline_n}</td>
                            <td>{!d.recent_n || !d.baseline_n ? 'Insufficient samples' : outside ? 'Change larger than earlier spread — review' : 'Within earlier spread'}</td></tr>;
                    })}</tbody></table></div> : <Empty>Not enough samples in one operation to compare.</Empty>}
            </Card>
            <Card title="Synchronised trends" info="Separate axis per parameter; hover is synchronised; drag to zoom." action={<><ParamPicker rows={rows} value={params ?? defaults} onChange={setParams} /><ZoomBar zoom={zoom} setZoom={setZoom} /></>}>
                <SyncTrends data={data} rows={rows} params={params ?? defaults} zoom={zoom} setZoom={setZoom} />
            </Card>
        </>}
    </RigShell>;
}
