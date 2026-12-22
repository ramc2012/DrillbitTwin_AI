import React, { useEffect, useRef, useState } from 'react';
import api from '../api';
import './DrillingAlerts.css';

// Operational alert card beside the drill bit (Drilling Overview). Alerts are decided by the backend alert engine
// (/analytics/alerts/*); this component only shows them. Read-only to the PLC.
// Scene geometry (viewBox 1120 x 864, stretched to the stage): the card lives in the free strip left of the BOP / well
// (x 10..186, below the gas displays and left of the ram plates); its pointer reaches the bit.
const W = 1120, H = 864, CARD_X = 10, CARD_W = 176, BOTTOM_MIN = 600, BOTTOM_MAX = 752, TOP_LIMIT = 464;
const POLL_MS = 5000, STALE_S = 15;
const SEV = {
    critical: { label: 'CRITICAL', icon: '▲', cls: 'is-crit' },
    warning: { label: 'WARNING', icon: '▲', cls: 'is-warn' },
    advisory: { label: 'ADVISORY', icon: '◆', cls: 'is-adv' },
};
const KIND = { limit: 'Limit exceeded', trend: 'Abnormal trend', advisory: 'Predictive advisory' };
const ST_TXT = { on: 'On', suspended: 'Suspended', off: 'Off', unavailable: 'Unavailable' };
const hhmmss = t => (t ? new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '—');
const dt = t => (t ? new Date(t * 1000).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '—');
const fmtV = (v, u?: any) => (v == null ? '—' : `${Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : (Math.round(v * 100) / 100).toString()}`);
const SOUND_KEY = 'drillbit.alerts.sound';

function beep() {
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return;
        const ctx = new Ctx(); const o = ctx.createOscillator(); const g = ctx.createGain();
        o.frequency.value = 880; g.gain.value = 0.08; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.35);
        setTimeout(() => ctx.close(), 600);
    } catch { /* optional */ }
}

export function useOperationalAlerts(hidden) {
    const [data, setData] = useState(null);
    const [lastOk, setLastOk] = useState(null);
    const [, setTick] = useState(0);
    const seen = useRef(new Set());
    useEffect(() => {
        if (hidden) return undefined;
        let gone = false;
        const load = () => api.get('/analytics/alerts/active', { timeout: 10000 }).then(r => {
            if (gone) return;
            setData(r.data); setLastOk(Date.now() / 1000);
            let sound = false; try { sound = window.localStorage.getItem(SOUND_KEY) === '1'; } catch { /* */ }
            (r.data?.alerts || []).forEach(a => {
                const k = `${a.id}:${a.severity}`;
                if (!seen.current.has(k)) { seen.current.add(k); if (sound && a.notify && a.state === 'active') beep(); }
            });
        }).catch(() => { /* lastOk stops moving: the card shows "not updating" */ });
        load();
        const t = setInterval(load, POLL_MS);
        const t2 = setInterval(() => setTick(x => x + 1), 5000);
        return () => { gone = true; clearInterval(t); clearInterval(t2); };
    }, [hidden]);
    const now = Date.now() / 1000;
    const offset = data && lastOk ? lastOk - data.server_time : 0;          // browser clock - server clock
    const engineT = data?.engine?.last_cycle_t;
    const browserStale = lastOk == null ? false : now - lastOk > STALE_S;
    const engineStale = data ? (!engineT || (now - offset) - engineT > STALE_S) : false;
    const notUpdating = (browserStale || engineStale) ? { t: browserStale ? (engineT || lastOk) : engineT, why: browserStale ? 'no answer from the server' : (data?.engine?.error || 'alert engine not running') } : null;
    return { data, notUpdating, reload: () => api.get('/analytics/alerts/active').then(r => { setData(r.data); setLastOk(Date.now() / 1000); }) };
}

