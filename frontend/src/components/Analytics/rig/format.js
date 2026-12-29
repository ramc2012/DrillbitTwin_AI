export const BROWSER_TZ = (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time'; } catch { return 'local time'; }
})();
let displayTz; // undefined = browser time zone
export function setDisplayTz(tz) { displayTz = tz || undefined; }
export const currentTz = () => displayTz || BROWSER_TZ;
const withTz = options => (displayTz ? { ...options, timeZone: displayTz } : options);
export const TZ = BROWSER_TZ;

export const isNum = value => typeof value === 'number' && Number.isFinite(value);

export function fmt(value, digits = 1) {
    if (!isNum(value)) return '--';
    const text = value.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return /[1-9]/.test(text) ? text : text.replace(/^-/, '');  // a tiny negative reads 0.00, not -0.00
}

export function fmtDur(seconds) {
    if (!isNum(seconds)) return '--';
    const s = Math.round(seconds);
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min${s % 60 ? ` ${String(s % 60).padStart(2, '0')} s` : ''}`;
    const h = Math.floor(m / 60);
    return `${h} h ${String(m % 60).padStart(2, '0')} min`;
}

// API timestamps are epoch seconds; charts use epoch ms.
export const fmtTime = (sec, withDate = false) => isNum(sec)
    ? new Date(sec * 1000).toLocaleString([], withTz(withDate
        ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }
        : { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }))
    : '--';
export const fmtDate = sec => isNum(sec) ? new Date(sec * 1000).toLocaleDateString([], withTz({ day: '2-digit', month: 'short', year: 'numeric' })) : '--';
export const fmtMs = ms => new Date(ms).toLocaleString([], withTz({ day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }));

// 24-hour clock; when a period runs over midnight, midnight itself shows the date
export const tickTime = (ms, spanMs) => {
    const time = new Date(ms).toLocaleTimeString('en-GB', withTz({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
    return spanMs > 20 * 3600 * 1000 && time === '00:00' ? new Date(ms).toLocaleDateString('en-GB', withTz({ day: '2-digit', month: 'short' })) : time;
};

export const OP_COLORS = {
    DRILLING_ROTARY: '#3b82f6',
    DRILLING_UNKNOWN: '#5b8def',
    DRILLING_SLIDE: '#7aa7f7',
    CONNECTION: '#e0a53a',
    TRIP_IN: '#a78bfa',
    TRIP_OUT: '#7c5cd6',
    REAMING: '#2bb7c9',
    CIRCULATING: '#2a9d8f',
    STATIONARY: '#64748b',
    UNKNOWN: '#3a4658',
    NO_DATA: 'transparent',
};

export const STATUS_TONE = {
    OK: 'ok', PARTIAL: 'warn', STALE: 'warn', MISSING: 'bad', 'NOT CONFIGURED': 'muted',
    'Within target': 'ok', 'Above target': 'warn', 'No target set': 'muted', Detected: 'info',
    'Indicator - verify': 'warn', 'Possible transfer': 'muted', 'Possible sensor step': 'muted', Excluded: 'muted', 'No data': 'muted',
};

// Signals offered in the synchronised trend panels.
export const TREND_CHOICES = ['rop', 'wob', 'rpm', 'torque', 'spp', 'hookload', 'flow_in', 'flow_out_pct', 'spm', 'block', 'bit_depth', 'depth', 'active_vol', 'trip_tank'];
export const TREND_COLORS = {
    rop: '#4ade80', wob: '#c084fc', rpm: '#60a5fa', torque: '#f87171', spp: '#22d3ee', hookload: '#fbbf24',
    flow_in: '#34d399', flow_out_pct: '#a3e635', spm: '#38bdf8', block: '#f472b6', bit_depth: '#93c5fd', depth: '#e2e8f0',
    active_vol: '#5eead4', trip_tank: '#fca5a5', tank1: '#67e8f9', tank2: '#a5b4fc', tank3: '#fde68a', spm1: '#7dd3fc', spm2: '#c4b5fd', total_vol: '#94a3b8',
};

export function signalMeta(data, key) {
    if (key === 'active_vol') return { label: 'Active pit volume', unit: 'm3' };
    return data?.signals?.[key] || { label: key, unit: '' };
}

// unit scaling that keeps a missing value missing (null * f would print as 0)
export const mul = (v, f) => (isNum(v) && isNum(f) ? v * f : null);
