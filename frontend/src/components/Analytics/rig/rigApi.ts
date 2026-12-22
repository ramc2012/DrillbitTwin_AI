import { useEffect, useMemo, useState } from 'react';
import api from '../../../api';
import { setDisplayTz } from './format';

// ---------------------------------------------------------------- shared selection (time, rig, well, time zone)
export const RANGE_OPTIONS = [['15 min', '-15m'], ['1 h', '-1h'], ['2 h', '-2h'], ['6 h', '-6h'], ['12 h', '-12h'], ['24 h', '-24h']];
const SEL_KEY = 'drillbit.rigAnalytics.selection.v3';

function initialSelection() {
    try {
        const s = JSON.parse(window.localStorage.getItem(SEL_KEY) || '{}');
        const range = s.range === 'custom' && s.start < s.stop ? { range: 'custom', start: s.start, stop: s.stop }
            : RANGE_OPTIONS.some(([, v]) => v === s.range) ? { range: s.range } : { range: '-6h' };
        return { ...range, rig: s.rig || '', well: s.well || '', tz: s.tz || 'browser' };
    } catch { return { range: '-6h', rig: '', well: '', tz: 'browser' }; }
}

let selection = initialSelection();
const listeners: any = new Set();
export function updateSelection(patch) {
    selection = { ...selection, ...patch };
    try { window.localStorage.setItem(SEL_KEY, JSON.stringify(selection)); } catch { /* optional */ }
    listeners.forEach((l: any) => l(selection));
}
export function useSelection() {
    const [value, setValue] = useState(selection);
    useEffect(() => { listeners.add(setValue); return () => listeners.delete(setValue); }, []);
    return [value, updateSelection];
}
export const useRigRange = () => {
    const [sel, update]: any = useSelection();
    return [sel, next => update(next.range === 'custom' ? { range: 'custom', start: next.start, stop: next.stop } : { range: next.range, start: undefined, stop: undefined })];
};

export function rangeParams(sel) {
    const p: any = sel.range === 'custom'
        ? { start: new Date(sel.start).toISOString(), stop: new Date(sel.stop).toISOString() }
        : { range: sel.range };
    if (sel.rig) p.rig = sel.rig;
    if (sel.well) p.well = sel.well;
    return p;
}

// ---------------------------------------------------------------- data source (demo / real)
let sourceState = { data: null, error: '', loading: true };
const sourceListeners = new Set();
let sourcePending = null;
const cache = new Map();
const inflight = new Map();

function setSource(next) {
    const prevMode = sourceState.data?.source?.mode;
    sourceState = next;
    const mode = next.data?.source?.mode;
    if (prevMode && mode && prevMode !== mode) {
        cache.clear(); // never show data from the other mode
        updateSelection({ well: '', rig: '' });
    }
    sourceListeners.forEach((l: any) => l(sourceState));
}

export function refreshSource() {
    if (!sourcePending) {
        sourcePending = api.get('/analytics/source', { timeout: 20000 })
            .then(({ data }) => setSource({ data, error: '', loading: false }))
            .catch(error => setSource({ data: sourceState.data, loading: false, error: error?.response?.status === 404
                ? 'Rig Analytics service not loaded. Restart DrillBit Twin (stop, then start).'
                : 'Analytics service unavailable (API not reachable).' }))
            .finally(() => { sourcePending = null; });
    }
    return sourcePending;
}

// one 60 s source poll for the whole page, however many components use it
let sourceTimer = null;
export function useSource() {
    const [state, setState] = useState(sourceState);
    useEffect(() => {
        sourceListeners.add(setState);
        if (!sourceState.data) refreshSource();
        if (!sourceTimer) sourceTimer = window.setInterval(refreshSource, 60000);
        return () => {
            sourceListeners.delete(setState);
            if (!sourceListeners.size && sourceTimer) { window.clearInterval(sourceTimer); sourceTimer = null; }
        };
    }, []);
    return state;
}

export async function changeMode(mode) {
    await api.put('/analytics/source', { mode, confirm: true });
    cache.clear();
    await refreshSource();
}

export async function restartDemo() {
    await api.post('/analytics/source/restart-demo', { confirm: true });
    cache.clear();
    await refreshSource();
}

// effective rig / well / tz for requests
export function useEffective() {
    const src = useSource();
    const [sel]: any = useSelection();
    const d = src.data;
    const wells = d?.wells || [];
    const rigs = d?.rigs || [];
    const well = wells.some(w => w.ref === sel.well) ? sel.well : (d?.default_well || '');
    const rig = sel.rig && (rigs.some(r => r.ref === sel.rig) || sel.rig === d?.default_rig) ? sel.rig : (d?.default_rig || '');
    return { src, sel: { ...sel, well, rig }, mode: d?.source?.mode, simulated: !!d?.source?.simulated, role: d?.role };
}

