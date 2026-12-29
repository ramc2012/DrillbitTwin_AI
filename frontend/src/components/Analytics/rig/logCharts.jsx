// Charts shared by the Rig Analytics pages: aligned strips over one axis, ranked time bars, progress against plan and connection bars.
// Values are white; amber marks readings outside an approved range. Colours and rules come from chartMath.js.
import React, { useMemo, useState } from 'react';
import { ACTIVITY, LINE, OUTSIDE, activityColor, outside, placeTags, shareInRange, stripRange, timeTicks } from './chartMath';
import { currentTz, fmt, fmtDur, fmtMs, isNum, tickTime } from './format';
import { useBox } from './useBox';
import './logCharts.css';

const GRID = 'rgba(120, 160, 210, 0.14)';
const AXIS = '#9fb3c8';
const INK = '#ffffff';

function nearest(rows, x, xKey) {
    let lo = 0, hi = rows.length - 1;
    if (hi < 0) return null;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (rows[mid][xKey] < x) lo = mid; else hi = mid; }
    return Math.abs(rows[lo][xKey] - x) <= Math.abs(rows[hi][xKey] - x) ? rows[lo] : rows[hi];
}
const usualStep = (rows, xKey) => { const d = rows.slice(1).map((r, i) => r[xKey] - rows[i][xKey]).sort((a, b) => a - b); return d.length ? d[Math.floor(d.length / 2)] : 0; };

/** SVG paths of one line. It breaks where readings are missing; parts outside the approved range go in a second path. */
function paths(rows, xKey, key, X, Y, lo, hi) {
    const gap = usualStep(rows, xKey) * 4;
    let all = '', out = '', prev = null;
    rows.forEach(r => {
        const v = r[key];
        if (!isNum(v)) { prev = null; return; }
        const p = `${X(r[xKey]).toFixed(1)},${Y(v).toFixed(1)}`;
        const joined = prev && r[xKey] - prev.x <= gap;
        all += joined ? `L${p}` : `M${p}h0.1`;
        if (joined && outside(v, lo, hi) && outside(prev.v, lo, hi)) out += `M${prev.p}L${p}`;
        prev = { x: r[xKey], v, p };
    });
    return [all, out];
}

/**
 * One strip per measurement, each with its own unit and scale, over one shared axis (time in ms, or depth in m with `depth`).
 * strips: [{ key, label, unit, digits, lo, hi, rows, reversed, second: { key, label } }]; ribbon: activity pieces [{ a, b, cat }] in seconds.
 */
