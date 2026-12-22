// Pure data helpers for the camera dashboard trend (no React). Tested by tests/cameraTrend.test.mjs.
// Rules: nothing is interpolated across gaps, values and depths are only paired from the SAME sample (same timestamp),
// acquisition order is preserved, and any aggregation is explicit and named.

export const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// ---------------------------------------------------------------- fields that can be shown (canonical names from the backend field registry)
// key = registry field, get = reader for live/history rows (aliases as in the rest of the app), verify = analytics unit-verification key
export const FIELDS = [
    { key: 'HookLoad', short: 'Hook Load', label: 'Hook Load', get: r => num(r.HookLoad) ?? num(r.WOH), dp: 1 },
    { key: 'WOB', short: 'WOB', label: 'WOB', get: r => num(r.WOB) ?? num(r.WeightOnBit), dp: 1, verify: 'wob' },
    { key: 'RPM', short: 'RPM', label: 'Rotary RPM', get: r => num(r.RPM), dp: 0, verify: 'rpm' },
    { key: 'Torque', short: 'Torque', label: 'Torque', get: r => num(r.Torque), dp: 1, torque: true },
    { key: 'StandpipePressure', short: 'SPP', label: 'Standpipe Pressure', get: r => num(r.StandpipePressure), dp: 0 },
    { key: 'FlowRate', short: 'Flow In', label: 'Flow In', get: r => num(r.FlowRate), dp: 0 },
    { key: 'FlowOutPercent', short: 'Flow Out', label: 'Return Flow (paddle)', get: r => num(r.FlowOutPercent), dp: 0 },
    { key: 'ROP', short: 'ROP', label: 'ROP', get: r => num(r.ROP), dp: 1 },
    { key: 'BlockPosition', short: 'Hook Pos', label: 'Hook Position', get: r => num(r.BlockPosition) ?? num(r.BLOCK_HEIGHT) ?? num(r.BLOCK_POS), dp: 2 },
    { key: 'Depth', short: 'Hole Depth', label: 'Hole Depth', get: r => num(r.Depth), dp: 2 },
    { key: 'BitDepth', short: 'Bit Depth', label: 'Bit Depth', get: r => num(r.BitDepth), dp: 2 },
    { key: 'PUMP1', short: 'Pump 1', label: 'Pump 1 SPM', get: r => num(r.PUMP1) ?? num(r.SPM1), dp: 0 },
    { key: 'PUMP2', short: 'Pump 2', label: 'Pump 2 SPM', get: r => num(r.PUMP2) ?? num(r.SPM2), dp: 0 },
    { key: 'TotalSPM', short: 'Total SPM', label: 'Total SPM', get: r => num(r.TotalSPM), dp: 0 },
    { key: 'PitVolume1', short: 'Tank 1', label: 'Tank 1', get: r => num(r.PitVolume1), dp: 2 },
    { key: 'PitVolume2', short: 'Tank 2', label: 'Tank 2', get: r => num(r.PitVolume2), dp: 2 },
    { key: 'PitVolume3', short: 'Tank 3', label: 'Tank 3', get: r => num(r.PitVolume3), dp: 2 },
    { key: 'TripTank1', short: 'Trip Tank', label: 'Trip Tank', get: r => num(r.TripTank1), dp: 2 },
    { key: 'TotalVolume', short: 'DAQ Vol', label: 'DAQ Total Volume', get: r => num(r.TotalVolume), dp: 2, verify: 'total_vol' },
    { key: 'GainLoss', short: 'Gain/Loss', label: 'DAQ Gain/Loss', get: r => num(r.GainLoss), dp: 2, verify: 'gain_loss' },
];
export const FIELD = Object.fromEntries(FIELDS.map(f => [f.key, f]));
export const HISTORY_METRICS = [...new Set(FIELDS.flatMap(f => [f.key]).concat(['WOH', 'WeightOnBit', 'SPM1', 'SPM2', 'SLIPS_STAT']))];
export function selectedHistoryMetrics(pens) {
    const aliases = { HookLoad: ['WOH'], WOB: ['WeightOnBit'], PUMP1: ['SPM1'], PUMP2: ['SPM2'], BlockPosition: ['BLOCK_HEIGHT', 'BLOCK_POS'] };
    const keys = ['Depth', 'BitDepth', ...(pens || []).map(p => p.key).filter(key => FIELD[key])];
    return [...new Set(keys.flatMap(key => [key, ...(aliases[key] || [])]))];
}
const UNIT_LABEL = { ton: 't', m3: 'm³' };

