/**
 * useRealtimeData Hook - Real-Time Data Streaming (shared per browser tab)
 *
 * Every component that uses this hook shares ONE HTTP poller (/rig/latest) and ONE WebSocket
 * (/ws/realtime, via liveSocket.js). The poller runs at the fastest interval any mounted component
 * asked for and stops when the last component unmounts. Same return values as before.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { getRigData, peekRigData } from '../api';
import { availableTelemetry } from '../telemetry';
import { subscribeLive } from '../liveSocket';
import { pollDelay as planPollDelay } from './pollPlan';

const instances = new Map();        // id -> { pollingInterval, enableWebSocket }
const listeners = new Set();        // setState of mounted hook instances
let nextId = 1;
let pollTimer = null;
let pollEvery = null;
let liveUnsubscribe = null;
let lastSocketAt = 0;      // newest WebSocket telemetry message; the poll rate follows it (see pollPlan.js)

const cachedAtLoad = peekRigData();
const store = {
    raw: cachedAtLoad ? { ...cachedAtLoad, _quality: { ...(cachedAtLoad._quality || {}) } } : null,   // merged newest value of every field
    data: cachedAtLoad ? availableTelemetry(cachedAtLoad) : null,
    isConnected: !!cachedAtLoad && !cachedAtLoad._stale,
    connectionStatus: cachedAtLoad ? (cachedAtLoad._stale ? 'stale' : 'connected') : 'disconnected',
    messageCount: 0,
    failures: 0,
};

const stampOf = (q) => { const t = Date.parse(q?.timestamp || ''); return Number.isFinite(t) ? t : null; };
const isTelemetry = (m) => !!m && typeof m === 'object' && m._quality && typeof m._quality === 'object';

/**
 * Merge one telemetry message (HTTP poll or WebSocket push) into the per-field store.
 * A field is replaced only by an equal-or-newer sample of that field (by its own timestamp), so two delivery paths, a
 * late response or a message that lacks some fields never blank a value that is still fresh. Values are still shown
 * as unavailable once their own sample is older than the 10 s freshness limit (availableTelemetry), never as live.
 */
function mergeTelemetry(incoming) {
    if (!isTelemetry(incoming)) return false;
    if (!store.raw) { store.raw = { ...incoming, _quality: { ...incoming._quality } }; return true; }
    const raw = store.raw; const q = raw._quality || (raw._quality = {});
    const inT = Date.parse(incoming._time || '') || 0, curT = Date.parse(raw._time || '') || 0;
    for (const [key, value] of Object.entries(incoming)) {
        if (key === '_quality') continue;
        if (key.startsWith('_')) { if (inT >= curT) raw[key] = value; continue; }
        const nq = incoming._quality[key], oq = q[key];
        if (!nq) { if (value != null || !(key in raw)) raw[key] = value; continue; }   // units / labels without quality
        const ns = stampOf(nq), os = stampOf(oq);
        if (os == null || ns == null || ns > os || (ns === os && (value != null || raw[key] == null))) {
            raw[key] = value; q[key] = nq;
        }
    }
    if (inT < curT) raw._stale = raw._stale && incoming._stale;      // an older message never marks newer data stale
    return true;
}

function refreshView() {
    if (!store.raw) return false;
    store.data = availableTelemetry(store.raw);
    return Object.entries(store.data).some(([key, value]) => !key.startsWith('_') && typeof value === 'number' && Number.isFinite(value));
}

function emit() {
    const snapshot = { data: store.data, isConnected: store.isConnected, connectionStatus: store.connectionStatus, messageCount: store.messageCount };
    listeners.forEach((l: any) => l(snapshot));
}