export function LogStrips({ rows, strips, domain, ribbon, u, depth = false, label }) {
    const xKey = depth ? 'md' : 't';
    const [box, W, H] = useBox(620, 220);
    const [at, setAt] = useState(null);
    const fs = Math.max(10, Math.round(10 * u));
    const limits = strips.some(s => isNum(s.lo) || isNum(s.hi));
    const L = (limits ? 8.6 : 7) * fs, R = (limits ? 7.4 : 5.4) * fs, B = 1.7 * fs, top = ribbon ? 1.5 * fs : 2;
    const each = (H - top - B) / strips.length, gap = Math.min(8, each * 0.12);
    const [x0, x1] = domain;
    const X = v => L + ((v - x0) / (x1 - x0 || 1)) * (W - L - R);
    const model = useMemo(() => strips.map((s, i) => {
        const own = (s.rows || rows).filter(r => r[xKey] >= x0 && r[xKey] <= x1);
        const values = own.map(r => r[s.key]).filter(isNum);
        const both = s.second ? values.concat(own.map(r => r[s.second.key]).filter(isNum)) : values;
        const range = stripRange(both, s.lo, s.hi, s.least);
        const a = top + i * each + gap / 2, b = top + (i + 1) * each - gap / 2;
        if (!range) return { s, own, a, b, range: null };
        const Y = v => { const f = (v - range[0]) / (range[1] - range[0]); return s.reversed ? a + f * (b - a) : b - f * (b - a); };
        const clamp = v => Math.max(a, Math.min(b, Y(v)));
        return { s, own, a, b, range, Y, clamp, latest: values[values.length - 1], share: shareInRange(values, s.lo, s.hi),
            line: paths(own, xKey, s.key, X, Y, s.lo, s.hi), line2: s.second ? paths(own, xKey, s.second.key, X, Y)[0] : null };
    }), [rows, strips, x0, x1, W, H, u]); // eslint-disable-line react-hooks/exhaustive-deps
    const max = Math.max(2, Math.floor((W - L - R) / (6 * fs)));
    const step = (x1 - x0) / max;
    const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find(n => n >= step) || 2000;
    const ticks = depth ? Array.from({ length: Math.max(0, Math.floor(x1 / nice) - Math.ceil(x0 / nice) + 1) }, (_, i) => (Math.ceil(x0 / nice) + i) * nice) : timeTicks(x0, x1, currentTz(), max);
    const seg = at !== null && ribbon ? ribbon.find(r => at >= r.a * 1000 && at < r.b * 1000) : null;
    const move = e => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; setAt(px < L || px > W - R ? null : x0 + ((px - L) / (W - L - R)) * (x1 - x0)); };
    const key = e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!d) return; e.preventDefault(); setAt(v => Math.min(x1, Math.max(x0, (v ?? x1) + (d * (x1 - x0)) / 60))); };
    const range = s => (isNum(s.lo) && isNum(s.hi) ? `${fmt(s.lo, s.digits)}–${fmt(s.hi, s.digits)}` : isNum(s.lo) ? `≥ ${fmt(s.lo, s.digits)}` : isNum(s.hi) ? `≤ ${fmt(s.hi, s.digits)}` : null);
    return <div ref={box} className="lc-box">
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} aria-label={label} onMouseMove={move} onMouseLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}>
            {ribbon && <g><text x={L - 8} y={top - 0.5 * fs} textAnchor="end" fill={AXIS} fontSize={fs}>Activity</text>
                <rect x={L} y={1} width={W - L - R} height={top - 3} fill="#0b2342" />
                {ribbon.map((r, i) => { const a = Math.max(x0, r.a * 1000), b = Math.min(x1, r.b * 1000); return b > a ? <rect key={i} x={X(a)} y={1} width={Math.max(1, X(b) - X(a))} height={top - 3} fill={activityColor(r.cat)} /> : null; })}</g>}
            {ticks.map(t => <g key={t}><line x1={X(t)} x2={X(t)} y1={top} y2={H - B} stroke={GRID} /><text x={X(t)} y={H - 0.45 * fs} textAnchor="middle" fill={AXIS} fontSize={fs}>{depth ? fmt(t, 0) : tickTime(t, x1 - x0)}</text></g>)}
            {model.map(m => { const { s, a, b } = m; const mid = (a + b) / 2; const lim = range(s); const roomy = b - a > 2.6 * fs;
                return <g key={s.key}>
                    <rect x={L} y={a} width={W - L - R} height={b - a} fill="none" stroke={GRID} />
                    <text x={2} y={mid - (roomy && lim ? 0.25 * fs : -0.35 * fs)} fill={INK} fontSize={fs} fontWeight={600}>{s.label}</text>
                    {roomy && lim && <text x={2} y={mid + fs} fill={AXIS} fontSize={fs - 1}>{lim}</text>}
                    {m.range ? <>
                        {[m.range[0], m.range[1]].map((v, i) => { const atTop = (i === 1) !== !!s.reversed; return <text key={i} x={L - 4} y={atTop ? a + 0.8 * fs : b} textAnchor="end" fill={AXIS} fontSize={fs - 2}>{b - a > 1.9 * fs ? fmt(v, Math.abs(v) < 10 && s.digits ? 1 : 0) : ''}</text>; })}
                        {(isNum(s.lo) || isNum(s.hi)) && (() => { const p = isNum(s.hi) ? m.clamp(s.hi) : (s.reversed ? b : a), q = isNum(s.lo) ? m.clamp(s.lo) : (s.reversed ? a : b);
                            return <rect x={L} y={Math.min(p, q)} width={W - L - R} height={Math.abs(q - p)} fill="rgba(148, 178, 215, 0.13)" />; })()}
                        {[s.lo, s.hi].filter(v => isNum(v) && v > m.range[0] && v < m.range[1]).map(v => <line key={v} x1={L} x2={W - R} y1={m.Y(v)} y2={m.Y(v)} stroke="#7f97b3" strokeDasharray="4 3" strokeWidth={1} />)}
                        {m.line2 && <path d={m.line2} fill="none" stroke="#cbd5e1" strokeWidth={1.2} strokeDasharray="3 2" />}
                        <path d={m.line[0]} fill="none" stroke={LINE} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
                        <path d={m.line[1]} fill="none" stroke={OUTSIDE} strokeWidth={2} strokeLinecap="round" />
                        <text x={W - R + 6} y={mid + (roomy && m.share !== null ? 0 : 0.35 * fs)} fill={INK} fontSize={fs + 2} fontWeight={700}>{fmt(m.latest, s.digits)}<tspan fontSize={fs - 1} fontWeight={400} fill={AXIS}> {s.unit}</tspan></text>
                        {roomy && m.share !== null && <text x={W - R + 6} y={mid + 1.2 * fs} fill={AXIS} fontSize={fs - 1}>{fmt(m.share, 0)}% in range</text>}
                    </> : <text x={L + 8} y={mid + 0.35 * fs} fill={AXIS} fontSize={fs}>No readings in this period</text>}
                </g>; })}
            {at !== null && <line x1={X(at)} x2={X(at)} y1={1} y2={H - B} stroke="#e2ecf7" strokeWidth={1} strokeDasharray="2 2" />}
        </svg>
        {at !== null && <div className="lc-tip" role="status" style={X(at) > W / 2 ? { right: W - X(at) + 10 } : { left: X(at) + 10 }}>
            <b>{depth ? `${fmt(at, 0)} m` : fmtMs(at)}</b>{seg && <span>{(ACTIVITY[seg.cat] || ACTIVITY.unknown)[0]}<em /></span>}
            {model.filter(m => m.range).map(({ s, own }) => { const r = nearest(own, at, xKey); const near = r && Math.abs(r[xKey] - at) <= Math.max(usualStep(own, xKey) * 2, (x1 - x0) / 100);
                const row = (k, l) => <span key={k}>{l}<em className={k === s.key && near && outside(r[k], s.lo, s.hi) ? 'is-out' : ''}>{near ? fmt(r[k], s.digits) : '--'} {s.unit}</em></span>;
                return [row(s.key, s.label), s.second && row(s.second.key, s.second.label)]; })}
        </div>}
    </div>;
}

