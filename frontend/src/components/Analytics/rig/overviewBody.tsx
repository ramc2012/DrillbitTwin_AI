// Page 1 — Drilling Overview (single screen). Layout follows the approved reference; values from /analytics/overview
// (services/overview.py). Indicator rows show a value only where a documented formula has enough inputs; otherwise the
// reason is shown. Advisories are rule-based from evidence — no set-point or equipment command is ever issued.
import React, { useMemo, useState } from 'react';
import { CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from 'recharts';
import { Activity, Anchor, AlertTriangle, ArrowDownToLine, CheckCircle2, CircleDot, Droplets, Gauge, Info, MinusCircle, RotateCw, Ruler, Waves, Weight, XCircle,
    Lightbulb, Zap } from 'lucide-react';
import { C, NA, Panel, TimeChart, U, useUnit } from './drillstringTabs';
import { useSeriesRows , rangeParams, useApiGet, useSelection } from './rigApi';
import { fmt, fmtDur, fmtMs, fmtTime, isNum, tickTime } from './format';
import './drillstring.css';
import './wellbore.css';
import './overview.css';
import { DetailsButton, EvidenceModal } from './sheetsDetails';

const PSI_BAR = 0.0689476;
const GPM_LPM = 3.78541;
const GRID = 'rgba(120, 160, 210, 0.14)';
const AXIS = '#9fb3c8';
const TIP = { backgroundColor: '#061325', border: '1px solid #1f6fb5', borderRadius: 4, fontSize: 11, padding: '4px 8px' };
const TONE = { ok: C.green, warn: C.yellow, bad: C.red, info: C.cyan, muted: '#7b8ea5' };
const STRIP = {
    depth: [ArrowDownToLine, C.cyan, 1, 'm', 0], bit_depth: [Anchor, C.blue, 1, 'm', 0], rop: [Activity, C.green, 1, 'm/hr', 1], wob: [Weight, C.purple, 1, 't', 1],
    hookload: [Gauge, C.yellow, 1, 't', 1], rpm: [RotateCw, C.cyan, 1, 'rpm', 0], torque: [Zap, C.red, 1, 'kNm', 1], spp: [Waves, C.cyan, PSI_BAR, 'bar', 0],
    flow_in: [Droplets, C.green, GPM_LPM, 'L/min', 0], spm: [Gauge, C.blue, 1, 'spm', 0],
};
const STATES = [['drilling', 'Drilling'], ['connection', 'Connection'], ['circulating', 'Circulating'], ['reaming', 'Reaming'], ['trip', 'Trip'], ['static', 'Static']];
const ACT_C = { drilling: '#1e90ff', connection: '#22d3ee', circulation: '#22e07a', reaming: '#facc15', trip: '#f87171', ilt: '#fb923c', npt: '#f43f5e',
    other: '#c4b5fd', unknown: '#64748b', no_data: '#334155' };
const hms = s => (isNum(s) ? `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(Math.round(s % 60)).padStart(2, '0')}` : '--:--:--');

function IndexGauge({ ok, of }: { ok?: any; of?: any }) {
    const f = of ? ok / of : null;
    const r = 52, cx = 64, cy = 66;
    const arc = (a0, a1) => { const p = a => [cx + r * Math.cos(Math.PI * (1 - a)), cy - r * Math.sin(Math.PI * (1 - a))]; const [x0, y0] = p(a0), [x1, y1] = p(a1);
        return `M ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1}`; };
    const col = f === null ? '#64748b' : f >= 0.999 ? C.blue : f >= 0.6 ? C.yellow : C.red;
    return <svg viewBox="0 0 128 92" className="ov-gauge" role="img" aria-label="Indicators within limits">
        <path d={arc(0, 1)} stroke="#123a66" strokeWidth={13} fill="none" strokeLinecap="round" />
        {f !== null && f > 0 && <path d={arc(0, Math.max(0.01, f))} stroke={col} strokeWidth={13} fill="none" strokeLinecap="round" />}
        <text x={cx} y={cy - 6} textAnchor="middle" fill="#fff" fontSize={f === null ? 13 : 24} fontWeight={800}>{f === null ? (ok === null ? 'No data' : 'No rules') : ok}<tspan fontSize={13} fontWeight={500}>{f === null ? '' : ` / ${of}`}</tspan></text>
        <text x={cx} y={cy + 12} textAnchor="middle" fill="#cbd5e1" fontSize={9}>checks within limits</text>
    </svg>;
}

export function OvBody({ data: raw, error, onJump }: { data?: any; error?: any; onJump?: (...args: any[]) => void }) {
    // No samples (e.g. PLC not connected): keep the normal layout with every value empty, plus a notice.
    const noData = raw && !raw.available && raw.blank ? raw : null;
    const data = noData ? { ...raw, ...raw.blank, available: true, simulated: false } : raw;
    const [selNd] = useSelection();
    const dst = useApiGet('/analytics/data-status', rangeParams(selNd), [JSON.stringify(rangeParams(selNd)), !!noData]).data;
    const [ref, u]: any = useUnit();
    const [ev, setEv] = useState(null);   // evidence pop-up: { title, rows, method }
    const fs = Math.max(10, Math.round(10 * u));
    const rows = useSeriesRows(data);
    const domain = data?.available ? [data.start * 1000, data.stop * 1000] : [0, 1];
    const span = domain[1] - domain[0];
    const ropRows = useMemo(() => (data?.rop_bins || []).map(x => ({ ...x, t: x.t * 1000 })), [data]);
    if (!data) return <div className="ds-page ov-page" ref={ref} style={{ '--u': u }}><NA>{error || 'Loading overview…'}</NA></div>;
    if (!data.available) return <div className="ds-page ov-page" ref={ref} style={{ '--u': u }}><NA>{data.reason}</NA></div>;
    const st = data.state, s = data.summary, act = data.activity;
    const lastRop = [...ropRows].reverse().find(x => isNum(x.rop));
    const curOp = STATES.find(x => x[0] === st.state);
    const banTone = st.stale ? 'muted' : !curOp ? 'warn' : 'ok';
    const actItems = act.items.filter(x => x.s > 0);
    const D = data.definitions || {};
    const win = `${fmtTime(data.start, true)} – ${fmtTime(data.stop, true)}`;
    const openStrip = p => setEv({ title: `${p.label} — evidence`, method: D.strip, rows: [['Value', isNum(p.value) ? `${fmt(p.value, 2)} ${p.unit}` : 'no valid sample'], ['Sample time', fmtTime(p.t, true)],
        ['Age', isNum(p.age_s) ? fmtDur(p.age_s) : '—'], ['Status', p.status], ['Note', p.note || '—'], ['Window', win], ['Source', data.simulated ? 'Simulated signal (demo)' : 'Historian (PLC tag via collector)']] });
    const openInd = r => setEv({ title: `${r.label} — how it is calculated`, method: r.basis, rows: [['Shown', isNum(r.value) ? `${fmt(r.value, 0)} ${r.unit || ''}` : r.text || 'n/a'], ['Judgement', r.tone],
        ['Why not available / note', r.reason || '—'], ['Window', win], ['Index rule', data.index.basis]] });
    const openState = () => setEv({ title: 'Current rig state — evidence', method: 'Operation classifier on the latest samples (bit/hole depth, WOB, RPM, flow, SPP, slips, hook load) with hysteresis and minimum state duration (Configure › Thresholds › State detection).',
        rows: [['State', st.label], ['Since', fmtTime(st.since, true)], ['Time in state', hms(st.time_in_state_s)], ['Consistency (last 2 min)', isNum(st.confidence_pct) ? `${fmt(st.confidence_pct, 0)}%` : '—'],
            ['Evidence', st.evidence || '—'], ['Latest sample', fmtTime(st.t, true)], ['Stale', st.stale ? 'yes' : 'no'], ['Stand', isNum(st.stand_s) ? `${hms(st.stand_s)} · ${fmt(st.stand_m, 1)} m` : st.stand_reason || '—']] });
    const openAdv = () => setEv({ title: 'Advisories — evidence', method: 'Rule-based from measured indicators and approved limits. Advisories never change set points or send commands to the rig.',
        rows: data.advisory.flatMap(a => [[a.title, a.evidence], ['→ advisory', a.advisory]]) });
    const openEvents = () => setEv({ title: 'Analytics events in the period', method: 'Anomalies: robust z-score against the same-operation baseline. Volume: surface pit-volume changes (indicator — verify). Data: gaps and depth resets.',
        rows: data.events.map(e => [`${fmtTime(e.t, true)} · ${e.title}`, `${e.status} — ${e.evidence}`]) });
    const openRibbon = (l, v, un, t) => setEv({ title: `${l} — ${s.label}`, method: { 'Meters Drilled': D.meters, 'Avg ROP': D.avg_rop, 'On-bottom ROP': D.on_bottom_rop }[l] || t,
        rows: [['Value', v != null ? `${v} ${un}` : 'n/a'], ['Basis / reason', t], ['Window', win], ['Covered time', isNum(s.covered_s) ? fmtDur(s.covered_s) : '—'],
            ['Connection target', isNum(s.connection_target_min) ? `${fmt(s.connection_target_min, 1)} min` : 'not set'],
            ...Object.entries(s.benchmark_sources || {}).map(([k, src]) => [`Benchmark ${k.replace(/_/g, ' ')}`, src]),
            ['Depth resets / rejected steps', `${s.resets ?? 0} / ${s.rejected ?? 0}`]] });
    return <div className="ds-page ov-page" ref={ref} style={{ '--u': u }}>
        {ev && <EvidenceModal {...ev} simulated={data.simulated} onClose={() => setEv(null)} />}
        {noData && <div className="ov-nodata"><b>{dst ? `${dst.label}.` : 'No data from the rig in this period.'}</b> {dst ? dst.detail : noData.reason}
            {' '}Last data received: {noData.last_sample_t ? fmtTime(noData.last_sample_t, true) : 'none in the last 30 days'}.
            {noData.last_sample_t && onJump && <button type="button" onClick={() => onJump(noData.last_sample_t)}>Show last recorded data</button>}</div>}
        {data.simulated && <div className="wb-sim">SIMULATED EXAMPLE — NOT VALIDATED · simulated signals and sample configuration run through the real calculations</div>}
        {/* 1. parameter strip */}
        <div className="ov-strip">{data.strip.map(p => { const [I, col, f, unit, d] = STRIP[p.key]; const raw = p.unit === 'raw';
            return <div key={p.key} className={`ov-card ov-click is-${p.status === 'Live' ? 'live' : 'off'}`} role="button" tabIndex={0} onClick={() => openStrip(p)} title={`${p.note || ''}${p.t ? ` · sample ${fmtTime(p.t, true)}` : ''}${p.status === 'Stale' ? ` · stale (${fmtDur(p.age_s)} old)` : ''}`}>
                <span>{p.label}{p.key === 'flow_in' ? ` (${unit})` : ''}</span><div><I style={{ color: col }} /><b>{isNum(p.value) ? fmt(raw ? p.value : p.value * f, d) : '--'}</b>{p.key !== 'flow_in' && <small>{raw ? 'raw' : unit}</small>}</div>
                {p.status !== 'Live' && <em className={p.status === 'Stale' ? 'tx-warn' : 'tx-muted'}>{p.status}</em>}</div>; })}</div>
        {/* 2. main row */}
        <div className="ov-main">
            <Panel title="Drilling Intelligence Index" className="ov-dii">
                <div className="ov-dii-body">
                    <div className="ov-gauge-wrap" title={data.index.basis}><IndexGauge ok={data.index.ok} of={data.index.of} /><em>{data.simulated ? 'DEMO' : 'not a performance score'}</em></div>
                    <ul className="ov-ind">{data.indicators.map(r => { const I = r.tone === 'ok' ? CheckCircle2 : r.tone === 'warn' ? AlertTriangle : r.tone === 'bad' ? XCircle : r.tone === 'info' ? Info : MinusCircle;
                        return <li key={r.key} className="ov-click" onClick={() => openInd(r)} title={`${r.basis}${r.reason ? ` — ${r.reason}` : ''}`}><I style={{ color: TONE[r.tone] }} /><span>{r.label}</span>
                            <b style={{ color: r.tone === 'info' ? '#fff' : TONE[r.tone] }}>{isNum(r.value) ? `${fmt(r.value, 0)}${r.unit === '%' ? '%' : ''}` : r.text || 'n/a'}{isNum(r.value) && r.unit && r.unit !== '%' && <small> {r.unit.replace('/100 score', '/100')}</small>}</b></li>; })}</ul>
                </div>
            </Panel>
            <Panel title="Current Rig State" className="ov-state" action={<DetailsButton onClick={openState} />}>
                <div className={`ov-banner is-${banTone}`} title={st.evidence ? `Evidence: ${st.evidence}` : undefined}><Anchor /><b>{st.stale ? `${st.label} (stale)` : st.label?.toUpperCase() || 'NO DATA'}</b>
                    {isNum(st.confidence_pct) && <small title="Share of the last 2 minutes classified the same way">{fmt(st.confidence_pct, 0)}% consistent</small>}</div>
                <div className="ov-states">{STATES.map(([k, l]) => <div key={k} className={st.state === k ? 'is-on' : ''}><i /><span>{l}</span></div>)}</div>
                <table className="ov-rows"><tbody>
                    <tr><td>Time in Current State</td><td>{st.since_clipped ? '≥ ' : ''}{hms(st.time_in_state_s)}</td></tr>
                    <tr title={`Continuous time with the bit within ${data.config?.on_bottom_exit_m ?? 1.5} m of hole depth`}><td>On Bottom</td><td>{isNum(st.on_bottom_s) ? `${st.on_bottom_clipped ? '≥ ' : ''}${hms(st.on_bottom_s)}` : isNum(st.off_bottom_m) ? `off bottom ${fmt(st.off_bottom_m, 1)} m` : '--'}</td></tr>
                    <tr title={st.stand_reason || 'Since the end of the last connection'}><td>In Current Stand</td><td>{isNum(st.stand_s) ? hms(st.stand_s) : <span className="tx-muted">{st.stand_reason}</span>}</td></tr>
                    <tr title="Hole-depth advance since the last connection ended"><td>Depth in Stand</td><td>{isNum(st.stand_m) ? `${fmt(st.stand_m, 1)} m` : '--'}</td></tr>
                </tbody></table>
            </Panel>
            <div className="ov-right">
                <Panel title={<><Lightbulb size={15} color={C.yellow} style={{ verticalAlign: -2 }} /> Advisory</>} sub="(rule-based, not AI)" className="ov-adv" action={<DetailsButton onClick={openAdv} />}>
                    {data.advisory.slice(0, 1).map(a => <div key={a.title} className="ov-advbox">
                        <h4 className={`tx-${a.tone}`}>{a.tone === 'ok' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />} {a.title.toUpperCase()}</h4>
                        <p><b>EVIDENCE:</b> {a.evidence}</p><p className="ov-advice"><b>ADVISORY:</b> {a.advisory}</p></div>)}
                    {data.advisory.length > 1 && <p className="ds-note">+{data.advisory.length - 1} more: {data.advisory.slice(1).map(a => a.title).join('; ')}</p>}
                </Panel>
                <Panel title="Active Analytics Events" className="ov-events" action={data.events.length ? <DetailsButton label="View all" onClick={openEvents} /> : null}>
                    {data.events.length ? <ul className="ov-evlist">{data.events.slice(0, 5).map((e, i) => <li key={i} title={`${e.evidence} · ${e.status}`}><i style={{ background: TONE[e.tone] }} /><span>{e.title}</span><b>{fmtTime(e.t)}</b></li>)}</ul>
                        : <NA>No analytics events in the selected period.</NA>}
                </Panel>
            </div>
        </div>
        {/* 3. charts */}
        <div className="ds-row" style={{ gridTemplateColumns: '1fr 1fr 0.98fr', height: U(196) }}>
            <Panel title="ROP Trend" sub="(on-bottom, time bins)" tag={lastRop ? [`${fmt(lastRop.rop, 1)} m/hr`, 'meas'] : null}>
                {ropRows.some(x => isNum(x.rop)) ? <ResponsiveContainer width="100%" height="100%"><ComposedChart data={ropRows} margin={{ top: 4, right: 10, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis dataKey="t" type="number" scale="time" domain={domain} tickFormatter={v => tickTime(v, span)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} minTickGap={36 * u} />
                    <YAxis width={36 * u} domain={[0, 'auto']} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'ROP (m/hr)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 6, style: { textAnchor: 'middle' } }} />
                    <Tooltip contentStyle={TIP} labelFormatter={fmtMs} formatter={(v, n) => [`${fmt(v, 1)} m/hr`, n]} isAnimationActive={false} />
                    <Legend verticalAlign="top" height={16 * u} iconSize={9} wrapperStyle={{ fontSize: fs }} />
                    <Line dataKey="rop" name="On-bottom ROP" stroke={C.blue} strokeWidth={2} dot={false} isAnimationActive={false} />
                    <Line dataKey="sensor" name="ROP sensor (mean)" stroke="#94a3b8" strokeDasharray="3 3" dot={false} isAnimationActive={false} />
                    {lastRop && <ReferenceDot x={lastRop.t} y={lastRop.rop} r={4} fill={C.blue} stroke="#fff" />}
                </ComposedChart></ResponsiveContainer> : <NA>No drilling in the selected period.</NA>}
            </Panel>
            <Panel title="Depth Progress" sub="(depth increases downward)">
                {rows.some(r => isNum(r.depth) || isNum(r.bit_depth)) ? <TimeChart rows={rows} domain={domain} span={span} u={u} reversed digits={0} pad={0.3} yLeft={{ label: 'Depth (m MD)' }}
                    lines={[{ key: 'bit_depth', name: 'Bit depth', color: C.green }, { key: 'depth', name: 'Hole depth', color: C.blue }]} /> : <NA>No depth samples.</NA>}
            </Panel>
            <Panel title="Rig Activity Distribution" sub={`(${data.summary.label.toLowerCase()})`} tag={act.reconciles ? null : ['does not reconcile', 'est']}>
                <div className="ov-donut-row"><div className="ov-donut"><ResponsiveContainer width="100%" height="100%"><PieChart>
                    <Pie data={actItems} dataKey="s" nameKey="label" innerRadius="64%" outerRadius="94%" startAngle={90} endAngle={-270} isAnimationActive={false} stroke="#061629">
                        {actItems.map(x => <Cell key={x.key} fill={ACT_C[x.key] || '#64748b'} />)}</Pie>
                    <Tooltip contentStyle={TIP} formatter={(v, n) => [fmtDur(v), n]} isAnimationActive={false} /></PieChart></ResponsiveContainer>
                    <div className="ds-donut-c"><small>Total Time</small><b>{fmt(act.span_s / 3600, 1)} hr</b></div></div>
                    <div className="ov-leg">{actItems.map(x => <div key={x.key} title={fmtDur(x.s)}><i style={{ background: ACT_C[x.key] }} /><span>{x.label}</span><b>{fmt(x.pct, 1)}%</b></div>)}</div></div>
            </Panel>
        </div>
        {/* 4. ribbon */}
        <div className="ov-ribbon">
            <h3>{s.label.toUpperCase()}</h3>
            {[['Meters Drilled', fmt(s.meters, 1), 'm', s.resets ? `${s.resets} depth reset(s) excluded` : 'validated hole-depth advance'],
                ['Avg ROP', fmt(s.avg_rop, 1), 'm/hr', 'meters ÷ covered time (all activities)'],
                ['On-bottom ROP', fmt(s.on_bottom_rop, 1), 'm/hr', 'footage while drilling ÷ drilling time'],
                ['Rig Efficiency', isNum(s.rig_eff) ? `${fmt(s.rig_eff, 0)}%` : null, '', '(covered − NPT − ILT) ÷ covered'],
                ['Connection Efficiency', isNum(s.conn_eff) ? `${fmt(s.conn_eff, 0)}%` : null, '', s.conn_reason || 'Σ min(actual, target) ÷ Σ actual'],
                ['Trip Efficiency', isNum(s.trip_eff) ? `${fmt(s.trip_eff, 0)}%` : null, '', s.trip_reason || 'completed trips vs approved trip rate'],
                ['ILT', isNum(s.ilt_s) ? fmt(s.ilt_s / 60, 0) : null, 'min', s.ilt_reason || 'excess over approved benchmarks'],
                ['NPT', isNum(s.npt_s) ? fmt(s.npt_s / 60, 0) : null, 'min', 'recorded NPT events (each second counted once)']].map(([l, v, un, t], k) =>
                <div key={l} title={t} className="ov-click" onClick={() => openRibbon(l, v, un, t)}><span>{l}</span><b className={k >= 3 && k <= 5 && v ? 'tx-ok' : v == null ? 'tx-muted' : ''}>{v ?? 'n/a'}{v != null && un && <small> {un}</small>}</b>
                    {v == null && <em>{t}</em>}</div>)}
        </div>
        <p className="ds-foot">Strip = latest sample in the period (hover for time / staleness). Indicator rows use documented formulas (hover); the gauge counts rule-judged indicators within their limits — not a performance score.
            Activity: each second assigned once (NPT &gt; ILT &gt; activity), Unclassified and No data included. Advisory is rule-based from evidence and never a set-point change.</p>
    </div>;
}