async function poll() {
    let newData = null;
    try { newData = await getRigData(); } catch { newData = null; }
    if (!instances.size) return;
    if (newData && !newData.error && mergeTelemetry(newData)) {
        store.failures = 0;
        const any = refreshView();
        if (store.raw._stale) { store.isConnected = false; store.connectionStatus = 'stale'; }
        else if (any) {
            store.messageCount += 1; store.isConnected = true;
            store.connectionStatus = newData._quality_state === 'PARTIAL' ? 'partial' : 'connected';
        } else { store.isConnected = false; store.connectionStatus = 'missing'; }
    } else {
        // One slow or failed request does not blank the screen: values stay until their own samples are older than the
        // freshness limit (re-checked here against the current time), then they show as unavailable.
        store.failures += 1;
        const any = refreshView();
        if (store.failures >= 3 || !any) { store.isConnected = false; store.connectionStatus = 'error'; }
    }
    emit();
}

function onLiveMessage(message) {
    if (message?._type === 'central_message') {
        window.dispatchEvent(new CustomEvent('central_message_received', { detail: message }));
        return;
    }
    // The server labels every broadcast "realtime_data" (also alarms and setting changes): only messages that carry
    // per-field quality are telemetry.
    if (message?._type === 'realtime_data') lastSocketAt = Date.now();
    if (message?._type === 'realtime_data' && mergeTelemetry(message)) {
        if (refreshView()) { store.messageCount += 1; store.failures = 0; if (!store.raw._stale) { store.isConnected = true; if (store.connectionStatus === 'error' || store.connectionStatus === 'disconnected') store.connectionStatus = 'connected'; } }
        emit();
    }
}

function pollDelay() {
    return planPollDelay(pollEvery, lastSocketAt);
}

function schedulePoll() {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = pollEvery ? setTimeout(pollTick, pollDelay()) : null;
}

function pollTick() {
    pollTimer = null;
    const done = poll();
    const after = () => { if (pollEvery && instances.size) schedulePoll(); };
    if (done && typeof done.finally === 'function') done.finally(after); else after();
}

function reconcile() {
    // HTTP poller: fastest requested interval, slowed while the WebSocket delivers; stopped when nobody is mounted.
    const wanted = instances.size ? Math.min(...[...instances.values()].map((i) => i.pollingInterval)) : null;
    if (wanted !== pollEvery) {
        if (pollTimer) clearTimeout(pollTimer);
        pollTimer = null; pollEvery = wanted;
        if (wanted) { pollTick(); }
    }
    // Shared WebSocket while any mounted component wants it.
    const wantWs = [...instances.values()].some((i) => i.enableWebSocket);
    if (wantWs && !liveUnsubscribe) liveUnsubscribe = subscribeLive({ onMessage: onLiveMessage });
    if (!wantWs && liveUnsubscribe) { liveUnsubscribe(); liveUnsubscribe = null; }
}

export function useRealtimeData(options = {}) {
    const { pollingInterval = 2000, enabled = true, enableWebSocket = true }: any = options;
    const idRef = useRef(null);
    if (idRef.current == null) idRef.current = nextId++;
    const [snap, setSnap] = useState(() => ({ data: store.data, isConnected: store.isConnected, connectionStatus: store.connectionStatus, messageCount: store.messageCount }));
    const [active, setActive] = useState(true);

    useEffect(() => {
        if (!enabled || !active) return undefined;
        const id = idRef.current;
        listeners.add(setSnap);
        instances.set(id, { pollingInterval, enableWebSocket });
        setSnap({ data: store.data, isConnected: store.isConnected, connectionStatus: store.connectionStatus, messageCount: store.messageCount });
        reconcile();
        return () => {
            instances.delete(id);
            listeners.delete(setSnap);
            reconcile();
        };
    }, [enabled, active, pollingInterval, enableWebSocket]);

    const connect = useCallback(() => setActive(true), []);
    const disconnect = useCallback(() => setActive(false), []);

    return {
        data: snap.data,
        isConnected: active && enabled ? snap.isConnected : false,
        connectionStatus: active && enabled ? snap.connectionStatus : 'disconnected',
        latency: null,
        messageCount: snap.messageCount,
        connect,
        disconnect,
    };
}

// test hooks (no effect on the app)
export const __liveStoreTest = { mergeTelemetry, refreshView, store, reset: () => { store.raw = null; store.data = null; } };
