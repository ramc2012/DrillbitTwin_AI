import type { ReactNode } from 'react';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ClipboardList, Download, Info, RefreshCw, Settings2 } from 'lucide-react';
import { useRealtimeData } from '../../../hooks/useRealtimeData';
import { RANGE_OPTIONS, api, changeMode, downloadCsv, rangeParams, serverNow, useApiGet, useDisplayTz, useEffective, useRigRange, useSelection } from './rigApi';
import { EvidenceModal, TraceModal } from './sheetsDetails';
import { BROWSER_TZ, fmtTime } from './format';
import './rig.css';

export const RIG_TABS = [
    ['Overview', '/analytics'],
    ['Performance', '/analytics/drilling-performance'],
    ['Wellbore', '/analytics/wellbore'],
    ['Drillstring', '/analytics/drillstring'],
    ['Rig Performance', '/analytics/rig-performance'],
    ['Predictive', '/analytics/predictive'],
    ['Health', '/analytics/health'],
    ['Configure', '/analytics/configuration'],
];
// legacy addresses open the page that now contains their content
const ALIASES = { '/analytics/operations-time': '/analytics/drillstring', '/analytics/hydraulics-mud': '/analytics/wellbore', '/analytics/data-quality': '/analytics/health' };
export const EmbeddedContext = React.createContext(false);

export function SubTabs({ items }: { items?: any }) {
    const [params, setParams] = useSearchParams();
    const current = items.includes(params.get('tab')) ? params.get('tab') : items[0];
    return <div className="ra-subtab-row" role="tablist">{items.map(item => <button key={item} type="button" role="tab" aria-selected={current === item}
        className={current === item ? 'is-active' : ''} onClick={() => { const next = new URLSearchParams(params); next.set('tab', item); setParams(next, { replace: true }); }}>{item}</button>)}</div>;
}
export function useSubTab(items) {
    const [params] = useSearchParams();
    return items.includes(params.get('tab')) ? params.get('tab') : items[0];
}

function RangeControl() {
    const [sel, setSel]: any = useRigRange();
    const [open, setOpen] = useState(false);
    const [start, setStart] = useState('');
    const [stop, setStop] = useState('');
    const [error, setError] = useState('');
    const local = ms => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const apply = event => {
        event.preventDefault();
        const a = new Date(start).getTime();
        const b = new Date(stop).getTime();
        if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return setError('End must be after start.');
        if (b - a > 31 * 86400000) return setError('Maximum 31 days.');
        if (a > Date.now()) return setError('Start is in the future.');
        setError(''); setOpen(false);
        setSel({ range: 'custom', start: a, stop: b });
    };
    return <div className="ra-range">
        <div className="ra-seg" role="group" aria-label="Time range">
            {RANGE_OPTIONS.map(([label, value]) => <button key={value} type="button" aria-pressed={sel.range === value}
                onClick={() => { setOpen(false); setSel({ range: value }); }}>{label}</button>)}
            <button type="button" aria-pressed={sel.range === 'custom'} aria-expanded={open} onClick={() => {
                if (!open) { setStart(local(sel.start || Date.now() - 6 * 3600000)); setStop(local(sel.stop || Date.now())); }
                setOpen(!open);
            }}>Custom</button>
        </div>
        {open && <form className="ra-custom" onSubmit={apply}>
            <label>From (browser time)<input type="datetime-local" value={start} onChange={e => setStart(e.target.value)} required /></label>
            <label>To<input type="datetime-local" value={stop} onChange={e => setStop(e.target.value)} required /></label>
            <button type="submit">Apply</button>
            <button type="button" onClick={() => setOpen(false)}>Cancel</button>
            {error && <span role="alert">{error}</span>}
        </form>}
    </div>;
}