/** Durations as bars, longest first, with time and share written out. items: [{ key, label, s, pct, color }]. */
export function TimeBars({ items, empty = 'No time recorded in this period.', keepOrder = false }) {
    const data = (items || []).filter(x => x.s > 0);
    if (!data.length) return <p className="lc-empty">{empty}</p>;
    const list = keepOrder ? data : [...data].sort((a, b) => b.s - a.s);
    const max = Math.max(...list.map(x => x.s));
    return <div className="lc-bars">{list.map(x => <div key={x.label} title={`${x.label}: ${fmtDur(x.s)}`}>
        <span>{x.label}</span><i><s style={{ width: `${Math.max(0.8, (100 * x.s) / max)}%`, background: x.color || LINE }} /></i>
        <b>{x.s < 3600 ? `${fmt(x.s / 60, x.s < 600 ? 1 : 0)} min` : `${fmt(x.s / 3600, 1)} hr`}</b><em>{!isNum(x.pct) ? '' : x.pct < 0.1 ? '<0.1%' : `${fmt(x.pct, x.pct < 10 ? 1 : 0)}%`}</em></div>)}</div>;
}

/** Hole depth against days since day zero, with the programme's milestones. `p` comes from wellProgress(). */
export function ProgressChart({ p, u }) {
    const [box, W, H] = useBox(420, 220);
    const [at, setAt] = useState(null);
    const fs = Math.max(10, Math.round(10 * u));
    const L = 4.2 * fs, R = 10, T = 6, B = 2.6 * fs;
    const end = Math.max(1, ...p.actual.map(a => a.day), ...p.plan.map(a => a.day)), deep = Math.max(10, ...p.actual.map(a => a.md), ...p.plan.map(a => a.md));
    const X = d => L + (d / end) * (W - L - R), Y = m => T + (m / deep) * (H - T - B);
    const line = a => a.map((q, i) => `${i ? 'L' : 'M'}${X(q.day).toFixed(1)},${Y(q.md).toFixed(1)}`).join('');
    const pick = n => [1, 2, 5, 10, 20].find(s => n / s <= 7) || 50;
    const dStep = pick(end), mStep = [100, 200, 250, 500, 1000, 2000].find(s => deep / s <= 5) || 5000;
    const all = [...p.plan.map(q => ({ ...q, name: `Plan: ${q.label}` })), ...p.actual.map(q => ({ ...q, name: 'Actual' }))];
    const move = e => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W, py = ((e.clientY - r.top) / r.height) * H;
        const best = all.map(q => [Math.hypot(X(q.day) - px, Y(q.md) - py), q]).sort((a, b) => a[0] - b[0])[0]; setAt(best && best[0] < 40 ? best[1] : null); };
    const { last } = p;
    return <div ref={box} className="lc-box"><svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Hole depth against days, planned and actual" onMouseMove={move} onMouseLeave={() => setAt(null)}>
        {Array.from({ length: Math.floor(deep / mStep) + 1 }, (_, i) => i * mStep).map(m => <g key={m}><line x1={L} x2={W - R} y1={Y(m)} y2={Y(m)} stroke={GRID} /><text x={L - 5} y={Y(m) + 0.35 * fs} textAnchor="end" fill={AXIS} fontSize={fs}>{fmt(m, 0)}</text></g>)}
        {Array.from({ length: Math.floor(end / dStep) + 1 }, (_, i) => i * dStep).map(d => <text key={d} x={X(d)} y={H - B + 1.2 * fs} textAnchor="middle" fill={AXIS} fontSize={fs}>{d}</text>)}
        <text x={(L + W - R) / 2} y={H - 2} textAnchor="middle" fill={AXIS} fontSize={fs}>Days since day zero · depth in m</text>
        {p.plan.length > 1 && <path d={line(p.plan)} fill="none" stroke="#94a3b8" strokeWidth={1.6} strokeDasharray="5 4" />}
        {p.plan.map(q => { const right = X(q.day) > W * 0.6, low = Y(q.md) > H - B - 1.5 * fs; return <g key={q.label + q.day}><circle cx={X(q.day)} cy={Y(q.md)} r={3} fill="#061629" stroke="#94a3b8" strokeWidth={1.6} />
            {q.md > 0 && <text x={X(q.day) + (low ? 2 : right ? -7 : 7)} y={Y(q.md) + (low ? -1.3 * fs : right ? 1.1 * fs : -0.4 * fs)} textAnchor={right ? 'end' : 'start'} fill={AXIS} fontSize={fs - 1}>{q.label}</text>}</g>; })}
        {isNum(p.planned) && <line x1={X(last.day)} x2={X(last.day)} y1={Y(p.planned)} y2={Y(last.md)} stroke="#e2ecf7" strokeWidth={1} strokeDasharray="2 3" />}
        <path d={line(p.actual)} fill="none" stroke={LINE} strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" />
        {last && <circle cx={X(last.day)} cy={Y(last.md)} r={4.5} fill={LINE} stroke="#fff" strokeWidth={1.6} />}
        {at && <circle cx={X(at.day)} cy={Y(at.md)} r={6} fill="none" stroke="#fff" />}
    </svg>
        {at && <div className="lc-tip" role="status" style={X(at.day) > W / 2 ? { right: W - X(at.day) + 10 } : { left: X(at.day) + 10 }}><b>{at.name}</b><span>Day<em>{fmt(at.day, 1)}</em></span><span>Depth<em>{fmt(at.md, 0)} m</em></span></div>}
        <div className="lc-key"><span><i style={{ background: LINE }} />Actual</span>{p.plan.length > 1 && <span><i className="is-dash" />Plan</span>}</div>
    </div>;
}

