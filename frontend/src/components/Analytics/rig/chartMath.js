// Rules shared by every Rig Analytics chart: activity colours, clock ticks, label placement, false depth readings and
// progress against the plan. Plain functions, no React, so they are tested in tests/chartMath.test.mjs.
const isNum = v => typeof v === 'number' && Number.isFinite(v);

// One colour per activity on every page. Amber and red are kept for time that was lost (ILT, NPT).
export const ACTIVITY = {
    drilling: ['Drilling', '#3987e5'], connection: ['Connections', '#d55181'], circulation: ['Circulation', '#14a3ad'], trip: ['Trips', '#9085e9'],
    reaming: ['Reaming', '#86b6ef'], ilt: ['ILT', '#c98500'], npt: ['NPT', '#e5484d'], other: ['Other (stationary)', '#94a3b8'],
    unknown: ['Unclassified', '#64748b'], no_data: ['No data', '#334155'],
};
export const activityColor = key => (ACTIVITY[key] || ACTIVITY.unknown)[1];
export const LINE = '#3987e5';
export const OUTSIDE = '#fbbf24';

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 720].map(m => m * MIN).concat([1, 2, 5, 7, 14, 30].map(d => d * DAY));

function clockParts(ms, tz) {
    const opts = { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' };
    let f;
    try { f = new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: tz || undefined }); } catch { f = new Intl.DateTimeFormat('en-GB', opts); }
    return f.format(new Date(ms)).split(':').map(Number);
}

/** Marks on whole clock times of the rig (06:00, 07:00 …) inside a period in ms, at most `max` of them. */
export function timeTicks(from, to, tz, max = 7) {
    if (!isNum(from) || !isNum(to) || to <= from) return [];
    const step = STEPS.find(s => (to - from) / s <= max) || Math.ceil((to - from) / max / DAY) * DAY;
    const [h, m, s] = clockParts(from, tz);
    const sinceMidnight = (h * 60 + m) * MIN + s * 1000 + (from % 1000);
    const lap = Math.min(step, DAY);
    const out = [];
    for (let t = from + (lap - (sinceMidnight % lap)) % lap; t <= to; t += step) out.push(Math.round(t));
    return out;
}

/**
 * Takes out false depth readings: a jump of more than `jump` metres that comes back within `maxMs`. A bit cannot travel that fast.
 * A step that stays is kept, because the depth may have been corrected. Returns the rows and how many readings were taken out.
 */
export function dropSpikes(rows, key, jump = 20, maxMs = 90000) {
    const bad = new Set();
    let good = -1;
    for (let i = 0; i < rows.length; i += 1) {
        const v = rows[i][key];
        if (!isNum(v)) continue;
        if (good >= 0 && Math.abs(v - rows[good][key]) > jump && rows[i].t - rows[good].t <= maxMs) {
            let j = i + 1;
            while (j < rows.length && rows[j].t - rows[good].t <= maxMs && !(isNum(rows[j][key]) && Math.abs(rows[j][key] - rows[good][key]) <= jump)) j += 1;
            if (j < rows.length && rows[j].t - rows[good].t <= maxMs) { for (let k = i; k < j; k += 1) if (isNum(rows[k][key])) bad.add(k); i = j; }
        }
        good = i;
    }
    return { rows: bad.size ? rows.map((r, i) => (bad.has(i) ? { ...r, [key]: null } : r)) : rows, removed: bad.size };
}

/** Moves labels apart vertically so that none overlap and all stay between `top` and `bottom`. Order by value is kept. */
export function placeTags(ys, gap, top, bottom) {
    const order = ys.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0]);
    const out = [];
    let prev = -Infinity;
    order.forEach(([y, i]) => { prev = Math.max(y, prev + gap, top); out[i] = prev; });
    let next = Infinity;
    [...order].reverse().forEach(([, i]) => { next = Math.min(out[i], next - gap, bottom); out[i] = next; });
    return out;
}

export const outside = (v, lo, hi) => isNum(v) && ((isNum(lo) && v < lo) || (isNum(hi) && v > hi));