function ModeSelector() {
    const { mode, role } = useEffective();
    const [confirming, setConfirming] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    if (!mode) return null;
    const isAdmin = role === 'admin';
    const pick = target => { if (target !== mode) setConfirming(target); };
    const go = async () => {
        setBusy(true); setError('');
        try { await changeMode(confirming); setConfirming(null); } catch (e) {
            setError(e?.response?.status === 403 ? 'Administrator required' : 'Could not change the data source');
        } finally { setBusy(false); }
    };
    return <div className="ra-mode">
        <div className="ra-seg" role="group" aria-label="Analytics data source" title={isAdmin ? 'Rig Analytics data source' : 'Only an administrator can change the data source'}>
            <button type="button" aria-pressed={mode === 'demo'} disabled={!isAdmin && mode !== 'demo'} onClick={() => pick('demo')} className="is-demo">Demo</button>
            <button type="button" aria-pressed={mode === 'real'} disabled={!isAdmin && mode !== 'real'} onClick={() => pick('real')}>Real data</button>
        </div>
        {confirming && <div className="ra-custom ra-confirm" role="dialog" aria-label="Confirm data source change">
            <p>{confirming === 'real'
                ? 'Exit DEMO MODE and show real rig data in Rig Analytics? If the PLC or database is offline, pages will show disconnected or stale states.'
                : 'Switch Rig Analytics to DEMO MODE (simulated data)? Real data is not changed.'}</p>
            <button type="button" onClick={go} disabled={busy || !isAdmin}>{busy ? 'Switching…' : confirming === 'real' ? 'Exit demo mode' : 'Use demo mode'}</button>
            <button type="button" onClick={() => setConfirming(null)}>Cancel</button>
            {!isAdmin && <span role="alert">Administrator required.</span>}
            {error && <span role="alert">{error}</span>}
        </div>}
    </div>;
}

function Selectors({ data }: { data?: any }) {
    const { src, sel }: any = useEffective();
    const [, update]: any = useSelection();
    const wells = src.data?.wells || [];
    const rigs = src.data?.rigs || [];
    const rigOptions = rigs.length ? rigs : (sel.rig ? [{ ref: sel.rig, name: sel.rig.replace(/^rig:/, '') }] : []);
    const wellTz = data?.programme_section ? undefined : undefined;
    return <div className="ra-selectors">
        <label>Rig<select value={sel.rig} onChange={e => update({ rig: e.target.value })}>
            {rigOptions.length ? rigOptions.map(r => <option key={r.ref} value={r.ref}>{r.name || r.ref}</option>) : <option value="">Not configured</option>}
        </select></label>
        <label>Well<select value={sel.well} onChange={e => update({ well: e.target.value })}>
            {wells.length ? wells.map(w => <option key={w.ref} value={w.ref}>{w.name}{w.status === 'active' ? ' (active)' : ''}</option>) : <option value="">No wells</option>}
        </select></label>
        <label>Time zone<select value={sel.tz} onChange={e => update({ tz: e.target.value })} title={wellTz}>
            <option value="browser">This PC ({BROWSER_TZ})</option><option value="well">Well programme</option><option value="utc">UTC</option>
        </select></label>
    </div>;
}

function feedState(data, error, mode) {
    if (error && !data) return [/not loaded/i.test(error) ? 'Service not loaded' : 'API unavailable', 'bad'];
    if (!data) return ['Loading', 'muted'];
    if (data.db_ok === false) return ['Database unavailable', 'bad'];
    if (mode === 'demo') return ['Simulated', 'demo'];
    if (data.range == null) return ['Historical', 'info'];
    const now = serverNow(data);
    const computed = data.computed_at ?? data.server_time;
    if (data.refresh_error) return [`Not updating (server error: ${data.refresh_error}) · result from ${fmtTime(computed, true)}`, 'bad'];
    if (computed && now - computed > 120) return [`Stale result · computed ${fmtTime(computed, true)}`, 'warn'];
    if (!data.latest_t) return ['No data in period', 'warn'];
    const age = now - data.latest_t;
    return age <= 30 ? ['Live', 'ok'] : [`PLC disconnected / stale · last valid ${fmtTime(data.latest_t, true)}`, 'warn'];
}

