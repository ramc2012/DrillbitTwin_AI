import { useEffect, useState } from 'react';
import api from '../../api';
import { mergeTrend, normalizeHistory, readAnalyticsValues, sampleToTrend } from './analyticsData';

export { readAnalyticsValues } from './analyticsData';

import { adaptTelemetry } from './analyticsTelemetry';
import useActiveWellGTO from '../../hooks/useActiveWellGTO';
import { useRealtimeData } from '../../hooks/useRealtimeData';
import { useRigAnalyticsConfig } from './rigAnalyticsConfig';
export { adaptTelemetry } from './analyticsTelemetry';

const ANALYTICS_CACHE_KEY = 'drillbit.analytics.history.v3';
const ANALYTICS_RANGE_KEY = 'drillbit.analytics.range.v1';
export const ANALYTICS_RANGE_OPTIONS = [
    ['1m', '-1m'], ['5m', '-5m'], ['15m', '-15m'], ['30m', '-30m'],
    ['1H', '-1h'], ['2H', '-2h'], ['4H', '-4h'], ['6H', '-6h'], ['12H', '-12h'], ['24H', '-24h'],
];
const RANGE_MS = { '-1m': 60000, '-5m': 300000, '-15m': 900000, '-30m': 1800000, '-1h': 3600000, '-2h': 7200000, '-4h': 14400000, '-6h': 21600000, '-12h': 43200000, '-24h': 86400000 };

function initialRange() {
    try {
        const saved = JSON.parse(window.sessionStorage.getItem(ANALYTICS_RANGE_KEY) || '{}');
        if (saved?.range === 'custom' && Number.isFinite(saved.start) && Number.isFinite(saved.stop) && saved.stop > saved.start) return saved;
        if (ANALYTICS_RANGE_OPTIONS.some(([, value]) => value === saved?.range)) return { range: saved.range, start: null, stop: null };
    } catch { /* use default */ }
    return { range: '-2h', start: null, stop: null };
}

let selectedRange = initialRange();
const rangeListeners: any = new Set();
export function setAnalyticsRange(next) {
    if (next.range !== 'custom' && !RANGE_MS[next.range]) return;
    if (next.range === 'custom' && (!Number.isFinite(next.start) || !Number.isFinite(next.stop) || next.stop <= next.start)) return;
    if (rangeKey(next) === rangeKey()) return;
    cachedRanges.set(analyticsCache.rangeKey, { trend: analyticsCache.trend, status: analyticsCache.historyStatus, updatedAt: analyticsCache.historyUpdatedAt });
    selectedRange = next;
    const cached = cachedRanges.get(rangeKey(next));
    const bounds = rangeBounds(next);
    analyticsCache.trend = mergeTrend([], cached?.trend || [], bounds.stop, bounds.windowMs, bounds.start);
    analyticsCache.rangeKey = rangeKey(next);
    analyticsCache.historyStatus = cached?.status || 'Loading history';
    analyticsCache.historyUpdatedAt = cached?.updatedAt || 0;
    try { window.sessionStorage.setItem(ANALYTICS_RANGE_KEY, JSON.stringify(next)); } catch { /* optional UI persistence */ }
    rangeListeners.forEach((listener: any) => listener(next));
    notifyHistoryListeners({ trend: analyticsCache.trend, status: analyticsCache.historyStatus });
    if (historyListeners.size) ensureSharedHistoryService();
}
export function useAnalyticsRange() {
    const [range, setRange] = useState(selectedRange);
    useEffect(() => { rangeListeners.add(setRange); return () => rangeListeners.delete(setRange); }, []);
    return [range, setAnalyticsRange];
}

function rangeKey(selection = selectedRange) {
    return selection.range === 'custom' ? `custom:${selection.start}:${selection.stop}` : selection.range;
}

export function rangeBounds(selection = selectedRange) {
    if (selection.range === 'custom') return { start: selection.start, stop: selection.stop, windowMs: selection.stop - selection.start };
    const stop = Date.now();
    const windowMs = RANGE_MS[selection.range] || RANGE_MS['-2h'];
    return { start: stop - windowMs, stop, windowMs };
}
// Request only the dashboard signals. A blank metric filter makes the backend
// read every configured Modbus register and noticeably delays page entry.
const ANALYTICS_HISTORY_FIELDS = [
    'Depth', 'BitDepth', 'ROP', 'WOB', 'RPM', 'TORQUE', 'WOH', 'BH',
    'STP_PRS', 'FLOW_IN', 'FLOW_OUT', 'PUMP1', 'PUMP2', 'TOT_SPM',
    'TOTAL_VOL', 'GAIN_LSS', 'TANK_1', 'TANK_2', 'TANK_3', 'TRIP_TNK',
    'FUEL_RATE', 'ENGINE_LOAD', 'OP_MODE',
];