function errorText(error) {
    const status = error?.response?.status;
    if (status === 404) return 'Rig Analytics service not loaded. Restart DrillBit Twin (stop, then start).';
    if (status === 401) return 'Session expired. Sign in again.';
    if (status === 409) return error.response.data?.detail || 'Selection belongs to the other data mode.';
    if (!error?.response) return 'Analytics API unavailable (no response from the server).';
    return error?.response?.data?.detail?.message || error?.response?.data?.detail || 'Analytics data unavailable.';
}

const LIVE_REFRESH_MS = { '-15m': 15000, '-1h': 15000 };

// Time (browser clock, s) a response arrived: with the server's served_at it gives the clock offset, so the age of
// the data is judged at display time, not at the time the server computed the page.
function stampRx(data) {
    if (data && typeof data === 'object') { try { Object.defineProperty(data, '_rx', { value: Date.now() / 1000, enumerable: false, configurable: true }); } catch { /* frozen */ } }
    return data;
}
/** Server-clock 'now' for a response (browser now corrected by the browser/server clock offset). */
export function serverNow(data) {
    const served = data?.served_at ?? data?.server_time;
    const offset = data?._rx && served ? data._rx - served : 0;
    return Date.now() / 1000 - offset;
}

export function useRigAnalytics() {
    const { src, sel, mode }: any = useEffective();
    const key: any = JSON.stringify([mode, sel.range, sel.start, sel.stop, sel.rig, sel.well]);
    const [tick, setTick] = useState(0);
    const [state, setState] = useState<any>(() => ({ data: cache.get(key)?.data || null, loading: !cache.has(key), error: '' }));

    useEffect(() => {
        if (!mode) return undefined;
        let active = true;
        const live = sel.range !== 'custom';
        const load = async (force) => {
            const hit = cache.get(key);
            if (!force && hit && (!live || Date.now() - hit.at < 15000)) { setState({ data: hit.data, loading: false, error: '' }); return; }
            setState((prev: any) => ({ data: prev.key === key ? prev.data : hit?.data || null, loading: true, error: '', key }));
            try {
                let pending = inflight.get(key);
                if (!pending) {
                    pending = api.get('/analytics/drilling', { params: rangeParams(sel), timeout: 90000 }).then(r => stampRx(r.data));
                    inflight.set(key, pending);
                    pending.then(() => inflight.delete(key), () => inflight.delete(key));
                }
                const data = await pending;
                if (data?.source?.mode !== mode) { refreshSource(); return; } // mode changed on the server: discard
                cache.set(key, { data, at: Date.now() });
                if (cache.size > 16) cache.delete(cache.keys().next().value);
                if (active) setState({ data, loading: false, error: '', key });
            } catch (error) {
                if (active) setState(prev => ({ ...prev, loading: false, error: errorText(error) }));
            }
        };
        load(tick > 0);
        const timer = live ? window.setInterval(() => load(true), LIVE_REFRESH_MS[sel.range] || 30000) : null;
        return () => { active = false; if (timer) window.clearInterval(timer); };
    }, [key, tick]); // eslint-disable-line react-hooks/exhaustive-deps

    return { ...state, error: state.error || src.error, selection: sel, mode, refresh: () => { refreshSource(); setTick(t => t + 1); } };
}

// Page data cache: a page opens instantly with the last result for the same request (then refreshes in the background).
const apiCache = new Map();
const API_CACHE_MAX = 40;
const PAGE_PATHS = ['/analytics/overview', '/analytics/drilling-performance', '/analytics/wellbore', '/analytics/drilling', '/analytics/predictive', '/analytics/health'];
const prefetched = new Map();
let prefetchQueue = Promise.resolve();

function cachePut(key, data) {
    apiCache.delete(key);
    apiCache.set(key, { data, at: Date.now() });
    if (apiCache.size > API_CACHE_MAX) apiCache.delete(apiCache.keys().next().value);
}

// After a page has loaded, quietly load the other analytics pages for the same rig / well / period (one at a time),
// so switching pages shows data immediately. Read-only GET requests only.
function prefetchPages(fromPath, params, mode) {
    if (!PAGE_PATHS.includes(fromPath) && fromPath !== '/analytics/performance') return;
    const base = { ...params };
    delete base.view;
    const sig = JSON.stringify([base, mode]);
    // once per rig / well / period in this browser session: timed reloads never prefetch again
    // (each prefetch makes the server compute 6 other pages)
    if (prefetched.has(sig)) return;
    prefetched.set(sig, Date.now());
    const jobs = PAGE_PATHS.filter(p => p !== fromPath).map(p => [p, base]);
    jobs.push(['/analytics/performance', { view: 'today', rig: base.rig || undefined, well: base.well || undefined }]);
    jobs.forEach(([p, prm]) => {
        prefetchQueue = prefetchQueue.then(async () => {
            const key = JSON.stringify([p, prm, mode]);
            const hit = apiCache.get(key);
            if (hit && Date.now() - hit.at < 60000) return;
            try { const data = stampRx((await api.get(p, { params: prm, timeout: 90000 })).data); if (data?.source?.mode === undefined || data.source.mode === mode) cachePut(key, data); }
            catch { /* prefetch is best effort */ }
        });
    });
}