// Status of the data behind the page: valid zero / unmapped / stale / PLC disconnected / database down / insufficient history.
const SIG_TXT = { VALID: 'valid', VALID_ZERO: 'valid zero', UNMAPPED: 'unmapped', MISSING: 'mapped, no samples', STALE: 'stale' };
// Historian data carries no well tag: samples outside the selected well's start / end dates are not used (Well Management dates).
function WellPeriodNote({ data }: { data?: any }) {
    const wp = data?.well_period;
    if (!wp || !data?.start || !data?.stop) return null;
    const parts = [];
    if (wp.start && data.start < wp.start) parts.push(`before the well start (${fmtTime(wp.start, true)})`);
    if (wp.end && data.stop > wp.end) parts.push(`after the well end (${fmtTime(wp.end, true)})`);
    if (!parts.length) return null;
    return <div className="ra-wellnote"><Info size={13} /> Data {parts.join(' and ')} is not shown for this well. Dates come from Well Management.</div>;
}

function DataStatusPill({ fallback, mode }: { fallback?: any; mode?: any }) {
    const [sel]: any = useSelection();
    const [open, setOpen] = useState(false);
    const q = useApiGet('/analytics/data-status', rangeParams(sel), [JSON.stringify(rangeParams(sel)), mode]);
    const reloadRef = useRef(q.reload);
    reloadRef.current = q.reload;
    const [, setTick] = useState(0);
    useEffect(() => {   // re-check every 30 s (live ranges) and re-judge the age every 10 s, so "Live" can never stay frozen
        const live = sel.range !== 'custom';
        const a = live ? window.setInterval(() => reloadRef.current(), 30000) : null;
        const b = window.setInterval(() => setTick(t => t + 1), 10000);
        return () => { if (a) window.clearInterval(a); window.clearInterval(b); };
    }, [sel.range]);
    const d = q.data;
    let [txt, tone] = d ? [d.label + (d.code === 'STALE' || d.code === 'PLC_DISCONNECTED' ? (d.last_sample_t ? ` · last ${fmtTime(d.last_sample_t, true)}` : ' · no samples') : ''), d.tone] : fallback;
    if (d && d.code === 'LIVE' && d.latest_t && serverNow(d) - d.latest_t > (d.stale_after_s || 30)) {
        [txt, tone] = [`Stale · last sample ${fmtTime(d.latest_t, true)}`, 'warn'];
    }
    // the page's own result stopped updating (server refresh failing or result too old): that wins over a "Live" status
    if (fallback && (fallback[1] === 'bad' || /^(Stale result|Not updating)/.test(fallback[0]))) [txt, tone] = fallback;
    return <>
        <button type="button" className={`ra-pill is-${tone} ra-pill-btn`} onClick={() => d && setOpen(true)} title={d ? `${d.detail} Click for per-signal status.` : ''}><i />{txt}</button>
        {open && d && <EvidenceModal title={`Data status — ${d.label}`} simulated={d.code === 'DEMO'} onClose={() => setOpen(false)}
            method={`${d.detail} Rules: stale = newest sample older than ${d.stale_after_s} s; insufficient history = fewer than ${d.min_samples} samples in the period; PLC disconnected = no fresh samples and the collector log shows a Modbus connection error in the last 2 min; valid zero = the sensor reports 0 (shown as a value, not as missing).`}
            rows={[['Period', `${fmtTime(d.start, true)} – ${fmtTime(d.stop, true)}${d.live ? ' (live)' : ''}`], ['Samples in period', d.samples],
                ['Last sample', d.last_sample_t ? fmtTime(d.last_sample_t, true) : 'none found (30 days)'],
                ['Background page refresh', d.refresh_errors?.length ? `${d.refresh_errors.length} failing - last: ${d.refresh_errors[0].error} (${fmtTime(d.refresh_errors[0].t, true)})` : 'no failures'],
                ['Collector', d.collector?.log === false ? 'log not readable' : d.collector?.last_error ? `${d.collector.failing ? 'FAILING' : 'last error'} ${fmtTime(d.collector.last_error.t, true)} — ${d.collector.last_error.endpoint}: ${d.collector.last_error.error}` : 'no recent connection error'],
                ...d.signals.map(x => [`${x.label}${x.tags?.length ? ` (${x.tags.join(', ')})` : ''}`, `${SIG_TXT[x.status] || x.status}${x.note ? ` — ${x.note}` : ''}`])]} />}
    </>;
}

