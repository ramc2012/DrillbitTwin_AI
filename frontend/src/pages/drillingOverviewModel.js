// Drilling Overview - pure rules (no React). Tested by tests/drillingOverviewModel.test.mjs.
// Every value comes from the shared live telemetry (one connection per tab). Nothing here is sent to the PLC.
// A value is used only when the backend marks it LIVE (availableTelemetry nulls STALE / MISSING / INVALID values),
// so stale or missing data can never drive an animation or be shown as a valid zero.

export const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Quality of one live field: LIVE, STALE, INVALID, MISSING or NO_DATA (no live payload at all). */
export function fieldQuality(data, key) {
    if (!data || !Object.keys(data).length) return 'NO_DATA';
    const q = data._quality?.[key]?.quality;
    if (q && q !== 'LIVE') return q;
    if (data[key] == null) return data._stale ? 'STALE' : 'MISSING';
    return num(data[key]) == null ? 'INVALID' : 'LIVE';
}

/** Value for display: the number only when LIVE, otherwise null ("—"). */
export function liveValue(data, key) {
    return fieldQuality(data, key) === 'LIVE' ? num(data[key]) : null;
}

/**
 * Travelling-block position on the drawing. Uses the same BlockPosition value that HEIGHT shows.
 * Travel range: 0 m (block-height zero as reported by the DAQ) to the PLC crown-saver limit (Crownomatic),
 * as on DrillBit Twin. Without a valid crown limit the block is not moved (calibration missing).
 * Returns { y, calibrated, clamped } with y between yBottom and yTop, or { y: null } when not possible.
 */
export const CROWN_LIMIT_DEFAULT_M = 34;   // rig E-1400-7 crown limit, given by the rig 2026-12-08 (same default as the DrillBit Twin page)
export function blockY(height, crownLimit, yTop, yBottom) {
    const h = num(height); const live = num(crownLimit); const c = live != null && live > 0 ? live : CROWN_LIMIT_DEFAULT_M;
    if (h == null) return { y: null, calibrated: c != null && c > 0, reason: 'no live block height' };
    if (c == null || c <= 0) return { y: null, calibrated: false, reason: 'crown limit (Crownomatic) not available' };
    const f = h / c;
    const clamped = f < 0 || f > 1;
    const fc = Math.max(0, Math.min(1, f));
    return { y: yBottom - fc * (yBottom - yTop), calibrated: true, clamped };
}

/**
 * Bit relative to hole bottom in the (not-to-scale) well schematic.
 * state: 'unknown' | 'on-bottom' | 'off-bottom' | 'inconsistent' (bit deeper than hole).
 * frac: share of the hole above the bit = (hole depth - bit depth) / hole depth, 0 = on bottom, 1 = bit at surface.
 * The drawing places the bit over the whole well, from the bottom of the rig structure (bit depth 0) down to hole
 * bottom (bit depth = hole depth), so it follows Bit Depth in both directions.
 */
export function bitPlacement(bitDepth, holeDepth, { tolerance = 0.3 } = {}) {
    const b = num(bitDepth); const h = num(holeDepth);
    if (b == null || h == null) return { state: 'unknown', frac: null };
    const off = h - b;
    if (off < -tolerance) return { state: 'inconsistent', frac: 0, off };
    if (off <= tolerance) return { state: 'on-bottom', frac: 0, off };
    const frac = h > 0 ? Math.max(0, Math.min(1, off / h)) : 1;
    return { state: 'off-bottom', frac, off };
}

/** Drawing y (top of the bit picture): hole bottom at 790, bottom of the rig structure (bit depth 0) at 668. */
export const BIT_Y_BOTTOM = 790, BIT_Y_TOP = 668;
export function bitTopY(bp) {
    return bp && bp.state === 'off-bottom' ? BIT_Y_BOTTOM - bp.frac * (BIT_Y_BOTTOM - BIT_Y_TOP) : BIT_Y_BOTTOM;
}

/**
 * WOB as the DAQ-10 screen shows it: the number only while the bit is on bottom and out of slips. Off bottom or in
 * slips the DAQ-10 screen shows no weight, so the page shows that state instead of the raw register value.
 * (Rig confirmed 2026-12-08: on bottom, drilling, the DAQ-10 screen and this page show the same WOB.)
 */
export function wobDisplay(wob, bp, slipsCode) {
    if (!wob || wob.v == null) return wob;
    if (slipsCode === 'SLIP_IN') return { ...wob, v: null, text: 'In slips', note: `In slips - WOB not shown (DAQ-10 reads ${fmt(wob.v, 1)} ${wob.unit || ''})` };
    if (bp && bp.state === 'off-bottom') return { ...wob, v: null, text: 'Off bottom', note: `Bit ${fmt(bp.off, 1)} m off bottom - WOB not shown (DAQ-10 reads ${fmt(wob.v, 1)} ${wob.unit || ''})` };
    return wob;
}

