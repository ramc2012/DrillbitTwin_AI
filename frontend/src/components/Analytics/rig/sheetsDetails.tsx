import type { ReactNode } from 'react';
// "View details" pop-ups: stand-by-stand drilling sheet, trip sheet and pump-stop flowback comparison.
// Opened from a small button in an existing panel header - no dashboard panel is moved or resized.
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { downloadSheetCsv, useApiGet, useEffective } from './rigApi';
import { fmt, fmtDur, fmtTime, isNum } from './format';
import './sheets.css';

const RANGES = [['-6h', '6 h'], ['-24h', '24 h'], ['-3d', '3 days']];
const OP = { DRILLING_ROTARY: 'Rotary drilling', DRILLING_SLIDE: 'Slide drilling', DRILLING_UNKNOWN: 'Drilling (mode unknown)', CONNECTION: 'Connection', CIRCULATING: 'Circulating', REAMING: 'Reaming', TRIP_IN: 'Trip in', TRIP_OUT: 'Trip out', STATIONARY: 'Stationary' };

export function DetailsButton({ label = 'View details', onClick }: { label?: string; onClick?: (...args: any[]) => void }) {
    return <button type="button" className="sd-btn" onClick={onClick}>{label}</button>;
}

export function DetailsModal({ title, onClose, children }: { title?: any; onClose?: (...args: any[]) => void; children?: ReactNode }) {
    useEffect(() => {
        const k = e => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', k);
        return () => window.removeEventListener('keydown', k);
    }, [onClose]);
    return createPortal(<div className="sd-modal" role="dialog" aria-modal="true" onClick={onClose}><div className="sd-box" onClick={e => e.stopPropagation()}>
        <header><h3>{title}</h3><button type="button" onClick={onClose} aria-label="Close">×</button></header><div className="sd-body">{children}</div></div></div>, document.body);
}

function useSheets(range) {
    const { sel } = useEffective();
    const params: any = { range };
    if (sel.rig) params.rig = sel.rig;
    if (sel.well) params.well = sel.well;
    const q = useApiGet('/analytics/sheets', params, [JSON.stringify(params)]);
    return { q, params };
}

function Head({ data, range, setRange, part, params, note }: { data?: any; range?: any; setRange?: any; part?: any; params?: any; note?: any }) {
    return <div className="sd-head">
        {data?.source?.simulated && <span className="sd-sim">DEMO MODE — SIMULATED DATA</span>}
        <span className="sd-chips">{RANGES.map(([v, l]) => <button key={v} type="button" aria-pressed={range === v} onClick={() => setRange(v)}>{l}</button>)}</span>
        {note && <span className="sd-note">{note}</span>}
        <button type="button" className="sd-btn" onClick={() => downloadSheetCsv(params, part)}>Export CSV</button>
    </div>;
}

function Dist({ label, d, unit, dur }: { label?: any; d?: any; unit?: any; dur?: any }) {
    if (!d) return <tr><td>{label}</td><td colSpan={5} className="sd-muted">no data</td></tr>;
    const f = v => (dur ? fmtDur(v) : fmt(v, 1));
    return <tr><td>{label}</td><td>{d.n}</td><td>{f(d.p10)}</td><td>{f(d.p50)}</td><td>{f(d.p90)}</td><td>{f(d.max)}{unit && !dur ? ` ${unit}` : ''}</td></tr>;
}

function Hist({ d, mark }: { d?: any; mark?: any }) {
    if (!d) return null;
    const mx = Math.max(1, ...d.hist.map(h => h.n));
    return <div className="sd-hist" title="Connection time distribution">
        {d.hist.map((h, i) => <div key={i} className={mark != null && h.from <= mark && mark < h.to ? 'is-mark' : ''} style={{ height: `${(100 * h.n) / mx}%` }} title={`${fmtDur(h.from)}–${fmtDur(h.to)}: ${h.n}`} />)}
        <span className="sd-hist-ax">{fmtDur(d.min)}</span><span className="sd-hist-ax is-r">{fmtDur(d.max)}</span>
    </div>;
}