function ConfigSummary({ data }: { data?: any }) {
    if (!data || data.db_ok === false) return null;
    const { role } = { role: data._role };
    const tags = Object.fromEntries((data.quality?.tags || []).map(t => [t.key, t]));
    const missing = ['depth', 'bit_depth', 'wob', 'rpm', 'spp', 'hookload', 'flow_in']
        .filter(k => tags[k] && ['MISSING', 'NOT CONFIGURED'].includes(tags[k].status)).map(k => tags[k].label);
    const cfg = data.config || {};
    const limits = [];
    if (missing.length) limits.push(`no data for ${missing.join(', ')}`);
    if (!cfg.slips_in_codes && cfg.slips_hookload_t == null) limits.push('connection phases off (no slips source)');
    if (!cfg.torque_unit || !(cfg.bit_diameter_in || cfg.bit_sizes?.length)) limits.push('MSE off (torque unit / bit size)');
    if (!cfg.connection_target_min) limits.push('no approved connection target');
    if (!data.programme_revision) limits.push('no active well programme');
    if (!limits.length) return null;
    return <div className="ra-summary" role="status">
        <Info size={14} />
        <span><b>Limited inputs:</b> {limits.join(' · ')}. Other analytics are unaffected.</span>
        {role !== 'viewer' && <Link to="/analytics/configuration"><Settings2 size={13} /> Configure</Link>}
    </div>;
}

// ---------------------------------------------------------------- sensor plausibility warnings (display only, live data)
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// Sensor plausibility warnings. Each rule runs only when its approved values are entered in
// Configure › Thresholds › Sensor warnings (nothing is assumed). Live values from the realtime feed (WOB / hook load t, flow L/min).
function useSensorWarnings() {
    const { data } = useRealtimeData();
    const cq = useApiGet('/analytics/config', {}, []);
    const c = cq.data?.effective || {};
    const flat = useRef({ since: null });
    const [paddleFlat, setPaddleFlat] = useState(false);
    const d = data || {};
    const wob = num(d.WOB) ?? num(d.WeightOnBit), hl = num(d.HookLoad), bit = num(d.BitDepth), hole = num(d.Depth);
    const flowIn = num(d.FlowRate), paddle = num(d.FlowOutPercent);
    const over = num(c.warn_wob_over_hookload_t), offT = num(c.warn_wob_offbottom_t), offM = num(c.warn_wob_offbottom_m);
    const zFlow = num(c.warn_return_zero_flow_lpm), zS = num(c.warn_return_zero_s);
    useEffect(() => {
        // return-flow paddle stays at 0 % while flow in is above the approved rate for the approved time -> sensor flat / not connected
        if (zFlow == null || zS == null) { flat.current.since = null; setPaddleFlat(false); return; }
        const now = Date.now();
        if (flowIn != null && flowIn > zFlow && paddle != null && paddle <= 0) {
            if (flat.current.since == null) flat.current.since = now;
            if (now - flat.current.since >= zS * 1000) setPaddleFlat(true);
        } else { flat.current.since = null; if (paddle != null && paddle > 0) setPaddleFlat(false); }
    }, [flowIn, paddle, zFlow, zS]);
    const w = [];
    if (over != null && wob != null && hl != null && wob > hl + over) w.push(`WOB (${wob.toFixed(1)} t) is more than ${over} t above hook load (${hl.toFixed(1)} t). WOB / hook-load scaling or zero needs checking by the DAQ engineer.`);
    else if (offT != null && offM != null && wob != null && bit != null && hole != null && hole - bit > offM && wob > offT) w.push(`WOB reads ${wob.toFixed(1)} t while the bit is ${(hole - bit).toFixed(1)} m off bottom - it should be about 0. WOB zero needs checking.`);
    if (paddleFlat) w.push(`Return-flow sensor reads 0 % while flow in is above ${zFlow} L/min - the sensor is flat or not connected. Hole-cleaning and influx indications are not reliable until it is fixed.`);
    return w;
}

function SensorWarnings() {
    const w = useSensorWarnings();
    if (!w.length) return null;
    return <div className="ra-sensorwarn" role="alert">
        {w.map(t => <div key={t}><AlertTriangle size={15} /><b>Sensor problem - check:</b> <span>{t}</span></div>)}
    </div>;
}

