import { numeric } from './telemetry';

const CLOSED = new Set(['1', 'ON', 'CLOSE', 'CLOSED', 'ENGAGED', 'ACTIVE']);
const OPEN = new Set(['0', 'OPEN', 'OPENED', 'RELEASED', 'OFF']);
const STANDBY = new Set(['2', 'STANDBY']);

export function readLiveNumber(source, keys) {
    for (const key of keys) {
        const value = numeric(source?.[key]);
        if (value != null) return value;
    }
    return null;
}

export function readBarrierStatus(source, keys) {
    for (const key of keys) {
        const raw = source?.[key];
        if (raw === undefined || raw === null || raw === '') continue;
        const text = String(raw).trim().toUpperCase();
        if (CLOSED.has(text)) return 'CLOSED';
        if (OPEN.has(text)) return 'OPEN';
        if (STANDBY.has(text)) return 'STANDBY';
        return text;
    }
    return 'UNKNOWN';
}

export function formatPressure(value, digits = 1) {
    return value == null ? '--' : Number(value).toFixed(digits);
}