/** One stacked bar per connection, split by phase, with the target. items: [{ t, total, parts: [{ label, color, s }], above, depth }]. */
export function ConnectionBars({ items, target, u, when }) {
    const [box, W, H] = useBox(420, 200);
    const [at, setAt] = useState(null);
    const fs = Math.max(10, Math.round(10 * u));
    const L = 3.4 * fs, R = 4, T = 1.6 * fs, B = 1.6 * fs;
    const room = Math.max(1, Math.floor((W - L - R) / (3.6 * fs)));
    const shown = items.slice(-room);
    const top = Math.max(target || 0, ...shown.map(x => x.total)) / 60 * 1.05;
    const step = [1, 2, 5, 10, 20, 30, 60].find(s => top / s <= 5) || 120;
    const slot = (W - L - R) / shown.length, bw = Math.min(slot * 0.62, 34);
    const Y = m => H - B - (m / top) * (H - T - B);
    const mmss = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
    const cur = at === null ? null : shown[at];
    return <div ref={box} className="lc-box"><svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Connection times by phase">
        {Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step).map(m => <g key={m}><line x1={L} x2={W - R} y1={Y(m)} y2={Y(m)} stroke={GRID} /><text x={L - 5} y={Y(m) + 0.35 * fs} textAnchor="end" fill={AXIS} fontSize={fs}>{m}</text></g>)}
        <text x={2} y={0.9 * fs} fill={AXIS} fontSize={fs - 1}>min</text>
        {shown.map((x, i) => { const cx = L + slot * (i + 0.5); let y = H - B;
            return <g key={x.t} onMouseEnter={() => setAt(i)} onMouseLeave={() => setAt(null)}>
                <rect x={L + slot * i} y={T - fs} width={slot} height={H - T} fill={at === i ? 'rgba(148,178,215,0.10)' : 'transparent'} />
                {x.parts.map(q => { const h = ((q.s / 60) / top) * (H - T - B); y -= h; return h > 0 ? <rect key={q.label} x={cx - bw / 2} y={y} width={bw} height={Math.max(0.5, h - 1.5)} fill={q.color} /> : null; })}
                <text x={cx} y={Y(x.total / 60) - 4} textAnchor="middle" fill={x.above ? OUTSIDE : INK} fontSize={fs} fontWeight={700}>{mmss(x.total)}</text>
                <text x={cx} y={H - 3} textAnchor="middle" fill={AXIS} fontSize={fs}>{when(x.t)}</text></g>; })}
        {isNum(target) && <line x1={L} x2={W - R} y1={Y(target / 60)} y2={Y(target / 60)} stroke="#e2ecf7" strokeWidth={1.4} strokeDasharray="6 4" pointerEvents="none" />}
    </svg>
        {cur && <div className="lc-tip" role="status" style={at >= shown.length / 2 ? { right: W - (L + slot * at) + 4 } : { left: L + slot * (at + 1) + 4 }}>
            <b>{when(cur.t)}{isNum(cur.depth) ? ` · ${fmt(cur.depth, 0)} m` : ''}</b>{cur.parts.map(q => <span key={q.label}>{q.label}<em>{mmss(q.s)}</em></span>)}
            <span>Total<em className={cur.above ? 'is-out' : ''}>{mmss(cur.total)}</em></span></div>}
    </div>;
}