// ---------------------------------------------------------------- what is still missing (from the requirements service)
const MISSING_CACHE = { mode: null, at: 0, data: null };
function MissingSetup({ role }: { role?: any }) {
    const { mode } = useEffective();
    const [open, setOpen] = useState(false);
    const [d, setD] = useState(() => (MISSING_CACHE.mode === mode && Date.now() - MISSING_CACHE.at < 300000 ? MISSING_CACHE.data : null));
    useEffect(() => {
        if (mode === 'demo' || (MISSING_CACHE.mode === mode && Date.now() - MISSING_CACHE.at < 300000)) return undefined;
        let gone = false;   // reads 7 days of history: cached 5 min for all Rig Analytics pages
        api.get('/analytics/requirements/detail', { params: { scope: 'current' }, timeout: 60000 })
            .then(r => { Object.assign(MISSING_CACHE, { mode, at: Date.now(), data: r.data }); if (!gone) setD(r.data); }).catch(() => {});
        return () => { gone = true; };
    }, [mode]);
    const items = (d?.enter_first || []).filter(x => x.status !== 'available');
    if (mode === 'demo' || !d || !items.length) return null;
    return <div className="ra-missing">
        <button type="button" className="ra-missing-head" onClick={() => setOpen(o => !o)} aria-expanded={open}>
            <ClipboardList size={15} /><b>{items.length} setup item{items.length > 1 ? 's' : ''} still missing</b>
            <span>- some panels stay empty until these are entered.</span><em>{open ? 'Hide list' : 'Show what is missing'}</em></button>
        {open && <table className="ra-table"><thead><tr><th>#</th><th>What to enter</th><th>Where</th><th>When</th></tr></thead>
            <tbody>{items.map((x, i) => <tr key={x.id}><td>{i + 1}</td><td><b>{x.label}</b><div className="ra-evidence">{x.detail}</div></td>
                <td className="ra-evidence">{x.where}</td><td className="ra-evidence">{x.when}</td></tr>)}</tbody></table>}
        {open && role !== 'viewer' && <Link className="ra-missing-go" to="/analytics/configuration"><Settings2 size={13} /> Open Configure</Link>}
    </div>;
}

export default function RigShell(props) {
    const embedded = useContext(EmbeddedContext);
    if (embedded) return <>{props.children}</>;
    return <RigShellFrame {...props} />;
}

function RigShellFrame({ title, data, loading, error, refresh, selection, children, hideSummary = false, subtabs, hideRange = false }: { title?: any; data?: any; loading?: any; error?: any; refresh?: any; selection?: any; children?: ReactNode; hideSummary?: boolean; subtabs?: any; hideRange?: boolean }) {
    const { pathname: rawPath } = useLocation();
    const pathname = ALIASES[rawPath] || rawPath;
    const { mode, simulated, role } = useEffective();
    useDisplayTz(data?.programme_tz);
    const [exporting, setExporting] = useState(false);
    const [exportError, setExportError] = useState('');
    const [feed, tone] = feedState(data, error, mode);
    const [trace, setTrace] = useState(false);
    const PAGE_ID = { '/analytics': 'overview', '/analytics/drilling-performance': 'drilling-performance', '/analytics/wellbore': 'wellbore', '/analytics/drillstring': 'drillstring',
        '/analytics/rig-performance': 'rig-performance', '/analytics/predictive': 'predictive', '/analytics/health': 'health', '/analytics/reports': 'reports' }[pathname];
    const exportCsv = async () => {
        setExporting(true); setExportError('');
        try { await downloadCsv(selection); } catch { setExportError('Export failed'); } finally { setExporting(false); }
    };
    if (data) data._role = role;
    return <section className={`ra-shell ${simulated ? 'is-demo' : ''}`}>
        {simulated && <div className="ra-demo-banner" role="status"><b>DEMO MODE — SIMULATED DATA</b><span>Sample well and simulated signals processed by the real analytics. Not real rig data. Other monitoring pages are unaffected.</span></div>}
        <header className="ra-head">
            <div className="ra-title"><h1>Rig Analytics</h1><span>{title}</span></div>
            <DataStatusPill fallback={[feed, tone]} mode={mode} />
            <ModeSelector />
            {hideRange ? <span className="ra-tz" title="This page uses fixed windows in the rig time zone">Today · Shift · Last 24 h</span> : <RangeControl />}
            <button type="button" className="ra-icon-btn" onClick={refresh} title="Refresh now" aria-label="Refresh"><RefreshCw size={14} className={loading ? 'ra-spin' : ''} /></button>
            {PAGE_ID && <button type="button" className="ra-icon-btn" onClick={() => setTrace(true)} title="Sources, methods, configuration and coverage behind this page"><Info size={14} />Evidence</button>}
            {trace && <TraceModal page={PAGE_ID} params={rangeParams(selection || {})} onClose={() => setTrace(false)} />}
            {!hideRange && <button type="button" className="ra-icon-btn" onClick={exportCsv} disabled={exporting || !data} title={simulated ? 'Download simulated data (labelled SIMULATED)' : 'Download the selected period as CSV'}><Download size={14} />{exporting ? 'Exporting' : 'CSV'}</button>}
            {exportError && <span className="ra-err">{exportError}</span>}
        </header>
        <WellPeriodNote data={data} />
        <div className="ra-navrow"><nav className="ra-tabs" aria-label="Rig Analytics pages">
            {RIG_TABS.map(([label, path]) => <Link key={path} to={path} className={pathname === path ? 'is-active' : ''} aria-current={pathname === path ? 'page' : undefined}>{label}</Link>)}
        </nav><div className="ra-subhead"><Selectors data={data} /></div></div>
        {subtabs && <SubTabs items={subtabs} />}
        {error && <div className="ra-error" role="alert">{error}{data ? ' Showing the last loaded result.' : ''}</div>}
        {data?.db_ok === false && <div className="ra-error" role="alert">Historian database unavailable: {data.db_error || 'no connection'}. Values are not shown rather than shown as zero.</div>}
        {!simulated && <SensorWarnings />}
        {!hideSummary && <MissingSetup role={role} />}
        {!hideSummary && <ConfigSummary data={data} />}
        {data?.no_data && <NoDataBar info={data.no_data} />}
        {children}
    </section>;
}