export function StandSheetModal({ onClose }: { onClose?: (...args: any[]) => void }) {
    const [range, setRange] = useState('-24h');
    const { q, params } = useSheets(range);
    const ss = q.data?.stand_sheet;
    return <DetailsModal title="Stand-by-stand drilling sheet" onClose={onClose}>
        <Head data={q.data} range={range} setRange={setRange} part="stands" params={params} note={[ss?.benchmark_connection_s ? `Connection benchmark ${fmtDur(ss.benchmark_connection_s)} (${ss.benchmark_source})` : 'No approved connection benchmark',
            ...Object.entries(ss?.phase_benchmarks || {}).map(([k, v]) => `${k.replace(/_s$/, '').replace(/_/g, ' ')} ${fmtDur(v)}`)].join(' · ') + ' — excess only against approved benchmarks'} />
        {!q.data ? <p className="sd-muted">{q.error || 'Loading…'}</p> : !q.data.available || !ss?.available ? <p className="sd-muted">{q.data.reason || ss?.reason}</p> : <>
            <div className="sd-grid2">
                <table className="sd-table"><thead><tr><th>Distribution</th><th>n</th><th>P10</th><th>P50</th><th>P90</th><th>Max</th></tr></thead><tbody>
                    <Dist label="Connection (total)" d={ss.distributions.connection_s} dur />
                    <Dist label="Bottom → slips" d={ss.distributions.bottom_to_slips_s} dur />
                    <Dist label="In slips" d={ss.distributions.in_slips_s} dur />
                    <Dist label="Slips → bottom" d={ss.distributions.slips_to_bottom_s} dur />
                    <Dist label="On-bottom time per stand" d={ss.distributions.on_bottom_s} dur />
                    <Dist label="Stand time (connection end → next connection)" d={ss.stand_time} dur />
                    <Dist label="On-bottom ROP" d={ss.distributions.rop_mph} unit="m/hr" />
                </tbody></table>
                <div><div className="sd-sub">Connection time histogram{ss.benchmark_connection_s ? ' (benchmark bin highlighted)' : ''}</div><Hist d={ss.distributions.connection_s} mark={ss.benchmark_connection_s} /></div>
            </div>
            <div className="sd-scroll"><table className="sd-table">
                <thead><tr><th>#</th><th>Start</th><th>MD from–to (m)</th><th>Footage</th><th>On-bottom</th><th>ROP</th><th>Slide %</th><th>WOB</th><th>RPM</th><th>Flow</th><th>SPP</th>
                    <th>In plan range WOB/RPM/Flow/SPP</th><th>Stand time</th><th>Connection</th><th>B→S / slips / S→B</th><th>Excess (conn / stand / pre / post)</th></tr></thead>
                <tbody>{ss.stands.map(s => <tr key={s.n}><td>{s.n}</td><td>{fmtTime(s.start, true)}</td><td>{fmt(s.depth_from, 1)}–{fmt(s.depth_to, 1)}</td><td>{fmt(s.footage_m, 1)}</td><td>{fmtDur(s.on_bottom_s)}</td>
                    <td>{fmt(s.rop_mph, 1)}</td><td>{fmt(s.slide_pct, 0)}</td><td>{fmt(s.avg.wob, 1)}</td><td>{fmt(s.avg.rpm, 0)}</td><td>{fmt(s.avg.flow, 0)}</td><td>{fmt(s.avg.spp, 0)}</td>
                    <td>{['wob', 'rpm', 'flow', 'spp'].map(k => (s.adherence[k] ? `${fmt(s.adherence[k].pct_in_range, 0)}%` : '—')).join(' / ')}</td>
                    <td>{s.stand_s != null ? fmtDur(s.stand_s) : '—'}</td><td>{s.connection_s != null ? fmtDur(s.connection_s) : '—'}</td>
                    <td>{s.phases ? `${fmtDur(s.phases.bottom_to_slips_s)} / ${fmtDur(s.phases.in_slips_s)} / ${fmtDur(s.phases.slips_to_bottom_s)}` : '—'}</td>
                    <td className={s.conn_excess_s > 0 || Object.values(s.bm_excess || {}).some((v: any) => v > 0) ? 'sd-warn' : ''}>{[s.conn_excess_s, s.bm_excess?.stand_s, s.bm_excess?.pre_connection_s, s.bm_excess?.post_connection_s].map(v => (v != null ? fmtDur(v) : '—')).join(' / ')}</td></tr>)}</tbody>
            </table></div>
            <p className="sd-method">{ss.method} Units: WOB t, flow gpm, SPP psi, ROP m/hr.</p>
        </>}
    </DetailsModal>;
}