/** Latest value of each line in a box at its end, moved apart so that none overlap. Used inside a Recharts chart with <Customized>. */
export function EndTags({ tags, fs, yAxisMap, xAxisMap, offset }) {
    const xs = Object.values(xAxisMap || {})[0]?.scale;
    if (!xs || !offset) return null;
    const list = tags.map(t => ({ ...t, y: yAxisMap?.[t.axis]?.scale?.(t.v), x: xs(t.t), text: fmt(t.v, t.digits) })).filter(t => isNum(t.y) && isNum(t.x));
    if (!list.length) return null;
    const h = fs * 1.7, top = offset.top, bottom = offset.top + offset.height;
    const ys = placeTags(list.map(t => t.y), h + 2, top + h / 2 - 4, Math.max(top + h / 2, bottom - h / 2 + 4));
    const w = Math.max(...list.map(t => t.text.length)) * fs * 0.66 + 10;
    const x = Math.min(Math.max(...list.map(t => t.x)) + 7, offset.left + offset.width + 6 - w);
    return <g>{list.map((t, i) => <g key={t.key}><circle cx={t.x} cy={t.y} r={3} fill={t.color} />
        <rect x={x} y={ys[i] - h / 2} width={w} height={h} rx={3} fill="#061325" stroke={t.color} strokeWidth={1.3} />
        <text x={x + w / 2} y={ys[i] + fs * 0.38} textAnchor="middle" fill={INK} fontSize={fs + 1} fontWeight={700}>{t.text}</text></g>)}</g>;
}
