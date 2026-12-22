import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, IconButton, ToggleButton, ToggleButtonGroup, Tooltip as MuiTooltip, Typography, useTheme } from '@mui/material';
import { Clock, Download, Gauge, Minus, Plus, Radio, Ruler, Settings } from 'lucide-react';
import api, { getModbusDevices, getPreference, getRigData, setPreference } from '../../api';
import { serverNow } from '../../clock';
import {
    BIT_DEPTH_METRIC, DEPTH_BIN_M, DEPTH_INDEX_METRIC, EDR_HISTORY_VALUE_ALIASES, ENGINE_CHANNEL, HOLE_DEPTH_METRIC,
    TELEMETRY_STALE_MS, applyDepthAliases, firstNumericValue, fmtAxisDateTime, isZeroedDisconnectedPoint,
    numericOrNull
} from './channels';
import { DepthTrack } from './DepthTrack';
import { EdrExportDialog } from './ExportDialog';
import { ReadoutTile, ReadoutsConfig } from './Readouts';
import { ScrollRail } from './ScrollRail';
import {
    DEFAULT_DEPTH_SPAN_INDEX, DEFAULT_TIME_WINDOW_INDEX, DEPTH_SPANS, GLOBAL_EDR_PREFS_KEY, MAX_READOUTS,
    TIME_WINDOWS, loadPersisted, loadPersistedReadoutsOnly, normalizeReadouts, normalizeSelectableIds, normalizeStrips,
    resolveDaqChannelMeta, shouldApplyAutoRange
} from './settings';
import { StripChart } from './StripChart';
import { StripConfigDialog } from './StripConfigDialog';
import { StripVariables } from './StripVariables';
import { CustomTimeRangeDialog } from './TimeRangeDialog';

const EDR_VIEW_CACHE = new Map();


// true only when the page is served by the rig PC itself (loopback), i.e. no network between browser and server
const IS_LOCAL_PC = typeof window !== 'undefined'
    && ['127.0.0.1', 'localhost', '::1', ''].includes(window.location.hostname);

