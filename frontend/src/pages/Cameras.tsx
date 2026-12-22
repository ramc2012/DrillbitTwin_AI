import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Maximize2, Minimize2, Settings, Plus, Trash2, X, RotateCcw, ChevronDown } from 'lucide-react';
import api, { getRigHistory, getRigHistoryOrNull, getPreference, setPreference } from '../api';
import { useRealtimeData } from '../hooks/useRealtimeData';
import { FIELD, FIELDS, HISTORY_METRICS, selectedHistoryMetrics, unitInfo, normRows, gapMs, timeSegments, depthPasses, depthSegments, binSegments, penScale, niceTicks, decimate, num } from './cameraTrend';
import './Cameras.css';
import { serverNow } from '../clock';

// Rig camera + drilling dashboard: one rig-floor camera, verified stat values, equipment states from verified mappings
// only, and a vertical three-pen trend (time or depth). View only - nothing is sent to the PLC or to the camera.
// Values without a confirmed unit, unmapped equipment states and missing samples are shown as "—", never as zero.

const fmtv = (v, dp) => (v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp }));
const KIND_LABEL = { rtsp: 'Live video (RTSP)', snapshot: 'Snapshot picture (JPEG address)', mjpeg: 'MJPEG video address' };
const getTicket = async id => (await api.get(`/cameras/${id}/ticket`)).data.ticket;

// ---------------------------------------------------------------- players
function MjpegPlayer({ cam, onState }: { cam?: any; onState?: (...args: any[]) => void }) {
    const [src, setSrc] = useState('');
    const retry = useRef(null);
    const open = useCallback(async () => {
        clearTimeout(retry.current);
        try { setSrc(`/api/cameras/${cam.id}/mjpeg?t=${encodeURIComponent(await getTicket(cam.id))}&_=${Date.now()}`); onState('connecting'); }
        catch { onState('error', 'Camera not available'); retry.current = setTimeout(open, 8000); }
    }, [cam.id]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { open(); return () => { clearTimeout(retry.current); setSrc(''); }; }, [open]);
    if (!src) return null;
    return <img className="cam-media" src={src} alt={cam.name} onLoad={() => onState('live')}
        onError={() => { setSrc(''); onState('error', 'No signal - retrying'); retry.current = setTimeout(open, 5000); }} />;
}

const CODECS = ['avc1.640029', 'avc1.64002A', 'avc1.640033', 'avc1.4D401F', 'avc1.42E01E', 'hvc1.1.6.L153.B0', 'mp4a.40.2', 'mp4a.40.5', 'flac', 'opus'];

function MsePlayer({ cam, onState }: { cam?: any; onState?: (...args: any[]) => void }) {
    const vid = useRef(null);
    useEffect(() => {
        let closed = false, ws = null, ms = null, sb = null, queue = [], timer = null, url = '', last = 0, watch = null;
        const supported = () => (window.MediaSource ? CODECS.filter(c => MediaSource.isTypeSupported(`video/mp4; codecs="${c}"`)).join(',') : '');
        const cleanup = () => { try { ws && ws.close(); } catch { /* */ } ws = null; sb = null; queue = []; if (url) URL.revokeObjectURL(url); url = ''; };
        const again = (msg, wait = 5000) => { cleanup(); if (closed) return; onState('error', msg); timer = setTimeout(start, wait); };
        const pump = () => {
            const v = vid.current;
            if (!sb || sb.updating || !v) return;
            const b = v.buffered;
            if (b.length && v.currentTime - b.start(0) > 30) { try { sb.remove(b.start(0), v.currentTime - 10); return; } catch { /* */ } }
            if (!queue.length) return;
            try { sb.appendBuffer(queue.shift()); } catch { queue = []; }
            if (b.length) { const end = b.end(b.length - 1); if (end - v.currentTime > 1.5) v.currentTime = end - 0.3; }
        };
        async function start() {
            if (closed) return;
            if (!window.MediaSource || !supported()) { onState('error', 'This browser cannot play live video'); return; }
            onState('connecting');
            let t;
            try { t = await getTicket(cam.id); } catch { again('Camera not available', 8000); return; }
            if (closed) return;
            ms = new MediaSource();
            url = URL.createObjectURL(ms);
            vid.current.src = url;
            ms.addEventListener('sourceopen', () => {
                const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
                ws = new WebSocket(`${proto}://${window.location.host}/ws/camera/${cam.id}?t=${encodeURIComponent(t)}`);
                ws.binaryType = 'arraybuffer';
                ws.onopen = () => ws.send(JSON.stringify({ type: 'mse', value: supported() }));
                ws.onmessage = ev => {
                    if (typeof ev.data === 'string') {
                        let m: any = {};
                        try { m = JSON.parse(ev.data); } catch { return; }
                        if (m.type === 'mse') {
                            try { sb = ms.addSourceBuffer(m.value); sb.mode = 'segments'; sb.addEventListener('updateend', pump); }
                            catch { again('Video format not supported by this browser', 15000); }
                        } else if (m.type === 'error') again(m.value || 'Stream error', 10000);
                    } else { last = Date.now(); queue.push(ev.data); pump(); }
                };
                ws.onclose = () => { if (!closed) again('No signal - retrying'); };
            }, { once: true });
        }
        const v = vid.current;
        const playing = () => onState('live');
        v.addEventListener('playing', playing);
        start();
        // stalled stream (no video data for 10 s while connected): show it and reconnect
        watch = setInterval(() => { if (ws && ws.readyState === 1 && last && Date.now() - last > 10000) { last = 0; again('No video data - reconnecting', 2000); } }, 3000);
        return () => { closed = true; clearTimeout(timer); clearInterval(watch); v.removeEventListener('playing', playing); cleanup(); };
    }, [cam.id]); // eslint-disable-line react-hooks/exhaustive-deps
    return <video ref={vid} className="cam-media" autoPlay muted playsInline />;
}