function readSessionCache() {
    try {
        const saved = JSON.parse(window.sessionStorage.getItem(ANALYTICS_CACHE_KEY) || '{}');
        const storedRange = saved.rangeKey || '-2h';
        const currentKey = rangeKey();
        const bounds = rangeBounds();
        return {
            payload: saved.payload && typeof saved.payload === 'object' ? saved.payload : {},
            trend: storedRange === currentKey && Array.isArray(saved.trend) ? saved.trend.filter(row => Number.isFinite(row?.timestamp) && row.timestamp >= bounds.start && row.timestamp <= bounds.stop) : [],
            historyStatus: typeof saved.historyStatus === 'string' ? saved.historyStatus : 'Loading history',
            historyUpdatedAt: storedRange === currentKey ? Number(saved.historyUpdatedAt) || 0 : 0,
            rangeKey: currentKey,
        };
    } catch {
        return { payload: {}, trend: [], historyStatus: 'Loading history', historyUpdatedAt: 0 };
    }
}

const restoredCache = readSessionCache();

// Keep the shared live snapshot and selected history visible while navigating
// between analytics routes and browser reloads. This does not create another
// DAQ/PLC poller or fabricate history.
const analyticsCache = {
    ...restoredCache,
};
const cachedRanges = new Map();
const historyRequests = new Map();
let historyRefreshTimer = null;
const historyListeners = new Set();

export function useAnalyticsHistoryStatus() {
    const [status, setStatus] = useState(analyticsCache.historyStatus);
    useEffect(() => {
        const listener = (result) => setStatus(result.status);
        historyListeners.add(listener);
        return () => { historyListeners.delete(listener); window.setTimeout(stopSharedHistoryWhenUnused, 0); };
    }, []);
    return status;
}

function persistSessionCache() {
    try {
        window.sessionStorage.setItem(ANALYTICS_CACHE_KEY, JSON.stringify({
            payload: analyticsCache.payload,
            trend: analyticsCache.trend,
            historyStatus: analyticsCache.historyStatus,
            historyUpdatedAt: analyticsCache.historyUpdatedAt,
            rangeKey: analyticsCache.rangeKey,
        }));
    } catch {
        // Session storage is only an immediate UI cache; the historian remains authoritative.
    }
}

const HISTORY_REFRESH_MS = 30_000;

function refreshSharedHistory(force = false) {
    const now = Date.now();
    const selection = selectedRange;
    const key = rangeKey(selection);
    if (historyRequests.has(key)) return historyRequests.get(key);
    if (!force && analyticsCache.rangeKey === key && analyticsCache.historyUpdatedAt && now - analyticsCache.historyUpdatedAt < HISTORY_REFRESH_MS) {
        return Promise.resolve({ trend: analyticsCache.trend, status: analyticsCache.historyStatus });
    }

    analyticsCache.historyStatus = 'Loading history';
    notifyHistoryListeners({ trend: analyticsCache.trend, status: analyticsCache.historyStatus });
    const bounds = rangeBounds(selection);
    const params: any = { metrics: ANALYTICS_HISTORY_FIELDS.join(',') };
    if (selection.range === 'custom') {
        params.start = new Date(selection.start).toISOString();
        params.stop = new Date(selection.stop).toISOString();
    } else params.range = selection.range;
    const request = api.get(selection.range === 'custom' ? '/rig/history-range' : '/rig/history', { params })
        .then(({ data }) => {
            if (!Array.isArray(data)) throw new Error('Unexpected history response');
            return data;
        });
    const pending = request
        .then((rows) => {
            const normalized = normalizeHistory((rows || []).map(adaptTelemetry));
            const status = normalized.length ? '' : 'No historical data';
            cachedRanges.set(key, { trend: normalized, status, updatedAt: Date.now() });
            if (cachedRanges.size > 14) cachedRanges.delete(cachedRanges.keys().next().value);
            if (key !== rangeKey()) return { trend: analyticsCache.trend, status: analyticsCache.historyStatus };
            const currentBounds = rangeBounds(selection);
            const tail = selection.range === 'custom' ? [] : analyticsCache.trend.filter(row => row.timestamp > bounds.stop);
            analyticsCache.trend = mergeTrend(normalized, tail, currentBounds.stop, currentBounds.windowMs, currentBounds.start);
            analyticsCache.rangeKey = key;
            analyticsCache.historyStatus = normalized.length ? '' : 'No historical data';
            analyticsCache.historyUpdatedAt = Date.now();
            persistSessionCache();
            return { trend: analyticsCache.trend, status: analyticsCache.historyStatus };
        })
        .catch(() => {
            if (key !== rangeKey()) return { trend: analyticsCache.trend, status: analyticsCache.historyStatus };
            analyticsCache.historyStatus = 'History unavailable';
            analyticsCache.historyUpdatedAt = Date.now();
            persistSessionCache();
            return { trend: analyticsCache.trend, status: analyticsCache.historyStatus };
        })
        .finally(() => {
            historyRequests.delete(key);
        });
    historyRequests.set(key, pending);
    return pending;
}