function Evidence({ a }: { a?: any }) {
    const e = a.evidence || {};
    const rows = [];
    Object.entries(e.reading || {}).forEach(([k, v]: any) => rows.push([`Reading: ${k}`, `${fmtV(v.value)} ${v.unit || ''} · ${hhmmss(v.t)}${v.method ? ` · ${v.method}` : ''}`]));
    if (e.limit) rows.push(['Approved limit', `${e.limit.value} ${e.limit.unit} (${e.limit.source})`]);
    if (e.baseline) rows.push(['Baseline / expected', Object.entries(e.baseline).filter(([k]) => k !== 'points').map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · ')]);
    if (e.change_pct != null) rows.push(['Change', `${e.change_pct} %`]);
    if (e.change_m3 != null) rows.push(['Change', `${e.change_m3} m³`]);
    if (e.excess_t != null) rows.push(['Excess vs baseline', `${e.excess_t} t`]);
    if (e.explained_by) rows.push(['Explained by', e.explained_by.join(', ')]);
    if (e.transfers) rows.push(['Recorded transfers', e.transfers.join(', ')]);
    if (e.hookload_zero) rows.push(['Hook-load zero', String(e.hookload_zero)]);
    if (e.independent_evidence) rows.push(['Independent evidence', e.independent_evidence.map(x => x.title).join(', ')]);
    if (e.settings) rows.push(['Settings used', Object.entries(e.settings).map(([k, v]) => `${k}: ${v ?? '—'}`).join(' · ')]);
    if (e.stands) rows.push(['Last stands (dev / cum m³)', e.stands.map(s => `#${s.n} ${s.deviation_m3 ?? '—'} / ${s.cum_deviation_m3 ?? '—'}`).join(' · ')]);
    if (e.rule_version) rows.push(['Rule version', e.rule_version]);
    return <div className="dal-evi">
        <table><tbody>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
        <div className="dal-steps">{(e.steps || []).map((s, i) => <div key={i}><b>{hhmmss(s.t)}</b> {s.what}</div>)}</div>
    </div>;
}

function History({ onClose }: { onClose?: (...args: any[]) => void }) {
    const [d, setD] = useState(null);
    const [days, setDays] = useState(7);
    const [open, setOpen] = useState(null);
    useEffect(() => { api.get('/analytics/alerts/history', { params: { days } }).then(r => setD(r.data)).catch(() => setD({ items: [], error: true })); }, [days]);
    const csv = async () => {
        const r = await api.get('/analytics/alerts/history.csv', { params: { days: Math.max(days, 30) }, responseType: 'blob' });
        const url = URL.createObjectURL(r.data); const a = document.createElement('a'); a.href = url; a.download = 'alert_history.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
    return <div className="dal-modal" role="dialog" aria-label="Alert history"><div className="dal-modal-box">
        <div className="dal-modal-head"><b>Operational alert history{d?.simulated ? ' - DEMO (simulated)' : ''}</b>
            <span><select value={days} onChange={e => setDays(Number(e.target.value))}>{[1, 7, 30, 90].map(n => <option key={n} value={n}>Last {n} d</option>)}</select>
                <button type="button" onClick={csv}>CSV</button><button type="button" onClick={onClose}>Close</button></span></div>
        <div className="dal-modal-body">{!d ? 'Loading…' : !d.items.length ? 'No alert events in this period.' : <table className="dal-hist"><thead><tr>
            <th>Raised</th><th>Alert</th><th>Severity</th><th>Operation</th><th>Value</th><th>Acknowledged</th><th>Cleared</th></tr></thead><tbody>
            {d.items.map(a => <React.Fragment key={a.id}><tr className={SEV[a.severity]?.cls} onClick={() => setOpen(open === a.id ? null : a.id)}>
                <td>{dt(a.raised_t)}</td><td>{a.title}{a.escalated ? ` (${a.escalated})` : ''}</td><td>{SEV[a.severity]?.label}</td><td>{a.operation || '—'}</td>
                <td>{fmtV(a.value)} {a.unit}</td><td>{a.ack_t ? `${dt(a.ack_t)} ${a.ack_by}${a.ack_comment ? ` - ${a.ack_comment}` : ''}` : '—'}</td>
                <td>{a.cleared_t ? `${dt(a.cleared_t)} - ${a.clear_reason}` : a.unresolved_since ? 'Unresolved - data unavailable' : 'Open'}</td></tr>
                {open === a.id && <tr><td colSpan={7}><Evidence a={a} /></td></tr>}</React.Fragment>)}</tbody></table>}</div>
    </div></div>;
}

export default function DrillingAlerts({ feed, bitTop = 790, onReload }: { feed?: any; bitTop?: number; onReload?: (...args: any[]) => void }) {
    const { data, notUpdating } = feed;
    const [listOpen, setListOpen] = useState(false);
    const [eviOpen, setEviOpen] = useState(false);
    const [statusOpen, setStatusOpen] = useState(false);
    const [histOpen, setHistOpen] = useState(false);
    const [comment, setComment] = useState('');
    const [compact, setCompact] = useState(false);
    const [sound, setSound] = useState(() => { try { return window.localStorage.getItem(SOUND_KEY) === '1'; } catch { return false; } });
    const boxRef = useRef(null);
    useEffect(() => {   // small screens: the card drops the evidence / explanation lines (still in the expanded view) rather than clip
        const el = boxRef.current?.parentElement; if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(() => setCompact(el.getBoundingClientRect().height < 760));
        ro.observe(el); return () => ro.disconnect();
    }, []);
    const alerts = data?.alerts || [];
    const notices = data?.notices || [];
    const status = data?.status;
    const a = alerts[0];
    const sev = a ? SEV[a.severity] || SEV.warning : null;
    const ack = async (x, c?: any) => { try { await api.post(`/analytics/alerts/${x.id}/ack`, { comment: c || '' }); setComment(''); onReload && onReload(); } catch { /* shown by the next poll */ } };
    const toggleSound = () => { const v = !sound; setSound(v); try { window.localStorage.setItem(SOUND_KEY, v ? '1' : '0'); } catch { /* */ } };
    const bottomY = Math.min(BOTTOM_MAX, Math.max(BOTTOM_MIN, bitTop + 16));
    const tipY = Math.min(bottomY - 18, bitTop + 24);
    if (!data && !notUpdating) return null;
    const c = status?.counts;
    return <>
        {a && <svg className="dal-pointer" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
            <path d={`M${CARD_X + CARD_W} ${tipY - 9} L${CARD_X + CARD_W + 14} ${tipY} L${CARD_X + CARD_W} ${tipY + 9} Z`} className={`dal-tip ${sev.cls}`} />
            {/* elbow: across, then down beside the well - never over the Hole Depth box (x <= 216, y >= 760) */}
            <polyline points={`${CARD_X + CARD_W + 14},${tipY} 232,${tipY} 244,${bitTop + 24}`} fill="none" className={`dal-line ${sev.cls}`} />
            <circle cx="244" cy={bitTop + 24} r="3.5" className={`dal-dot ${sev.cls}`} />
        </svg>}
        <div ref={boxRef} className={`dal${compact ? ' is-compact' : ''}`} style={{ left: `${(CARD_X / W) * 100}%`, width: `${(CARD_W / W) * 100}%`, bottom: `${((H - bottomY) / H) * 100}%`, maxHeight: `${((bottomY - TOP_LIMIT) / H) * 100}%` }}>
            {notUpdating && <div className="dal-stop" role="alert" title={notUpdating.why}><b>ALERTS NOT UPDATING</b> last check {hhmmss(notUpdating.t)}</div>}
            {a && <div className={`dal-card ${sev.cls}${a.state === 'acknowledged' ? ' is-ack' : ''}${a.unresolved_since ? ' is-unres' : ''}`} role="alert">
                {data?.simulated && <div className="dal-demo">DEMO - SIMULATED</div>}
                {a.unresolved_since && <div className="dal-unres" title={a.unresolved_reason}>UNRESOLVED - data unavailable since {hhmmss(a.unresolved_since)}</div>}
                <div className="dal-head"><span className="dal-sev">{sev.icon} {sev.label}</span>
                    {alerts.length > 1 && <button type="button" className="dal-count" onClick={() => setListOpen(o => !o)}>1 of {alerts.length} {listOpen ? '▴' : '▾'}</button>}</div>
                <div className="dal-kind" title={a.escalated ? `Escalated: ${a.escalated}` : undefined}>{KIND[a.kind] || a.kind}{a.escalated ? ' · escalated' : ''}</div>
                <button type="button" className="dal-title" onClick={() => setEviOpen(true)} title="Show the full evidence">{a.title}</button>
                <div className="dal-meas"><span className="dal-op">{(a.operation || 'UNKNOWN').replace(/_/g, ' ')}</span> <b>{fmtV(a.value)}</b> <i>{a.unit}</i></div>
                <div className="dal-ev">{a.ref}</div>
                <div className="dal-do">{a.instruction || 'Verify readings and follow rig procedure.'}</div>
                <div className="dal-foot"><span className="dal-time" title="Source-data time · alert raised">{hhmmss(a.data_t)} · {hhmmss(a.raised_t)}</span>
                    {a.state === 'acknowledged'
                        ? <span className="dal-acked" title={`Acknowledged ${hhmmss(a.ack_t)} by ${a.ack_by}`}>ACK'D</span>
                        : <button type="button" onClick={() => ack(a)}>ACK</button>}</div>
                {listOpen && <ul className="dal-list">{alerts.slice(1).map(x => <li key={x.id} className={(SEV[x.severity] || SEV.warning).cls}>
                    <span>{(SEV[x.severity] || SEV.warning).icon} {(SEV[x.severity] || SEV.warning).label}</span> {x.title} <b>{fmtV(x.value)} {x.unit}</b>
                    {x.state !== 'acknowledged' && <button type="button" onClick={() => ack(x)}>ACK</button>}</li>)}</ul>}
            </div>}
        </div>
        {eviOpen && a && <div className="dal-pop" role="dialog" aria-label="Alert evidence">
            <div className="dal-pop-head"><b className={sev.cls}>{sev.label} · {a.title}</b><button type="button" onClick={() => setEviOpen(false)}>✕</button></div>
            <div className="dal-pop-sub">{KIND[a.kind]} · {(a.operation || '').replace(/_/g, ' ')} · raised {dt(a.raised_t)}{a.escalated ? ` · escalated: ${a.escalated}` : ''}</div>
            <Evidence a={a} />
            <div className="dal-pop-do">{a.instruction || 'Verify readings and follow rig procedure.'}</div>
            {a.state !== 'acknowledged' ? <div className="dal-ackrow"><input value={comment} maxLength={300} onChange={e => setComment(e.target.value)} placeholder="Comment (optional)" />
                <button type="button" onClick={() => ack(a, comment)}>Acknowledge</button></div>
                : <div className="dal-pop-sub">Acknowledged {dt(a.ack_t)} by {a.ack_by}{a.ack_comment ? ` - ${a.ack_comment}` : ''}. Stays until the condition clears.</div>}
            <div className="dal-pop-foot">Indicators with evidence - not a confirmed diagnosis. <button type="button" onClick={() => setHistOpen(true)}>History</button></div>
        </div>}
        {statusOpen && status && <div className="dal-pop" role="dialog" aria-label="Monitoring status">
            <div className="dal-pop-head"><b>Monitoring status{data?.simulated ? ' (DEMO)' : ''}</b><button type="button" onClick={() => setStatusOpen(false)}>✕</button></div>
            <div className="dal-pop-sub">No alert does not mean everything is watched. Only rules marked On are being judged now.</div>
            <table className="dal-st"><tbody>{status.rules.map(r => <tr key={r.id} className={`is-${r.status}`}><td>{r.title}</td><td>{ST_TXT[r.status]}</td><td>{r.reason || ''}</td></tr>)}</tbody></table>
            <div className="dal-pop-foot"><label><input type="checkbox" checked={sound} onChange={toggleSound} /> Sound on this PC</label>
                <button type="button" onClick={() => setHistOpen(true)}>Alert history</button>
                <span>Set up in Rig Analytics › Configure › Operational alerts</span></div>
        </div>}
        {histOpen && <History onClose={() => setHistOpen(false)} />}
    </>;
}