// ---------------------------------------------------------------------------
// EdrView main
// ---------------------------------------------------------------------------
export function EdrView({
    mode = 'full',
    storageKey,
    defaultStrips = [],
    rightReadouts = [],
    channels = null,
    showToolbar = true,
    hmiStyle = false,
    forceDarkTheme = false
}: { mode?: string; storageKey?: any; defaultStrips?: any; rightReadouts?: any; channels?: any; showToolbar?: boolean; hmiStyle?: boolean; forceDarkTheme?: boolean }) {
    const theme = useTheme();
    const isCompact = mode === 'compact';
    const hmiMode = hmiStyle && !isCompact;

    // HMI tokens force the full EDR page into the black strip-chart style used
    // in the Drillbit reference screen, regardless of the app-level MUI theme.
    const isDark = forceDarkTheme || hmiMode || theme.palette.mode === 'dark';
    const panelBg = hmiMode
        ? '#080808'
        : (forceDarkTheme ? '#253046' : theme.palette.background.paper);
    const chartBg = hmiMode
        ? '#000000'
        : (forceDarkTheme ? '#0a0e18' : (isDark ? 'rgba(0,0,0,0.55)' : 'rgba(15,23,42,0.04)'));
    const border = hmiMode
        ? '#242a33'
        : (forceDarkTheme ? '#42506a' : (isDark ? 'rgba(148,163,184,0.28)' : 'rgba(15,23,42,0.18)'));
    const gridColor = hmiMode
        ? 'rgba(91,103,121,0.28)'
        : (forceDarkTheme ? 'rgba(102,119,148,0.22)' : (isDark ? 'rgba(148,163,184,0.18)' : 'rgba(15,23,42,0.12)'));
    const text = hmiMode ? '#ffffff' : (forceDarkTheme ? '#ffffff' : theme.palette.text.primary);
    const subText = hmiMode ? '#a7b0bd' : (forceDarkTheme ? '#cbd5e1' : (theme.palette.text.secondary || (isDark ? '#94a3b8' : '#475569')));
    const accent = hmiMode ? '#22d3ee' : (forceDarkTheme ? '#38bdf8' : theme.palette.primary.main);

    const initial = useMemo(() => loadPersisted(storageKey, defaultStrips, rightReadouts), [storageKey]); // eslint-disable-line react-hooks/exhaustive-deps
    const initialCache = useMemo(() => (storageKey ? EDR_VIEW_CACHE.get(storageKey) : null), [storageKey]);
    const [strips, setStrips] = useState(initial.strips);
    const [indexMode, setIndexMode] = useState(hmiMode ? 'time' : initial.indexMode);
    // Configurable TOP readouts (full mode). Defaults to the rightReadouts prop.
    const [readouts, setReadouts] = useState(initial.readouts);

    const [timeWinIdx, setTimeWinIdx] = useState(isCompact ? 0 : (initial.timeWinIdx ?? DEFAULT_TIME_WINDOW_INDEX));
    const [depthSpanIdx, setDepthSpanIdx] = useState(initial.depthSpanIdx ?? DEFAULT_DEPTH_SPAN_INDEX);
    const [customStart, setCustomStart] = useState(initial.customStart || '');
    const [customEnd, setCustomEnd] = useState(initial.customEnd || '');
    const [customRange, setCustomRange] = useState(initial.customRange || null);
    const [customTimeOpen, setCustomTimeOpen] = useState(false);
    const [scrollOffset, setScrollOffset] = useState(0); // ms back in time, or m up in depth
    const [configStrip, setConfigStrip] = useState(null);
    const [exportOpen, setExportOpen] = useState(false);
    const [sharedCursorFrac, setSharedCursorFrac] = useState(null);

    const [data, setData] = useState(Array.isArray(initialCache?.data) ? initialCache.data : []); // [{ timestamp, depth, values:{channelId:value} }]
    // Keep the header/readout band independent from the history dataset. History
    // changes whenever a time button is selected, but the PLC snapshot must not
    // jump back to an older aggregated value while that query is loading.
    const [liveValues, setLiveValues] = useState({});
    const [daqChannels, setDaqChannels] = useState([]);
    // serverNow(), not Date.now(): if this PC's clock differs from the rig server's,
    // Date.now() makes fresh data look older than 10 s and the page reads STALE forever.
    const [nowMs, setNowMs] = useState(() => serverNow());
    const [telemetryMeta, setTelemetryMeta] = useState({
        sourceTime: null,
        serverTime: null,
        stale: true,
        transport: 'poll'
    });
    const dragRef = useRef(null);
    const cursorRafRef = useRef(0);
    const pendingCursorFracRef = useRef(null);

    const isLoadedRef = useRef(false);
    const latestPollInFlightRef = useRef(false);
    const latestPollSeqRef = useRef(0);
    const latestAcceptedTimestampRef = useRef(0);
    const persistedReadoutsRef = useRef(loadPersistedReadoutsOnly(storageKey));
    // Load EDR layout preferences from server (db_models.SystemPreference)
    useEffect(() => {
        if (!storageKey) {
            isLoadedRef.current = true;
            return;
        }
        getPreference(storageKey)
            .then(saved => {
                if (saved) {
                    const stripsNorm = normalizeStrips(saved.strips);
                    const readoutsNorm = Array.isArray(saved.readouts) ? normalizeReadouts(saved.readouts) : null;
                    if (stripsNorm.length) setStrips(stripsNorm);
                    if (saved.indexMode) setIndexMode(saved.indexMode);
                    if (readoutsNorm) setReadouts(readoutsNorm);
                    if (Number.isInteger(saved.timeWinIdx) && saved.timeWinIdx >= 0 && saved.timeWinIdx < TIME_WINDOWS.length) setTimeWinIdx(saved.timeWinIdx);
                    if (Number.isInteger(saved.depthSpanIdx) && saved.depthSpanIdx >= 0 && saved.depthSpanIdx < DEPTH_SPANS.length) setDepthSpanIdx(saved.depthSpanIdx);
                    if (typeof saved.customStart === 'string') setCustomStart(saved.customStart);
                    if (typeof saved.customEnd === 'string') setCustomEnd(saved.customEnd);
                    if (saved.customRange && Number.isFinite(saved.customRange.start) && Number.isFinite(saved.customRange.stop)) {
                        setCustomRange(saved.customRange);
                    }
                }
            })
            .catch(err => console.error("EDR: failed to load database preferences", err))
            .finally(() => {
                isLoadedRef.current = true;
            });
    }, [storageKey]);
    useEffect(() => {
        const timer = setInterval(() => {
            setNowMs(serverNow());
        }, 1000);
        return () => clearInterval(timer);
    }, []);
    const updateSharedCursor = useCallback((frac) => {
        pendingCursorFracRef.current = frac;
        if (cursorRafRef.current) return;
        cursorRafRef.current = requestAnimationFrame(() => {
            cursorRafRef.current = 0;
            setSharedCursorFrac(pendingCursorFracRef.current);
        });
    }, []);
    const clearSharedCursor = useCallback(() => {
        if (cursorRafRef.current) {
            cancelAnimationFrame(cursorRafRef.current);
            cursorRafRef.current = 0;
        }
        pendingCursorFracRef.current = null;
        setSharedCursorFrac(null);
    }, []);
    useEffect(() => () => {
        if (cursorRafRef.current) cancelAnimationFrame(cursorRafRef.current);
    }, []);

    useEffect(() => {
        let cancelled = false;
        getModbusDevices()
            .then(devices => {
                if (cancelled) return;
                const daq10 = Array.isArray(devices) ? devices.find(d => d.device_type === 'daq10') : null;
                const next = (daq10?.registers || [])
                    .filter(reg => reg?.field_name)
                    .map(reg => resolveDaqChannelMeta(reg.field_name, reg.label || reg.field_name, reg.unit || '', reg.max));
                setDaqChannels(next);
            })
            .catch(err => {
                console.error('EdrView: failed to load DAQ-10 modbus registers', err);
                setDaqChannels([]);
            });
        return () => { cancelled = true; };
    }, []);

    const daqChannelIds = useMemo(() => daqChannels.map(option => option.id), [daqChannels]);
    const configureChannels = daqChannels;
    const exportChannels = daqChannelIds;

    // Map legacy prefixed EDR IDs to raw DAQ-10 database registers
    useEffect(() => {
        if (!daqChannels.length) return;
        const allowed = new Set(daqChannelIds);
        const idMap = {
            'drilling.wob': 'WOB',
            'drilling.rop': 'ROP',
            'drilling.rpm': 'RPM',
            'drilling.torque': 'TORQUE',
            'drilling.tong_torque': 'TONG_TRQ',
            'drawworks.block_position': 'BH',
            'drawworks.hook_load': 'WOH',
            'mudpump.pressure': 'STP_PRS',
            'mudpump.spm': 'TOT_SPM',
            'mudpump.total_spm': 'TOT_SPM',
            'mudpump.flow_in': 'FLOW_RT',           // the register is in gpm; the grouped channel was labelled L/min
            'mudpump.flow_out_percentage': 'FLOW_OUT',
            'mudpump.pump_1_spm': 'MP1_SPM',
            'mudpump.pump_2_spm': 'MP2_SPM',
            'acs.block_position': 'BH',
            'drilling.bit_depth': 'BitDepth',
            'drilling.hole_depth': 'Depth',
            'wellhead.rig_air_pressure': 'RAP',
        };

        setStrips(prev => prev.map((strip, si) => ({
            ...strip,
            pens: strip.pens.map((pen, pi) => {
                // Layouts saved before this was corrected hold the drill string's RPM as the engine's.
                if (strip.title === 'CAT ENG' && pen.channelId === 'RPM') return { ...pen, channelId: 'cat_engine.rpm', min: 0, max: 2000 };
                if (allowed.has(pen.channelId)) {
                    const directMeta = daqChannels.find(c => c.id === pen.channelId);
                    if (directMeta && shouldApplyAutoRange(pen, directMeta)) {
                        return {
                            ...pen,
                            min: directMeta.defaultMin ?? pen.min ?? 0,
                            max: directMeta.defaultMax ?? pen.max ?? 1
                        };
                    }
                    return pen;
                }

                const mappedId = idMap[pen.channelId];
                if (mappedId && allowed.has(mappedId)) {
                    const next = daqChannels.find(c => c.id === mappedId);
                    return {
                        ...pen,
                        channelId: mappedId,
                        min: next?.defaultMin ?? pen.min ?? 0,
                        max: next?.defaultMax ?? pen.max ?? 1
                    };
                }

                const parts = pen.channelId.split('.');
                const prefixLess = parts[parts.length - 1];
                // An engine channel never falls back to a rig register of the same last word: RPM there is the speed of the drill string.
                const matchedChan = ENGINE_CHANNEL.test(pen.channelId) ? null : daqChannels.find(c => c.id.toLowerCase() === prefixLess.toLowerCase());
                if (matchedChan && allowed.has(matchedChan.id)) {
                    return {
                        ...pen,
                        channelId: matchedChan.id,
                        min: matchedChan.defaultMin ?? pen.min ?? 0,
                        max: matchedChan.defaultMax ?? pen.max ?? 1
                    };
                }

                return pen; // Keep as-is rather than corrupting it with an arbitrary register
            })
        })));

        setReadouts(prev => {
            const source = prev.length ? prev : persistedReadoutsRef.current;
            const next = source.map((id) => {
                if (allowed.has(id)) return id;

                const mappedId = idMap[id];
                if (mappedId && allowed.has(mappedId)) return mappedId;

                const parts = String(id || '').split('.');
                const prefixLess = parts[parts.length - 1];
                // An engine channel never falls back to a rig register of the same last word: RPM there is the speed of the drill string.
                const matchedChan = ENGINE_CHANNEL.test(id) ? null : daqChannels.find(c => c.id.toLowerCase() === prefixLess.toLowerCase());
                return matchedChan && allowed.has(matchedChan.id) ? matchedChan.id : null;
            }).filter(Boolean);
            return next.length ? normalizeSelectableIds(next, daqChannels, MAX_READOUTS) : [];
        });
    }, [daqChannels, daqChannelIds]);

    // Persist strip config + index mode + readout selection (both local and database sync).
    useEffect(() => {
        if (!storageKey) return;
        try {
            const localPayload = {
                strips,
                indexMode,
                readouts,
                timeWinIdx,
                depthSpanIdx,
                customStart,
                customEnd,
                customRange
            };
            const sharedPayload = {
                indexMode,
                readouts,
                timeWinIdx,
                timeWindowKey: TIME_WINDOWS[timeWinIdx]?.range ?? TIME_WINDOWS[DEFAULT_TIME_WINDOW_INDEX]?.range,
                depthSpanIdx,
                depthSpanM: DEPTH_SPANS[depthSpanIdx]?.m ?? DEPTH_SPANS[DEFAULT_DEPTH_SPAN_INDEX]?.m,
                customStart,
                customEnd,
                customRange
            };
            localStorage.setItem(storageKey, JSON.stringify(localPayload));
            localStorage.setItem(GLOBAL_EDR_PREFS_KEY, JSON.stringify(sharedPayload));

            // Save layout server-side for every authenticated browser user so EDR
            // selections stay synced across remote PCs.
            if (isLoadedRef.current) {
                setPreference(storageKey, {
                    strips,
                    indexMode,
                    readouts,
                    timeWinIdx,
                    depthSpanIdx,
                    customStart,
                    customEnd,
                    customRange
                })
                    .catch(e => console.error("Failed to sync layout to database", e));
            }
        } catch (e) { /* best effort */ }
    }, [storageKey, strips, indexMode, readouts, timeWinIdx, depthSpanIdx, customStart, customEnd, customRange]);

    useEffect(() => {
        if (!storageKey) return;
        EDR_VIEW_CACHE.set(storageKey, {
            data,
            strips,
            readouts,
            indexMode,
            timeWinIdx,
            depthSpanIdx,
            customStart,
            customEnd,
            customRange
        });
        persistedReadoutsRef.current = Array.isArray(readouts) ? readouts : [];
    }, [storageKey, data, strips, readouts, indexMode, timeWinIdx, depthSpanIdx, customStart, customEnd, customRange]);

    // Set of channels we need to fetch (all pens + readouts + depth band).
    const neededChannels = useMemo(() => {
        const set = new Set([HOLE_DEPTH_METRIC, BIT_DEPTH_METRIC]);
        strips.forEach(s => s.pens.forEach(p => set.add(p.channelId)));
        if (!isCompact && !hmiMode) readouts.forEach(id => set.add(id));
        return Array.from(set);
    }, [strips, readouts, isCompact, hmiMode]);
    // Limit historian reads to the fields currently rendered. Asking InfluxDB
    // for every DAQ register can make restored 24-hour history time out.
    const historyChannels = neededChannels;

    const customRangeMs = customRange ? Math.max(60 * 1000, customRange.stop - customRange.start) : null;
    const timeWindowMs = customRangeMs ?? TIME_WINDOWS[timeWinIdx]?.ms ?? TIME_WINDOWS[0].ms;
    const timeRange = TIME_WINDOWS[timeWinIdx]?.range ?? '-15m';

    const normalizeHistoryRow = useCallback((row) => {
        const values = {};
        historyChannels.forEach(id => {
            values[id] = firstNumericValue(row, [id, ...(EDR_HISTORY_VALUE_ALIASES[id] || [])]);
        });
        applyDepthAliases(values, row);
        const rawTime = row?.timestamp ?? row?.time ?? row?._time;
        const timestamp = Number.isFinite(Number(rawTime)) ? Number(rawTime) : new Date(rawTime).getTime();
        const rawDepth = row?.[DEPTH_INDEX_METRIC] ?? row?.['drilling.bit_depth'] ?? row?.Depth ?? row?.BitDepth;
        return {
            timestamp,
            depth: numericOrNull(rawDepth),
            values
        };
    }, [historyChannels]);

    const mergePoints = useCallback((existing, incoming) => {
        const bySecond = new Map();
        [...existing, ...incoming].forEach(p => {
            if (!Number.isFinite(p?.timestamp)) return;
            const secondKey = Math.floor(p.timestamp / 1000);
            bySecond.set(secondKey, {
                timestamp: p.timestamp,
                depth: numericOrNull(p.depth),
                values: { ...(p.values || {}) }
            });
        });
        const sortedPoints = Array.from(bySecond.values()).sort((a, b) => a.timestamp - b.timestamp);
        if (customRange) {
            return sortedPoints.filter(p => p.timestamp >= customRange.start && p.timestamp <= customRange.stop);
        }
        const cutoff = serverNow() - (TIME_WINDOWS[TIME_WINDOWS.length - 1].ms * 1.5);
        return sortedPoints.filter(p => p.timestamp >= cutoff);
    }, [customRange, historyChannels]);

    // ---- History seed (time mode) ----
    const historyReq = useRef(0);
    const historyCacheRef = useRef(new Map());
    const historyPrefetchRunRef = useRef(0);
    const fetchHistory = useCallback(async () => {
        const reqId = ++historyReq.current;
        const cacheKey = customRange
            ? `${customRange.start}:${customRange.stop}:${historyChannels.join(',')}`
            : `${timeRange}:${historyChannels.join(',')}`;
        const cached = historyCacheRef.current.get(cacheKey);
        // A recently visited time button should restore instantly. A short TTL
        // still lets the live history catch up without repeatedly querying Influx.
        if (cached && (Date.now() - cached.loadedAt) < 30 * 1000) {
            setData(cached.points);
            return;
        }
        try {
            let res;
            if (customRange) {
                const params = new URLSearchParams();
                params.set('start', new Date(customRange.start).toISOString());
                params.set('stop', new Date(customRange.stop).toISOString());
                params.set('metrics', historyChannels.join(','));
                // the server averages down to at most this many samples: a strip cannot draw more rows than it has
                // pixels, so a long custom range arrives display-ready instead of being thinned in the browser
                params.set('points', '1500');
                res = await api.get(`/rig/history-range?${params.toString()}`);
            } else {
                const params = new URLSearchParams();
                params.set('range', timeRange);
                params.set('metrics', historyChannels.join(','));
                res = await api.get(`/rig/history?${params.toString()}`);
            }
            if (reqId !== historyReq.current) return;
            const rows = Array.isArray(res.data) ? res.data : [];
            const next = rows
                .map(normalizeHistoryRow)
                .filter(r => Number.isFinite(r.timestamp))
                .filter(r => !isZeroedDisconnectedPoint(r.values, r.depth));
            if (!customRange && next.length) {
                latestAcceptedTimestampRef.current = Math.max(
                    latestAcceptedTimestampRef.current || 0,
                    next[next.length - 1].timestamp || 0
                );
            }
            historyCacheRef.current.set(cacheKey, { loadedAt: Date.now(), points: next });
            if (historyCacheRef.current.size > 16) {
                const oldestKey = historyCacheRef.current.keys().next().value;
                historyCacheRef.current.delete(oldestKey);
            }
            setData(next);
        } catch (err) {
            if (reqId !== historyReq.current) return;
            console.error('EdrView: failed to load history', err);
            setData(prev => prev);
        }
    }, [customRange, historyChannels, mergePoints, normalizeHistoryRow, timeRange]);
    // Warm every standard time window after the active view has started. This
    // keeps range changes immediate while avoiding a burst of Influx queries.
    useEffect(() => {
        if (customRange || !historyChannels.length) return undefined;
        // Network clients do not pre-load the neighbouring time windows: that tripled the history traffic on every
        // visit. On the rig PC itself the data is local, so the instant range switch is kept there.
        if (!IS_LOCAL_PC) return undefined;
        const runId = ++historyPrefetchRunRef.current;
        let cancelled = false;
        const cacheChannels = historyChannels.join(',');
        const warmHistory = async () => {
            // Only the windows next to the selected one (one click away). Others load when chosen.
            const near = TIME_WINDOWS.filter((_, i) => Math.abs(i - timeWinIdx) === 1);
            for (const option of near) {
                if (cancelled || runId !== historyPrefetchRunRef.current) return;
                const cacheKey = `${option.range}:${cacheChannels}`;
                const cached = historyCacheRef.current.get(cacheKey);
                if (cached && (Date.now() - cached.loadedAt) < 30 * 1000) continue;
                try {
                    const params = new URLSearchParams();
                    params.set('range', option.range);
                    params.set('metrics', cacheChannels);
                    const res = await api.get(`/rig/history?${params.toString()}`);
                    if (cancelled || runId !== historyPrefetchRunRef.current) return;
                    const points = (Array.isArray(res.data) ? res.data : [])
                        .map(normalizeHistoryRow)
                        .filter(row => Number.isFinite(row.timestamp))
                        .filter(row => !isZeroedDisconnectedPoint(row.values, row.depth));
                    historyCacheRef.current.set(cacheKey, { loadedAt: Date.now(), points });
                    if (historyCacheRef.current.size > 16) {
                        historyCacheRef.current.delete(historyCacheRef.current.keys().next().value);
                    }
                } catch {
                    // The active range continues to work even if a warm-up fails.
                }
            }
        };
        // Let the selected view and live-value request take priority first.
        const timer = setTimeout(() => { void warmHistory(); }, 1000);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [customRange, historyChannels, normalizeHistoryRow, timeWinIdx]);
    // ---- Live point ingestion (shared socket) ----
    const ingest = useCallback((payload, options: any = {}) => {
        if (typeof payload === 'string') {
            try {
                payload = JSON.parse(payload);
            } catch {
                return false;
            }
        }
        const tsRaw = payload?._meta?.ts
            ?? payload?._broadcast_time
            ?? payload?._time
            ?? payload?._source_time
            ?? payload?.time
            ?? payload?.timestamp;
        const parsedTs = Number.isFinite(Number(tsRaw)) ? Number(tsRaw) : new Date(tsRaw).getTime();
        const ts = Number.isFinite(parsedTs) ? parsedTs : Date.now();
        if (!customRange && !options.allowOlder && Number.isFinite(latestAcceptedTimestampRef.current) && latestAcceptedTimestampRef.current > 0 && ts < latestAcceptedTimestampRef.current) {
            return false;
        }
        if (!customRange) {
            setTelemetryMeta({
                sourceTime: payload?._source_time ?? payload?._time ?? ts,
                serverTime: payload?._server_time ?? Date.now(),
                stale: Boolean(payload?._stale),
                transport: options.transport || 'poll'
            });
        }
        const values: any = {};
        Object.keys(payload || {}).forEach(measurement => {
            const block = payload[measurement];
            if (block && typeof block === 'object') {
                Object.keys(block).forEach(field => {
                    const nextValue = numericOrNull(block[field]);
                    if (nextValue != null) values[`${measurement}.${field}`] = nextValue;
                });
            } else if (!measurement.startsWith('_')) {
                const nextValue = numericOrNull(block);
                if (nextValue != null) values[measurement] = nextValue;
            }
        });
        historyChannels.forEach(id => {
            if (id in values) values[id] = numericOrNull(values[id]);
            else if (EDR_HISTORY_VALUE_ALIASES[id]) values[id] = firstNumericValue(values, EDR_HISTORY_VALUE_ALIASES[id]);      // the same names history is read under
        });
        applyDepthAliases(values);
        const depth = numericOrNull(values[DEPTH_INDEX_METRIC] ?? values['drilling.bit_depth'] ?? values.Depth ?? values.BitDepth);
        if (!payload?._stale) {
            setLiveValues(values);
        }
        if (!customRange && Number.isFinite(ts)) {
            latestAcceptedTimestampRef.current = Math.max(latestAcceptedTimestampRef.current || 0, ts);
        }
        setData(prev => {
            if (!customRange && payload?._stale) {
                return prev;
            }
            const point = { timestamp: ts, depth, values };
            return mergePoints(prev, [point]);
        });
        return true;
    }, [customRange, historyChannels, mergePoints]);

    useEffect(() => {
        fetchHistory();
        getRigData()
            .then((latest) => {
                if (latest && Object.keys(latest).length) ingest(latest);
            })
            .catch(() => { /* non-fatal */ });

    }, [fetchHistory, historyChannels, ingest]);

    useEffect(() => {
        // A period that has ended does not change any more; only one that reaches into the present is read again.
        if (!customRange || customRange.stop < serverNow() - 60000) return undefined;
        const timer = setInterval(() => {
            fetchHistory();
        }, 3000);
        return () => clearInterval(timer);
    }, [customRange, fetchHistory]);
    useEffect(() => {
        if (customRange) return undefined;
        let disposed = false;
        const pollLatest = async () => {
            if (disposed) return;
            if (latestPollInFlightRef.current) return;
            latestPollInFlightRef.current = true;
            const reqId = ++latestPollSeqRef.current;
            try {
                const latest = await getRigData();   // shared with the header poller (one live request per tab)
                if (disposed || reqId !== latestPollSeqRef.current) return;
                if (latest && Object.keys(latest).length) ingest(latest, { transport: 'poll' });
            } catch {
                // non-fatal; next poll will retry
            } finally {
                if (reqId === latestPollSeqRef.current) {
                    latestPollInFlightRef.current = false;
                }
            }
        };
        void pollLatest();
        const timer = setInterval(() => {
            void pollLatest();
        }, 1000);
        return () => {
            disposed = true;
            latestPollSeqRef.current += 1;
            latestPollInFlightRef.current = false;
            clearInterval(timer);
        };
    }, [customRange, ingest]);
    // ---- Compute index domain + samples for the SVG ----
    const sorted = data; // already time-sorted
    const freshestSampleTs = useMemo(() => {
        for (let i = sorted.length - 1; i >= 0; i -= 1) {
            if (Number.isFinite(sorted[i]?.timestamp)) return sorted[i].timestamp;
        }
        return null;
    }, [sorted]);
    // Two independent signals say whether data is live:
    //  - the server's own _stale flag, judged on the rig clock against its own samples;
    //  - the age of the newest sample this browser holds.
    // A network client's history lags behind the rig PC's, so the second signal alone
    // reported STALE and blanked every readout while data was arriving normally.
    // Only call it stale when NEITHER signal says fresh.
    const isStaleData = useMemo(() => {
        if (customRange) return false;
        const serverSaysFresh = telemetryMeta.sourceTime != null && telemetryMeta.stale === false;
        const sampleIsFresh = Number.isFinite(freshestSampleTs)
            && (nowMs - freshestSampleTs) <= TELEMETRY_STALE_MS;
        return !serverSaysFresh && !sampleIsFresh;
    }, [customRange, freshestSampleTs, nowMs, telemetryMeta]);
    const displaySorted = useMemo(() => sorted, [sorted]);
    const maxDepth = useMemo(() => displaySorted.reduce((m, p) => (
        Number.isFinite(p.depth) ? Math.max(m, p.depth) : m
    ), 0), [displaySorted]);
    const { indexDomain, samples } = useMemo(() => {
        if (indexMode === 'depth') {
            // Bin samples into depth buckets; keep last sample per bin.
            const bins = new Map();
            displaySorted.forEach(p => {
                if (!Number.isFinite(p.depth)) return;
                const key = Math.round(p.depth / DEPTH_BIN_M);
                bins.set(key, { depth: key * DEPTH_BIN_M, timestamp: p.timestamp, values: p.values });
            });
            const binned = Array.from(bins.values()).sort((a, b) => a.depth - b.depth);
            const span = DEPTH_SPANS[depthSpanIdx]?.m ?? 100;
            // Bottom of window = deepest minus scroll; depth increases downward.
            const bottom = Math.max(span, maxDepth - scrollOffset);
            const top = bottom - span;
            return {
                indexDomain: [top, bottom],
                samples: binned.filter(p => p.depth >= top && p.depth <= bottom)
            };
        }
        // Time mode: in live view the window follows the real current clock so
        // the axis keeps moving and PLC-disconnected periods show as a true gap.
        const bottom = (customRange ? customRange.stop : nowMs) - scrollOffset;
        const top = bottom - timeWindowMs;
        return {
            indexDomain: [top, bottom],
            samples: displaySorted.filter(p => p.timestamp >= top && p.timestamp <= bottom)
        };
    }, [customRange, displaySorted, indexMode, depthSpanIdx, maxDepth, nowMs, scrollOffset, timeWindowMs]);
    const latestValues = useMemo(() => (samples.length ? samples[samples.length - 1].values : {}), [samples]);
    const liveLatestValues = useMemo(() => {
        if (isStaleData) {
            // No reading is NOT a reading of zero. fmtValue renders null as a dash.
            const blanks = {};
            historyChannels.forEach(id => { blanks[id] = null; });
            return blanks;
        }
        // Prefer the latest PLC response. The chart data may represent a
        // selected historical range and must not make the top band flicker.
        return Object.keys(liveValues).length ? liveValues : latestValues;
    }, [historyChannels, isStaleData, latestValues, liveValues]);

    // ---- Index axis ticks ----
    const axisTicks = useMemo(() => {
        const [a, b] = indexDomain;
        const count = 6;
        const showDate = indexMode === 'time' && Math.abs(b - a) >= 24 * 60 * 60 * 1000;
        return Array.from({ length: count + 1 }, (_, i) => {
            const frac = i / count;
            const v = a + frac * (b - a);
            const label = indexMode === 'depth'
                ? `${Math.round(v)}`
                : showDate
                    ? fmtAxisDateTime(v)
                    : new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
            return { frac, label };
        });
    }, [indexDomain, indexMode]);

    // ---- Scroll handlers ----
    // One "page" of the visible window; a single rail click moves a half-window.
    const windowLen = indexMode === 'depth'
        ? (DEPTH_SPANS[depthSpanIdx]?.m ?? 100)
        : timeWindowMs;
    const scrollStep = windowLen * 0.5;            // single rail click = half window
    // Smaller increments for continuous (wheel / press-and-hold) scrolling so the
    // motion is smooth rather than jumpy.
    const wheelStep = windowLen * 0.12;            // per wheel notch
    const holdStep = windowLen * 0.06;             // per rAF tick while a button is held

    // Clamp helper: offset can never go below 0 — that is the live edge, so we
    // never scroll into the future. (Scrolling back is bounded by the buffer.)
    const clampOffset = useCallback((next) => Math.max(0, next), []);

    const scrollByAmount = useCallback((delta) => {
        // delta > 0 = back into history (older/shallower); < 0 = toward live.
        setScrollOffset(o => clampOffset(o + delta));
    }, [clampOffset]);

    const scrollBack = useCallback(() => scrollByAmount(scrollStep), [scrollByAmount, scrollStep]);   // older / shallower
    const scrollFwd = useCallback(() => scrollByAmount(-scrollStep), [scrollByAmount, scrollStep]);    // newer / deeper

    // --- Mouse-wheel continuous scroll (non-passive so we can preventDefault) ---
    const stripAreaRef = useRef(null);
    const wheelStepRef = useRef(wheelStep);
    wheelStepRef.current = wheelStep;
    useEffect(() => {
        const el = stripAreaRef.current;
        if (!el) return undefined;
        const onWheel = (e) => {
            // Block the page from scrolling while the pointer is over the strips.
            e.preventDefault();
            // wheel up (deltaY < 0) => back into history; wheel down => toward live.
            const dir = e.deltaY < 0 ? 1 : -1;
            setScrollOffset(o => clampOffset(o + dir * wheelStepRef.current));
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [clampOffset]);
    useEffect(() => {
        const onDocumentPointerMove = (e) => {
            const el = stripAreaRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            const withinX = e.clientX >= rect.left && e.clientX <= rect.right;
            const withinY = e.clientY >= rect.top && e.clientY <= rect.bottom;
            if (!withinX || !withinY) {
                clearSharedCursor();
            }
        };
        window.addEventListener('pointermove', onDocumentPointerMove, true);
        return () => window.removeEventListener('pointermove', onDocumentPointerMove, true);
    }, [clearSharedCursor]);

    // --- Press-and-hold continuous scroll on the rail buttons ---
    // While held, repeat a small step each animation frame; a plain click still
    // performs exactly one half-window step (handled by the rail's onClick).
    const holdRafRef = useRef(0);
    const heldMovedRef = useRef(false); // did the hold actually scroll continuously?
    const holdStepRef = useRef(holdStep);
    holdStepRef.current = holdStep;
    const startHold = useCallback((dir) => {
        if (holdRafRef.current) return;
        heldMovedRef.current = false;
        let frames = 0;
        const tick = () => {
            frames += 1;
            // brief grace period so a quick click is handled solely by onClick
            if (frames > 12) {
                heldMovedRef.current = true;
                setScrollOffset(o => clampOffset(o + dir * holdStepRef.current));
            }
            holdRafRef.current = requestAnimationFrame(tick);
        };
        holdRafRef.current = requestAnimationFrame(tick);
    }, [clampOffset]);
    const stopHold = useCallback(() => {
        if (holdRafRef.current) { cancelAnimationFrame(holdRafRef.current); holdRafRef.current = 0; }
    }, []);
    useEffect(() => () => { if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current); }, []);

    // Rail click = one step, BUT swallow the click that ends a press-and-hold so
    // releasing after a continuous scroll doesn't tack on an extra half-window jump.
    const clickBack = useCallback(() => {
        if (heldMovedRef.current) { heldMovedRef.current = false; return; }
        scrollBack();
    }, [scrollBack]);
    const clickFwd = useCallback(() => {
        if (heldMovedRef.current) { heldMovedRef.current = false; return; }
        scrollFwd();
    }, [scrollFwd]);

    // Drag on the axis to scroll.
    const onAxisPointerDown = (e) => {
        dragRef.current = { y: e.clientY, offset: scrollOffset };
        e.currentTarget.setPointerCapture?.(e.pointerId);
    };
    const onAxisPointerMove = (e) => {
        if (!dragRef.current) return;
        const dy = e.clientY - dragRef.current.y;
        const el = e.currentTarget;
        const pxH = el.clientHeight || 1;
        const [a, b] = indexDomain;
        const perPx = (b - a) / pxH;
        // dragging DOWN reveals older data (increase offset)
        const next = dragRef.current.offset + dy * perPx;
        setScrollOffset(Math.max(0, next));
    };
    const onAxisPointerUp = () => { dragRef.current = null; };

    const updateStrip = useCallback((index, nextStrip) => {
        setStrips(prev => prev.map((s, i) => (i === index ? nextStrip : s)));
    }, []);

    const liveAtBottom = scrollOffset <= (indexMode === 'depth' ? 0.01 : 1000);
    const jumpToLive = useCallback(() => setScrollOffset(0), []);

    // ---------------- Render ----------------

    const axisWidth = isCompact ? 44 : 56;
    const bottomH = isCompact ? 64 : 96;          // fixed variables-block height
    const headerH = isCompact ? 22 : 26;          // per-strip header row height
    // Top/bottom offsets so the index axis, scroll rails and left depth band line
    // up with the chart area: top offset = strip header height, bottom = variables block.
    const railTop = headerH + 4;
    const railBottom = bottomH + 4;
    const showLeftDepth = !isCompact;
    const showTopReadouts = !hmiMode && !isCompact && readouts.length > 0;

    const holeDepthVal = firstNumericValue(
        liveLatestValues,
        [HOLE_DEPTH_METRIC, 'Depth', 'DEPTH', 'HoleDepth', 'HOLE_DEPTH']
    );
    const bitDepthVal = firstNumericValue(
        liveLatestValues,
        [BIT_DEPTH_METRIC, 'BitDepth', 'BITDEPTH', 'BIT_DEPTH', 'Bit_Position', 'BIT_POSITION']
    );

    return (
        <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0, color: text }}>
            {/* Toolbar */}
            {showToolbar && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1.4 }}>
                <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={indexMode}
                    onChange={(_, v) => v && setIndexMode(v)}
                    sx={{
                        '& .MuiToggleButton-root': {
                            color: hmiMode ? '#dbeafe' : subText,
                            borderColor: border,
                            px: hmiMode ? 1.7 : 1.25,
                            py: hmiMode ? 0.75 : 0.4,
                            textTransform: 'none',
                            fontWeight: 900,
                            fontSize: hmiMode ? 14 : undefined,
                            bgcolor: hmiMode ? '#050505' : 'transparent'
                        },
                        '& .Mui-selected': {
                            color: `${hmiMode ? '#001014' : accent} !important`,
                            bgcolor: `${hmiMode ? accent : `${accent}22`} !important`
                        }
                    }}
                >
                    <ToggleButton value="time"><Clock size={15} style={{ marginRight: 6 }} /> Time</ToggleButton>
                    <ToggleButton value="depth"><Ruler size={15} style={{ marginRight: 6 }} /> Depth</ToggleButton>
                </ToggleButtonGroup>

                <Box sx={{ flexWrap: 'wrap', display: 'flex', gap: 0.5, alignItems: 'center' }}>
                    {indexMode === 'time' && (
                        <>
                            <IconButton
                                size="small"
                                onClick={() => {
                                    if (customRange) setCustomRange(null);
                                    setScrollOffset(0);
                                    setTimeWinIdx(prev => Math.max(0, prev - 1));
                                }}
                                disabled={timeWinIdx <= 0}
                                sx={{
                                    color: hmiMode ? '#dbeafe' : subText,
                                    border: `1px solid ${border}`,
                                    borderRadius: 1,
                                    bgcolor: hmiMode ? '#050505' : 'transparent',
                                    p: hmiMode ? 0.8 : 0.55
                                }}
                            >
                                <Plus size={15} />
                            </IconButton>
                            <IconButton
                                size="small"
                                onClick={() => {
                                    if (customRange) setCustomRange(null);
                                    setScrollOffset(0);
                                    setTimeWinIdx(prev => Math.min(TIME_WINDOWS.length - 1, prev + 1));
                                }}
                                disabled={timeWinIdx >= TIME_WINDOWS.length - 1}
                                sx={{
                                    color: hmiMode ? '#dbeafe' : subText,
                                    border: `1px solid ${border}`,
                                    borderRadius: 1,
                                    bgcolor: hmiMode ? '#050505' : 'transparent',
                                    p: hmiMode ? 0.8 : 0.55
                                }}
                            >
                                <Minus size={15} />
                            </IconButton>
                        </>
                    )}
                    {(indexMode === 'time' ? TIME_WINDOWS : DEPTH_SPANS).map((opt, i) => {
                        const active = indexMode === 'time' ? (!customRange && i === timeWinIdx) : i === depthSpanIdx;
                        return (
                            <Button
                                key={opt.label}
                                size="small"
                                onClick={() => {
                                    if (indexMode === 'time') {
                                        setCustomRange(null);
                                        setScrollOffset(0);
                                        setTimeWinIdx(i);
                                    } else {
                                        setDepthSpanIdx(i);
                                    }
                                }}
                                sx={{
                                    minWidth: 36, px: 0.75, textTransform: 'none', fontWeight: 800,
                                    fontSize: hmiMode ? 14 : undefined,
                                    minHeight: hmiMode ? 34 : undefined,
                                    color: active ? (hmiMode ? '#001014' : theme.palette.getContrastText(accent)) : (hmiMode ? '#dbeafe' : subText),
                                    bgcolor: active ? accent : 'transparent',
                                    border: `1px solid ${border}`,
                                    '&:hover': { bgcolor: active ? accent : `${accent}18` }
                                }}
                            >
                                {opt.label}
                            </Button>
                        );
                    })}
                </Box>

                {indexMode === 'time' && (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, ml: 0.5 }}>
                        <Button
                            size="small"
                            onClick={() => setCustomTimeOpen(true)}
                            sx={{
                                minHeight: hmiMode ? 34 : 32,
                                px: 1.2,
                                textTransform: 'uppercase',
                                fontWeight: 900,
                                fontSize: hmiMode ? 12 : undefined,
                                color: customRange ? '#001014' : (hmiMode ? '#dbeafe' : subText),
                                bgcolor: customRange ? accent : 'transparent',
                                border: `1px solid ${customRange ? accent : border}`,
                                '&:hover': { bgcolor: customRange ? accent : `${accent}18` }
                            }}
                        >
                            Custom
                        </Button>
                    </Box>
                )}

                <Box sx={{ flex: 1 }} />

                <Button
                    size="small"
                    onClick={() => setExportOpen(true)}
                    startIcon={<Download size={18} />}
                    sx={{
                        textTransform: 'uppercase',
                        fontWeight: 900,
                        fontSize: hmiMode ? 14 : undefined,
                        py: hmiMode ? 0.8 : 0.2,
                        px: hmiMode ? 1.5 : 1,
                        color: hmiMode ? '#dbeafe' : subText,
                        border: `1px solid ${border}`,
                        bgcolor: hmiMode ? '#050505' : 'transparent',
                        '&:hover': { color: accent, borderColor: accent, bgcolor: `${accent}12` }
                    }}
                >
                    Export
                </Button>

                {/* LIVE indicator + jump-to-live affordance. Scrolling lives on the side rails. */}
                {liveAtBottom ? (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6 }}>
                        <Radio size={13} color={isStaleData ? '#f59e0b' : '#22c55e'} />
                        <Typography sx={{ color: isStaleData ? '#f59e0b' : '#22c55e', fontSize: '0.72rem', fontWeight: 900, letterSpacing: 0.5 }}>
                            {isStaleData ? 'PLC DISCONNECTED · STALE DATA' : 'LIVE'}
                        </Typography>
                    </Box>
                ) : (
                    <MuiTooltip title="Jump to live">
                        <Button
                            size="small"
                            onClick={jumpToLive}
                            startIcon={<Radio size={13} />}
                            sx={{
                                textTransform: 'none', fontWeight: 800, py: 0.2, px: 1,
                                color: subText, border: `1px solid ${border}`,
                                '&:hover': { color: '#22c55e', borderColor: '#22c55e' }
                            }}
                        >
                            {indexMode === 'depth'
                                ? `${Math.round(indexDomain[0])}–${Math.round(indexDomain[1])} m · live`
                                : 'Scrolled back · live'}
                        </Button>
                    </MuiTooltip>
                )}
            </Box>
            )}
            {/* Top band (full mode): left depth tiles spacer + configurable readout row. */}
            {showTopReadouts && (
                <Box sx={{ display: 'flex', alignItems: 'stretch', gap: 0.75, mb: 1 }}>
                    {showLeftDepth && (
                        /* Spacer aligning the top readout row with the strips column:
                           depth track (132) + gap + left scroll rail (~30) + gap. */
                        <Box sx={{ flex: hmiMode ? '0 0 246px' : '0 0 176px', display: 'flex', alignItems: 'center', gap: 0.6, pl: 0.5 }}>
                            <Gauge size={16} color={subText} />
                            <Typography sx={{ color: subText, fontSize: '0.66rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                                Depth
                            </Typography>
                        </Box>
                    )}
                    <Box sx={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'stretch', gap: 0.75, overflowX: 'auto' }}>
                        {readouts.map((id) => (
                            <ReadoutTile
                                key={id}
                                id={id}
                                value={liveLatestValues?.[id]}
                                surface={panelBg}
                                border={border}
                                text={text}
                                subText={subText}
                                accent={accent}
                            />
                        ))}
                    </Box>
                    <Box sx={{ flex: '0 0 auto', display: 'flex', alignItems: 'center' }}>
                        <ReadoutsConfig
                            value={readouts}
                            onChange={setReadouts}
                            channels={configureChannels}
                            surface={panelBg}
                            border={border}
                            text={text}
                            subText={subText}
                            accent={accent}
                        />
                    </Box>
                </Box>
            )}
            {/* When no readouts selected, still expose the config control (full mode). */}
            {!hmiMode && !isCompact && readouts.length === 0 && (
                <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
                    <ReadoutsConfig
                        value={readouts}
                        onChange={setReadouts}
                        channels={configureChannels}
                        surface={panelBg}
                        border={border}
                        text={text}
                        subText={subText}
                        accent={accent}
                    />
                </Box>
            )}

            {/* Strip area */}
            <Box
                ref={stripAreaRef}
                onPointerLeave={clearSharedCursor}
                sx={{ flex: '1 1 auto', minHeight: 0, display: 'flex', gap: 0.75 }}
            >
                {/* Leftmost DEPTH track (full mode): header + depth-axis chart band + HOLE/BIT
                    depth bottom block, all sharing the strips' row metrics so it aligns exactly.
                    The depth/time axis is folded into this track's chart band. */}
                {showLeftDepth ? (
                    <DepthTrack
                        indexMode={indexMode}
                        indexDomain={indexDomain}
                        axisTicks={axisTicks}
                        samples={samples}
                        maxDepth={maxDepth}
                        holeDepthVal={holeDepthVal}
                        bitDepthVal={bitDepthVal}
                        headerH={headerH}
                        bottomH={bottomH}
                        chartBg={chartBg}
                        panelBg={panelBg}
                        border={border}
                        gridColor={gridColor}
                        text={text}
                        subText={subText}
                        accent={accent}
                        onPointerDown={onAxisPointerDown}
                        onPointerMove={onAxisPointerMove}
                        onPointerUp={onAxisPointerUp}
                    />
                ) : (
                    /* Compact mode: keep the slim standalone index axis (no depth track). */
                    <Box
                        onPointerDown={onAxisPointerDown}
                        onPointerMove={onAxisPointerMove}
                        onPointerUp={onAxisPointerUp}
                        onPointerLeave={onAxisPointerUp}
                        sx={{
                            flex: `0 0 ${axisWidth}px`,
                            bgcolor: panelBg,
                            border: `1px solid ${border}`,
                            borderRadius: 1,
                            position: 'relative',
                            cursor: 'ns-resize',
                            userSelect: 'none',
                            touchAction: 'none',
                            mt: `${railTop}px`,
                            mb: `${railBottom}px`
                        }}
                    >
                        <Typography sx={{ position: 'absolute', top: 4, left: 0, right: 0, textAlign: 'center', fontSize: '0.6rem', fontWeight: 800, color: subText, textTransform: 'uppercase' }}>
                            {indexMode === 'depth' ? 'm' : 'time'}
                        </Typography>
                        {axisTicks.map((t, i) => (
                            <Box key={i} sx={{ position: 'absolute', left: 0, right: 0, top: `${t.frac * 100}%`, transform: 'translateY(-50%)', px: 0.25 }}>
                                <Typography sx={{ fontSize: '0.55rem', color: subText, textAlign: 'center', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                    {t.label}
                                </Typography>
                            </Box>
                        ))}
                    </Box>
                )}

                {/* LEFT scroll rail */}
                <ScrollRail
                    onUp={clickBack}
                    onDown={clickFwd}
                    onHoldUp={() => startHold(1)}
                    onHoldDown={() => startHold(-1)}
                    onHoldStop={stopHold}
                    upTip={indexMode === 'depth' ? 'Shallower' : 'Older'}
                    downTip={indexMode === 'depth' ? 'Deeper' : 'Newer'}
                    downDisabled={liveAtBottom}
                    text={text}
                    border={border}
                    top={railTop}
                    bottom={railBottom}
                />

                {/* Strips */}
                <Box sx={{ flex: 1, minWidth: 0, display: 'flex', gap: 0.75 }}>
                    {strips.map((strip, si) => (
                        <Box key={si} sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                            {/* header */}
                            <Box sx={{ height: headerH, display: 'flex', alignItems: 'center', gap: 0.5, mb: '4px' }}>
                                <Typography sx={{ flex: 1, minWidth: 0, color: text, fontSize: isCompact ? '0.66rem' : '0.74rem', fontWeight: 900, textTransform: 'uppercase', letterSpacing: 0.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {strip.title}
                                </Typography>
                                <IconButton size="small" onClick={() => setConfigStrip(si)} sx={{ color: subText, p: 0.25 }} title="Configure track">
                                    <Settings size={isCompact ? 13 : 15} />
                                </IconButton>
                            </Box>
                            {/* chart */}
                            <Box sx={{ flex: '1 1 auto', minHeight: 0, bgcolor: chartBg, border: `1px solid ${border}`, borderRadius: 1, overflow: 'visible' }}>
                                <StripChart
                                    strip={strip}
                                    samples={samples}
                                    indexMode={indexMode}
                                    indexDomain={indexDomain}
                                    accentColor={accent}
                                    gridColor={gridColor}
                                    axisTextColor={subText}
                                    surface={panelBg}
                                    border={border}
                                    subText={subText}
                                    textColor={text}
                                    cursorFrac={sharedCursorFrac}
                                    onCursorMove={updateSharedCursor}
                                    onCursorLeave={clearSharedCursor}
                                    fallbackTooltipValues={liveLatestValues}
                                    includeCursorDate={Boolean(customRange) || (TIME_WINDOWS[timeWinIdx]?.ms >= 24 * 60 * 60 * 1000)}
                                />
                            </Box>
                            {/* fixed-height variables block */}
                            <StripVariables
                                strip={strip}
                                latest={liveLatestValues}
                                compact={isCompact}
                                surface={panelBg}
                                border={border}
                                subText={subText}
                            />
                        </Box>
                    ))}
                </Box>

                {/* RIGHT scroll rail (mirror of the left) — full mode only; compact keeps a single control. */}
                {!isCompact && (
                    <ScrollRail
                        onUp={clickBack}
                        onDown={clickFwd}
                        onHoldUp={() => startHold(1)}
                        onHoldDown={() => startHold(-1)}
                        onHoldStop={stopHold}
                        upTip={indexMode === 'depth' ? 'Shallower' : 'Older'}
                        downTip={indexMode === 'depth' ? 'Deeper' : 'Newer'}
                        downDisabled={liveAtBottom}
                        text={text}
                        border={border}
                        top={railTop}
                        bottom={railBottom}
                    />
                )}
            </Box>

            {/* Per-strip config dialog */}
            {configStrip != null && (
                <StripConfigDialog
                    open={configStrip != null}
                    onClose={() => setConfigStrip(null)}
                    strip={strips[configStrip]}
                    stripIndex={configStrip}
                    onSave={updateStrip}
                    channels={configureChannels}
                    surface={panelBg}
                    border={border}
                    text={text}
                    subText={subText}
                />
            )}
            <CustomTimeRangeDialog
                open={customTimeOpen}
                onClose={() => setCustomTimeOpen(false)}
                value={customRange}
                onApply={({ startText, endText, range }: { startText?: any; endText?: any; range?: any }) => {
                    setCustomStart(startText);
                    setCustomEnd(endText);
                    setCustomRange(range);
                    setTimeWinIdx(DEFAULT_TIME_WINDOW_INDEX);
                    setIndexMode('time');
                }}
                surface={panelBg}
                border={border}
                text={text}
                subText={subText}
                accent={accent}
            />
            <EdrExportDialog
                open={exportOpen}
                onClose={() => setExportOpen(false)}
                rows={sorted}
                channels={exportChannels}
                latestTimestamp={sorted.length ? sorted[sorted.length - 1].timestamp : Date.now()}
            />
        </Box>
    );
}