/** Unit shown for a field, or why it is withheld. registry = /rig/field-registry fields, cfg = analytics effective config. */
export function unitInfo(key, registry, cfg) {
    const f = FIELD[key];
    const spec = registry?.[key];
    if (!f || !spec) return { ok: false, unit: '', why: 'not in the field registry' };
    if (f.torque) {
        const u = cfg?.torque_unit;
        return u ? { ok: true, unit: u === 'kNm' ? 'kN·m' : u === 'Nm' ? 'N·m' : 'ft·lbf' } : { ok: false, unit: '', why: 'torque unit not set' };
    }
    const unit = spec.display_unit || spec.api_unit;
    if (!unit || unit === 'unverified') return { ok: false, unit: '', why: 'unit not verified' };
    const verified = spec.confirmation === 'CONFIGURED' || (f.verify && cfg?.unit_verification?.[f.verify]?.by);
    if (!verified) return { ok: false, unit: '', why: 'unit not engineering-confirmed' };
    return { ok: true, unit: UNIT_LABEL[unit] || unit };
}

// ---------------------------------------------------------------- rows
/** History/live rows -> [{t, r}] sorted by time, duplicates removed, invalid timestamps dropped. */
export function normRows(raw) {
    const out = [];
    for (const r of raw || []) {
        const t = Date.parse(r?.time || r?._time || r?._source_time || '');
        if (Number.isFinite(t)) out.push({ t, r });
    }
    out.sort((a, b) => a.t - b.t);
    return out.filter((p, i) => i === 0 || p.t !== out[i - 1].t);
}

/** Gap threshold: 3 x median sample spacing, at least 30 s. */
export function gapMs(rows) {
    const d = [];
    for (let i = 1; i < rows.length; i++) d.push(rows[i].t - rows[i - 1].t);
    if (!d.length) return 30000;
    d.sort((a, b) => a - b);
    return Math.max(30000, 3 * d[Math.floor(d.length / 2)]);
}

/** Time-mode segments for one field: [[t, v], ...] split at gaps, missing values and stale/invalid samples. */
export function timeSegments(rows, key, gap = gapMs(rows)) {
    const get = FIELD[key].get;
    const segs = [];
    let cur = [];
    let prevT = null;
    for (const { t, r } of rows) {
        const bad = r._stale || r._quality?.[key]?.quality === 'INVALID';
        const v = bad ? null : get(r);
        if (v == null || (prevT != null && t - prevT > gap)) { if (cur.length) segs.push(cur); cur = []; }
        if (v != null) cur.push([t, v]);
        prevT = t;
    }
    if (cur.length) segs.push(cur);
    return segs;
}

// ---------------------------------------------------------------- depth passes
/**
 * Split time-ordered samples into passes by depth direction. A pass ends at: a time gap, a missing/invalid depth,
 * a depth jump bigger than `resetM` (reset / re-zero), or a direction reversal larger than `hystM`.
 * Returns [{id, idx:[row indexes], t0, t1, d0, d1, dir:'down'|'up'|'static'}]. Stationary stretches (connections,
 * circulating) become their own 'static' passes so they are never merged into a moving pass.
 */
export function depthPasses(rows, depthKey, { gap = gapMs(rows), hystM = 0.5, resetM = 50, staticM = 0.2, staticMinS = 60 }: { gap?: any; hystM?: number; resetM?: number; staticM?: number; staticMinS?: number } = {}) {
    const get = FIELD[depthKey].get;
    const pts = rows.map(({ t, r }, i) => ({ i, t, d: r._stale ? null : get(r) })).map(p => ({ ...p, d: p.d != null && p.d >= 0 ? p.d : null }));
    // 1) contiguous runs (no gap, no invalid depth, no reset)
    const runs = [];
    let run = [];
    for (let k = 0; k < pts.length; k++) {
        const p = pts[k], q = run[run.length - 1];
        if (p.d == null) { if (run.length) runs.push(run); run = []; continue; }
        if (q && (p.t - q.t > gap || Math.abs(p.d - q.d) > resetM)) { runs.push(run); run = []; }
        run.push(p);
    }
    if (run.length) runs.push(run);
    // 2) inside each run: direction with hysteresis, then split stationary stretches out
    const passes = [];
    for (const rr of runs) {
        let start = 0, dir = 0, ext = rr[0].d, extK = 0;
        const cut = (a, b, dRaw) => { if (b >= a) passes.push(...splitStatic(rr.slice(a, b + 1), dRaw, staticM, staticMinS)); };
        for (let k = 1; k < rr.length; k++) {
            const d = rr[k].d;
            if (dir === 0) {
                if (d - rr[start].d > hystM) dir = 1; else if (rr[start].d - d > hystM) dir = -1;
                ext = d; extK = k;
            } else if ((dir === 1 && d >= ext) || (dir === -1 && d <= ext)) { ext = d; extK = k; }
            else if (Math.abs(d - ext) > hystM) {
                cut(start, extK, dir);
                start = extK; dir = -dir; ext = d; extK = k;
            }
        }
        cut(start, rr.length - 1, dir);
    }
    return passes.map((p, id) => ({ ...p, id: id + 1 }));
}

