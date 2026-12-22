import React, { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FileSpreadsheet, FileText, MessageSquare, Send, X } from 'lucide-react';
import { apiErr, apiPostAsk, downloadAskFile, openAskFile, useApiGet } from './rigApi';
import { fmtTime } from './format';
import './ask.css';


function Spark({ points, unit }: { points?: any; unit?: any }) {
    const [hover, setHover] = useState(null);
    const ref = useRef(null);
    const pts = (points || []).filter(p => p[1] != null);
    if (!pts.length) return null;
    const W = 360, H = 110, P = 4;
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const sx = t => P + (W - 2 * P) * (x1 > x0 ? (t - x0) / (x1 - x0) : 0.5);
    const sy = v => H - P - (H - 2 * P) * (y1 > y0 ? (v - y0) / (y1 - y0) : 0.5);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('');
    const move = e => {
        const r = ref.current.getBoundingClientRect();
        const t = x0 + ((e.clientX - r.left) / r.width * W - P) / (W - 2 * P) * (x1 - x0);
        let best = pts[0];
        for (const p of pts) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
        setHover({ p: best, left: (sx(best[0]) / W) * 100 });
    };
    return <div className="ask-chart">
        <div className="ask-chart-plot" ref={ref} onMouseMove={move} onMouseLeave={() => setHover(null)}>
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Signal trend">
                <path d={d} />
                {hover && <><line className="ask-cursor" x1={sx(hover.p[0])} x2={sx(hover.p[0])} y1={0} y2={H} />
                    <circle className="ask-dot" cx={sx(hover.p[0])} cy={sy(hover.p[1])} r={2.5} /></>}
            </svg>
            {hover && <div className={`ask-tip ${hover.left > 60 ? 'is-left' : ''}`} style={{ left: `${hover.left}%` }}>
                <b>{hover.p[1]} {unit}</b><span>{fmtTime(hover.p[0], true)}</span></div>}
        </div>
        <div className="ask-axis"><span>{fmtTime(x0)}</span><span>{y0.toFixed(1)}–{y1.toFixed(1)} {unit}</span><span>{fmtTime(x1)}</span></div>
    </div>;
}

const fmtV = v => (v == null ? '—' : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));