// Shown when the period has no samples (e.g. PLC not connected): panels stay in place with empty values.
function NoDataBar({ info }: { info?: any }) {
    const [sel, setSel]: any = useSelection();
    const st = useApiGet('/analytics/data-status', rangeParams(sel), [JSON.stringify(rangeParams(sel))]).data;
    const last = info.last_sample_t;
    return <div className="ov-nodata ra-nodata"><b>{st ? `${st.label}.` : 'No data from the rig in this period.'}</b> {st ? st.detail : info.reason}
        {' '}Last data received: {last ? fmtTime(last, true) : 'none in the last 30 days'}.
        {last && <button type="button" onClick={() => setSel({ range: 'custom', start: (last - 2 * 3600) * 1000, stop: (last + 60) * 1000 })}>Show last recorded data</button>}</div>;
}

export function Card({ title, info, action, className = '', children }: { title?: any; info?: any; action?: any; className?: string; children?: ReactNode }) {
    return <section className={`ra-card ${className}`}>
        {(title || action) && <header><h2>{title}{info && <span className="ra-info" title={info}><Info size={12} /></span>}</h2>{action}</header>}
        <div className="ra-card-body">{children}</div>
    </section>;
}

export function Kpi({ label, value, unit, sub, info, tone }: { label?: any; value?: any; unit?: any; sub?: any; info?: any; tone?: any }) {
    return <div className={`ra-kpi ${tone ? `is-${tone}` : ''}`} title={info || undefined}>
        <span>{label}{info && <Info size={11} />}</span>
        <strong>{value ?? '--'}{unit && value != null && value !== '--' && <small>{unit}</small>}</strong>
        {sub && <em>{sub}</em>}
    </div>;
}

export function Badge({ tone = 'muted', children }: { tone?: string; children?: ReactNode }) {
    return <span className={`ra-badge is-${tone}`}>{children}</span>;
}

export function Empty({ children }: { children?: ReactNode }) {
    return <div className="ra-empty">{children}</div>;
}

export function Loading({ data, loading, error }: { data?: any; loading?: any; error?: any }) {
    if (data) return null;
    return <Empty>{loading ? 'Loading analytics…' : error ? 'No result available.' : 'No data'}</Empty>;
}