function Line({ pts, w = 1100, h = 170, envelope, ylab }: { pts?: any; w?: number; h?: number; envelope?: any; ylab?: any }) {
    const all = [...pts.map(p => p[1]), ...(envelope || []).flatMap(e => (e ? [e.p10, e.p90] : []))].filter(v => v != null);
    if (!all.length) return <p className="sd-muted">no values</p>;
    const xs = pts.map(p => p[0]);
    const x0 = Math.min(...xs, 0), x1 = Math.max(...xs, 1);
    let y0 = Math.min(0, ...all), y1 = Math.max(...all);
    if (y1 - y0 < 1e-6) { y1 += 0.1; y0 -= 0.1; }
    const X = x => 40 + ((x - x0) / (x1 - x0 || 1)) * (w - 50);
    const Y = y => 10 + (1 - (y - y0) / (y1 - y0)) * (h - 30);
    const band = envelope && envelope.some(Boolean) ? envelope.map((e, i) => (e ? [pts[i]?.[0], e] : null)).filter(x => x && x[0] != null) : null;
    return <svg className="sd-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid meet">
        <line x1={40} x2={w - 10} y1={Y(0)} y2={Y(0)} className="sd-zero" />
        {band && <path className="sd-band" d={`M${band.map(([x, e]) => `${X(x)},${Y(e.p90)}`).join('L')}L${[...band].reverse().map(([x, e]) => `${X(x)},${Y(e.p10)}`).join('L')}Z`} />}
        {band && <polyline className="sd-p50" points={band.map(([x, e]) => `${X(x)},${Y(e.p50)}`).join(' ')} />}
        <polyline className="sd-line" points={pts.filter(p => p[1] != null).map(p => `${X(p[0])},${Y(p[1])}`).join(' ')} />
        <text x={4} y={14} className="sd-ax">{fmt(y1, 2)}</text><text x={4} y={h - 18} className="sd-ax">{fmt(y0, 2)}</text>
        <text x={w - 10} y={h - 4} className="sd-ax" textAnchor="end">{ylab}</text>
    </svg>;
}

export function TripSheetModal({ onClose }: { onClose?: (...args: any[]) => void }) {
    const [range, setRange] = useState('-3d');
    const { q, params } = useSheets(range);
    const ts = q.data?.trip_sheet;
    const [k, setK] = useState(null);
    const trips = ts?.trips || [];
    const t = trips[k ?? trips.length - 1];
    return <DetailsModal title="Trip sheet — expected vs measured displacement" onClose={onClose}>
        <Head data={q.data} range={range} setRange={setRange} part="trips" params={params}
            note={ts ? `Pipe-fill assumption: ${ts.pipe_fill === 'open' ? 'open-end (steel)' : ts.pipe_fill === 'closed' ? 'closed-end (float / wet)' : 'NOT SET (Configure › Thresholds)'} · watch ${ts.thresholds.watch_m3 ?? '—'} / alert ${ts.thresholds.alert_m3 ?? '—'} m³` : null} />
        {!q.data ? <p className="sd-muted">{q.error || 'Loading…'}</p> : !q.data.available || !ts?.available ? <p className="sd-muted">{q.data.reason || ts?.reason}</p> : <>
            <div className="sd-chips sd-trips">{trips.map((x, i) => <button key={i} type="button" aria-pressed={t === x} onClick={() => setK(i)}>
                {x.direction === 'TRIP_IN' ? 'RIH' : 'POOH'} {fmtTime(x.start, true)} · {x.n_stands} stands{x.max_indicator ? ` · ${x.max_indicator}` : ''}</button>)}</div>
            {t && <>
                <div className="sd-kpis">
                    <span>Bit {fmt(t.bit_start, 0)} → {fmt(t.bit_end, 0)} m</span>
                    <span>Expected {fmt(t.total_expected_m3, 2)} m³</span><span>Measured {fmt(t.total_measured_m3, 2)} m³</span>
                    <span className={t.max_indicator ? `sd-${t.max_indicator}` : ''}>Cumulative deviation {fmt(t.cum_deviation_m3, 2)} m³</span>
                    <span className="sd-muted">if open-end {fmt(t.cum_deviation_open_m3, 2)} · if closed-end {fmt(t.cum_deviation_closed_m3, 2)} m³</span>
                </div>
                <div className="sd-kpis sd-muted">
                    <span title={t.definitions?.trip_speed_mph}>Trip speed {fmt(t.trip_speed_mph, 0)} m/hr</span>
                    <span title={t.definitions?.moving_speed_mpm}>Moving speed {fmt(t.moving_speed_mpm, 1)} m/min</span>
                    <span>Median stand cycle {t.median_stand_cycle_s != null ? fmtDur(t.median_stand_cycle_s) : '--'}</span>
                    {Object.entries(t.breakdown_s || {}).map(([k2, v]) => <span key={k2} title={t.definitions?.[k2]}>{k2.replace(/_s$/, '').replace(/_/g, ' ')} {fmtDur(v)}</span>)}
                </div>
                {t.reason && <p className="sd-warn">{t.reason}</p>}
                <Line pts={t.stands.map(s => [s.n, s.cum_deviation_m3])} ylab="cumulative deviation m³ by stand" />
                <div className="sd-scroll"><table className="sd-table">
                    <thead><tr><th>#</th><th>Time</th><th>Bit from–to (m)</th><th>Length</th><th>Component at rotary</th><th>Exp. open</th><th>Exp. closed</th><th>Expected</th>
                        <th>Measured ({t.direction === 'TRIP_IN' ? 'returns' : 'fill'})</th><th>Deviation</th><th>Cumulative</th><th>Stand cycle{t.stand_cycle_benchmark_s ? ` (bm ${fmtDur(t.stand_cycle_benchmark_s)})` : ''}</th><th>Flags</th></tr></thead>
                    <tbody>{t.stands.map(s => <tr key={s.n} className={s.indicator ? `sd-row-${s.indicator}` : ''}><td>{s.n}</td><td>{fmtTime(s.start, true)}</td><td>{fmt(s.bit_from, 1)}–{fmt(s.bit_to, 1)}</td>
                        <td>{fmt(s.length_m, 1)}</td><td>{s.component || '—'}</td><td>{fmt(s.expected_open_m3, 3)}</td><td>{fmt(s.expected_closed_m3, 3)}</td><td>{fmt(s.expected_m3, 3)}</td>
                        <td>{fmt(s.measured_m3, 3)}</td><td>{fmt(s.deviation_m3, 3)}</td><td>{fmt(s.cum_deviation_m3, 3)}</td>
                        <td className={s.cycle_excess_s > 0 ? 'sd-warn' : ''}>{fmtDur(s.cycle_s)}{s.cycle_excess_s ? ` (+${fmtDur(s.cycle_excess_s)})` : ''}</td><td className="sd-flags">{[s.indicator && `${s.indicator}: check`, ...s.flags].filter(Boolean).join('; ') || ''}</td></tr>)}</tbody>
                </table></div>
            </>}
            <p className="sd-method">{ts.method}</p>
        </>}
    </DetailsModal>;
}