// Several signals on ONE chart. Each line uses its own scale (units differ); the legend shows each scale, hover shows all values.
function MultiSpark({ series }: { series?: any }) {
    const [hover, setHover] = useState(null);
    const ref = useRef(null);
    const ser = (series || []).map(s => ({ ...s, pts: (s.points || []).filter(p => p[1] != null) })).filter(s => s.pts.length);
    if (!ser.length) return null;
    const W = 360, H = 150, P = 4;
    const allT = ser.flatMap(s => s.pts.map(p => p[0]));
    const x0 = Math.min(...allT), x1 = Math.max(...allT);
    const sx = t => P + (W - 2 * P) * (x1 > x0 ? (t - x0) / (x1 - x0) : 0.5);
    const sc = ser.map(s => { const ys = s.pts.map(p => p[1]); const lo = Math.min(...ys), hi = Math.max(...ys), pad = (hi - lo) * 0.06 || 1; return { lo: lo - pad, hi: hi + pad, min: lo, max: hi }; });
    const sy = (i, v) => H - P - (H - 2 * P) * ((v - sc[i].lo) / (sc[i].hi - sc[i].lo));
    const near = (pts, t) => { let best = pts[0]; for (const p of pts) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p; return best; };
    const move = e => {
        const r = ref.current.getBoundingClientRect();
        const t = x0 + ((e.clientX - r.left) / r.width * W - P) / (W - 2 * P) * (x1 - x0);
        const vals = ser.map(s => near(s.pts, t));
        setHover({ t: vals[0][0], vals, left: (sx(vals[0][0]) / W) * 100 });
    };
    return <div className="ask-chart is-multi">
        <div className="ask-legend">{ser.map((s, i) => <span key={s.label}><i style={{ background: s.color }} />{s.label} <small>{fmtV(sc[i].min)}–{fmtV(sc[i].max)} {s.unit}</small></span>)}</div>
        <div className="ask-chart-plot" ref={ref} onMouseMove={move} onMouseLeave={() => setHover(null)}>
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Trend of ${ser.map(s => s.label).join(' and ')}`}>
                {[0.25, 0.5, 0.75].map(f => <line key={f} className="ask-grid" x1={0} x2={W} y1={H * f} y2={H * f} />)}
                {ser.map((s, i) => <path key={s.label} style={{ stroke: s.color }} d={s.pts.map((p, j) => `${j ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(i, p[1]).toFixed(1)}`).join('')} />)}
                {hover && <><line className="ask-cursor" x1={sx(hover.t)} x2={sx(hover.t)} y1={0} y2={H} />
                    {hover.vals.map((p, i) => <circle key={i} className="ask-dot" style={{ fill: ser[i].color }} cx={sx(p[0])} cy={sy(i, p[1])} r={2.5} />)}</>}
            </svg>
            <div className="ask-yax is-left" style={{ color: ser[0].color }}><span>{fmtV(sc[0].max)}</span><span>{fmtV(sc[0].min)}</span></div>
            {ser[1] && <div className="ask-yax is-right" style={{ color: ser[1].color }}><span>{fmtV(sc[1].max)}</span><span>{fmtV(sc[1].min)}</span></div>}
            {hover && <div className={`ask-tip ${hover.left > 60 ? 'is-left' : ''}`} style={{ left: `${hover.left}%` }}>
                {hover.vals.map((p, i) => <b key={i} style={{ color: ser[i].color }}>{ser[i].label}: {p[1]} {ser[i].unit}</b>)}<span>{fmtTime(hover.t, true)}</span></div>}
        </div>
        <div className="ask-axis"><span>{fmtTime(x0)}</span><span>each line on its own scale</span><span>{fmtTime(x1)}</span></div>
    </div>;
}

function Block({ b }: { b?: any }) {
    if (b.type === 'multichart') return <MultiSpark series={b.series} />;
    if (b.type === 'chart') return <Spark points={b.points} unit={b.unit} />;
    if (b.type === 'kv') return <table className="ask-table"><tbody>{b.rows.map(r => <tr key={r[0]}><th>{r[0]}</th><td>{r[1]}</td></tr>)}</tbody></table>;
    if (b.type === 'table') {
        if (!b.rows.length) return null;
        return <div className="ask-scroll"><table className="ask-table"><thead><tr>{b.columns.map(c => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{(b.time_cols || []).includes(j) ? fmtTime(c, true) : (c ?? '—')}</td>)}</tr>)}</tbody></table></div>;
    }
    return null;
}

function FileCard({ f }: { f?: any }) {
    const [busy, setBusy] = useState('');
    const [err, setErr] = useState('');
    const pdf = f.format === 'pdf';
    const run = async (k, fn) => { setBusy(k); setErr(''); try { await fn(); } catch (e) { setErr(apiErr(e)); } finally { setBusy(''); } };
    const Icon = pdf ? FileText : FileSpreadsheet;
    return <div className={`ask-file ${pdf ? 'is-pdf' : 'is-csv'}`}>
        <span className="ask-file-ic"><Icon size={20} /></span>
        <span className="ask-file-meta"><b title={f.name}>{f.title || f.name}</b>
            <small>{f.format?.toUpperCase()} · {f.bytes ? `${Math.max(1, Math.round(f.bytes / 1024))} KB` : ''} · kept on this PC for 30 days</small>
            {err && <small className="ask-file-err">{err}</small>}</span>
        <span className="ask-file-btns">
            {pdf && <button type="button" onClick={() => run('o', () => openAskFile(f.id))} disabled={!!busy} title="Open in a new tab"><ExternalLink size={14} />{busy === 'o' ? '…' : 'Open'}</button>}
            <button type="button" className="is-primary" onClick={() => run('d', () => downloadAskFile(f.id, f.name))} disabled={!!busy} title={`Download ${f.name}`}><Download size={14} />{busy === 'd' ? '…' : 'Download'}</button>
        </span>
    </div>;
}

function Evidence({ ev }: { ev?: any }) {
    if (!ev) return null;
    return <dl className="ask-ev">
        <dt>Source</dt><dd>{ev.source}{ev.tags?.length ? ` · ${ev.tags.join(', ')}` : ''}</dd>
        {(ev.rig || ev.well) && <><dt>Rig / well</dt><dd>{[ev.rig, ev.well].filter(Boolean).join(' · ')}</dd></>}
        {ev.start != null && <><dt>Period</dt><dd>{fmtTime(ev.start, true)} – {fmtTime(ev.stop, true)}{ev.timezone ? ` (rig time zone ${ev.timezone})` : ''}</dd></>}
        {ev.units && <><dt>Units</dt><dd>{ev.units}</dd></>}
        <dt>Freshness</dt><dd>{ev.last_sample_t ? `last sample ${fmtTime(ev.last_sample_t, true)}` : '—'}</dd>
        {ev.coverage && <><dt>Coverage</dt><dd>{ev.coverage}</dd></>}
    </dl>;
}

function Answer({ a, ask }: { a?: any; ask?: any }) {
    const [calc, setCalc] = useState(false);
    return <div className={`ask-msg is-bot ${a.simulated ? 'is-sim' : ''}`}>
        {a.simulated && <span className="ask-sim">SIMULATED — demo data</span>}
        <p>{a.text}</p>
        {a.retry && <button type="button" className="ask-chip" onClick={() => ask(a.retry)}>Retry</button>}
        {(a.files || []).map(f => <FileCard key={f.id} f={f} />)}
        {a.worded_by_model && a.calculated_text && <button type="button" className="ask-link" onClick={() => setCalc(!calc)}>{calc ? 'Hide' : 'Show'} calculated result</button>}
        {calc && <p className="ask-sum">{a.calculated_text}</p>}
        {(a.blocks || []).map((b, i) => <Block key={i} b={b} />)}
        {a.citations?.length > 0 && <details className="ask-cite"><summary>Sources ({a.citations.length})</summary>
            {a.citations.map((c, i) => <blockquote key={i}><b>{c.source} — {c.title}{c.section ? ` › ${c.section}` : ''}</b><span>{c.text.slice(0, 500)}{c.text.length > 500 ? ' …' : ''}</span></blockquote>)}</details>}
        {a.clarify && a.clarify.options?.length > 0 && <div className="ask-opts">{a.clarify.options.map(o => <button type="button" key={o} onClick={() => ask(o)}>{o}</button>)}</div>}
        <Evidence ev={a.evidence} />
        {a.calls?.length > 0 && <div className="ask-meta">{a.planner === 'local_model' ? 'Understood by local AI' : 'Instant answer'} · {a.calls.map(c => c.tool).join(', ')}{a.elapsed_ms != null ? ` · ${(a.elapsed_ms / 1000).toFixed(1)} s` : ''}
            {a.mode === 'local_model' && a.planner !== 'local_model' && a.question && <button type="button" className="ask-link" onClick={() => ask(a.question, { force: true })} title="Let the local AI read the question again if this is not what you meant">Not what I meant?</button>}</div>}
    </div>;
}

export default function AskPanel() {
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState('');
    const [msgs, setMsgs] = useState([]);
    const [busy, setBusy] = useState<any>(false);
    const end = useRef(null);
    const st = useApiGet(open ? '/analytics/assistant/status' : null, {}, [open]).data;
    useEffect(() => {      // opened from the navigation bar, so no button floats over the readings
        const show = () => setOpen(true);
        window.addEventListener('open_ask_panel', show);
        return () => window.removeEventListener('open_ask_panel', show);
    }, []);
    useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs, busy]);
    const ask = async (text?: any, opts: any = {}) => {
        const question = (text ?? q).trim();
        if (!question || busy) return;
        setQ(''); setBusy(opts.force ? 'ai' : true);
        setMsgs(m => [...m, { me: opts.force ? `${question}  (AI re-read)` : question }]);
        const history = msgs.filter(m => m.a?.turn?.tool).slice(-4).map(m => m.a.turn);
        try { const a = await apiPostAsk({ question, history, force_llm: !!opts.force }); setMsgs(m => [...m, { a }]); }
        catch (e) {
            const slow = e?.code === 'ECONNABORTED' || /timeout/i.test(e?.message || '');
            setMsgs(m => [...m, { a: { text: slow ? 'No answer within 90 seconds. The PC may be short of memory, or other DrillBit Twin tabs are busy loading. Close extra DrillBit Twin tabs and programs, then press Retry.' : `Could not answer: ${apiErr(e)}`, blocks: [], retry: question } }]);
        }
        finally { setBusy(false); }
    };
    return <>
        {open && <aside className="ask-panel" aria-label="Ask DrillBit Twin">
            <header><b>Ask DrillBit Twin</b><button type="button" onClick={() => setOpen(false)} aria-label="Close"><X size={16} /></button></header>
            <div className={`ask-status ${st && !st.llm.available ? 'is-limited' : ''}`}>{st ? (st.llm.available ? `Local model on this PC${st.llm.model ? ` (${st.llm.model})` : ''}` : `LIMITED MODE — ${st.llm.reason}`) : '…'}
                <br />Read-only · numbers are calculated by the analytics backend · nothing leaves this PC{msgs.length > 0 && <button type="button" className="ask-link" onClick={() => { setMsgs([]); setBusy(false); }}>New conversation</button>}</div>
            <div className="ask-body">
                {!msgs.length && <div className="ask-msg is-bot"><p>Ask about this rig's data, its configuration or the application.</p></div>}
                {msgs.map((m, i) => m.me ? <div key={i} className="ask-msg is-me"><p>{m.me}</p></div> : <Answer key={i} a={m.a} ask={ask} />)}
                {busy && <div className="ask-msg is-bot"><p>{busy === 'ai' ? 'The local AI is reading your question… (about 10 s)' : /report|pdf|csv|excel|export|download/i.test(msgs[msgs.length - 1]?.me || '') ? 'Preparing the file…' : 'Calculating…'}</p></div>}
                <div ref={end} />
            </div>
            <form className="ask-input" onSubmit={e => { e.preventDefault(); ask(); }}>
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ask anything, e.g. today's shift report as PDF, SPP last hour as Excel…" maxLength={500} />
                <button type="submit" disabled={busy || !q.trim()} aria-label="Ask"><Send size={15} /></button>
            </form>
        </aside>}
    </>;
}
