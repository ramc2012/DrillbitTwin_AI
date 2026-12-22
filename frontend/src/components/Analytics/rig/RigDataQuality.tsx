import React from 'react';
import { AlertTriangle } from 'lucide-react';
import RigShell, { Badge, Card, Empty, Kpi } from './RigShell';
import { useRigAnalytics } from './rigApi';
import { OperationTimeline } from './charts';
import { STATUS_TONE, fmt, fmtDur, fmtTime } from './format';

const STATUS_TEXT = {
    OK: 'Data present for ≥ 95% of samples',
    PARTIAL: 'Data present for part of the period',
    STALE: 'No new value recently',
    MISSING: 'Configured but no data in this period',
    'NOT CONFIGURED': 'No tag mapping found',
};

export default function RigDataQuality({ part = 'all' }: { part?: string }) {
    const PARTS = { confidence: ['kpi', 'cov', 'gaps'], sensors: ['tags'] };
    const show = k => part === 'all' || (PARTS[part] || []).includes(k);
    const { data, loading, error, refresh, selection } = useRigAnalytics();
    const q = data?.quality;
    const tags = q?.tags || [];
    const counts = tags.reduce((acc, t) => ({ ...acc, [t.status]: (acc[t.status] || 0) + 1 }), {});
    const gaps = q?.gaps || [];

    return <RigShell title="Data quality" data={data} loading={loading} error={error} refresh={refresh} selection={selection} hideSummary>
        {!data && !error && <Empty>{loading ? 'Loading analytics…' : 'No data'}</Empty>}
        {data && <>
            {show('kpi') && <>
            <div className="ra-kpis">
                <Kpi label="Period coverage" value={fmt(q.coverage_pct, 1)} unit="%" sub={`${fmtDur(q.covered_s)} with samples`} tone={q.coverage_pct < 90 ? 'warn' : undefined} />
                <Kpi label="Data gaps" value={gaps.length} sub={gaps.length ? `Longest ${fmtDur(Math.max(...gaps.map(g => g.duration_s)))}` : `None over ${fmt(data.config.gap_s, 0)} s`} tone={gaps.length ? 'warn' : undefined} />
                <Kpi label="Tags OK" value={`${counts.OK || 0} / ${tags.length}`} sub={`${counts.PARTIAL || 0} partial · ${counts.STALE || 0} stale`} />
                <Kpi label="Missing / not configured" value={`${counts.MISSING || 0} / ${counts['NOT CONFIGURED'] || 0}`} tone={counts.MISSING ? 'warn' : undefined} />
                <Kpi label="Analysis resolution" value={data.sample_s ? `${fmt(data.sample_s, 0)} s` : '--'} sub={data.sample_s > 2 ? 'Averaged buckets (states use last value)' : 'Raw samples'} />
                <Kpi label="Last sample" value={fmtTime(data.latest_t)} sub={data.compute_ms != null ? `Computed in ${data.compute_ms} ms` : undefined} />
            </div>
            </>}

            {(q?.checks || []).map(c => <div key={c.key} className="ra-sensorwarn"><div><AlertTriangle size={14} /><b>Signal check:</b><span>{c.label} in {c.samples} samples ({c.rule}).</span></div></div>)}
            {show('cov') && <>
            <Card title="Coverage timeline" info="Coloured = classified operation; dashed = no samples received.">
                <OperationTimeline data={data} zoom={null} />
            </Card>
            </>}

            {show('tags') && <>
            <Card title="Tag availability" info="Zero is counted as a valid reading. Missing values are never shown as zero, and missing tags are never shown as healthy.">
                <div className="ra-table-wrap"><table className="ra-table">
                    <thead><tr><th>Signal</th><th>Unit</th><th>Status</th><th>Availability</th><th>Samples</th><th>Zero readings</th><th>Longest gap</th><th>Last value time</th><th>Source tags</th><th>Notes</th></tr></thead>
                    <tbody>{tags.map(t => <tr key={t.key}>
                        <td>{t.label}</td><td>{t.unit}</td>
                        <td><Badge tone={STATUS_TONE[t.status]}>{t.status}</Badge></td>
                        <td>{t.availability_pct == null ? '--' : `${fmt(t.availability_pct, 1)} %`}</td>
                        <td>{t.samples}</td><td>{t.samples ? t.zeros : '--'}</td><td>{fmtDur(t.longest_gap_s)}</td>
                        <td>{t.last_t ? fmtTime(t.last_t, true) : '--'}</td>
                        <td className="ra-mono">{(data.tag_sources?.[t.key] || []).join(', ') || '--'}</td>
                        <td className="ra-evidence">{[STATUS_TEXT[t.status], t.flatline ? 'constant value (possible frozen sensor)' : null, t.unit === 'raw' ? 'units unverified – not used in calculations' : null].filter(Boolean).join('; ')}</td>
                    </tr>)}</tbody>
                </table></div>
            </Card>
            </>}

            {show('gaps') && <>
            <Card title="Data gaps">
                {gaps.length ? <div className="ra-table-wrap ra-scroll-240"><table className="ra-table">
                    <thead><tr><th>From</th><th>To</th><th>Duration</th></tr></thead>
                    <tbody>{[...gaps].reverse().map((g, i) => <tr key={i}><td>{fmtTime(g.start, true)}</td><td>{fmtTime(g.end, true)}</td><td>{fmtDur(g.duration_s)}</td></tr>)}</tbody>
                </table></div> : <Empty>No gaps longer than {fmt(data.config.gap_s, 0)} s.</Empty>}
            </Card>
            </>}
        </>}
    </RigShell>;
}