export function FlowbackModal({ onClose }: { onClose?: (...args: any[]) => void }) {
    const [range, setRange] = useState('-24h');
    const { q, params } = useSheets(range);
    const fb = q.data?.flowback;
    const evs = useMemo(() => [...(fb?.events || [])].reverse(), [fb]);
    const [k, setK] = useState(0);
    const e = evs[Math.min(k, Math.max(0, evs.length - 1))];
    return <DetailsModal title="Pump-stop flowback comparison" onClose={onClose}>
        <Head data={q.data} range={range} setRange={setRange} part="flowback" params={params} note={fb?.active_tanks ? `Active tanks: ${fb.active_tanks.join(', ')} · window ${fmtDur(fb.window_s)} · envelope needs ≥ ${fb.min_events} comparable events` : null} />
        {!q.data ? <p className="sd-muted">{q.error || 'Loading…'}</p> : !q.data.available || !fb?.available ? <p className="sd-muted">{q.data.reason || fb?.reason}</p> : <>
            <div className="sd-grid2 sd-fb">
                <div className="sd-scroll sd-evlist"><table className="sd-table">
                    <thead><tr><th>Pump stop</th><th>MD</th><th>Before</th><th>Flow before</th><th>Max pit Δ</th><th>Flow-out &lt;5 %</th><th>Ref. n</th><th>Indicator</th></tr></thead>
                    <tbody>{evs.map((x, i) => <tr key={x.t} className={`${i === k ? 'is-sel' : ''} ${x.indicator ? 'sd-row-watch' : ''}`} onClick={() => setK(i)}>
                        <td>{fmtTime(x.t, true)}</td><td>{fmt(x.depth, 0)}</td><td>{OP[x.op_before] || x.op_before || '—'}</td><td>{fmt(x.flow_before_gpm, 0)} gpm</td><td>{fmt(x.max_gain_m3, 2)} m³</td>
                        <td>{x.flow_out_decay_s != null ? fmtDur(x.flow_out_decay_s) : '—'}</td><td>{x.n_reference}</td><td>{x.indicator ? 'outside envelope' : x.transfer_in_window ? 'transfer – excluded' : x.envelope ? 'within' : 'no envelope'}</td></tr>)}</tbody>
                </table></div>
                {e && <div>
                    <div className="sd-sub">{fmtTime(e.t, true)} · MD {fmt(e.depth, 0)} m · {e.section || 'section unknown'}{e.partial ? ` · pumps restarted after ${fmtDur(e.duration_s)}` : ''}</div>
                    <Line w={700} h={230} pts={e.offsets_s.map((o, i) => [o / 60, e.pit_change_m3[i]])} envelope={e.envelope} ylab="active pit change m³ vs minutes after stop (band P10–P90, dashed P50)" />
                    <Line pts={e.offsets_s.map((o, i) => [o / 60, e.flow_out_pct[i]])} w={700} h={150} ylab="flow out % vs minutes" />
                    <p className={e.indicator ? 'sd-warn' : 'sd-muted'}>{e.indicator || e.note || 'Within the reference envelope of comparable pump stops.'}</p>
                </div>}
            </div>
            <p className="sd-method">{fb.method}</p>
        </>}
    </DetailsModal>;
}