/** Seconds per pump stroke for the animation (real 60/SPM, never faster than 0.35 s). null = stopped. */
export function pumpStrokeSeconds(spm) {
    const s = num(spm);
    if (s == null || s <= 0) return null;
    return Math.max(0.35, 60 / s);
}

/**
 * Rotation indicator cycle. Representative only (capped for readability), not a calibrated speed display.
 * RPM is unsigned and no direction feedback exists, so the indicator is direction-neutral.
 */
export function rotationCycleSeconds(rpm) {
    const r = num(rpm);
    if (r == null || r <= 0) return null;
    return Math.min(4, Math.max(0.6, 60 / r));
}

/** Gas reading state with the existing DrillBit Twin alarm limits (per browser: alarm_config_<key>). */
export function gasState(value, cfg) {
    const v = num(value);
    if (v == null) return { state: 'UNKNOWN', label: 'No data' };
    if (cfg && num(cfg.highHigh) != null && v >= cfg.highHigh) return { state: 'HH', label: 'ALARM HH' };
    if (cfg && num(cfg.high) != null && v >= cfg.high) return { state: 'H', label: 'ALARM H' };
    return { state: 'OK', label: cfg ? 'Normal' : 'No limits set' };
}

/**
 * Ram position from position FEEDBACK only. Text feedback OPEN/CLOSED (and OPENING/CLOSING) is shown;
 * numeric codes have no confirmed meaning on this rig and are reported as unverified; missing -> UNKNOWN.
 * openFb / closedFb (separate limit switches) are combined when both exist; both true -> CONFLICT.
 */
export function ramState({ status, openFb, closedFb } = {}) {
    const o = openFb == null ? null : !!openFb; const c = closedFb == null ? null : !!closedFb;
    if (o != null && c != null) {
        if (o && c) return 'CONFLICT';
        if (o) return 'OPEN';
        if (c) return 'CLOSED';
        return 'IN TRANSITION';
    }
    if (status == null || status === '') return 'UNKNOWN';
    const t = String(status).trim().toUpperCase();
    if (['OPEN', 'OPENED'].includes(t)) return 'OPEN';
    if (['CLOSED', 'CLOSE'].includes(t)) return 'CLOSED';
    if (['OPENING', 'CLOSING'].includes(t)) return 'IN TRANSITION';
    return 'UNVERIFIED';
}

/** Current operation from the Rig Analytics classifier result ({current}) - never re-classified here. */
export function operationState(current, { maxAgeS = 120 } = {}) {
    if (!current || !current.label) return { label: 'Unknown', why: 'classifier has no recent data' };
    if (num(current.age_s) != null && current.age_s > maxAgeS) return { label: 'Unknown', why: `last classified sample ${Math.round(current.age_s)} s old` };
    return { label: current.label, confidence: num(current.confidence_pct), op: current.op };
}

/** Format a reading: "—" when missing. */
export function fmt(v, dp = 1) {
    const n = num(v);
    return n == null ? '--' : n.toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

/**
 * Tank level from the live volume and the capacity entered by the user (same unit as the volume).
 * No capacity, no live volume or a negative volume -> null (shown as "—"). Over capacity is reported, not hidden.
 */
export function tankLevel(volume, capacity) {
    const v = num(volume), c = num(capacity);
    if (v == null || c == null || c <= 0 || v < 0) return null;
    const pct = (v / c) * 100;
    return { pct, fill: Math.min(1, pct / 100), over: pct > 100 };
}

/**
 * Hoisting direction from recent live block heights [{ t (s), h (m) }], oldest first.
 * 'up' | 'down' | 'hold', or null while there is not enough live data to say.
 */
export const HOIST_WINDOW_S = 4;
export function hoistState(samples, { minSpeed = 0.02 } = {}) {
    if (!samples || samples.length < 2) return null;
    const last = samples[samples.length - 1];
    const recent = samples.filter(p => last.t - p.t <= HOIST_WINDOW_S);
    const first = recent[0]; const dt = last.t - first.t;
    if (dt < 0.8) return null;
    const speed = (last.h - first.h) / dt;
    return Math.abs(speed) < minSpeed ? 'hold' : speed > 0 ? 'up' : 'down';
}

/** What the drawing may show as moving. Every flag needs a live reading; missing data never starts a motion. */
export function sceneMotion({ rpm, spm1, spm2, flowIn, flowOut, bitState }) {
    const on = v => num(v) != null && v > 0;
    const circulating = on(flowIn);
    return {
        rotating: on(rpm), pump1: on(spm1), pump2: on(spm2), flowIn: circulating, flowOut: on(flowOut),
        // cuttings need the bit on bottom, turning, and mud going round
        cuttings: bitState === 'on-bottom' && on(rpm) && circulating,
    };
}

/** Slider-crank of the pump drawing: crank pin and crosshead position for a crank angle (radians). */
export function crankPose(angle, { cx, cy, r, rod }) {
    const px = cx + r * Math.cos(angle), py = cy + r * Math.sin(angle);
    return { px, py, crosshead: px - Math.sqrt(rod * rod - (py - cy) ** 2) };
}