/** Share of the readings inside an approved range, in %; null when there is no range or no reading. */
export function shareInRange(values, lo, hi) {
    const v = values.filter(isNum);
    if (!v.length || (!isNum(lo) && !isNum(hi))) return null;
    return (100 * v.filter(x => !outside(x, lo, hi)).length) / v.length;
}

/**
 * Axis range of one strip. Never narrower than a tenth of the value, so that sensor noise is not drawn as a large swing.
 * The approved limits are included when they are near enough to leave the readings visible.
 */
export function stripRange(values, lo, hi, smallest = null) {
    const v = values.filter(isNum);
    if (!v.length) return null;
    let a = Math.min(...v), b = Math.max(...v);
    const reach = Math.max(b - a, Math.abs(b) * 0.6);
    if (isNum(lo) && lo > a - reach) { a = Math.min(a, lo); b = Math.max(b, lo); }
    if (isNum(hi) && hi < b + reach) { a = Math.min(a, hi); b = Math.max(b, hi); }
    const least = isNum(smallest) ? smallest : Math.max(Math.abs(b) * 0.1, 1e-6);
    if (b - a < least) { const mid = (a + b) / 2; a = mid - least / 2; b = mid + least / 2; }
    const pad = (b - a) * 0.08;
    return [a >= 0 ? Math.max(0, a - pad) : a - pad, b + pad];
}

/** Straight line between points sorted by x; null outside them. */
export function between(points, x, xk, yk) {
    for (let i = 1; i < points.length; i += 1) {
        const p = points[i - 1], q = points[i];
        if (x >= p[xk] && x <= q[xk]) return q[xk] === p[xk] ? q[yk] : p[yk] + ((q[yk] - p[yk]) * (x - p[xk])) / (q[xk] - p[xk]);
    }
    return null;
}

/**
 * Depth against days since the programme's day zero, with the plan. `actual` holds the deepest hole depth of each day, so a finished day
 * is plotted at its end and today at the present time. Planned depth is the straight line between programme milestones.
 */
export function wellProgress(dd, nowS) {
    const days = (dd?.actual || []).filter(a => isNum(a.day_start) && isNum(a.max_depth)).sort((a, b) => a.day_start - b.day_start);
    const ms = dd?.milestones;
    const zero = ms?.day_zero_date ? Date.parse(`${ms.day_zero_date}T00:00:00Z`) / 1000 : null;
    const plan = zero === null ? [] : (ms.items || []).filter(i => isNum(i.day) && isNum(i.md)).map(i => ({ day: i.day, md: i.md, label: i.label })).sort((a, b) => a.day - b.day);
    // day_start is the rig's midnight and day zero is a date: rounding removes the time-zone offset
    const dayNo = t => (zero === null ? Math.round((t - days[0].day_start) / 86400) : Math.round((t - zero) / 86400));
    const actual = days.map(a => ({ day: dayNo(a.day_start) + Math.min(1, Math.max(0, (nowS - a.day_start) / 86400)), md: a.max_depth }));
    const last = actual[actual.length - 1] || null;
    const planned = last && plan.length > 1 ? between(plan, last.day, 'day', 'md') : null;
    const planDay = last && plan.length > 1 ? between(plan, last.md, 'md', 'day') : null;
    return { actual, plan, last, planned, metres: isNum(planned) ? last.md - planned : null, days: isNum(planDay) ? planDay - last.day : null };
}

/** With no reading in the window, counts and metres are unknown, not zero. Crew-recorded NPT is kept: it does not come from sensors. */
export function unknownWithoutData(perf) {
    if (!perf?.kpi || perf.kpi.covered_s === undefined || perf.kpi.covered_s > 0) return perf;
    return { ...perf, nothingReceived: true, kpi: { ...perf.kpi, meters: null, ilt_s: null },
        connections: perf.connections && { ...perf.connections, count: '--', ilt_s: null },
        trips: perf.trips && { ...perf.trips, count: '--' } };
}