// Generic evidence pop-up for Overview tiles: label/value rows plus method and source text.
export function EvidenceModal({ title, rows, method, onClose, simulated }: { title?: any; rows?: any; method?: any; onClose?: (...args: any[]) => void; simulated?: any }) {
    return <DetailsModal title={title} onClose={onClose}>
        {simulated && <div className="sd-head"><span className="sd-sim">DEMO MODE — SIMULATED DATA</span></div>}
        <table className="sd-table sd-kv"><tbody>{(rows || []).map(([k, v], i) => <tr key={i}><th>{k}</th><td>{v ?? '—'}</td></tr>)}</tbody></table>
        {method && <p className="sd-method">{method}</p>}
    </DetailsModal>;
}

export function useDetails() {
    const [open, setOpen] = useState(null);
    return [open, setOpen];
}


// ---------------------------------------------------------------- connection log: every event with boundaries, exclusions and a trace
const T = t => fmtTime(t, true);
export function ConnectionLogModal({ data, rows, onClose }: { data?: any; rows?: any; onClose?: (...args: any[]) => void }) {
    const c = data?.connections || { items: [] };
    const items = [...(c.items || [])].reverse();
    const [k, setK] = useState(0);
    const ev = items[Math.min(k, Math.max(0, items.length - 1))];
    const pad = 120;
    const trace = useMemo(() => (!ev ? [] : (rows || []).filter(r => r.t >= (ev.start - pad) * 1000 && r.t <= (ev.end + pad) * 1000)), [ev, rows]);
    const tgt = c.target_min ? c.target_min * 60 : null;
    const src = (data?.config || {})._benchmark_sources?.connection_target_min;
    const sim = data?.source?.simulated;
    const exc = c.excluded || [];
    const line = (key, h, w = 1100) => {
        const pts = trace.filter(r => isNum(r[key]));
        if (pts.length < 2) return <p className="sd-muted">{key}: no samples in this window</p>;
        const x0 = (ev.start - pad) * 1000, x1 = (ev.end + pad) * 1000;
        let y0 = Math.min(...pts.map(r => r[key])), y1 = Math.max(...pts.map(r => r[key]));
        if (y1 - y0 < 1e-6) { y1 += 1; y0 -= 1; }
        const X = t => 46 + ((t - x0) / (x1 - x0)) * (w - 56), Y = v => 8 + (1 - (v - y0) / (y1 - y0)) * (h - 24);
        return <svg className="sd-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid meet">
            <rect x={X(ev.start * 1000)} y={4} width={Math.max(1, X(ev.end * 1000) - X(ev.start * 1000))} height={h - 18} className="sd-band" />
            <polyline className="sd-line" points={pts.map(r => `${X(r.t)},${Y(r[key])}`).join(' ')} />
            <text x={4} y={14} className="sd-ax">{fmt(y1, 1)}</text><text x={4} y={h - 14} className="sd-ax">{fmt(y0, 1)}</text>
            <text x={w - 8} y={h - 2} className="sd-ax" textAnchor="end">{key}</text>
        </svg>;
    };
    return <DetailsModal title="Connection log — events, boundaries and exclusions" onClose={onClose}>
        <div className="sd-head">{sim && <span className="sd-sim">DEMO MODE — SIMULATED DATA</span>}
            <span className="sd-note">{c.count || 0} connection(s) · median {c.median_s != null ? fmtDur(c.median_s) : '--'} · P10 {c.p10_s != null ? fmtDur(c.p10_s) : '--'} · P90 {c.p90_s != null ? fmtDur(c.p90_s) : '--'}
                {' · '}{tgt ? `approved target ${fmtDur(tgt)}${src ? ` (${src})` : ' (Thresholds)'}` : 'no approved target — excess not calculated'}</span></div>
        <div className="sd-grid2 sd-fb">
            <div className="sd-scroll sd-evlist"><table className="sd-table">
                <thead><tr><th>Start</th><th>MD (m)</th><th>Duration</th><th>B→S / slips / S→B</th><th>vs target</th><th>Excess</th></tr></thead>
                <tbody>{items.map((x, i) => <tr key={x.start} className={i === k ? 'is-sel' : ''} onClick={() => setK(i)}>
                    <td>{T(x.start)}</td><td>{fmt(x.depth, 1)}</td><td>{fmtDur(x.duration_s)}</td>
                    <td>{x.phases ? `${fmtDur(x.phases.bottom_to_slips_s)} / ${fmtDur(x.phases.in_slips_s)} / ${fmtDur(x.phases.slips_to_bottom_s)}` : 'no slips signal'}</td>
                    <td className={x.status === 'Above target' ? 'sd-warn' : ''}>{x.status || '—'}</td><td>{tgt ? fmtDur(Math.max(0, x.duration_s - tgt)) : '—'}</td></tr>)}</tbody>
            </table>{!items.length && <p className="sd-muted">No complete connections in the selected period.</p>}</div>
            {ev ? <div>
                <div className="sd-sub">{T(ev.start)} → {T(ev.end)} · {fmtDur(ev.duration_s)} · shaded = connection (±2 min shown)</div>
                {line('hookload', 120)}{line('bit_depth', 110)}{line('flow_in', 100)}{line('spp', 100)}
                <p className="sd-muted">{ev.evidence}</p>
            </div> : <div />}
        </div>
        <div className="sd-sub">Not counted as connections ({exc.length})</div>
        {exc.length ? <div className="sd-scroll"><table className="sd-table"><thead><tr><th>Start</th><th>MD (m)</th><th>Duration</th><th>Type</th><th>Reason</th></tr></thead>
            <tbody>{exc.map(x => <tr key={x.start}><td>{T(x.start)}</td><td>{fmt(x.depth, 1)}</td><td>{fmtDur(x.duration_s)}</td><td>{x.kind}</td><td className="sd-flags">{x.reason}</td></tr>)}</tbody></table></div>
            : <p className="sd-muted">None in this period.</p>}
        <p className="sd-method">{c.rule} Excess = duration − approved target, only when a target or approved benchmark exists. Phases need slips status codes or a hook-load slips threshold.</p>
    </DetailsModal>;
}


