import React, { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import RigShell, { Card, Empty, Loading } from './RigShell';
import { downloadCsv, downloadReportCsv, useEffective, useRigAnalytics } from './rigApi';
import { EventsTable, OperationTimeline } from './charts';
import { currentTz, fmt, fmtDur, fmtTime } from './format';

export default function RigReports() {
    const { data, loading, error, refresh, selection } = useRigAnalytics();
    const { src, simulated } = useEffective();
    const [busy, setBusy] = useState('');
    const well = (src.data?.wells || []).find(w => w.ref === data?.well);
    const run = async (kind, fn) => { setBusy(kind); try { await fn(selection); } finally { setBusy(''); } };
    const rop = data?.rop || {};
    const con = data?.connections || {};
    const trips = data?.trips?.items || [];
    const npt = data?.npt_events || [];
    return <RigShell title="Reports" data={data} loading={loading} error={error} refresh={refresh} selection={selection}>
        <Loading data={data} loading={loading} error={error} />
        {data && <>
            <div className="ra-config-bar ra-noprint">
                <span>Report for the selected period, rig and well. Use the time selector above for a shift (e.g. 12 h) or a day (24 h / custom).{simulated ? ' All outputs are labelled SIMULATED.' : ''}</span>
                <button type="button" onClick={() => window.print()}><Printer size={13} /> Print / save PDF</button>
                <button type="button" onClick={() => run('r', downloadReportCsv)} disabled={!!busy}><Download size={13} /> {busy === 'r' ? 'Exporting…' : 'Report CSV'}</button>
                <button type="button" onClick={() => run('d', downloadCsv)} disabled={!!busy}><Download size={13} /> {busy === 'd' ? 'Exporting…' : 'Data CSV'}</button>
            </div>
            <article className={`ra-report ${simulated ? 'is-sim' : ''}`}>
                {simulated && <div className="ra-report-sim">SIMULATED DATA — DEMO MODE — NOT A REAL RIG REPORT</div>}
                <header>
                    <h2>Drilling activity report</h2>
                    <dl>
                        <dt>Rig</dt><dd>{data.rig?.replace(/^rig:/, '') || '--'}</dd>
                        <dt>Well</dt><dd>{well?.name || data.well || '--'}</dd>
                        <dt>Period</dt><dd>{fmtTime(data.start, true)} – {fmtTime(data.stop, true)} ({currentTz()})</dd>
                        <dt>Source</dt><dd>{data.source?.label}</dd>
                        <dt>Programme</dt><dd>{data.programme_revision ? `revision ${data.programme_revision.revision}` : 'none active'}</dd>
                        <dt>Config</dt><dd>{data.config_revision ? `revision ${data.config_revision.revision}` : 'defaults'}</dd>
                    </dl>
                </header>
                <div className="ra-report-grid">
                    <Card title="Summary"><table className="ra-table"><tbody>
                        <tr><td>Depth at end</td><td>{fmt(data.latest?.depth, 1)} m MD</td></tr>
                        <tr><td>Drilled footage</td><td>{fmt(rop.footage_m, 1)} m</td></tr>
                        <tr><td>On-bottom ROP</td><td>{fmt(rop.on_bottom_rop_mph, 1)} m/hr</td></tr>
                        <tr><td>Drilling time</td><td>{fmtDur(rop.drilling_s)}</td></tr>
                        <tr><td>Connections (median)</td><td>{con.count || 0} ({fmtDur(con.median_s)})</td></tr>
                        <tr><td>Trips</td><td>{trips.length ? trips.map(t => `${t.direction === 'TRIP_IN' ? 'In' : 'Out'} ${fmt(t.distance_m, 0)} m`).join(', ') : 'none'}</td></tr>
                        <tr><td>NPT recorded</td><td>{fmtDur(npt.reduce((s, r) => s + (r.payload.duration_s || 0), 0))} ({npt.length})</td></tr>
                        <tr><td>Data coverage</td><td>{fmt(data.quality.coverage_pct, 1)} %</td></tr>
                    </tbody></table></Card>
                    <Card title="Time by operation"><table className="ra-table"><tbody>
                        {(data.operation_totals || []).map(t => <tr key={t.op}><td>{t.label}</td><td>{fmtDur(t.duration_s)}</td></tr>)}
                    </tbody></table></Card>
                </div>
                <Card title="Operation timeline"><OperationTimeline data={data} zoom={null} /></Card>
                <Card title="Events"><EventsTable events={data.events} limit={40} /></Card>
                <Card title="NPT (recorded)">{npt.length ? <table className="ra-table"><thead><tr><th>Start</th><th>Duration</th><th>Reason</th><th>Description</th></tr></thead>
                    <tbody>{npt.map((r, i) => <tr key={i}><td>{fmtTime(r.event_time, true)}</td><td>{fmtDur(r.payload.duration_s)}</td><td>{r.payload.reason}</td><td>{r.payload.text}</td></tr>)}</tbody></table>
                    : <Empty>None recorded.</Empty>}</Card>
                <p className="ra-foot">Generated {new Date().toLocaleString()} · definitions: on-bottom ROP = footage while drilling ÷ drilling time; connection = bottom-to-bottom; NPT = crew-recorded events only.</p>
            </article>
        </>}
    </RigShell>;
}
