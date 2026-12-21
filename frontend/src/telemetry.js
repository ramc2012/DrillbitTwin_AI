// Engineering conversions belong to backend/services/telemetry_contract.py.
import { serverNow } from './clock.js';
export const numeric = value => value == null || value === '' || typeof value === 'boolean'
    ? null : Number.isFinite(Number(value)) ? Number(value) : null;
export const formatReading = (value, digits = 1) => numeric(value) == null ? '--' : numeric(value).toFixed(digits);

// Rig activity codes as sent by this rig's PLC (DAQ-10 register 1278, confirmed by the rig on 2026-12-02).
export const CONFIRMED_ACTIVITY_CODES = Object.freeze({
    0: { code: 'TRIP_IN', label: 'Trip In' },
    1: { code: 'DRILLING', label: 'Drilling' },
    2: { code: 'TRIP_OUT', label: 'Trip Out' },
});
export const CONFIRMED_SLIPS_CODES = Object.freeze({
    0: { code: 'SLIP_IN', label: 'Slip In' },
    1: { code: 'SLIP_OUT', label: 'Slip Out' },
});
export function activityState(raw) {
    const code = numeric(raw);
    const known = code == null ? null : CONFIRMED_ACTIVITY_CODES[code];
    return known ? { ...known, rawCode: code, productive: null }
        : { code: 'UNKNOWN', rawCode: code, label: code == null ? 'Unknown' : `Unverified code ${code}`, productive: null };
}

export function slipsState(raw) {
    const rawCode = numeric(raw);
    const known = rawCode == null ? null : CONFIRMED_SLIPS_CODES[rawCode];
    return known ? { ...known, rawCode }
        : { code: 'UNKNOWN', rawCode, label: rawCode == null ? 'Unknown' : `Unknown (${rawCode})` };
}

export function fieldQuality(source, key, now = serverNow()) {
    if (source?._stale) return 'STALE';
    const status = source?._quality?.[key];
    if (status) {
        const timestamp = Date.parse(status.timestamp);
        if (status.quality === 'LIVE' && (!Number.isFinite(timestamp) || now - timestamp > 10000)) return 'STALE';
        return status.quality;
    }
    if (source?._stale) return 'STALE';
    if (source?.[key] == null) return 'MISSING';
    return numeric(source[key]) == null ? 'INVALID' : 'LIVE';
}

export function availableTelemetry(source, now = serverNow()) {
    if (!source) return null;
    const next = { ...source, _quality: { ...(source._quality || {}) } };
    for (const [key, value] of Object.entries(source)) {
        if (key.startsWith('_') || key.endsWith('_UNIT') || key === 'time' || (value != null && typeof value === 'object')) continue;
        const quality = fieldQuality(source, key, now);
        if (quality !== 'LIVE') {
            const last = numeric(source._quality?.[key]?.last_value);
            const unit = source._quality?.[key]?.last_value_unit;
            if (quality === 'STALE' && last != null) {
                // Last recorded sample, still marked stale by the caller. Not a live reading.
                next[key] = unit === 'ft/hr' ? Math.round(last * 0.3048 * 100) / 100 : last;
            } else {
                next[key] = null;
            }
        }
        if (next._quality[key]) next._quality[key] = { ...next._quality[key], quality };
    }
    return next;
}

export function resetAwareDelta(values) {
    const numbers = values.map(numeric);
    if (numbers.length < 2 || numbers.some(value => value == null || value < 0)) return null;
    return numbers.slice(1).reduce((sum, value, index) => sum + (value >= numbers[index] ? value - numbers[index] : value), 0);
}

export function withHistoryGaps(rows, minimumGapMs = 10000) {
    const output = [];
    const ordered = [...rows].filter(row => Number.isFinite(row.timestamp)).sort((a, b) => a.timestamp - b.timestamp);
    for (const row of ordered) {
        const previous = output[output.length - 1];
        const threshold = Math.max(minimumGapMs, (row._sample_interval_ms || 0) * 1.5);
        if (previous && row.timestamp - previous.timestamp > threshold) {
            output.push({ ...Object.fromEntries(Object.keys(row).map(key => [key, null])), timestamp: previous.timestamp + 1, _gap: true });
        }
        output.push(row);
    }
    return output;
}