// ---------------------------------------------------------------- evidence drawer for a whole page
const ST_TXT = { VALID: 'valid', VALID_ZERO: 'valid zero', UNMAPPED: 'unmapped', MISSING: 'mapped, no samples', STALE: 'stale' };
export function TraceModal({ page, params, onClose }: { page?: any; params?: any; onClose?: (...args: any[]) => void }) {
    const q = useApiGet('/analytics/trace', { page, ...params }, [page, JSON.stringify(params)]);
    const d = q.data;
    const kv = rows => <table className="sd-table sd-kv"><tbody>{rows.map(([k, v], i) => <tr key={i}><th>{k}</th><td>{v ?? '—'}</td></tr>)}</tbody></table>;
    return <DetailsModal title="Evidence — sources, methods and coverage" onClose={onClose}>
        {!d ? <p className="sd-muted">{q.error || 'Loading…'}</p> : <>
            <div className="sd-head">{d.simulated && <span className="sd-sim">DEMO MODE — SIMULATED DATA</span>}<span className="sd-note">{d.data_status.label} — {d.data_status.detail}</span></div>
            <div className="sd-grid2">
                <div><div className="sd-sub">Context</div>{kv([
                    ['Rig / well', `${d.context.rig_name || d.context.rig || '—'} / ${d.context.well || '—'}`],
                    ['Section (programme)', d.context.section || 'no programme section at this depth'],
                    ['Hole depth (latest)', d.context.hole_depth_m != null ? `${fmt(d.context.hole_depth_m, 1)} m` : '—'],
                    ['Bit run', d.context.bit_run != null ? `run ${d.context.bit_run} · ${fmt(d.context.bit, 3)}" · ${d.context.bit_serial || ''}` : 'no bit in hole (record)'],
                    ['Period', `${fmtTime(d.window.start, true)} – ${fmtTime(d.window.stop, true)}${d.window.live ? ' (live)' : ''}`],
                    ['Time zone', d.window.timezone]])}
                    <div className="sd-sub">Configuration applied</div>{kv([
                    ['Configuration revision', d.configuration.config_revision ? `r${d.configuration.config_revision.revision} · ${fmtTime(d.configuration.config_revision.created_at || d.configuration.config_revision.effective_from, true)}` : 'defaults (no saved revision)'],
                    ['Programme revision', d.configuration.programme_revision ? `r${d.configuration.programme_revision.revision} ${d.configuration.programme_revision.status || ''}` : 'none active'],
                    ['Connection target', d.configuration.connection_target_min ? `${fmt(d.configuration.connection_target_min, 1)} min` : 'not set'],
                    ...Object.entries(d.configuration.benchmarks).map(([k, v]) => [`Benchmark · ${k.replace(/_/g, ' ')}`, v]),
                    ['Torque unit', d.configuration.torque_unit || 'not set'],
                    ['Units confirmed', d.configuration.units_confirmed.join(', ') || 'none'],
                    ['MSE inputs', d.configuration.mse_units_ok === false ? 'blocked — WOB/RPM units not confirmed' : 'allowed']])}</div>
                <div><div className="sd-sub">Source tags ({d.coverage.samples} samples in period)</div>
                    <table className="sd-table"><thead><tr><th>Signal</th><th>Tag</th><th>Status</th><th>Samples</th></tr></thead>
                        <tbody>{d.tags.map(t => <tr key={t.key}><td>{t.label}</td><td>{(t.tags || []).join(', ') || '—'}</td><td>{ST_TXT[t.status] || t.status}{t.note ? ` — ${t.note}` : ''}</td><td>{t.samples}</td></tr>)}</tbody></table>
                    <div className="sd-sub">Coverage and exclusions</div>
                    <ul className="sd-list">{(d.coverage.exclusions.length ? d.coverage.exclusions : ['no exclusions in this period']).map(x => <li key={x}>{x}</li>)}</ul></div>
            </div>
            <div className="sd-sub">Methods and versions</div>
            <table className="sd-table"><thead><tr><th>Result</th><th>Method</th><th>Version</th></tr></thead>
                <tbody>{d.methods.map(m => <tr key={m.result}><td>{m.result}</td><td className="sd-flags">{m.method}</td><td>{m.version}</td></tr>)}</tbody></table>
            <div className="sd-sub">Limitations on this page</div>
            <table className="sd-table"><thead><tr><th>Feature</th><th>Status</th><th>Missing / to confirm</th></tr></thead>
                <tbody>{d.limitations.map(f => <tr key={f.feature}><td>{f.feature}</td><td>{f.status}</td><td className="sd-flags">{f.missing.join('; ') || '—'}</td></tr>)}</tbody></table>
        </>}
    </DetailsModal>;
}