function notifyHistoryListeners(result) {
    historyListeners.forEach((listener: any) => listener(result));
}

// Start once for the browser session and intentionally do not stop on route
// changes. The historian is the source of the selected history buffer.
function stopSharedHistoryWhenUnused() {
    if (!historyListeners.size && historyRefreshTimer) {
        window.clearInterval(historyRefreshTimer);
        historyRefreshTimer = null;
    }
}

function ensureSharedHistoryService() {
    const load = () => refreshSharedHistory().then((result) => {
        notifyHistoryListeners(result);
        return result;
    });
    if (!historyRefreshTimer) {
        const initialLoad = load();
        historyRefreshTimer = window.setInterval(load, HISTORY_REFRESH_MS);
        return initialLoad;
    }
    return load();
}

// Used by the application shell to fill the shared history cache before the
// user opens a Rig Analytics route.
export function warmAnalyticsHistory() {
    return ensureSharedHistoryService();
}

export default function useAnalyticsData() {
    // Rig Analytics consumes only the shared live DAQ/PLC stream and historian.
    const demoMode = false;
    const [payload, setPayload] = useState(analyticsCache.payload);
    const [trend, setTrend] = useState(analyticsCache.trend);
    const [historyStatus, setHistoryStatus] = useState(analyticsCache.historyStatus);
    const [connected, setConnected] = useState(false);
    const realtime = useRealtimeData({ pollingInterval: 2000, enabled: true });
    const [range] = useAnalyticsRange();
    const rigConfig = useRigAnalyticsConfig();

    useEffect(() => {
        let active = true;
        const latest = realtime.data;
        if (!latest) {
            setConnected(false);
            return () => { active = false; };
        }
        const adapted = adaptTelemetry(latest);
        analyticsCache.payload = adapted;
        persistSessionCache();
        setPayload(adapted);
        if (realtime.isConnected && !latest._stale) {
            setTrend((previous) => {
                const bounds = rangeBounds(range);
                const next = range.range === 'custom'
                    ? analyticsCache.trend
                    : mergeTrend(analyticsCache.trend, [sampleToTrend(adapted)], Date.now(), bounds.windowMs);
                analyticsCache.trend = next;
                persistSessionCache();
                return next;
            });
        }
        setConnected(Boolean(realtime.isConnected && !latest._stale));
        return () => { active = false; };
    }, [realtime.data, realtime.isConnected, range]);

    useEffect(() => {
        let active = true;
        const applyHistory = ({ trend: sharedTrend, status }: { trend?: any; status?: any }) => {
            if (!active) return;
            setTrend(sharedTrend);
            setHistoryStatus(status);
        };
        const listener = (result) => applyHistory(result);
        historyListeners.add(listener);
        applyHistory({ trend: analyticsCache.trend, status: analyticsCache.historyStatus });
        ensureSharedHistoryService().then(applyHistory);
        return () => {
            active = false;
            historyListeners.delete(listener);
            window.setTimeout(stopSharedHistoryWhenUnused, 0);   // stop the 30 s refresh when no analytics view is open
        };
    }, [range]);

    const lastSourceData = trend.length && Number.isFinite(trend[trend.length - 1]?.timestamp)
        ? new Date(trend[trend.length - 1].timestamp).toLocaleString()
        : null;
    const values = readAnalyticsValues(payload);
    const gto = useActiveWellGTO(payload);
    return { payload, values, trend, live: connected, historyStatus, lastSourceData, demoMode, gto, rigConfig, historyRange: range };
}