export function useApiGet(path, params, deps = []) {
    const { mode } = useEffective();
    const ck = JSON.stringify([path, params, mode]);
    const [state, setState] = useState(() => { const h = apiCache.get(ck); return { data: h ? h.data : null, loading: true, error: '', ck }; });
    const [tick, setTick] = useState(0);
    useEffect(() => {
        if (!mode || !path) return undefined;
        let active = true;
        const hit = apiCache.get(ck);
        setState(s => ({ data: hit ? hit.data : (s.ck === ck ? s.data : null), loading: true, error: '', ck }));
        api.get(path, { params, timeout: 90000 }).then(({ data: raw }) => {
            const data = stampRx(raw);
            cachePut(ck, data);
            if (active) setState({ data, loading: false, error: '', ck });
            prefetchPages(path, params || {}, mode);
        }).catch(error => { if (active) setState(s => ({ data: s.ck === ck ? s.data : null, loading: false, error: errorText(error), ck })); });
        return () => { active = false; };
    }, [ck, tick, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
    return { data: state.ck === ck ? state.data : (apiCache.get(ck)?.data ?? null), loading: state.loading, error: state.error, reload: () => setTick(t => t + 1) };
}

export function useSeriesRows(data) {
    return useMemo(() => {
        const series = data?.series;
        if (!series?.t?.length) return [];
        const keys = Object.keys(series).filter(k => k !== 't');
        return series.t.map((t, i) => {
            const row = { t: t * 1000 };
            keys.forEach(k => { row[k] = series[k][i]; });
            return row;
        });
    }, [data]);
}

async function download(path, params, fallback) {
    const response = await api.get(path, { params, responseType: 'blob', timeout: 180000 });
    const name = /filename="([^"]+)"/.exec(response.headers?.['content-disposition'] || '')?.[1] || fallback;
    const url = URL.createObjectURL(response.data);
    const link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}
// Ask DrillBit Twin report/export files (stored on this PC)
export const downloadAskFile = (id, name) => download(`/analytics/assistant/files/${id}`, {}, name || 'report');
export async function openAskFile(id) {
    const win = window.open('', '_blank');
    const response = await api.get(`/analytics/assistant/files/${id}`, { responseType: 'blob', timeout: 180000 });
    const url = URL.createObjectURL(response.data);
    if (win) win.location.href = url; else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 120000);
}
export const downloadCsv = sel => download('/analytics/drilling/export.csv', rangeParams(sel), 'rig_analytics.csv');
export const downloadReportCsv = sel => download('/analytics/report.csv', rangeParams(sel), 'rig_report.csv');
export const downloadTemplate = () => download('/analytics/programme/template.csv', {}, 'programme_sections_template.csv');

export const apiPut = (path: string, body: unknown, params?: object) => api.put(path, body, { params }).then(r => r.data);
export const apiPost = (path: string, body: unknown, params?: object) => api.post(path, body, { params }).then(r => r.data);
// Ask DrillBit Twin: never wait forever (90 s), so the panel always shows an answer or a clear message
export const apiPostAsk = body => api.post('/analytics/assistant/ask', body, { timeout: 90000 }).then(r => r.data);
export const apiErr = errorText;
export { api };

// keep the formatter's time zone in sync with the shared selection
export function useDisplayTz(programmeTz) {
    const [sel]: any = useSelection();
    const tz = sel.tz === 'utc' ? 'UTC' : sel.tz === 'well' ? (programmeTz || undefined) : undefined;
    setDisplayTz(tz);
    return tz;
}
export const downloadDrillPerfCsv = (sel, part) => download('/analytics/drilling-performance/export.csv', { ...rangeParams(sel), part }, `drilling_performance_${part}.csv`);
export const downloadWellboreCsv = (sel, part) => download('/analytics/wellbore/export.csv', { ...rangeParams(sel), part }, `wellbore_${part}.csv`);
export const downloadSheetCsv = (params, part) => download('/analytics/sheets/export.csv', { ...params, part }, `sheet_${part}.csv`);
export const downloadHealthCsv = (sel, part) => download('/analytics/health/export.csv', { ...rangeParams(sel), part }, `analytics_health_${part}.csv`);