// ---------------------------------------------------------------- management evidence report
const toIso = v => (v ? new Date(v).toISOString() : '');
export function EvidenceReportModal({ params, onClose }: { params?: any; onClose?: (...args: any[]) => void }) {
    const [bs, setBs] = useState('');
    const [be, setBe] = useState('');
    const [applied, setApplied] = useState<any>({});
    const q = useApiGet('/analytics/evidence-report', { ...params, ...applied }, [JSON.stringify(params), JSON.stringify(applied)]);
    const d = q.data;
    const dur = v => (v == null ? '—' : fmtDur(v));
    const k = d?.kpis;
    const body = d && <>
        <div className="sd-head">{d.simulated && <span className="sd-sim">DEMO MODE — SIMULATED DATA — NOT FIELD VALIDATION</span>}
            <span className="sd-note">{d.rig} · {d.well} · {fmtTime(d.window.start, true)} – {fmtTime(d.window.stop, true)} · data: {d.data.status.label} ({d.data.status.samples} samples, quality {d.data.quality || '—'})</span></div>
        <div className="sd-sub">1. Data coverage and validation</div>
        <table className="sd-table sd-kv"><tbody>
            <tr><th>Data status</th><td>{d.data.status.label} — {d.data.status.detail}</td></tr>
            <tr><th>Sensor units not confirmed</th><td>{d.data.unverified.join(', ') || 'none'}</td></tr>
            <tr><th>Feature readiness</th><td>{Object.entries(d.data.features).map(([s2, n]) => `${n} ${s2}`).join(' · ')}</td></tr>
            <tr><th>Approved benchmarks applied</th><td>{Object.entries(d.benchmarks).map(([b2, v]) => `${b2.replace(/_/g, ' ')}: ${v}`).join('; ') || 'none — excess time not calculated'}</td></tr>
        </tbody></table>
        <div className="sd-sub">2. Connection performance</div>
        <table className="sd-table"><thead><tr><th>Connections</th><th>Median</th><th>P10</th><th>P90</th><th>Approved target</th><th>Above target</th><th>Excess vs target</th><th>Not counted</th></tr></thead>
            <tbody><tr><td>{k.connections.count}</td><td>{dur(k.connections.median_s)}</td><td>{dur(k.connections.p10_s)}</td><td>{dur(k.connections.p90_s)}</td>
                <td>{k.connections.target_min ? `${fmt(k.connections.target_min, 1)} min` : 'none'}</td><td>{k.connections.above_target ?? '—'}</td><td>{dur(k.connections.excess_s)}</td><td>{k.connections.excluded}</td></tr></tbody></table>
        <div className="sd-sub">3. Drilling and trip performance</div>
        <table className="sd-table"><thead><tr><th>Footage</th><th>On-bottom ROP</th><th>Interval ROP</th><th>Drilling time</th><th>Depth resets / rejected steps</th></tr></thead>
            <tbody><tr><td>{fmt(k.drilling.footage_m, 1)} m</td><td>{fmt(k.drilling.on_bottom_rop_mph, 1)} m/hr</td><td>{fmt(k.drilling.interval_rop_mph, 1)} m/hr</td><td>{dur(k.drilling.drilling_s)}</td><td>{k.drilling.depth_resets ?? 0} / {k.drilling.rejected_steps ?? 0}</td></tr></tbody></table>
        <table className="sd-table"><thead><tr><th>Trips</th><th>Count</th><th>Distance</th><th>Trip time</th><th>Speed</th><th>Approved rate</th><th>Median stand cycle</th><th>Excess</th></tr></thead>
            <tbody>{[['TRIP_IN', 'In'], ['TRIP_OUT', 'Out']].map(([key, l]) => { const t = k.trips[key]; return <tr key={key}><td>{l}</td><td>{t.count}</td><td>{fmt(t.distance_m, 0)} m</td><td>{dur(t.trip_time_s)}</td>
                <td>{fmt(t.speed_mph, 0)} m/hr</td><td>{t.benchmark_mph ? `${fmt(t.benchmark_mph, 0)} m/hr` : 'none'}</td><td>{dur(t.median_stand_cycle_s)}</td><td>{dur(t.excess_s)}</td></tr>; })}</tbody></table>
        <div className="sd-sub">4. Excess-time opportunities (estimates)</div>
        {d.opportunities.length ? <table className="sd-table"><thead><tr><th>Area</th><th>Time above benchmark</th><th>Assumption</th></tr></thead>
            <tbody>{d.opportunities.map(o => <tr key={o.area}><td>{o.area}</td><td>{dur(o.excess_s)}</td><td className="sd-flags" style={{ textAlign: 'left', whiteSpace: 'normal' }}>{o.assumption}</td></tr>)}</tbody></table>
            : <p className="sd-muted">No approved benchmarks — opportunities are not estimated.</p>}
        <p className="sd-method">{d.opportunity_note}</p>
        <div className="sd-sub">5. Before / after (achieved improvement)</div>
        {!d.before_after ? <p className="sd-muted">No baseline period selected — no improvement is claimed. Choose a comparable earlier period below.</p> : <>
            <table className="sd-table"><thead><tr><th>Comparability check</th><th>Result</th><th>Baseline vs this period</th></tr></thead>
                <tbody>{d.before_after.checks.map(c => <tr key={c.check}><td>{c.check}</td><td className={c.ok ? '' : 'sd-warn'}>{c.ok ? 'pass' : 'FAIL'}</td><td>{c.detail}</td></tr>)}</tbody></table>
            <table className="sd-table"><thead><tr><th>Change (this period − baseline)</th><th>Value</th></tr></thead>
                <tbody>{Object.entries(d.before_after.differences).map(([x, v]: any) => <tr key={x}><td>{({ connection_median_s: 'Connection median (s)', on_bottom_rop_mph: 'On-bottom ROP (m/hr)', trip_in_speed_mph: 'Trip-in speed (m/hr)', trip_out_speed_mph: 'Trip-out speed (m/hr)' })[x] || x}</td><td>{v == null ? '—' : v}</td></tr>)}</tbody></table>
            <p className={d.before_after.comparable ? 'sd-muted' : 'sd-warn'}>{d.before_after.note}</p></>}
        <div className="sd-sub">6. Deployment requirements and known limitations</div>
        <ul className="sd-list">{d.deployment.map(x => <li key={x}>{x}</li>)}</ul>
        <ul className="sd-list sd-muted">{d.limitations.map(x => <li key={x}>{x}</li>)}</ul>
    </>;
    const print = () => {
        const el = document.getElementById('sd-evrep');
        const w = window.open('', '_blank');
        if (!w || !el) return;
        w.document.write(`<html><head><title>DrillBit Twin — evidence report${d?.simulated ? ' (SIMULATED)' : ''}</title><style>body{font:12px Arial;margin:18px;color:#111}table{border-collapse:collapse;width:100%;margin:4px 0 8px}th,td{border:1px solid #bbb;padding:3px 5px;text-align:left}.sd-sub{font-weight:bold;font-size:14px;margin-top:12px}.sd-sim{background:#7c2d12;color:#fff;padding:2px 6px}.sd-warn{color:#b45309}</style></head><body><h2>DrillBit Twin — management evidence report</h2>${el.innerHTML}</body></html>`);
        w.document.close(); w.focus(); w.print();
    };
    return <DetailsModal title="Management evidence report" onClose={onClose}>
        <div className="sd-head"><span className="sd-note">Baseline period (optional, for before/after):</span>
            <input type="datetime-local" value={bs} onChange={e => setBs(e.target.value)} /> – <input type="datetime-local" value={be} onChange={e => setBe(e.target.value)} />
            <button type="button" className="sd-btn" disabled={!bs || !be} onClick={() => setApplied({ baseline_start: toIso(bs), baseline_stop: toIso(be) })}>Compare</button>
            {applied.baseline_start && <button type="button" className="sd-btn" onClick={() => setApplied({})}>Clear</button>}
            <button type="button" className="sd-btn" disabled={!d} onClick={print}>Print / PDF</button></div>
        {!d ? <p className="sd-muted">{q.error || 'Loading…'}</p> : <div id="sd-evrep">{body}</div>}
    </DetailsModal>;
}