function splitStatic(seg, dir, staticM, staticMinS) {
    // a stationary stretch = consecutive samples within staticM of each other lasting >= staticMinS
    const out = [];
    let a = 0;
    const push = (x, y, kind) => {
        if (y < x) return;
        const s = seg.slice(x, y + 1);
        out.push({ idx: s.map(p => p.i), t0: s[0].t, t1: s[s.length - 1].t, d0: s[0].d, d1: s[s.length - 1].d,
            dir: kind || (s[s.length - 1].d - s[0].d > staticM ? 'down' : s[0].d - s[s.length - 1].d > staticM ? 'up' : 'static') });
    };
    let k = 0;
    while (k < seg.length) {
        let m = k;
        while (m + 1 < seg.length && Math.abs(seg[m + 1].d - seg[k].d) <= staticM) m++;
        if (m > k && seg[m].t - seg[k].t >= staticMinS * 1000) {
            if (k > a) push(a, k, null);
            push(k, m, 'static');
            a = m;
            k = m + 1;
        } else k++;
    }
    if (a < seg.length - 1 || !out.length) push(a, seg.length - 1, null);
    return out.filter(p => p.idx.length >= 2 || out.length === 1);
}

/** Depth-mode segments for one field in one pass: [[depth, value, t], ...] in acquisition order, split at missing values. */
export function depthSegments(rows, pass, depthKey, key) {
    const gd = FIELD[depthKey].get, gv = FIELD[key].get;
    const segs = [];
    let cur = [];
    for (const i of pass.idx) {
        const { t, r } = rows[i];
        const d = gd(r), v = r._stale ? null : gv(r);
        if (d == null || v == null) { if (cur.length) segs.push(cur); cur = []; continue; }
        cur.push([d, v, t]);
    }
    if (cur.length) segs.push(cur);
    return segs;
}

/** Explicit depth binning inside ONE pass: one point per bin (depth = bin centre), method 'median' | 'mean'. */
export function binSegments(segs, binM, method) {
    if (!binM) return segs;
    const bins = new Map();
    for (const s of segs) for (const [d, v, t] of s) {
        const b = Math.floor(d / binM);
        if (!bins.has(b)) bins.set(b, { vs: [], t });
        bins.get(b).vs.push(v);
    }
    const keys = [...bins.keys()].sort((a, b) => a - b);
    const agg = vs => {
        if (method === 'mean') return vs.reduce((a, b) => a + b, 0) / vs.length;
        const s = [...vs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
        return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    };
    const out = [];
    let cur = [];
    keys.forEach((b, i) => {
        if (i && b !== keys[i - 1] + 1) { out.push(cur); cur = []; } // empty bin = gap, not bridged
        cur.push([(b + 0.5) * binM, agg(bins.get(b).vs), bins.get(b).t, bins.get(b).vs.length]);
    });
    if (cur.length) out.push(cur);
    return out;
}

// ---------------------------------------------------------------- scales
export function extentOf(segsList) {
    let lo = Infinity, hi = -Infinity;
    for (const segs of segsList) for (const s of segs) for (const p of s) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
    if (!Number.isFinite(lo)) return null;
    if (hi - lo < 1e-9) { const pad = Math.abs(lo) * 0.05 || 1; return [lo - pad, hi + pad]; }
    return [lo, hi];
}

export function niceTicks(lo, hi, n = 5) {
    if (!(hi > lo)) return [lo];
    const raw = (hi - lo) / Math.max(1, n - 1);
    const p = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) || 10 * p;
    const out = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
}

/** Auto scale = nice-rounded extent of what is drawn; manual = user min/max (must be min < max). */
export function penScale(pen, segs) {
    if (pen.mode === 'manual' && num(+pen.min) != null && num(+pen.max) != null && +pen.max > +pen.min) return [+pen.min, +pen.max];
    const e = extentOf([segs]);
    if (!e) return null;
    const t = niceTicks(e[0], e[1], 5);
    const step = t.length > 1 ? t[1] - t[0] : 1;
    return [Math.floor(e[0] / step) * step, Math.ceil(e[1] / step) * step];
}

/** Keep at most `max` points per segment for drawing (min/max per bucket, order preserved). */
export function decimate(seg, max = 1200) {
    if (seg.length <= max) return seg;
    const per = Math.ceil(seg.length / (max / 2));
    const out = [];
    for (let i = 0; i < seg.length; i += per) {
        const chunk = seg.slice(i, i + per);
        let lo = chunk[0], hi = chunk[0];
        for (const p of chunk) { if (p[1] < lo[1]) lo = p; if (p[1] > hi[1]) hi = p; }
        if (lo === hi) out.push(lo); else if (lo[0] <= hi[0]) out.push(lo, hi); else out.push(hi, lo);
    }
    return out;
}

/** Block speed from block position like the analytics (central difference, m/s, + = up); null over gaps. */
export function blockSpeed(prev, cur, maxGapS = 60) {
    if (!prev || !cur) return null;
    const a = FIELD.BlockPosition.get(prev.r), b = FIELD.BlockPosition.get(cur.r);
    const dt = (cur.t - prev.t) / 1000;
    if (a == null || b == null || !(dt > 0) || dt > maxGapS) return null;
    return (b - a) / dt;
}
