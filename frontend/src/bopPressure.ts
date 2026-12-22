import { fieldQuality } from './telemetry';

/** A BOP pressure is shown only when it is live, in psi and time-stamped. Anything else is "no reading". */
export function verifiedPressure(data, keys) {
    return keys.reduce((found, key) => {
        if (found) return found;
        const q = data?._quality?.[key];
        const value = data?.[key];
        const timestamp = Date.parse(q?.timestamp);
        if (q?.api_unit?.toLowerCase() === 'psi' && Number.isFinite(timestamp)
            && fieldQuality(data, key) === 'LIVE' && typeof value === 'number' && Number.isFinite(value) && value >= 0) {
            return { value, timestamp };
        }
        return null;
    }, null);
}