// ---------------------------------------------------------------- settings (administrator)
const blank = () => ({ id: '', name: '', location: '', kind: 'rtsp', url: '', username: '', password: '', fps: 1, enabled: true, has_password: false });

export function CameraSettings({ cams, converter, onClose, onSaved }: { cams?: any; converter?: any; onClose?: (...args: any[]) => void; onSaved?: (...args: any[]) => void }) {
    const [rows, setRows] = useState(() => (cams.length ? cams.map(c => ({ ...c, password: '' })) : [blank()]));
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const set = (i, patch) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    const save = async () => {
        setBusy(true); setErr('');
        try { await api.put('/cameras', { cameras: rows.filter(r => r.name || r.url) }); onSaved(); }
        catch (e) { setErr(e.response?.data?.detail || e.message); }
        finally { setBusy(false); }
    };
    return <div className="cam-modal" role="dialog" aria-label="Camera settings">
        <div className="cam-dialog">
            <div className="cam-dialog-h"><b>Camera settings</b><button type="button" onClick={onClose} title="Close"><X size={18} /></button></div>
            <div className="cam-help">
                <p><b>Live video (RTSP)</b> needs the free converter <code>go2rtc.exe</code> in <code>runtime\go2rtc\</code> (then restart the application).
                    Status: {converter?.running ? <span className="ok">running ✓</span> : <span className="bad">not running</span>}. Without it, use <b>Snapshot picture</b> (works now, a few pictures per second).</p>
                <p>Typical addresses (use your camera IP; the sub-stream <code>…02</code> / <code>subtype=1</code> is lighter):
                    Hikvision <code>rtsp://IP:554/Streaming/Channels/102</code> · snapshot <code>http://IP/ISAPI/Streaming/channels/101/picture</code><br />
                    Dahua / CP Plus <code>rtsp://IP:554/cam/realmonitor?channel=1&amp;subtype=1</code> · snapshot <code>http://IP/cgi-bin/snapshot.cgi?channel=1</code></p>
                <p>Cameras are only viewed - nothing is changed on them. Passwords are stored encrypted and never shown again.</p>
            </div>
            <div className="cam-rows">
                {rows.map((r, i) => <div className="cam-row" key={r.id || `n${i}`}>
                    <label>Name<input value={r.name} placeholder="e.g. Rig floor" onChange={e => set(i, { name: e.target.value })} /></label>
                    <label>Location<input value={r.location || ''} placeholder="optional" onChange={e => set(i, { location: e.target.value })} /></label>
                    <label>Type<select value={r.kind} onChange={e => set(i, { kind: e.target.value })}>{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                    <label className="wide">Camera address<input value={r.url} placeholder={r.kind === 'rtsp' ? 'rtsp://192.168.1.64:554/Streaming/Channels/102' : 'http://192.168.1.64/ISAPI/Streaming/channels/101/picture'} onChange={e => set(i, { url: e.target.value })} /></label>
                    <label>Username<input value={r.username || ''} autoComplete="off" onChange={e => set(i, { username: e.target.value })} /></label>
                    <label>Password<input type="password" value={r.password} autoComplete="new-password" placeholder={r.has_password ? 'saved - leave empty to keep' : ''} onChange={e => set(i, { password: e.target.value })} /></label>
                    {r.kind === 'snapshot' ? <label>Pictures / s<input type="number" min="0.2" max="5" step="0.2" value={r.fps} onChange={e => set(i, { fps: e.target.value })} /></label> : <span />}
                    <label className="chk"><input type="checkbox" checked={r.enabled} onChange={e => set(i, { enabled: e.target.checked })} />Show</label>
                    <button type="button" className="cam-del" title="Remove camera" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
                </div>)}
                <button type="button" className="cam-add" onClick={() => setRows([...rows, blank()])}><Plus size={15} /> Add camera</button>
            </div>
            {err && <div className="cam-err">{err}</div>}
            <div className="cam-dialog-f"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="go" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save cameras'}</button></div>
        </div>
    </div>;
}

// ---------------------------------------------------------------- shared data (registry units, analytics config, live block speed)
export function useMeta() {
    const [meta, setMeta] = useState({ registry: null, cfg: null, saved: null, err: '' });
    useEffect(() => {
        let gone = false;
        Promise.allSettled([api.get('/rig/field-registry'), api.get('/analytics/config')]).then(([r, c]) => {
            if (gone) return;
            const cfg = c.status === 'fulfilled' ? c.value.data : null;
            setMeta({ registry: r.status === 'fulfilled' ? r.value.data.fields : {}, cfg: cfg?.effective || {},
                saved: (cfg?.revisions || []).find(x => x.status === 'active')?.payload || cfg?.active_revision?.payload || {},
                err: r.status === 'fulfilled' ? '' : 'Field registry not available' });
        });
        return () => { gone = true; };
    }, []);
    return meta;
}

const DEFAULT_PREFS = {
    camId: null, yMode: 'time', win: 30, depthSrc: 'Depth', depthPeriodH: 6, depthAuto: true, dFrom: '', dTo: '', bin: 0, binMethod: 'median',
    pens: [{ key: 'HookLoad', mode: 'auto', min: '', max: '' }, { key: 'StandpipePressure', mode: 'auto', min: '', max: '' }, { key: 'RPM', mode: 'auto', min: '', max: '' }],
};
const PEN_COLORS = ['#f5b324', '#22d3ee', '#c084fc'];
const PREF_KEY = 'camera_dashboard';

// key: saved-preference name (each page keeps its own camera choice, trend pens and ranges)
export function usePrefs(key = PREF_KEY) {
    const [prefs, setPrefs] = useState(() => { try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch { return DEFAULT_PREFS; } });
    const timer = useRef(null);
    useEffect(() => { getPreference(key).then(v => { if (v && typeof v === 'object') setPrefs(p => ({ ...p, ...v, pens: Array.isArray(v.pens) && v.pens.length === 3 ? v.pens : p.pens })); }); }, [key]);
    useEffect(() => () => clearTimeout(timer.current), []);
    const update = useCallback(patch => setPrefs(p => {
        const n = { ...p, ...(typeof patch === 'function' ? patch(p) : patch) };
        try { localStorage.setItem(key, JSON.stringify(n)); } catch { /* */ }
        clearTimeout(timer.current);
        timer.current = setTimeout(() => { setPreference(key, n).catch(() => { /* kept locally */ }); }, 1500);
        return n;
    }), [key]);
    return [prefs, update];
}

// ---------------------------------------------------------------- stat panels
// DAQ-10 channels (register name shown on each panel); values only with a confirmed unit
const STATS = [
    ['Hook Load', 'HookLoad', 'WOH', 'amber'], ['WOB', 'WOB', 'WOB'],
    ['Hook Position', 'BlockPosition', 'BH'], ['ROP', 'ROP', 'ROP'],
    ['Rotary Speed', 'RPM', 'RPM'], ['Torque', 'Torque', 'TORQUE'],
    ['Standpipe Pressure', 'StandpipePressure', 'STP_PRS', 'cyan'], ['Flow In', 'FlowRate', 'FLOW_IN'],
    ['Flow Out', 'FlowOutPercent', 'FLOW_OUT'], ['Total SPM', 'TotalSPM', 'TOT_SPM'],
    ['Pump 1', 'PUMP1', 'PUMP1'], ['Pump 2', 'PUMP2', 'PUMP2'],
    ['Trip Tank', 'TripTank1', 'TRIP_TNK'],
];

export function statValue(key, data, meta) {
    const { registry, cfg } = meta;
    if (!registry) return { v: null, unit: '', note: 'loading…' };
    const u = unitInfo(key, registry, cfg);
    if (!u.ok) return { v: null, unit: '', note: u.why };
    return { v: FIELD[key].get(data), unit: u.unit, dp: FIELD[key].dp };
}

function StatPanel({ label, tag, s, tone, stale }: { label?: any; tag?: any; s?: any; tone?: any; stale?: any }) {
    return <div className={`cd-stat${tone ? ` is-${tone}` : ''}${stale && s.v != null ? ' is-stale' : ''}`}>
        <div className="cd-stat-h"><b>{label}</b></div>
        <div className="cd-stat-m"><small>{s.unit || ' '}</small><em title="DAQ-10 register">{tag}</em></div>
        <div className="cd-stat-v">{s.v == null ? '—' : s.v.toFixed(s.dp ?? 1)}</div>
        {s.note && <div className="cd-stat-n" title={s.note}>{s.note}</div>}
    </div>;
}

// ---------------------------------------------------------------- camera (one)
export function CameraPanel({ info, prefs, setPrefs, onEdit }: { info?: any; prefs?: any; setPrefs?: any; onEdit?: (...args: any[]) => void }) {
    const ref = useRef(null);
    const [st, setSt] = useState({ s: 'connecting', msg: '' });
    const [fs, setFs] = useState(false);
    const onState = useCallback((s, msg = '') => setSt(x => (x.s === s && x.msg === msg ? x : { s, msg })), []);
    const cams = (info?.cameras || []).filter(c => c.enabled);
    const cam = cams.find(c => c.id === prefs.camId) || cams[0] || null;
    useEffect(() => { const f = () => setFs(document.fullscreenElement === ref.current); document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f); }, []);
    useEffect(() => { setSt({ s: 'connecting', msg: '' }); }, [cam?.id]);
    const toggleFs = () => { if (document.fullscreenElement) document.exitFullscreen?.(); else ref.current?.requestFullscreen?.(); };
    const Player = cam?.kind === 'rtsp' ? MsePlayer : MjpegPlayer;
    const label = !cam ? 'NOT SET UP' : st.s === 'live' ? 'LIVE' : st.s === 'connecting' ? 'CONNECTING' : 'NO SIGNAL';
    return <section className={`cd-cam${fs ? ' is-fs' : ''}`} ref={ref}>
        <header className="cd-cam-h">
            <b>{cam ? cam.name : 'Rig floor camera'}</b>
            {cams.length > 1 && <select value={cam?.id || ''} onChange={e => setPrefs({ camId: e.target.value })} title="Choose camera">{cams.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
            <span className="cd-sp" />
            <span className={`cd-live is-${cam ? st.s : 'none'}`}><i />{label}</span>
            {info?.can_edit && <button type="button" onClick={onEdit} title="Camera settings"><Settings size={17} /></button>}
            <button type="button" onClick={toggleFs} title={fs ? 'Exit full screen' : 'Full screen'} disabled={!cam}>{fs ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</button>
        </header>
        <div className="cd-cam-body">
            {cam ? <Player key={cam.id} cam={cam} onState={onState} /> : null}
            {(!cam || st.s !== 'live') && <div className="cam-overlay"><Camera size={34} />
                <span>{!info ? 'Loading camera…' : !cam ? 'No camera configured' : st.s === 'connecting' ? 'Connecting…' : st.msg || 'No signal - reconnecting'}</span>
                {!cam && info?.can_edit && <button type="button" className="cd-btn go" onClick={onEdit}><Plus size={14} /> Add camera</button>}
                {!cam && info && !info.can_edit && <small>Ask the administrator to add the rig-floor camera.</small>}</div>}
        </div>
    </section>;
}

// ---------------------------------------------------------------- history loading
function useHistory(prefs, custom, live, selectedHistoryOnly = false, plotPx = 600) {
    const [state, setState] = useState({ rows: [], loading: true, err: '', res: null });
    const [nonce, setNonce] = useState(0);
    const sameKey = useRef('');
    const depth = prefs.yMode === 'depth';
    // the trend runs top to bottom: it can show at most one sample per pixel row. The server is asked for that many
    // (plus half again, so short windows keep their detail) and does the averaging, so nothing is thinned here.
    const points = Math.max(200, Math.round((plotPx * 1.5) / 200) * 200);
    // only the three pens on screen when the caller asks for it (Drilling Overview), otherwise every trend field
    const fields = selectedHistoryOnly ? selectedHistoryMetrics(prefs.pens) : HISTORY_METRICS;
    const metrics = fields.join(',');
    const key = (depth ? `d:${prefs.depthPeriodH}` : `t:${prefs.win}`) + `:${custom?.from || ''}:${custom?.to || ''}:${points}:${metrics}`;
    useEffect(() => {
        let gone = false;
        const sameWindow = sameKey.current === key; sameKey.current = key;
        setState(s => ({ ...s, loading: true, err: '' }));
        const req = custom?.from && custom?.to
            ? api.get('/rig/history-range', { params: { start: new Date(custom.from).toISOString(), stop: new Date(custom.to).toISOString(), metrics, points } }).then(r => r.data || [])
            : depth ? api.get('/rig/history-range', { params: { start: new Date(serverNow() - prefs.depthPeriodH * 3600e3).toISOString(), stop: new Date(serverNow()).toISOString(), metrics, points } }).then(r => r.data || [])
                : getRigHistoryOrNull(`-${prefs.win}m`, fields, points).then(r => { if (r == null) throw new Error('History not available'); return r; });
        req.then(raw => {
            if (gone) return;
            const iv = (raw || []).map(r => r._interval_ms).find(x => typeof x === 'number');
            setState({ rows: normRows(raw).slice(-6000), loading: false, err: '', res: iv || 0 });
        }).catch(e => {
            // a failed request keeps the trend already drawn (same window); the message shows only when nothing is drawn
            if (!gone) setState(st => (st.rows.length && sameWindow ? { ...st, loading: false } : { rows: [], loading: false, err: e?.response?.data?.detail || 'History not available', res: null }));
        });
        return () => { gone = true; };
    }, [key, nonce]); // eslint-disable-line react-hooks/exhaustive-deps
    // live samples are appended (time mode preset windows only) - never inserted out of order
    useEffect(() => {
        if (depth || custom?.from || !live || live._stale) return;
        const t = Date.parse(live._source_time || '');
        if (!Number.isFinite(t)) return;
        setState(s => (s.rows.length && t <= s.rows[s.rows.length - 1].t ? s : { ...s, rows: [...s.rows, { t, r: live }].slice(-6000) }));
    }, [live, depth, custom?.from]);
    return { ...state, reload: () => setNonce(n => n + 1) };
}

// ---------------------------------------------------------------- vertical three-pen trend
function useSize(ref) {
    const [sz, setSz] = useState({ w: 300, h: 300 });
    useEffect(() => {
        const el = ref.current; if (!el) return undefined;
        const ro = new ResizeObserver(([e]) => setSz({ w: Math.max(120, e.contentRect.width), h: Math.max(120, e.contentRect.height) }));
        ro.observe(el); return () => ro.disconnect();
    }, [ref]);
    return sz;
}
const G = 54; // left gutter for the vertical axis - the pen scale rows use the same offset so they align with the plot
const tfmt = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const tfmtS = t => new Date(t).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit', month: 'short' });
const localInput = t => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function TrendPanel({ data, meta, prefs, setPrefs, selectedHistoryOnly = false }: { data?: any; meta?: any; prefs?: any; setPrefs?: any; selectedHistoryOnly?: boolean }) {
    const [custom, setCustom] = useState(null);
    const [draft, setDraft]: any = useState<any>({ from: '', to: '' });
    const [live, setLive] = useState(true);
    const [view, setView] = useState(null);         // [top, bottom] of the vertical domain when zoomed / panned
    const [cursor, setCursor] = useState(null);     // vertical position in domain units
    const [passSel, setPassSel] = useState('moving');
    const [rangeOpen, setRangeOpen] = useState(null);
    const [dDraft, setDDraft] = useState({ from: prefs.dFrom, to: prefs.dTo });
    const plotRef = useRef(null);
    const { w, h } = useSize(plotRef);
    const hist = useHistory(prefs, custom, data, selectedHistoryOnly, h);
    const rows = hist.rows;
    const depth = prefs.yMode === 'depth';
    const units = useMemo(() => prefs.pens.map(p => unitInfo(p.key, meta.registry, meta.cfg)), [prefs.pens, meta]);
    const PW = Math.max(40, w - G - 10);

    // ---- time mode
    const now = Date.now();
    const tWin = custom?.from ? [new Date(custom.from).getTime(), new Date(custom.to).getTime()] : [now - prefs.win * 60000, now];
    // ---- depth mode
    const passes = useMemo(() => (depth ? depthPasses(rows, prefs.depthSrc) : []), [rows, depth, prefs.depthSrc]);
    const shownPasses = useMemo(() => (passSel === 'all' ? passes : passSel === 'moving' ? passes.filter(p => p.dir !== 'static') : passes.filter(p => String(p.id) === passSel)), [passes, passSel]);
    const penSegs = useMemo(() => prefs.pens.map((p, i) => {
        if (!units[i]?.ok) return [];
        if (!depth) return timeSegments(rows, p.key);
        return shownPasses.flatMap(ps => binSegments(depthSegments(rows, ps, prefs.depthSrc, p.key), prefs.bin, prefs.binMethod));
    }), [rows, prefs.pens, units, depth, shownPasses, prefs.depthSrc, prefs.bin, prefs.binMethod]);
    const dExt = useMemo(() => {
        if (!depth) return null;
        let lo = Infinity, hi = -Infinity;
        for (const ps of shownPasses) for (const i of ps.idx) { const d = FIELD[prefs.depthSrc].get(rows[i].r); if (d != null) { if (d < lo) lo = d; if (d > hi) hi = d; } }
        return Number.isFinite(lo) ? (hi - lo < 1 ? [lo - 1, hi + 1] : [lo, hi]) : null;
    }, [depth, shownPasses, rows, prefs.depthSrc]);
    const dManual = !prefs.depthAuto && num(+prefs.dFrom) != null && num(+prefs.dTo) != null && +prefs.dTo > +prefs.dFrom ? [+prefs.dFrom, +prefs.dTo] : null;
    const base = depth ? (dManual || dExt) : tWin;
    const dom = view || base;
    const scales = penSegs.map((s, i) => penScale(prefs.pens[i], s));
    const y = v => (dom ? ((v - dom[0]) / (dom[1] - dom[0])) * h : 0);
    const x = (i, v) => { const sc = scales[i]; return sc ? G + ((v - sc[0]) / (sc[1] - sc[0])) * PW : G; };

    // ---- live follow: drop the explicit view when Live is on (time presets only)
    useEffect(() => { if (live && !depth && !custom) setView(null); }, [live, depth, custom, rows.length]);

    // ---- interaction
    const drag = useRef(null);
    const domAt = clientY => { const b = plotRef.current.getBoundingClientRect(); return dom[0] + ((clientY - b.top) / b.height) * (dom[1] - dom[0]); };
    const onWheel = e => {
        if (!dom) return;
        e.preventDefault();
        const c = domAt(e.clientY), f = e.deltaY > 0 ? 1.25 : 0.8;
        const nv = [c - (c - dom[0]) * f, c + (dom[1] - c) * f];
        if (nv[1] - nv[0] < (depth ? 0.5 : 20000)) return;
        setView(nv); setLive(false);
    };
    useEffect(() => { const el = plotRef.current; if (!el) return undefined; el.addEventListener('wheel', onWheel, { passive: false }); return () => el.removeEventListener('wheel', onWheel); });
    const onDown = e => { if (!dom) return; drag.current = { y: e.clientY, dom }; e.currentTarget.setPointerCapture?.(e.pointerId); };
    const onMove = e => {
        if (!dom) return;
        if (drag.current) {
            const b = plotRef.current.getBoundingClientRect(), d0 = drag.current.dom;
            const shift = ((e.clientY - drag.current.y) / b.height) * (d0[1] - d0[0]);
            if (Math.abs(e.clientY - drag.current.y) > 2) { setView([d0[0] - shift, d0[1] - shift]); setLive(false); }
            return;
        }
        setCursor(domAt(e.clientY));
    };
    const onUp = () => { drag.current = null; };
    const reset = () => { setView(null); if (!depth && !custom) setLive(true); };

    // ---- tooltip (values from ONE sample - the one nearest the cursor)
    const tip = useMemo(() => {
        if (cursor == null || !rows.length) return null;
        if (!depth) {
            let lo = 0, hi = rows.length - 1;
            while (hi - lo > 1) { const m = (lo + hi) >> 1; if (rows[m].t < cursor) lo = m; else hi = m; }
            const k = Math.abs(rows[lo].t - cursor) <= Math.abs(rows[hi].t - cursor) ? lo : hi;
            if (Math.abs(rows[k].t - cursor) > gapMs(rows)) return { t: cursor, gap: true };
            const r = rows[k].r;
            return { t: rows[k].t, at: rows[k].t, depth: FIELD.Depth.get(r), bit: FIELD.BitDepth.get(r), vals: prefs.pens.map((p, i) => (units[i]?.ok && !r._stale ? FIELD[p.key].get(r) : null)) };
        }
        let best = null;
        penSegs.forEach((segs, i) => segs.forEach(s => s.forEach(pt => { const dd = Math.abs(pt[0] - cursor); if (!best || dd < best.dd || (dd === best.dd && pt[2] > best.t)) best = { dd, d: pt[0], t: pt[2], n: pt[3] }; })));
        if (!best || best.dd > (dom[1] - dom[0]) * 0.03) return { d: cursor, gap: true };
        const vals = penSegs.map(segs => { let v = null, bt = -1; segs.forEach(s => s.forEach(pt => { if (pt[0] === best.d && Math.abs(pt[2] - best.t) < 1 && pt[2] > bt) { v = pt[1]; bt = pt[2]; } })); return v; });
        const pass = shownPasses.find(ps => best.t >= ps.t0 && best.t <= ps.t1);
        return { t: best.t, at: best.d, d: best.d, n: best.n, pass, vals };
    }, [cursor, rows, depth, penSegs, prefs.pens, units, shownPasses, dom]);

    // ---- drawing
    const path = (i, segs) => segs.map(s => decimate(s, 1500).map((p, k) => `${k ? 'L' : 'M'}${x(i, p[1]).toFixed(1)},${y(p[0]).toFixed(1)}`).join('')).join('');
    const yTicks = dom ? (depth ? niceTicks(dom[0], dom[1], Math.max(3, Math.floor(h / 55))) : (() => { const n = Math.max(3, Math.floor(h / 55)), st = (dom[1] - dom[0]) / n; return Array.from({ length: n + 1 }, (_, k) => dom[0] + k * st); })()) : [];
    const hasData = penSegs.some(s => s.length);
    const resNote = hist.res ? `history: ${hist.res / 1000 >= 1 ? `${Math.round(hist.res / 1000)} s` : `${hist.res} ms`} averages` : (rows.length ? 'raw samples' : '');
    const setPen = (i, patch) => setPrefs(p => ({ pens: p.pens.map((q, j) => (j === i ? { ...q, ...patch } : q)) }));

    return <section className="cd-trend">
        <header className="cd-trend-h">
            <b>Trend</b>
            <div className="cd-seg" title="Vertical axis">{[['time', 'Time'], ['depth', 'Depth']].map(([k, l]) => <button type="button" key={k} aria-pressed={prefs.yMode === k}
                onClick={() => { setPrefs({ yMode: k }); setView(null); setCursor(null); setCustom(null); setLive(k === 'time'); }}>{l}</button>)}</div>
            {!depth ? <>
                <div className="cd-seg">{[15, 30, 60].map(m => <button type="button" key={m} aria-pressed={!custom && prefs.win === m} onClick={() => { setCustom(null); setPrefs({ win: m }); setView(null); setLive(true); }}>{m === 60 ? '1h' : `${m}m`}</button>)}
                    <button type="button" aria-pressed={!!custom} onClick={() => { setDraft({ from: localInput(now - 3600e3), to: localInput(now) }); setCustom(c => c || { from: '', to: '' }); setLive(false); }}>Custom</button></div>
                <button type="button" className={`cd-livebtn${live && !custom ? ' is-on' : ''}`} disabled={!!custom} onClick={() => { setLive(true); setView(null); }} title="Follow incoming data">● Live</button>
            </> : <>
                <div className="cd-seg" title="Depth source">{[['Depth', 'Hole'], ['BitDepth', 'Bit']].map(([k, l]) => <button type="button" key={k} aria-pressed={prefs.depthSrc === k} onClick={() => { setPrefs({ depthSrc: k }); setPassSel('moving'); setView(null); }}>{l}</button>)}</div>
                <select className="cd-sel" value={prefs.depthPeriodH} onChange={e => { setPrefs({ depthPeriodH: +e.target.value }); setPassSel('moving'); setView(null); }} title="Data period searched for depth samples">
                    {[[6, 'last 6 h'], [24, 'last 24 h'], [72, 'last 3 days']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </>}
        </header>
        {!depth && custom && <div className="cd-row">
            <label>From<input type="datetime-local" value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })} /></label>
            <label>To<input type="datetime-local" value={draft.to} onChange={e => setDraft({ ...draft, to: e.target.value })} /></label>
            <button type="button" className="cd-btn go" disabled={!draft.from || !draft.to || new Date(draft.to) <= new Date(draft.from) || Date.parse(draft.to) - Date.parse(draft.from) > 3 * 86400e3}
                onClick={() => { setCustom({ ...draft }); setView(null); }}>Apply</button>
            <small>max 3 days</small>
        </div>}
        {depth && <div className="cd-row">
            <label className="chk"><input type="checkbox" checked={prefs.depthAuto} onChange={e => setPrefs({ depthAuto: e.target.checked })} />Auto</label>
            <label>From<input type="number" step="any" value={dDraft.from} disabled={prefs.depthAuto} placeholder="m" onChange={e => setDDraft({ ...dDraft, from: e.target.value })} /></label>
            <label>To<input type="number" step="any" value={dDraft.to} disabled={prefs.depthAuto} placeholder="m" onChange={e => setDDraft({ ...dDraft, to: e.target.value })} /></label>
            <button type="button" className="cd-btn go" disabled={prefs.depthAuto} onClick={() => { setPrefs({ dFrom: dDraft.from, dTo: dDraft.to }); setView(null); }}>Apply</button>
            <label>Bin<select value={prefs.bin} onChange={e => setPrefs({ bin: +e.target.value })}>{[[0, 'none'], [0.5, '0.5 m'], [1, '1 m'], [5, '5 m'], [10, '10 m'], [30, '30 m']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            {prefs.bin > 0 && <select value={prefs.binMethod} onChange={e => setPrefs({ binMethod: e.target.value })} title="Aggregation per depth bin"><option value="median">median</option><option value="mean">mean</option></select>}
            <label>Pass<select value={passSel} onChange={e => { setPassSel(e.target.value); setView(null); }}>
                <option value="moving">moving passes ({passes.filter(p => p.dir !== 'static').length}, each drawn separately)</option><option value="all">all incl. stationary ({passes.length})</option>
                {passes.slice(-60).reverse().map(p => <option key={p.id} value={String(p.id)}>{`P${p.id} ${p.dir === 'down' ? '↓' : p.dir === 'up' ? '↑' : '•'} ${p.d0.toFixed(1)}–${p.d1.toFixed(1)} m · ${tfmt(p.t0)}–${tfmt(p.t1)}`}</option>)}
            </select></label>
        </div>}

        <div className="cd-plot" ref={plotRef} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => { setCursor(null); drag.current = null; }} onDoubleClick={reset}>
            <svg width={w} height={h}>
                <rect x={G} y="0" width={PW} height={h} className="bg" />
                {yTicks.map((tv, k) => <g key={k}><line x1={G} x2={G + PW} y1={y(tv)} y2={y(tv)} className="grid" />
                    <text x={G - 6} y={Math.min(h - 3, Math.max(10, y(tv) + 4))} textAnchor="end">{depth ? tv.toFixed(tv % 1 ? 1 : 0) : tfmt(tv)}</text></g>)}
                {[0.25, 0.5, 0.75].map(f => <line key={f} x1={G + f * PW} x2={G + f * PW} y1="0" y2={h} className="grid" />)}
                <clipPath id="cdclip"><rect x={G} y="0" width={PW} height={h} /></clipPath>
                <g clipPath="url(#cdclip)">{penSegs.map((segs, i) => <path key={i} d={path(i, segs)} stroke={PEN_COLORS[i]} className="pen" />)}
                    {cursor != null && <line x1={G} x2={G + PW} y1={y(tip?.at ?? cursor)} y2={y(tip?.at ?? cursor)} className="cur" />}
                    {tip?.vals && tip.vals.map((v, i) => (v == null || !scales[i] ? null : <circle key={i} cx={x(i, v)} cy={y(tip.at)} r="4" fill={PEN_COLORS[i]} stroke="#0b1220" strokeWidth="1.5" />))}
                </g>
            </svg>
            <button type="button" className="cd-icon cd-reset" onPointerDown={e => e.stopPropagation()} onClick={reset} title={`Reset view (${depth ? 'depth increases downward' : 'newest at bottom'})`}><RotateCcw size={14} /></button>
            {!hasData && <div className="cd-empty">{hist.loading ? 'Loading history…' : hist.err ? hist.err
                : depth ? 'No valid depth history in this period' : units.some(u => u?.ok) ? 'No readings in this period' : 'Selected parameters have no confirmed unit'}</div>}
            {tip && !drag.current && <div className="cd-tip" style={{ top: Math.min(h - 120, Math.max(4, y(tip.at ?? tip.t ?? tip.d) + 10)) }}>
                {tip.gap ? <span className="muted">no data here (gap)</span> : <>
                    <div className="muted">{tfmtS(tip.t)}{tip.pass ? ` · pass P${tip.pass.id}` : ''}</div>
                    {!depth && (tip.depth != null || tip.bit != null) && <div className="muted">Hole {fmtv(tip.depth, 2)} m · Bit {fmtv(tip.bit, 2)} m</div>}
                    {depth && <div className="muted">{prefs.depthSrc === 'Depth' ? 'Hole' : 'Bit'} depth {fmtv(tip.d, 2)} m{prefs.bin ? ` (bin centre, ${prefs.binMethod} of ${tip.n})` : ''}</div>}
                    {prefs.pens.map((p, i) => <div key={i} style={{ color: PEN_COLORS[i] }}>{FIELD[p.key].label}: <b>{units[i]?.ok ? fmtv(tip.vals[i], FIELD[p.key].dp) : '—'}</b> {units[i]?.ok ? units[i].unit : ''}</div>)}
                </>}
            </div>}
        </div>

        <div className="cd-legend">{prefs.pens.map((p, i) => {
            const u = units[i]; const v = u?.ok && !data._stale ? FIELD[p.key].get(data) : null;
            return <div key={i} style={{ '--c': PEN_COLORS[i] }} title={u?.ok ? FIELD[p.key].label : `${FIELD[p.key].label}: ${u?.why || ''}`}>
                <label className="cd-pen"><i /><span>{FIELD[p.key].short}</span><ChevronDown size={13} />
                    <select value={p.key} onChange={e => setPen(i, { key: e.target.value, mode: 'auto', min: '', max: '' })} aria-label={`Pen ${i + 1} parameter`}>
                        {FIELDS.map(f => { const fu = unitInfo(f.key, meta.registry, meta.cfg); return <option key={f.key} value={f.key} disabled={!fu.ok && f.key !== p.key}>{f.label}{fu.ok ? '' : ` (${fu.why})`}</option>; })}
                    </select></label>
                <span className="cd-pv"><b>{u?.ok ? fmtv(v, FIELD[p.key].dp) : '—'}</b><small>{u?.ok ? u.unit : 'unit n/v'}</small></span>
                <button type="button" className="cd-range" onClick={() => setRangeOpen(rangeOpen === i ? null : i)} title="Scale range - click to change">
                    {scales[i] ? `${+scales[i][0].toFixed(4)} – ${+scales[i][1].toFixed(4)}` : 'no scale'}<em>{p.mode === 'manual' ? 'MAN' : 'AUTO'}</em></button>
                {rangeOpen === i && <div className="cd-range-pop">
                    <div className="cd-seg sm">{['auto', 'manual'].map(m => <button type="button" key={m} aria-pressed={p.mode === m}
                        onClick={() => setPen(i, m === 'manual' && scales[i] ? { mode: m, min: p.min === '' ? String(scales[i][0]) : p.min, max: p.max === '' ? String(scales[i][1]) : p.max } : { mode: m })}>{m === 'auto' ? 'Auto' : 'Manual'}</button>)}</div>
                    {p.mode === 'manual' && <div className="cd-range-in"><label>Min<input type="number" step="any" value={p.min} onChange={e => setPen(i, { min: e.target.value })} /></label>
                        <label>Max<input type="number" step="any" value={p.max} onChange={e => setPen(i, { max: e.target.value })} /></label>
                        {!(+p.max > +p.min) && <em>min must be below max</em>}</div>}
                    <button type="button" className="cd-btn" onClick={() => setRangeOpen(null)}>Done</button>
                </div>}
            </div>;
        })}</div>

        <footer className="cd-foot">{resNote}{depth && prefs.bin ? ` · depth bins ${prefs.bin} m, ${prefs.binMethod} per bin, per pass` : ''}{!live && !depth && !custom ? ' · paused (Live to follow)' : ''} · wheel = zoom, drag = pan, double-click = reset</footer>
    </section>;
}

// ---------------------------------------------------------------- page
export default function Cameras() {
    const { data: live } = useRealtimeData();
    const data = live || {};
    const meta = useMeta();
    const [prefs, setPrefs] = usePrefs();
    const [info, setInfo] = useState(null);
    const [edit, setEdit] = useState(false);
    const loadCams = useCallback(() => api.get('/cameras').then(r => setInfo(r.data)).catch(() => setInfo({ cameras: [], can_edit: false })), []);
    useEffect(() => { loadCams(); }, [loadCams]);
    const stale = !live || !!live._stale;
    return <div className="cd-page">
        <aside className="cd-stats">{STATS.map(([l, k, tag, tone]) => <StatPanel key={l} label={l} tag={tag} tone={tone} stale={stale} s={statValue(k, data, meta)} />)}</aside>
        <div className="cd-center">
            <CameraPanel info={info} prefs={prefs} setPrefs={setPrefs} onEdit={() => setEdit(true)} />
        </div>
        <TrendPanel data={data} meta={meta} prefs={prefs} setPrefs={setPrefs} />
        {stale && <div className="cd-stalebar">No live PLC data - values shown are the last received or "—"</div>}
        {edit && info && <CameraSettings cams={info.cameras} converter={info.converter} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); loadCams(); }} />}
    </div>;
}
