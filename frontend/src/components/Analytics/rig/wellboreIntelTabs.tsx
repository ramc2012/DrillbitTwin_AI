// Page 3 — Wellbore Intelligence (Overview, Well Balance, Hole Cleaning, Hydraulics, Wellbore Risk).
// Layout follows the approved reference designs; every value comes from /analytics/wellbore (services/wellbore_intel.py).
// Basis tags: measured / mud check / approved / planned / model / indicator. Missing inputs keep the panel and show why.
// Risk values are indicator scores (0–100), not probabilities. Advisory only: nothing here writes to the PLC.
import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Scatter,
    Tooltip, XAxis, YAxis, LabelList } from 'recharts';
import { Activity, AlertTriangle, CheckCircle2, CircleDot, Cog, Download, Droplets, Filter, Gauge, Layers, Link2, MinusCircle, ShieldCheck, ShieldAlert,
    Target, TrendingDown, Waves, Wind, XCircle, Zap } from 'lucide-react';
import { heat, useBox, C, NA, Panel, TimeChart, Table, U, useUnit } from './drillstringTabs';
import { downloadWellboreCsv, useEffective } from './rigApi';
import { fmt, fmtMs, fmtTime, isNum, tickTime, mul } from './format';
import './drillstring.css';
import './wellbore.css';
import { DetailsButton, FlowbackModal } from './sheetsDetails';

const GRID = 'rgba(120, 160, 210, 0.14)';
const AXIS = '#9fb3c8';
const TIP = { backgroundColor: '#061325', border: '1px solid #1f6fb5', borderRadius: 4, fontSize: 11, padding: '4px 8px' };
const PSI_BAR = 0.0689476;
const GPM_LPM = 3.78541;
const SG_PPG = 8.33;
const UNIT_KEY = 'drillbit.rigAnalytics.densityUnit';
const TONE_C = { ok: C.green, warn: C.yellow, bad: C.red, info: C.cyan, muted: '#7b8ea5' };
const LV_TONE = { Normal: 'ok', Watch: 'warn', Alert: 'bad', Unknown: 'muted', 'No limit set': 'muted', Stale: 'muted' };
const BAND_TONE = { Low: 'ok', Elevated: 'warn', High: 'bad' };
const RISK_C = { loss: C.green, influx: C.blue, packoff: C.yellow, stuck: C.red };
const RISKS = [['loss', 'Loss'], ['influx', 'Influx'], ['packoff', 'Packoff'], ['stuck', 'Stuck Pipe']];

// ------------------------------------------------------------------ units
function useDensity() {
    const [unit, setUnit] = useState(() => { try { return window.localStorage.getItem(UNIT_KEY) || 'ppg'; } catch { return 'ppg'; } });
    const set = u => { setUnit(u); try { window.localStorage.setItem(UNIT_KEY, u); } catch { /* optional */ } };
    const d = v => (isNum(v) ? (unit === 'ppg' ? v * SG_PPG : v) : null);
    return { unit, set, d, dg: unit === 'ppg' ? 1 : 2, dm: unit === 'ppg' ? 2 : 3 };
}
const bar = v => (isNum(v) ? v * PSI_BAR : null);
const lpm = v => (isNum(v) ? v * GPM_LPM : null);
const sgn = v => (isNum(v) && v > 0 ? '+' : '');

// ------------------------------------------------------------------ small components
function KpiRing({ icon: Icon, label, value, unit, status, tone = 'muted', basis }: { icon?: any; label?: any; value?: any; unit?: any; status?: any; tone?: string; basis?: any }) {
    const col = TONE_C[tone] || TONE_C.muted;
    const has = value != null && value !== '--';
    return <div className="ds-kpi wb-kpi" title={basis}>
        <span className="wb-ring" style={{ color: col, borderColor: col, boxShadow: `0 0 8px ${col}55 inset` }}><Icon strokeWidth={1.8} /></span>
        <div className="ds-kpi-text"><span>{label}</span>
            <strong>{has ? value : '--'}{has && unit && <small>{unit}</small>}</strong>
            {status && <em className={`is-${tone}`}>{status}</em>}</div>
    </div>;
}

function Basis({ b }: { b?: any }) { return b ? <i className={`wb-basis is-${b.replace(/\s.*/, '')}`}>{b}</i> : null; }

const recsFor = (all, areas) => [...all.filter(x => areas.includes(x.area)), ...all.filter(x => !areas.includes(x.area))];
function Checks({ items, cols = 1, empty = 'No recommendations.' }: { items?: any; cols?: number; empty?: string }) {
    if (!items?.length) return <NA>{empty}</NA>;
    return <ul className={`ds-checks cols-${cols}`}>{items.map(c => {
        const Icon = c.level === 'warn' || c.level === 'bad' ? AlertTriangle : c.level === 'muted' ? MinusCircle : CheckCircle2;
        return <li key={c.text} className={`is-${c.level === 'info' ? 'ok' : c.level}`} title={c.area}><Icon size={15} /><span>{c.text}</span></li>;
    })}</ul>;
}

function KV({ rows }: { rows?: any }) {
    return <table className="ds-kv wb-kv"><tbody>{rows.map(([k, v, cls, title]) => <tr key={k} title={title}><td>{k}</td><td className={cls}>{v}</td></tr>)}</tbody></table>;
}

function Leg({ items }: { items?: any }) {
    return <div className="wb-leg">{items.map(([c, l, dash]) => <span key={l}><i style={{ background: dash ? 'none' : c, borderTop: dash ? `2px dashed ${c}` : undefined }} />{l}</span>)}</div>;
}

function fit(rows, key) {
    const p = rows.filter(r => isNum(r[key]));
    if (p.length < 3) return null;
    const n = p.length, mx = p.reduce((a, r) => a + r.t, 0) / n, my = p.reduce((a, r) => a + r[key], 0) / n;
    const sxx = p.reduce((a, r) => a + (r.t - mx) ** 2, 0);
    if (!sxx) return null;
    const b = p.reduce((a, r) => a + (r.t - mx) * (r[key] - my), 0) / sxx;
    return t => my + b * (t - mx);
}

// ------------------------------------------------------------------ page frame
export function WbPage({ tab, tabs, data, error }: { tab?: any; tabs?: any; data?: any; error?: any }) {
    const [ref, u]: any = useUnit();
    const [params, setParams] = useSearchParams();
    const du = useDensity();
    const { sel } = useEffective();
    const go = t => { const next = new URLSearchParams(params); next.set('tab', t); setParams(next, { replace: true }); };
    const ctx = useCtx(data, u, du);
    const Body = { Overview, 'Well Balance': Balance, 'Hole Cleaning': Cleaning, Hydraulics, 'Wellbore Risk': Risk }[tab] || Overview;
    return <div className="ds-page wb-page" ref={ref} style={{ '--u': u }}>
        <div className="wb-tabrow">
            <nav className="ds-tabs wb-tabs" role="tablist">{tabs.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'is-active' : ''} onClick={() => go(t)}>{t}</button>)}</nav>
            <div className="wb-tools">
                <div className="wb-seg" role="group" aria-label="Density unit">{['ppg', 'sg'].map(x => <button key={x} type="button" aria-pressed={du.unit === x} onClick={() => du.set(x)}>{x}</button>)}</div>
                {data?.available && <button type="button" className="wb-dl" title="Download CSV (labelled with data source)" onClick={() => downloadWellboreCsv(sel, tab === 'Well Balance' ? 'profile' : tab === 'Wellbore Risk' ? 'risk' : 'series')}><Download size={14} /> CSV</button>}
            </div>
        </div>
        {!data ? <NA>{error || 'Loading wellbore analytics…'}</NA> : !data.available ? <NA>{data.reason || 'Wellbore analytics not available.'}</NA> : <>
            {data.simulated && <div className="wb-sim">SIMULATED EXAMPLE — NOT VALIDATED · demo inputs (sample PP/FG profile, LOT/FIT, PSD, calibration, targets and risk matrix) run through the real calculations</div>}
            {data.stale && <div className="wb-stale"><AlertTriangle size={14} /> Telemetry is stale (last sample {fmtTime(data.latest_t, true)}): statuses are not evaluated.</div>}
            <Body {...ctx} />
            <p className="ds-foot">Depths: MD along hole, TVD by {data.depth.trajectory}; datum {data.depth.datum}. Pressure (bar) and EMW ({du.unit}) are shown separately.
                Basis: <b>measured</b> = rig sensor · <b>mud check</b>/<b>LOT</b> = manual measurement · <b>approved</b> = configured engineering input · <b>planned</b> = programme reference · <b>model</b> = {data.current.method || 'documented calculation'} · <b>indicator</b> = rule-based score, not a probability. Advisory only — no PLC commands or set-point changes.</p>
        </>}
    </div>;
}

function useCtx(data, u, du) {
    return useMemo(() => {
        if (!data?.available) return { data, u, du };
        const rows = (data.series || []).map(s => (s.gap ? { t: s.t * 1000 } : {
            t: s.t * 1000, ecd: du.d(s.ecd_sg), mw: du.d(s.mw_sg), pp: du.d(s.pp_sg), fg: du.d(s.fg_sg), ob: du.d(s.ob_sg), fm: du.d(s.fm_sg),
            av: s.va_mps, cut: s.cuttings_pct, rt: isNum(s.rt) ? s.rt * 100 : null, apl: bar(s.apl_psi), spp: bar(s.spp), mspp: bar(s.model_spp),
            dspp: isNum(s.spp) && isNum(s.model_spp) ? bar(s.spp - s.model_spp) : null, fin: lpm(s.flow_in), fout: lpm(s.flow_out_cal), paddle: s.flow_out_pct,
            pump: lpm(s.pump_out), bit_md: s.bit_md, hole_md: s.hole_md,
        }));
        const domain = [data.start * 1000, data.stop * 1000];
        return { data, u, du, rows, domain, span: domain[1] - domain[0], fs: Math.max(10, Math.round(10 * u)) };
    }, [data, u, du.unit]); // eslint-disable-line react-hooks/exhaustive-deps
}

const SHORT = [['Open-hole annular velocity', 'Annular velocity'], ['Return flow below flow in', 'Flow out < flow in'], ['Return flow above flow in', 'Flow out > flow in'],
    ['Cuttings concentration', 'Cuttings loading'], ['Fracture margin (FG − ECD)', 'Fracture margin'], ['Fracture margin (differential', 'ECD margin (diff. sticking)'],
    ['Overbalance', 'Overbalance'], ['SPP change', 'SPP change'], ['Torque change', 'Torque change'], ['Drag', 'Drag'], ['Unexplained active-volume increase', 'Volume gain'],
    ['Unexplained active-volume decrease', 'Volume loss']];
const shortName = n => (SHORT.find(([p]) => n.startsWith(p)) || [null, n])[1];
const KPIROW = cols => ({ gridTemplateColumns: cols });

// ------------------------------------------------------------------ shared panels
function ppfgTag(data) {
    const k = data.inputs.ppfg?.kind;
    return k === 'approved' ? 'approved' : k === 'planned' ? 'planned' : null;
}

function KeyParams({ data, du, title = 'Key Wellbore Parameters', extra }: { data?: any; du?: any; title?: string; extra?: any }) {
    const b = data.balance;
    const fitv = data.inputs.fit;
    const items = [['ECD', b.ecd_sg ?? b.ecd_last_sg, b.ecd_sg != null ? 'model' : b.ecd_last_sg != null ? 'model · last pumping' : 'pumps off'],
        ['Pore Pressure', b.pp_hole_sg, ppfgTag(data) || 'no profile'], ['Fracture Gradient', b.fg_hole_sg, ppfgTag(data) || 'no profile'],
        ['Mud Weight', b.mw_sg, b.mw_sg != null ? 'mud check' : 'no mud check']];
    return <Panel title={title} sub={`(at hole depth ${fmt(data.depth.hole_md, 0)} m MD)`}>
        <div className="wb-keyp" style={{ gridTemplateColumns: `repeat(${items.length + (extra ? 1 : 0)}, minmax(0, 1fr))` }}>
            {items.map(([l, v, s]) => <div key={l} title={l === 'Fracture Gradient' && fitv ? `${fitv.type} at shoe ${fmt(fitv.md, 0)} m: ${fmt(du.d(fitv.emw_sg), du.dg)} ${du.unit}` : undefined}>
                <span>{l}</span><strong>{fmt(du.d(v), du.dg)}</strong><em>{du.unit}</em><Basis b={s} /></div>)}
            {extra}
        </div>
    </Panel>;
}

function Schematic({ data, u, compact }: { data?: any; u?: any; compact?: any }) {
    const s = data.schematic;
    const fs = Math.max(9, Math.round((compact ? 9 : 10) * u));
    if (!isNum(s.hole_md) || s.hole_md <= 0) return <NA>Hole depth not available.</NA>;
    const W = compact ? 96 : 200, H = 260, top = 8, bot = H - 10;
    const y = md => top + (md / s.hole_md) * (bot - top);
    const maxIn = Math.max(s.hole_in || 8.5, ...s.casings.map(c => c.size_in || 0), 12);
    const cx = compact ? 56 : 62, scale = 34 / maxIn;
    const hw = (s.hole_in || maxIn) * scale;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => Math.round((s.hole_md * f) / 50) * 50);
    const bitY = isNum(s.bit_md) ? y(Math.min(s.bit_md, s.hole_md)) : null;
    const bhaTop = isNum(s.bit_md) && isNum(s.bha_length_m) ? y(Math.max(0, s.bit_md - s.bha_length_m)) : null;
    const lastShoe = s.casings.length ? s.casings[s.casings.length - 1].shoe_md : 0;
    const labs = [];
    const label = (yy, t, col = '#e2ecf7') => { labs.push({ y: yy, t, col }); return null; };
    const placeLabels = () => {
        const out = [...labs].sort((p, q) => p.y - q.y);
        const gap = fs + 2;
        for (let i = 1; i < out.length; i += 1) if (out[i].y < out[i - 1].y + gap) out[i].y = out[i - 1].y + gap;
        for (let i = out.length - 1; i >= 0; i -= 1) { const lim = i === out.length - 1 ? H - 14 : out[i + 1].y - gap; if (out[i].y > lim) out[i].y = lim; }
        return out.map(l => <g key={l.t}><line x1={cx + 22} x2={cx + 34} y1={l.y} y2={l.y} stroke="#5b7390" /><text x={cx + 37} y={l.y + 3.5} fill={l.col} fontSize={fs}>{l.t}</text></g>);
    };
    return <svg className="ds-schem wb-schem" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Wellbore schematic">
        <defs><linearGradient id="wbRock" x1="0" x2="1"><stop offset="0" stopColor="#5a4126" /><stop offset="0.5" stopColor="#8a6a3d" /><stop offset="1" stopColor="#5a4126" /></linearGradient>
            <linearGradient id="wbMud" x1="0" x2="1"><stop offset="0" stopColor="#c08a3e" /><stop offset="0.5" stopColor="#e7b86a" /><stop offset="1" stopColor="#c08a3e" /></linearGradient></defs>
        {!compact && ticks.map(t => <g key={t}><line x1={18} x2={22} y1={y(t)} y2={y(t)} stroke="#5b7390" /><text x={16} y={y(t) + 3} textAnchor="end" fill={AXIS} fontSize={fs - 1}>{fmt(t, 0)}</text></g>)}
        <rect x={cx - 26} y={top} width={52} height={bot - top} fill="url(#wbRock)" opacity={0.55} rx={2} />
        <rect x={cx - hw / 2} y={top} width={hw} height={bot - top} fill="url(#wbMud)" opacity={0.85} />
        {s.casings.map(c => { const w = (c.size_in || maxIn) * scale; return <g key={c.shoe_md}>
            <rect x={cx - w / 2 - 1.5} y={top} width={3} height={y(c.shoe_md) - top} fill="#cfd8e3" /><rect x={cx + w / 2 - 1.5} y={top} width={3} height={y(c.shoe_md) - top} fill="#cfd8e3" />
            <path d={`M${cx - w / 2 - 4} ${y(c.shoe_md)} l4 -5 v5 z M${cx + w / 2 + 4} ${y(c.shoe_md)} l-4 -5 v5 z`} fill="#cfd8e3" />
            <title>{`${c.label}: shoe ${fmt(c.shoe_md, 0)} m MD (programme)`}</title></g>; })}
        {bitY !== null && <>
            <rect x={cx - ((s.dp_od_in || 5) * scale) / 2} y={top} width={(s.dp_od_in || 5) * scale} height={(bhaTop ?? bitY) - top} fill="#1e90ff" opacity={0.9}><title>Drill pipe</title></rect>
            {bhaTop !== null && <rect x={cx - ((s.dc_od_in || 6.5) * scale) / 2} y={bhaTop} width={(s.dc_od_in || 6.5) * scale} height={bitY - bhaTop} fill="#22d3ee"><title>{`BHA ${fmt(s.bha_length_m, 0)} m`}</title></rect>}
            <path d={`M${cx - hw / 2 + 1} ${bitY} h${hw - 2} l-${hw / 2 - 1} 7 z`} fill="#facc15"><title>{`Bit ${fmt(s.bit_md, 0)} m MD`}</title></path></>}
        {label(y(Math.min(lastShoe || s.hole_md * 0.1, s.hole_md) * 0.5 || 2), 'Casing')}
        {bitY !== null && label(Math.max(top + 10, (bhaTop ?? bitY) * 0.45), 'Drill Pipe')}
        {label(y(s.hole_md) * 0.6, 'Mud')}
        {label(y((lastShoe + s.hole_md) / 2), lastShoe < s.hole_md ? 'Open hole' : 'Wellbore')}
        {bhaTop !== null && label((bhaTop + bitY) / 2, 'BHA')}
        {bitY !== null && label(Math.min(bot - 2, bitY + 4), `Bit ${fmt(s.bit_md, 0)} m`, '#facc15')}
        {!compact && placeLabels()}
    </svg>;
}

function FlowChart({ rows, data, domain, span, u }: { rows?: any; data?: any; domain?: any; span?: any; u?: any }) {
    const cal = !!data.inputs.flow_cal;
    if (!rows.some(r => isNum(r.fin))) return <NA>No flow-in samples in the selected period.</NA>;
    return cal
        ? <TimeChart rows={rows} domain={domain} span={span} u={u} digits={0} yLeft={{ label: 'Flow (L/min)' }}
            lines={[{ key: 'fin', name: 'Flow In (measured)', color: C.blue }, { key: 'fout', name: 'Return Flow (calibrated paddle)', color: C.green }]} />
        : <><TimeChart rows={rows} domain={domain} span={span} u={u} digits={0} yLeft={{ label: 'Flow in (L/min)' }} yRight={{ label: 'Paddle (%)', domain: [0, 100] }}
            lines={[{ key: 'fin', name: 'Flow In (L/min)', color: C.blue }, { key: 'paddle', name: 'Return paddle (%, uncalibrated)', color: C.green, axis: 'r' }]} />
            <p className="ds-note">Paddle % is not calibrated: different units, not compared with flow in.</p></>;
}

function CuttingsChart({ rows, data, domain, span, u }: { rows?: any; data?: any; domain?: any; span?: any; u?: any }) {
    const f = fit(rows, 'cut');
    const r2 = rows.map(r => ({ ...r, trend: f && isNum(r.cut) ? f(r.t) : null }));
    const lim = data.inputs.targets?.cuttings_max_pct;
    if (!rows.some(r => isNum(r.cut))) return <NA>{data.inputs.cleaning_missing ? `Needs ${data.inputs.cleaning_missing}.` : 'No drilling samples in the selected period (concentration is modelled only while drilling).'}</NA>;
    return <TimeChart rows={r2} domain={domain} span={span} u={u} digits={2} yLeft={{ label: 'Concentration (%)', domain: [0, Math.max(lim ? lim * 1.3 : 0, ...rows.filter(r => isNum(r.cut)).map(r => r.cut * 1.3))] }}
        refs={lim ? [{ y: lim, color: C.red, label: `Limit ${lim} %` }] : []}
        lines={[{ key: 'cut', name: 'Cuttings Conc. (%) · model', color: C.orange, dots: false }, { key: 'trend', name: 'Trend (least squares)', color: '#cbd5e1', dash: '5 4', tag: false, connect: true }]} />;
}

// ================================================================== 1. OVERVIEW
function Overview({ data, du, rows, domain, span, u, fs }: { data?: any; du?: any; rows?: any; domain?: any; span?: any; u?: any; fs?: any }) {
    const b = data.balance, c = data.cleaning, h = data.hydraulics, r = data.risk, cur = data.current;
    const [tr, setTr] = useState('ECD');
    const ob = b.margins?.overbalance_sg;
    const sppTol = data.config?.acc_tol_spp_pct;
    const resid = h.distribution?.residual_psi;
    const hydStatus = !cur.pumping_now ? ['Pumps off', 'muted'] : !isNum(resid) ? ['Model n/a', 'muted']
        : (Math.abs(resid) / cur.spp) * 100 <= (sppTol || 10) ? ['Model agrees', 'ok'] : ['Model differs', 'warn'];
    const tanks = [['tank1', 'Tank 1'], ['tank2', 'Tank 2'], ['tank3', 'Tank 3'], ['trip_tank', 'Trip tank']].map(([k, l]) => ({ k, l, v: c.tanks[k], active: c.active_tanks.includes(k) }));
    const dens = tr !== 'Annular Velocity';
    const emph: any = { ECD: 'ecd', 'Pore Pressure': 'pp', 'Mud Weight': 'mw' }[tr];
    const dl = (key, name, color) => ({ key, name, color, width: emph === key ? 2.8 : 1.3 });
    const ret = isNum(cur.flow_out_cal) ? [fmt(lpm(cur.flow_out_cal), 0), 'L/min'] : isNum(cur.flow_out_pct) ? [fmt(cur.flow_out_pct, 0), '% paddle'] : ['--', ''];
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ ...KPIROW('1fr 1fr 1fr 1fr 2.72fr'), height: U(104) }}>
            <KpiRing icon={Target} label="Well Balance" value={fmt(du.d(ob), du.dm)} unit={du.unit} status={b.status} tone={b.tone} basis={b.why} />
            <KpiRing icon={Waves} label="Hole Cleaning" value={fmt(c.cuttings_pct, 2)} unit="%" status={c.cut_level === 'Unknown' && !cur.drilling_now ? 'Not drilling' : c.cut_level} tone={LV_TONE[c.cut_level]} basis="Modelled cuttings concentration (Moore slip) vs section limit" />
            <KpiRing icon={Gauge} label="Hydraulics" value={fmt(bar(cur.spp), 0)} unit="bar" status={hydStatus[0]} tone={hydStatus[1]} basis="Measured SPP; status = agreement with the hydraulics model within the configured tolerance" />
            <KpiRing icon={ShieldAlert} label="Wellbore Risk" value={fmt(r.overall, 0)} unit="/100" status={r.overall_band || 'No score'} tone={BAND_TONE[r.overall_band] || 'muted'} basis={r.method} />
            <KeyParams data={data} du={du} />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1fr 0.94fr 1.66fr', height: U(278) }}>
            <Panel title="Wellbore Schematic"><Schematic data={data} u={u} /></Panel>
            <Panel title="Key Indicators">
                <KV rows={[
                    ['Gain / Loss (unexplained)', isNum(c.unexplained_m3) ? `${sgn(c.unexplained_m3)}${fmt(c.unexplained_m3, 2)} m³` : '--', isNum(c.unexplained_m3) && c.unexplained_m3 !== 0 ? 'tx-warn' : 'tx-ok', 'Sum of active-volume changes not explained by transfers, tripping or sensor steps'],
                    ['Return Flow', `${ret[0]} ${ret[1]}`, '', isNum(cur.flow_out_cal) ? 'Calibrated paddle' : 'Uncalibrated paddle reading'],
                    ['Annular Velocity', isNum(cur.av_now) ? `${fmt(cur.av_now, 2)} m/s` : '--', `tx-${LV_TONE[c.av_level] || 'muted'}`, `Level: ${c.av_level}`],
                    ['Cuttings Risk', c.cut_level, `tx-${LV_TONE[c.cut_level] || 'muted'}`],
                    ['SPP Trend (30 min)', isNum(h.spp_change_pct) ? `${sgn(h.spp_change_pct)}${fmt(h.spp_change_pct, 1)} %` : '--', ''],
                    ...RISKS.map(([k, l]) => [`${l} Risk`, isNum(r.scores[k]) ? `${fmt(r.scores[k], 0)} /100` : 'No score', `tx-${BAND_TONE[r.bands[k]] || 'muted'}`, 'Indicator score, not a probability']),
                ]} />
            </Panel>
            <Panel title="Real-time Trends" tag={data.simulated ? ['simulated'] : null}>
                <div className="wb-subtabs">{['ECD', 'Pore Pressure', 'Mud Weight', 'Annular Velocity'].map(t => <button key={t} type="button" className={tr === t ? 'is-active' : ''} onClick={() => setTr(t)}>{t}</button>)}</div>
                {dens ? (rows.some(x => isNum(x.mw) || isNum(x.pp)) ? <EmphChart rows={rows} domain={domain} span={span} u={u} du={du}
                    lines={[dl('ecd', 'ECD (model)', C.blue), dl('pp', `Pore Pressure (${ppfgTag(data) || 'n/a'})`, C.yellow), dl('fg', `Fracture Gradient (${ppfgTag(data) || 'n/a'})`, C.red), dl('mw', 'Mud Weight (mud check)', C.green)]} />
                    : <NA>No mud check or PP/FG profile for this period.</NA>)
                    : <TimeChart rows={rows} domain={domain} span={span} u={u} digits={2} yLeft={{ label: 'Velocity (m/s)', domain: [0, 'auto'] }}
                        refs={isNum(data.inputs.targets?.av_min_mps) ? [{ y: data.inputs.targets.av_min_mps, color: C.yellow, label: `Min ${data.inputs.targets.av_min_mps} m/s` }] : []}
                        lines={[{ key: 'av', name: 'Open-hole annular velocity (m/s)', color: C.green }]} />}
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.42fr 1fr 1.46fr', height: U(186) }}>
            <Panel title="Flow In vs Return Flow" tag={data.inputs.flow_cal ? ['calibrated', 'meas'] : ['uncalibrated paddle']}><FlowChart rows={rows} data={data} domain={domain} span={span} u={u} /></Panel>
            <Panel title="Tank Volumes" sub="(m³, measured)">
                {tanks.some(t => isNum(t.v)) ? <ResponsiveContainer width="100%" height="100%"><BarChart data={tanks} margin={{ top: 16, right: 6, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} /><XAxis dataKey="l" tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} interval={0} />
                    <YAxis width={34 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} domain={[0, 'auto']} />
                    <Tooltip contentStyle={TIP} formatter={(v, n, p) => [`${fmt(v, 2)} m³${p.payload.active ? ' (active system)' : ''}`, p.payload.l]} isAnimationActive={false} cursor={{ fill: 'rgba(30,144,255,0.08)' }} />
                    <Bar dataKey="v" isAnimationActive={false} radius={[2, 2, 0, 0]}>{tanks.map(t => <Cell key={t.k} fill={t.active ? '#1e90ff' : '#1a5a96'} />)}
                        <LabelList dataKey="v" position="top" formatter={v => fmt(v, 1)} fill="#fff" fontSize={fs} /></Bar>
                </BarChart></ResponsiveContainer> : <NA>No tank-volume tags mapped.</NA>}
                <p className="ds-note">Active system: {c.active_tanks.map(k => k.replace('tank', 'Tank ').replace('trip_Tank ', 'Trip tank')).join(', ') || 'not configured'} = {fmt(c.active_m3, 1)} m³</p>
            </Panel>
            <Panel title="Cuttings Concentration" tag={['model']}><CuttingsChart rows={rows} data={data} domain={domain} span={span} u={u} /></Panel>
        </div>
    </div>;
}

function EmphChart({ rows, domain, span, u, du, lines }: { rows?: any; domain?: any; span?: any; u?: any; du?: any; lines?: any }) {
    const fs = Math.max(10, Math.round(10 * u));
    return <TimeChartW rows={rows} domain={domain} span={span} u={u} fs={fs} digits={du.dg} yLabel={`EMW (${du.unit})`} lines={lines} />;
}

// TimeChart variant with per-line stroke width (emphasis of the selected parameter).
function TimeChartW({ rows, domain, span, u, fs, digits, yLabel, lines }: { rows?: any; domain?: any; span?: any; u?: any; fs?: any; digits?: any; yLabel?: any; lines?: any }) {
    const last = k => { for (let i = rows.length - 1; i >= 0; i -= 1) if (isNum(rows[i][k])) return rows[i][k]; return null; };
    return <div className="wb-tcw"><ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={GRID} />
            <XAxis dataKey="t" type="number" scale="time" domain={domain} allowDataOverflow tickFormatter={v => tickTime(v, span)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} minTickGap={40 * u} />
            <YAxis width={44 * u} domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} tickFormatter={v => fmt(v, digits === 1 ? 0 : 1)}
                label={{ value: yLabel, angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 6, style: { textAnchor: 'middle' } }} />
            <Tooltip contentStyle={TIP} labelFormatter={fmtMs} formatter={(v, n) => [fmt(v, digits + 1), n]} isAnimationActive={false} />
            <Legend verticalAlign="bottom" height={18 * u} iconType="square" iconSize={9} wrapperStyle={{ fontSize: fs }} />
            {lines.map(l => <Line key={l.key} dataKey={l.key} name={l.name} stroke={l.color} strokeWidth={l.width || 1.6} dot={false} isAnimationActive={false} connectNulls={false} />)}
        </LineChart>
    </ResponsiveContainer>
        <div className="wb-endtags">{lines.map(l => isNum(last(l.key)) && <b key={l.key} style={{ color: l.color, borderColor: l.color }}>{fmt(last(l.key), digits)}</b>)}</div>
    </div>;
}

// ================================================================== 2. WELL BALANCE
function ProfileChart({ data, du, u }: { data?: any; du?: any; u?: any }) {
    const fs = Math.max(10, Math.round(10 * u));
    const prof = data.balance.profile.filter(p => !isNum(p.fit_sg)).map(p => ({ tvd: p.tvd, md: p.md, pp: du.d(p.pp_sg), fg: du.d(p.fg_sg), mw: du.d(p.mw_sg), ecd: du.d(p.ecd_sg) }));
    const fitp = data.balance.profile.find(p => isNum(p.fit_sg));
    if (!prof.some(p => isNum(p.pp) || isNum(p.mw))) return <NA>No PP/FG profile and no mud check: pressure profile not available.</NA>;
    if (fitp && prof.length) { const near = prof.reduce((a, p) => (Math.abs(p.tvd - fitp.tvd) < Math.abs(a.tvd - fitp.tvd) ? p : a), prof[0]); near.fit = du.d(fitp.fit_sg); }
    const xs = prof.flatMap(p => [p.pp, p.fg, p.mw, p.ecd, p.fit]).filter(isNum);
    const st = du.unit === 'ppg' ? 1 : 0.1;
    const xd = [Math.floor(Math.min(...xs) / st) * st, Math.ceil(Math.max(...xs) / st) * st];
    const maxT = Math.max(...prof.map(p => p.tvd || 0));
    return <ResponsiveContainer width="100%" height="100%"><ComposedChart data={prof} layout="vertical" margin={{ top: 2, right: 10, bottom: 10, left: 0 }}>
        <CartesianGrid stroke={GRID} />
        <XAxis type="number" domain={xd} allowDataOverflow tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} tickFormatter={v => fmt(v, du.unit === 'ppg' ? 0 : 1)}
            label={{ value: `EMW (${du.unit})`, position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} />
        <YAxis type="number" dataKey="tvd" width={42 * u} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} domain={[0, maxT]} allowDataOverflow tickFormatter={v => fmt(v, 0)}
            label={{ value: 'TVD (m)', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 8, style: { textAnchor: 'middle' } }} />
        <Tooltip contentStyle={TIP} labelFormatter={v => `${fmt(v, 0)} m TVD`} formatter={(v, n) => [`${fmt(v, du.dm)} ${du.unit}`, n]} isAnimationActive={false} />
        <Legend verticalAlign="top" height={16 * u} iconType="square" iconSize={9} wrapperStyle={{ fontSize: fs }} />
        <Line dataKey="pp" name="Pore Pressure" stroke={C.green} dot={{ r: 1.3 }} isAnimationActive={false} connectNulls />
        <Line dataKey="mw" name="Mud Weight" stroke={C.blue} dot={{ r: 1.3 }} isAnimationActive={false} connectNulls />
        <Line dataKey="ecd" name="ECD" stroke={C.yellow} dot={{ r: 1.3 }} isAnimationActive={false} connectNulls />
        <Line dataKey="fg" name="Fracture Gradient" stroke={C.red} dot={{ r: 1.3 }} isAnimationActive={false} connectNulls />
        {fitp && <Scatter dataKey="fit" name={`${data.inputs.fit?.type || 'LOT/FIT'} at shoe`} fill="#fff" shape="diamond" isAnimationActive={false} />}
    </ComposedChart></ResponsiveContainer>;
}

function WindowChart({ data, du, u }: { data?: any; du?: any; u?: any }) {
    const fs = Math.max(9, Math.round(10 * u));
    const p = data.balance.profile.filter(x => !isNum(x.fit_sg) && isNum(x.tvd));
    const b = data.balance;
    const ok = p.filter(x => isNum(x.pp_sg) && isNum(x.fg_sg));
    if (ok.length < 2) return <NA>Pore-pressure and fracture-gradient profile needed for the mud-weight window.</NA>;
    const vals: any = [...ok.flatMap(x => [x.pp_sg, x.fg_sg]), b.mw_sg, ...p.map(x => x.ecd_sg)].filter(isNum).map(du.d);
    const lo = Math.floor(Math.min(...vals) * 0.97 * 2) / 2, hi = Math.ceil(Math.max(...vals) * 1.03 * 2) / 2;
    const W = 300, H = 170, L = 34, R = 12, T = 14, B = 28;
    const maxT = Math.max(...p.map(x => x.tvd));
    const X = v => L + ((v - lo) / (hi - lo)) * (W - L - R), Y = t => T + (t / (maxT || 1)) * (H - T - B);
    const poly = (a, bk) => ok.map(x => `${X(du.d(x[a]))},${Y(x.tvd)}`).concat([...ok].reverse().map(x => `${X(du.d(x[bk]))},${Y(x.tvd)}`)).join(' ');
    const left = ok.map(x => `${X(du.d(x.pp_sg))},${Y(x.tvd)}`).concat([`${X(lo)},${Y(ok[ok.length - 1].tvd)}`, `${X(lo)},${Y(ok[0].tvd)}`]).join(' ');
    const right = ok.map(x => `${X(du.d(x.fg_sg))},${Y(x.tvd)}`).concat([`${X(hi)},${Y(ok[ok.length - 1].tvd)}`, `${X(hi)},${Y(ok[0].tvd)}`]).join(' ');
    const line = key => p.filter(x => isNum(x[key])).map(x => `${X(du.d(x[key]))},${Y(x.tvd)}`).join(' ');
    const ticksX = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
    const last = ok[ok.length - 1];
    return <svg viewBox={`0 0 ${W} ${H}`} className="wb-win" preserveAspectRatio="none" role="img" aria-label="Mud weight window">
        <polygon points={left} fill="rgba(250,204,21,0.10)" />
        <polygon points={poly('pp_sg', 'fg_sg')} fill="rgba(34,224,122,0.22)" stroke="rgba(34,224,122,0.6)" />
        <polygon points={right} fill="rgba(244,63,94,0.30)" />
        {ticksX.map(v => <g key={v}><line x1={X(v)} x2={X(v)} y1={T} y2={H - B} stroke={GRID} /><text x={X(v)} y={H - B + 10} textAnchor="middle" fill={AXIS} fontSize={fs}>{fmt(v, du.unit === 'ppg' ? 1 : 2)}</text></g>)}
        {[0, 0.5, 1].map(f => <text key={f} x={L - 3} y={Y(maxT * f) + 3} textAnchor="end" fill={AXIS} fontSize={fs}>{fmt(mul(maxT, f), 0)}</text>)}
        <text x={(L + W) / 2} y={H - 2} textAnchor="middle" fill={AXIS} fontSize={fs}>EMW ({du.unit}) · depth TVD (m)</text>
        <polyline points={line('mw_sg')} fill="none" stroke={C.yellow} strokeWidth={2} />
        {p.some(x => isNum(x.ecd_sg)) && <polyline points={line('ecd_sg')} fill="none" stroke={C.cyan} strokeWidth={2} />}
        <text x={X(du.d(last.pp_sg)) - 3} y={T + 10} textAnchor="end" fill="#fde68a" fontSize={fs}>Below PP</text>
        <text x={(X(du.d(ok[0].pp_sg)) + X(du.d(ok[0].fg_sg))) / 2} y={T - 3} textAnchor="middle" fill="#86efac" fontSize={fs} fontWeight={700}>Operating window ({ppfgTag(data)})</text>
        <text x={Math.min(W - R - 2, X(du.d(last.fg_sg)) + 4)} y={T + 10} textAnchor={X(du.d(last.fg_sg)) > W - 60 ? 'end' : 'start'} fill="#fda4af" fontSize={fs} fontWeight={700}>Fracture risk</text>
        {[['PP', b.pp_hole_sg, '#fde68a', 0.62], ['MW', b.mw_sg, C.yellow, 0.82], ['ECD', b.ecd_sg ?? b.ecd_last_sg, C.cyan, 0.42], ['FG', b.fg_hole_sg, '#fda4af', 0.62]].filter(x => isNum(x[1])).map(([l, v, col, f]) =>
            <text key={l} x={X(du.d(v))} y={T + (H - T - B) * f} textAnchor="middle" fill={col} fontSize={fs + 1} fontWeight={800} paintOrder="stroke" stroke="#061629" strokeWidth={3}>{l} {fmt(du.d(v), du.dg)}</text>)}
    </svg>;
}

function Balance({ data, du, rows, domain, span, u }: { data?: any; du?: any; rows?: any; domain?: any; span?: any; u?: any }) {
    const b = data.balance, m = b.margins || {};
    const cons = data.risk.contributors;
    const fmU = (cons.loss || []).find(x => x.name.startsWith('Fracture margin'))?.utilisation_pct;
    const obU = (cons.influx || []).find(x => x.name.startsWith('Overbalance'))?.utilisation_pct;
    const fit = data.inputs.fit;
    const minMargin = [m.overbalance_sg, m.frac_margin_sg].filter(isNum);
    const prof = b.profile.filter(p => !isNum(p.fit_sg));
    const stations = prof.filter((_, i) => i % 5 === 0 || i === prof.length - 1);
    const mwAge = data.inputs.mw_age_h;
    const recs = recsFor(data.recommendations, ['Data', 'Balance', 'Mud', 'Targets']);
    const ib = (v, warn = 67, bad = 100) => (v >= bad ? C.red : v >= warn ? C.yellow : C.green);
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ ...KPIROW('repeat(5, minmax(0, 1fr))'), height: U(88) }}>
            <KpiRing icon={Droplets} label="Mud Weight" value={fmt(du.d(b.mw_sg), du.dg)} unit={du.unit} status={isNum(mwAge) ? `Mud check · ${fmt(mwAge, 1)} h ago` : 'No mud check'} tone={isNum(b.mw_sg) ? (mwAge > 12 ? 'warn' : 'info') : 'muted'} basis="Latest mud check (manual measurement)" />
            <KpiRing icon={CircleDot} label="ECD" value={fmt(du.d(b.ecd_sg), du.dg)} unit={du.unit} status={isNum(b.ecd_sg) ? `Model · +${fmt(du.d(b.ecd_sg - b.mw_sg), du.dm)} APL` : 'Pumps off'} tone={isNum(b.ecd_sg) ? 'info' : 'muted'} basis="MW + annular friction loss ÷ (0.0981 × TVD), API RP 13D power law" />
            <KpiRing icon={Gauge} label="Pore Pressure" value={fmt(du.d(b.pp_hole_sg), du.dg)} unit={du.unit} status={ppfgTag(data) ? `${ppfgTag(data) === 'approved' ? 'Approved' : 'Planned (GTO)'} · ${fmt(data.depth.hole_tvd, 0)} m TVD` : 'No profile'} tone={ppfgTag(data) === 'approved' ? 'info' : ppfgTag(data) ? 'warn' : 'muted'} basis={data.inputs.ppfg?.label} />
            <KpiRing icon={AlertTriangle} label="Fracture Gradient" value={fmt(du.d(b.fg_hole_sg), du.dg)} unit={du.unit} status={fit ? `${fit.type} at shoe ${fmt(du.d(fit.emw_sg), du.dg)}` : ppfgTag(data) ? 'Profile estimate · no LOT/FIT' : 'No profile'} tone={fit ? 'info' : ppfgTag(data) ? 'warn' : 'muted'} basis={data.inputs.ppfg?.label} />
            <KpiRing icon={ShieldCheck} label="Safety Margin (min)" value={minMargin.length ? fmt(du.d(Math.min(...minMargin)), du.dm) : null} unit={du.unit} status={b.status} tone={b.tone} basis={b.why} />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.38fr 1.12fr 1.02fr', height: U(204) }}>
            <Panel title="Wellbore Pressure Profile" sub="(EMW vs TVD)" tag={[`PP/FG ${ppfgTag(data) || 'missing'}`]}><ProfileChart data={data} du={du} u={u} /></Panel>
            <Panel title="Mud Weight Window"><WindowChart data={data} du={du} u={u} /></Panel>
            <Panel title="Well Balance Status">
                <KV rows={[
                    ['Current Mud Weight', isNum(b.mw_sg) ? `${fmt(du.d(b.mw_sg), du.dg)} ${du.unit}` : '--'],
                    ['ECD at Bit (model)', isNum(b.ecd_sg) ? `${fmt(du.d(b.ecd_sg), du.dg)} ${du.unit}` : 'pumps off'],
                    ['Pore Pressure @ hole depth', isNum(b.pp_hole_sg) ? `${fmt(du.d(b.pp_hole_sg), du.dg)} ${du.unit}` : '--'],
                    ['Fracture Gradient @ hole depth', isNum(b.fg_hole_sg) ? `${fmt(du.d(b.fg_hole_sg), du.dg)} ${du.unit}` : '--'],
                    ['Margin to Fracture (min)', isNum(m.frac_margin_sg) ? `${fmt(du.d(m.frac_margin_sg), du.dm)} ${du.unit} @ ${fmt(m.fm_md, 0)} m` : '--', '', m.fm_basis],
                    ['Margin to Pore Pressure (min)', isNum(m.overbalance_sg) ? `${fmt(du.d(m.overbalance_sg), du.dm)} ${du.unit} @ ${fmt(m.ob_md, 0)} m` : '--', '', 'static MW − PP'],
                    ['Pressure at bit TVD (MW)', isNum(b.mw_sg) && isNum(data.depth.bit_tvd) ? `${fmt(b.mw_sg * 0.0980665 * data.depth.bit_tvd, 0)} bar` : '--', '', 'hydrostatic, static'],
                    ['Well Balance Status', b.status, `tx-${b.tone}`, b.why],
                ]} />
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.38fr 1.18fr 0.96fr', height: U(140) }}>
            <Panel title="Depth vs Pressure Data">
                <Table cls="ds-table-num ds-table-tight" head={['MD (m)', 'TVD (m)', `MW (${du.unit})`, `ECD (${du.unit})`, `PP (${du.unit})`, `FG (${du.unit})`, 'PP (bar)']}
                    rows={stations.map(p => [fmt(p.md, 0), fmt(p.tvd, 0), fmt(du.d(p.mw_sg), du.dg), fmt(du.d(p.ecd_sg), du.dg), fmt(du.d(p.pp_sg), du.dg), fmt(du.d(p.fg_sg), du.dg), fmt(p.pp_bar, 0)])} />
            </Panel>
            <Panel title="Pressure Margin Trend" sub="(min over open hole)">
                {rows.some(r => isNum(r.ob) || isNum(r.fm)) ? <TimeChart rows={rows} domain={domain} span={span} u={u} digits={du.dm} yLeft={{ label: `Margin (${du.unit})` }}
                    refs={[isNum(data.inputs.targets.overbalance_min_sg) && { y: du.d(data.inputs.targets.overbalance_min_sg), color: C.cyan, label: 'min OB' }].filter(Boolean)}
                    lines={[{ key: 'ob', name: 'Margin to Pore Pressure', color: C.cyan }, { key: 'fm', name: 'Margin to Fracture', color: C.yellow }]} />
                    : <NA>Needs mud checks and a PP/FG profile.</NA>}
            </Panel>
            <Panel title="Recommendations" sub="(rule-based)"><Checks items={recs} /></Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1fr 1fr 0.92fr', height: U(134) }}>
            <Panel title="Annular Pressure Loss (APL)" tag={['model']}>
                {rows.some(r => isNum(r.apl)) ? <TimeChart rows={rows} domain={domain} span={span} u={u} digits={1} yLeft={{ label: 'APL (bar)' }} lines={[{ key: 'apl', name: 'Model APL (bar)', color: C.green }]} />
                    : <NA>APL needs pumping samples with mud rheology and string geometry.</NA>}
                <p className="ds-note" title={b.apl_measured_reason}>Measured APL: n/a (no PWD tag mapped)</p>
            </Panel>
            <Panel title="Pore Pressure & Fracture Gradient Trend">
                {rows.some(r => isNum(r.pp)) ? <TimeChart rows={rows} domain={domain} span={span} u={u} digits={du.dg} yLeft={{ label: `EMW (${du.unit})` }}
                    lines={[{ key: 'pp', name: `Pore Pressure @ hole depth (${ppfgTag(data)})`, color: C.green }, { key: 'fg', name: `Fracture Gradient (${ppfgTag(data)})`, color: C.red }]} /> : <NA>No PP/FG profile.</NA>}
            </Panel>
            <Panel title="Formation Integrity Indicators">
                <div className="ds-hbars wb-ibars">
                    {[['Window used', b.window_use_pct, 'Window used = (ECD or MW − PP) ÷ (FG − PP) at hole depth'],
                        ['Frac-margin limit used', fmU, 'Approved minimum fracture margin ÷ actual minimum margin'],
                        ['Overbalance limit used', obU, 'Approved minimum overbalance ÷ actual minimum overbalance']].map(([l, v, t]) => <div key={l} title={t}><span>{l}</span>
                        <i><s style={{ width: `${Math.max(0, Math.min(100, v || 0))}%`, background: ib(v || 0) }} /></i><b>{isNum(v) ? `${fmt(v, 0)} %` : 'n/a'}</b></div>)}
                    <div title="Latest leak-off / formation-integrity test at the current casing shoe"><span>LOT / FIT (shoe)</span><em className="wb-txt">{fit ? `${fit.type} ${fmt(du.d(fit.emw_sg), du.dg)} ${du.unit} @ ${fmt(fit.md, 0)} m${fit.simulated ? ' (sim.)' : ''}` : 'not recorded'}</em></div>
                </div>
            </Panel>
        </div>
    </div>;
}

// ================================================================== 3. HOLE CLEANING
function PsdChart({ psd, u }: { psd?: any; u?: any }) {
    const fs = Math.max(10, Math.round(10 * u));
    if (!psd) return <NA>No particle-size distribution recorded. Enter a lab/shaker PSD in Configure › Records › Cuttings PSD.</NA>;
    return <ResponsiveContainer width="100%" height="100%"><ComposedChart data={psd.bins} margin={{ top: 4, right: 4, bottom: 10, left: 0 }}>
        <CartesianGrid stroke={GRID} />
        <XAxis dataKey="size_um" scale="log" type="number" domain={['dataMin', 'dataMax']} ticks={psd.bins.filter((_, i) => i % 2 === 0).map(b => b.size_um)} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID}
            label={{ value: 'Particle Size (µm, log)', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} />
        <YAxis yAxisId="l" width={34 * u} domain={[0, 100]} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: '% by mass', angle: -90, position: 'insideLeft', fill: AXIS, fontSize: fs, dx: 8, style: { textAnchor: 'middle' } }} />
        <Tooltip contentStyle={TIP} labelFormatter={v => `${v} µm`} formatter={(v, n) => [`${fmt(v, 1)} %`, n]} isAnimationActive={false} />
        <Scatter yAxisId="l" dataKey="pct" name="Fraction" fill="#38bdf8" isAnimationActive={false} />
        <Line yAxisId="l" dataKey="pct" stroke="#38bdf8" dot={false} isAnimationActive={false} name="Fraction (%)" />
        <Line yAxisId="l" dataKey="cum" stroke={C.green} strokeDasharray="4 3" dot={false} isAnimationActive={false} name="Cumulative (%)" />
    </ComposedChart></ResponsiveContainer>;
}

function Heatmap({ hm, u, data }: { hm?: any; u?: any; data?: any }) {
    if (!hm) return <NA>{data.inputs.cleaning_missing ? `Needs ${data.inputs.cleaning_missing}.` : 'No drilling samples with complete hydraulics inputs in this period.'}</NA>;
    return <HeatDrawing hm={hm} u={u} data={data} />;
}
function HeatDrawing({ hm, u, data }: { hm?: any; u?: any; data?: any }) {
    const fs = Math.max(11, Math.round(10 * u));
    const [box, W, H] = useBox(420, 180);
    const L = 5 * fs, R = 5.4 * fs, T = 8, B = 1.9 * fs;
    const cw = (W - L - R) / hm.nt, ch = (H - T - B) / hm.nd;
    const max = Math.max(hm.max || 1, data.inputs.targets?.cuttings_max_pct || 0);
    const col = v => heat(v / max);
    const tt = k => tickTime((hm.t0 + k * hm.dt) * 1000, (hm.nt * hm.dt) * 1000);
    return <div ref={box} className="wb-heat"><svg viewBox={`0 0 ${W} ${H}`} className="dp-map-svg" role="img" aria-label="Modelled cuttings concentration by depth and time">
        {hm.grid.map((row, ti) => row.map((v, di) => (isNum(v) ? <rect key={`${ti}-${di}`} x={L + ti * cw} y={T + di * ch} width={cw + 0.4} height={ch + 0.4} fill={col(v)}>
            <title>{`${tt(ti)} · ${fmt(mul(di, hm.dd), 0)}–${fmt((di + 1) * hm.dd, 0)} m MD: ${fmt(v, 2)} %`}</title></rect> : null)))}
        <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="none" stroke="#1e4b7a" />
        {[0, 0.25, 0.5, 0.75, 1].map(f => <text key={f} x={L - 3} y={T + (H - T - B) * f + 3} textAnchor="end" fill={AXIS} fontSize={fs}>{fmt(hm.dd * hm.nd * f, 0)}</text>)}
        {[0, Math.floor(hm.nt / 3), Math.floor((2 * hm.nt) / 3), hm.nt - 1].map(k => <text key={k} x={L + (k + 0.5) * cw} y={H - 6} textAnchor="middle" fill={AXIS} fontSize={fs}>{tt(k)}</text>)}
        <text x={10} y={(H - B) / 2} transform={`rotate(-90 10 ${(H - B) / 2})`} textAnchor="middle" fill={AXIS} fontSize={fs}>MD (m)</text>
        {Array.from({ length: 20 }, (_, i) => <rect key={i} x={W - R + 12} y={T + ((H - T - B) * i) / 20} width={10} height={(H - T - B) / 20 + 0.5} fill={col(max * (1 - i / 20))} />)}
        <text x={W - R + 24} y={T + 8} fill={AXIS} fontSize={fs - 1}>{fmt(max, 1)}%</text><text x={W - R + 24} y={H - B} fill={AXIS} fontSize={fs - 1}>0%</text>
    </svg></div>;
}

function Cleaning({ data, du, rows, domain, span, u }: { data?: any; du?: any; rows?: any; domain?: any; span?: any; u?: any }) {
    const [fbOpen, setFbOpen] = useState(false);
    const c = data.cleaning, cur = data.current, tg = data.inputs.targets;
    const worst = [c.cut_level, c.av_level].includes('Alert') ? 'Alert' : [c.cut_level, c.av_level].includes('Watch') ? 'Watch' : [c.cut_level, c.av_level].every(x => x === 'Normal') ? 'Normal' : 'Unknown';
    const recs = recsFor(data.recommendations, ['Data', 'Cleaning', 'Volumes', 'Flow']);
    const ret = isNum(cur.flow_out_cal) ? [fmt(lpm(cur.flow_out_cal), 0), 'L/min', 'Calibrated paddle', 'info'] : isNum(cur.flow_out_pct) ? [fmt(cur.flow_out_pct, 0), '%', 'Paddle, uncalibrated', 'muted'] : [null, '', 'No sensor', 'muted'];
    const rtT = c.rt_trend;
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ ...KPIROW('repeat(5, minmax(0, 1fr))'), height: U(88) }}>
            <KpiRing icon={Waves} label="Cuttings Concentration" value={fmt(c.cuttings_pct, 2)} unit="%" status={c.cut_level === 'Unknown' && !cur.drilling_now ? 'Not drilling' : `${c.cut_level} · model`} tone={LV_TONE[c.cut_level]} basis={`Limit ${tg.cuttings_max_pct ?? 'not set'} % (${tg.source?.cuttings_max_pct})`} />
            <KpiRing icon={Wind} label="Annular Velocity (open hole)" value={fmt(cur.av_now, 2)} unit="m/s" status={cur.pumping_now ? `${c.av_level} · min ${tg.av_min_mps ?? '—'}` : 'Pumps off'} tone={cur.pumping_now ? LV_TONE[c.av_level] : 'muted'} basis={`Q ÷ annular area of the slowest open-hole interval; minimum from ${tg.source?.av_min_mps}`} />
            <KpiRing icon={Activity} label="Return Flow" value={ret[0]} unit={ret[1]} status={ret[2]} tone={ret[3]} basis={data.inputs.flow_cal?.ref || 'Paddle % is not a flow rate without a verified calibration'} />
            <KpiRing icon={Layers} label="Pit Volume / Active" value={fmt(c.active_m3, 1)} unit="m³" status={isNum(c.unexplained_m3) ? `Unexplained ${sgn(c.unexplained_m3)}${fmt(c.unexplained_m3, 2)} m³` : 'Tanks not mapped'} tone={c.unexplained_m3 ? 'warn' : isNum(c.active_m3) ? 'ok' : 'muted'} basis="Sum of configured active tanks (measured); transfers / tripping / sensor steps excluded from 'unexplained'" />
            <KpiRing icon={TrendingDown} label="Settling Trend (transport ratio)" value={isNum(c.transport_ratio) ? fmt(c.transport_ratio * 100, 0) : null} unit="%" status={rtT ? `${rtT.dir} (1 h)` : 'Insufficient data'} tone={rtT ? (rtT.dir === 'Decreasing' ? 'warn' : 'ok') : 'muted'} basis="Transport ratio = 1 − slip velocity (Moore) ÷ annular velocity; trend = median of the 2nd half vs 1st half of the last hour" />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.97fr 1fr 1.06fr', height: U(204) }}>
            <Panel title="Cuttings Concentration Trend" tag={['model']}><CuttingsChart rows={rows} data={data} domain={domain} span={span} u={u} /></Panel>
            <Panel title="Particle Size Distribution" sub={c.psd ? `(${fmtTime(c.psd.t, true)} · D50 ${fmt(c.psd.d50_um, 0)} µm)` : ''} tag={c.psd ? [c.psd.simulated ? 'simulated lab' : 'measured', c.psd.simulated ? 'est' : 'meas'] : null}><PsdChart psd={c.psd} u={u} /></Panel>
            <Panel title="Flow In vs Return Flow" tag={data.inputs.flow_cal ? ['calibrated', 'meas'] : ['uncalibrated paddle']} action={<DetailsButton label="Pump-stop flowback" onClick={() => setFbOpen(true)} />}>
                <FlowChart rows={rows} data={data} domain={domain} span={span} u={u} />{fbOpen && <FlowbackModal onClose={() => setFbOpen(false)} />}</Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.97fr 1.17fr 0.89fr', height: U(214) }}>
            <Panel title="Hole Cleaning Status">
                <KV rows={[
                    ['Cuttings Concentration (model)', isNum(c.cuttings_pct) ? `${fmt(c.cuttings_pct, 2)} %` : '--'],
                    ['Annular Velocity (open hole)', isNum(cur.av_now) ? `${fmt(cur.av_now, 2)} m/s` : '--'],
                    ['Annular Velocity (slowest interval)', isNum(cur.va_min_mps) && cur.pumping_now ? `${fmt(cur.va_min_mps, 2)} m/s` : '--'],
                    ['Return Flow', ret[0] != null ? `${ret[0]} ${ret[1]}` : '--', '', ret[2]],
                    ['Pit Gain / Loss (unexplained)', isNum(c.unexplained_m3) ? `${sgn(c.unexplained_m3)}${fmt(c.unexplained_m3, 2)} m³` : '--', c.unexplained_m3 ? 'tx-warn' : 'tx-ok'],
                    ['Transport Ratio (Moore)', isNum(c.transport_ratio) ? `${fmt(c.transport_ratio * 100, 0)} %` : '--'],
                    ['Slip Velocity', isNum(cur.slip_velocity_mps) ? `${fmt(cur.slip_velocity_mps, 3)} m/s` : '--'],
                    ['Bed Thickness', 'not modelled', 'tx-muted', c.bed_reason],
                    ['Status', worst, `tx-${LV_TONE[worst]}`],
                ]} />
            </Panel>
            <Panel title="Depth vs Cuttings Concentration (Heatmap)" tag={['model · steady state']}><Heatmap hm={c.heatmap} u={u} data={data} /></Panel>
            <Panel title="Recommendations" sub="(rule-based)"><Checks items={recs} /></Panel>
        </div>
    </div>;
}

// ================================================================== 4. HYDRAULICS
const DIST_C = [C.blue, C.yellow, C.red, C.green];
function Hydraulics({ data, du, rows, domain, span, u, fs }: { data?: any; du?: any; rows?: any; domain?: any; span?: any; u?: any; fs?: any }) {
    const h = data.hydraulics, cur = data.current, tg = data.inputs.targets;
    const dist = h.distribution;
    const parts = dist ? [...dist.parts.map(p => ({ name: p.name, v: bar(p.psi) })), { name: dist.residual_psi >= 0 ? 'Unallocated (surface, motor/MWD, error)' : 'Model excess', v: bar(Math.abs(dist.residual_psi)), neg: dist.residual_psi < 0 }] : [];
    const tot = dist ? bar(Math.max(dist.measured_psi, dist.model_psi)) : null;
    const pts = (h.spp_vs_depth || []).map(p => ({ md: p.md, meas: bar(p.measured), model: bar(p.model) }));
    const recs = recsFor(data.recommendations, ['Data', 'Hydraulics', 'Pumps', 'Flow']);
    const tol = data.config?.acc_tol_spp_pct;
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ ...KPIROW('repeat(5, minmax(0, 1fr))'), height: U(88) }}>
            <KpiRing icon={Gauge} label="SPP" value={fmt(bar(cur.spp), 0)} unit="bar" status={data.stale ? 'Stale' : cur.pumping_now ? 'Measured' : 'Pumps off'} tone={data.stale ? 'muted' : 'info'} basis="Standpipe pressure (shared system measurement)" />
            <KpiRing icon={Droplets} label="Flow Rate" value={fmt(lpm(cur.flow_in), 0)} unit="L/min" status={cur.pumping_now ? 'Measured' : isNum(cur.flow_in) ? 'Pumps off (valid zero)' : 'No data'} tone={isNum(cur.flow_in) ? 'info' : 'muted'} basis="Flow-in meter" />
            <KpiRing icon={Wind} label="Annular Velocity" value={fmt(cur.av_now, 2)} unit="m/s" status={cur.pumping_now ? `${data.cleaning.av_level}` : 'Pumps off'} tone={cur.pumping_now ? LV_TONE[data.cleaning.av_level] : 'muted'} basis={`Open hole; minimum ${tg.av_min_mps ?? 'not set'} m/s`} />
            <KpiRing icon={Cog} label="Active Pumps" value={isNum(h.running) ? `${h.running}` : null} unit={`/ ${h.pumps.length}`} status={isNum(h.running) ? (h.running ? 'Running (SPM)' : 'All stopped') : 'No SPM tags'} tone={h.running ? 'ok' : 'muted'} basis="Pump running when SPM ≥ configured threshold" />
            <KpiRing icon={Zap} label="Hydraulic Efficiency (bit share)" value={fmt(h.bit_share_pct, 0)} unit="%" status={isNum(h.bit_share_pct) ? 'Bit ΔP ÷ SPP · model' : 'Needs TFA & pumping'} tone={isNum(h.bit_share_pct) ? 'info' : 'muted'} basis="Bit pressure share = modelled bit-nozzle loss ÷ measured SPP" />
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1fr 1fr 1fr', height: U(196) }}>
            <Panel title="Surface Pressure Trend">
                {rows.some(r => isNum(r.spp)) ? <TimeChart rows={rows} domain={domain} span={span} u={u} digits={0} yLeft={{ label: 'Pressure (bar)' }}
                    lines={[{ key: 'spp', name: 'SPP (measured)', color: C.blue }, { key: 'dspp', name: 'Δ SPP (measured − model)', color: C.red }]} /> : <NA>No SPP samples.</NA>}
            </Panel>
            <Panel title="Flow Rate & Pump Output">
                {rows.some(r => isNum(r.fin)) ? <TimeChart rows={rows} domain={domain} span={span} u={u} digits={0} yLeft={{ label: 'Flow (L/min)' }}
                    lines={[{ key: 'fin', name: 'Flow In (meter)', color: C.blue }, { key: 'pump', name: 'Pump Output (SPM × displacement)', color: C.green }]} /> : <NA>No flow samples.</NA>}
                {!data.inputs.equipment?.liner_in && <p className="ds-note">Pump output needs liner, stroke and efficiency (bit/BHA/pump record).</p>}
            </Panel>
            <Panel title="Hydraulic Parameters" tag={['model + measured']}>
                <KV rows={[
                    ['Actual SPP (measured)', `${fmt(bar(cur.spp), 0)} bar`],
                    ['Model SPP', cur.pumping_now && isNum(cur.model_spp_psi) ? `${fmt(bar(cur.model_spp_psi), 0)} bar` : '--'],
                    ['Delta SPP (unallocated)', dist ? `${sgn(dist.residual_psi)}${fmt(bar(dist.residual_psi), 0)} bar` : '--', '', dist?.residual_note],
                    ['Flow In', `${fmt(lpm(cur.flow_in), 0)} L/min`],
                    ['Return Flow', isNum(cur.flow_out_cal) ? `${fmt(lpm(cur.flow_out_cal), 0)} L/min` : isNum(cur.flow_out_pct) ? `${fmt(cur.flow_out_pct, 0)} % (paddle)` : '--'],
                    ['Annular Velocity', isNum(cur.av_now) ? `${fmt(cur.av_now, 2)} m/s` : '--'],
                    ['Nozzle Pressure Loss', cur.pumping_now && isNum(cur.bit_loss_psi) ? `${fmt(bar(cur.bit_loss_psi), 0)} bar` : '--'],
                    ['Annular Pressure Loss', cur.pumping_now && isNum(cur.annulus_loss_psi) ? `${fmt(bar(cur.annulus_loss_psi), 1)} bar` : '--'],
                    ['String Pressure Loss', cur.pumping_now && isNum(cur.string_loss_psi) ? `${fmt(bar(cur.string_loss_psi), 0)} bar` : '--'],
                    ['Hydraulic Horsepower (total / bit)', cur.pumping_now && isNum(cur.hhp_total) ? `${fmt(cur.hhp_total, 0)} / ${fmt(cur.hhp_bit, 0)} hp` : '--'],
                    ['HSI / Jet Velocity', cur.pumping_now && isNum(cur.hsi) ? `${fmt(cur.hsi, 2)} hp/in² · ${fmt(cur.jet_velocity_fts * 0.3048, 0)} m/s` : '--'],
                    ['Flow Regime (DP / BHA)', cur.regimes ? `${cur.regimes.drill_pipe || '-'} / ${cur.regimes.bha || '-'}` : '--'],
                    ['Model vs SPP', dist && dist.measured_psi ? `${fmt((100 * dist.residual_psi) / dist.measured_psi, 1)} % (tol ${tol ?? '—'} %)` : '--',
                        dist && dist.measured_psi && Math.abs((100 * dist.residual_psi) / dist.measured_psi) <= (tol || 10) ? 'tx-ok' : 'tx-warn'],
                ]} />
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1fr 0.85fr 1.15fr', height: U(176) }}>
            <Panel title="Pressure Loss Distribution" tag={['model']}>
                {dist ? <div className="ds-donut-row"><div className="ds-donut"><ResponsiveContainer width="100%" height="100%"><PieChart>
                    <Pie data={parts} dataKey="v" innerRadius="58%" outerRadius="92%" startAngle={90} endAngle={-270} isAnimationActive={false} stroke="#061629">{parts.map((p, i) => <Cell key={p.name} fill={p.neg ? '#64748b' : DIST_C[i]} />)}</Pie>
                    <Tooltip contentStyle={TIP} formatter={(v, n) => [`${fmt(v, 1)} bar`, n]} isAnimationActive={false} /></PieChart></ResponsiveContainer>
                    <div className="ds-donut-c"><b>{fmt(bar(dist.measured_psi), 0)}</b><small>bar SPP</small></div></div>
                    <div className="ds-legend">{parts.map((p, i) => <div key={p.name} title={p.name}><i style={{ background: p.neg ? '#64748b' : DIST_C[i], borderRadius: '50%' }} /><span>{p.name.replace(' (surface, motor/MWD, error)', '').replace(' (drill pipe + BHA)', '')}</span>
                        <b>{fmt(p.v, 0)} bar ({fmt((100 * p.v) / tot, 0)} %)</b></div>)}</div></div>
                    : <NA>{cur.pumping_now ? `Model incomplete: ${(data.inputs.missing || []).join(', ') || 'inputs missing'}.` : 'Pumps off: no circulating pressure losses.'}</NA>}
            </Panel>
            <Panel title="Hydraulic Model vs Depth" tag={['model']}>
                {pts.length ? <ResponsiveContainer width="100%" height="100%"><ComposedChart data={pts} layout="vertical" margin={{ top: 2, right: 10, bottom: 10, left: 0 }}>
                    <CartesianGrid stroke={GRID} /><XAxis type="number" domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Pressure (bar)', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} />
                    <YAxis type="number" dataKey="md" width={42 * u} domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} tickFormatter={v => fmt(v, 0)} />
                    <Tooltip contentStyle={TIP} labelFormatter={v => `${fmt(v, 0)} m MD`} formatter={(v, n) => [`${fmt(v, 0)} bar`, n]} isAnimationActive={false} />
                    <Legend verticalAlign="top" height={16 * u} iconType="square" iconSize={9} wrapperStyle={{ fontSize: fs }} />
                    <Scatter dataKey="meas" name="Actual SPP" fill={C.blue} isAnimationActive={false} />
                    <Scatter dataKey="model" name="Modelled SPP" fill={C.yellow} isAnimationActive={false} />
                </ComposedChart></ResponsiveContainer> : <NA>No pumping samples with a complete hydraulics model in this period.</NA>}
            </Panel>
            <Panel title="Pump Performance">
                <div className="wb-pumps">{h.pumps.map(p => <div key={p.name} className="wb-pump">
                    <header><b>{p.name}</b><span className={p.running ? 'tx-ok' : 'tx-muted'}>● {p.running == null ? 'No data' : p.running ? 'Running' : 'Stopped'}</span></header>
                    <KV rows={[['SPM', fmt(p.spm, 0)], ['Pressure', `${fmt(bar(cur.spp), 0)} bar*`, '', 'Shared SPP - individual pump pressures are not measured'],
                        ['Output (calc.)', isNum(p.output_gpm) ? `${fmt(lpm(p.output_gpm), 0)} L/min` : '--', '', 'SPM × 0.0102 × liner² × stroke × efficiency'],
                        ['Vol. Eff.', isNum(p.eff_pct) ? `${fmt(p.eff_pct, 0)} % (cfg)` : 'not recorded', '', p.eff_basis],
                        ['Liner', isNum(p.liner_in) ? `${p.liner_in}" × ${p.stroke_in}"` : '--'],
                        ['Liner Cond.', 'no inspection', 'tx-muted', h.liner_reason]]} />
                </div>)}</div>
                <p className="ds-note">* shared SPP (not measured per pump).{h.pump_check?.difference_pct != null ? ` Flow meter vs calculated output: ${sgn(h.pump_check.difference_pct)}${fmt(h.pump_check.difference_pct, 1)} %` : ''}</p>
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '0.92fr 1.08fr', height: U(122) }}>
            <Panel title="Annular Velocity Trend" sub="(open hole)">
                {rows.some(r => isNum(r.av)) ? <TimeChart rows={rows} domain={domain} span={span} u={u} digits={2} yLeft={{ label: 'Velocity (m/s)', domain: [0, 'auto'] }}
                    refs={isNum(tg.av_min_mps) ? [{ y: tg.av_min_mps, color: C.yellow, label: `Target ≥ ${tg.av_min_mps} m/s` }] : []} lines={[{ key: 'av', name: 'Annular Velocity', color: C.green }]} /> : <NA>No annular-velocity samples.</NA>}
            </Panel>
            <Panel title="Recommendations" sub="(rule-based)"><Checks items={recs} cols={2} /></Panel>
        </div>
    </div>;
}

// ================================================================== 5. WELLBORE RISK
function Matrix({ m, u }: { m?: any; u?: any }) {
    const fs = Math.max(9, Math.round(10 * u));
    if (!m.available) return <NA>{m.reason}</NA>;
    const L = m.likelihood_labels, Cn = m.consequence_labels;
    const heat = (li, ci) => ['#16a34a', '#ca8a04', '#ea580c', '#dc2626'][Math.min(3, Math.floor((li + ci) / 1.6))];
    return <div className="wb-matrix">
        <div className="wb-mgrid" style={{ fontSize: fs }}>
            {[...Cn].reverse().map((c, ri) => <React.Fragment key={c}><span className="wb-my">{c}</span>
                {L.map((l, li) => <div key={l} style={{ background: heat(li, 3 - ri) }}>
                    {m.items.filter(it => it.likelihood === l && it.consequence === c).map(it => <b key={it.key} title={`${it.name}: score ${it.score}`}><i style={{ background: RISK_C[it.key] }} />{it.name.replace(' pipe', '')} {fmt(it.score, 0)}</b>)}</div>)}</React.Fragment>)}
            <span />{L.map(l => <span key={l} className="wb-mx">{l}</span>)}
        </div>
        <div className="wb-mleg">{m.items.map(it => <div key={it.key} title={it.likelihood ? `Likelihood ${it.likelihood}, consequence ${it.consequence}` : it.reason}><i style={{ background: RISK_C[it.key] }} />{it.name}</div>)}
            <p>Likelihood from score bands {m.bands.join('/')}; consequence per risk from the configured method. {m.reference}</p></div>
    </div>;
}

function Risk({ data, du, domain, span, u, fs }: { data?: any; du?: any; domain?: any; span?: any; u?: any; fs?: any }) {
    const r = data.risk, b = data.balance, c = data.cleaning, cur = data.current, h = data.hydraulics;
    const trend = (r.trend || []).map(x => ({ t: x.t * 1000, loss: x.loss, influx: x.influx, packoff: x.packoff, stuck: x.stuck }));
    const all = Object.entries(r.contributors).flatMap(([k, list]: any) => list.map(x => ({ ...x, risk: k })));
    const uniq = []; all.forEach(x => { if (!uniq.find(y => y.name === x.name) && isNum(x.utilisation_pct)) uniq.push(x); });
    const factors = uniq.sort((a, bb) => bb.utilisation_pct - a.utilisation_pct).slice(0, 7);
    const lvC = l => (l === 'Alert' ? C.red : l === 'Watch' ? C.yellow : l === 'Normal' ? C.blue : '#64748b');
    const find = (k, p) => (r.contributors[k] || []).find(x => x.name.startsWith(p));
    const tq = find('stuck', 'Torque change'), dr = find('stuck', 'Drag'), spp = find('packoff', 'SPP change');
    const dep = (r.depth || []).map(x => ({ ...x }));
    const sev = { High: 'bad', Moderate: 'warn', Low: 'ok' };
    const ret = isNum(cur.flow_out_cal) ? `${fmt(lpm(cur.flow_out_cal), 0)} L/min` : isNum(cur.flow_out_pct) ? `${fmt(cur.flow_out_pct, 0)} % paddle` : '--';
    return <div className="ds-grid">
        <div className="ds-kpis" style={{ ...KPIROW('1fr 1fr 1fr 1fr 1fr 1.9fr'), height: U(88) }}>
            {RISKS.map(([k, l]) => <KpiRing key={k} icon={{ loss: Droplets, influx: Activity, packoff: AlertTriangle, stuck: Link2 }[k]} label={`${l} Risk`} value={fmt(r.scores[k], 0)} unit="/100"
                status={r.bands[k] || 'No score'} tone={BAND_TONE[r.bands[k]] || 'muted'} basis={`${r.method} Inputs: ${(r.contributors[k] || []).map(x => `${x.name}: ${x.status}`).join('; ')}`} />)}
            <KpiRing icon={ShieldCheck} label="Overall Risk" value={fmt(r.overall, 0)} unit="/100" status={r.overall_band || 'No score'} tone={BAND_TONE[r.overall_band] || 'muted'} basis="Overall = highest of the four indicator scores" />
            <Panel title="Key Risk Parameters" sub="(hole depth)">
                <div className="wb-keyp" style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}>
                    {[['MW', b.mw_sg, 'Mud weight (mud check)'], ['ECD', b.ecd_sg ?? b.ecd_last_sg, 'ECD (model)'], ['PP', b.pp_hole_sg, 'Pore pressure at hole depth'], ['FG', b.fg_hole_sg, 'Fracture gradient at hole depth']].map(([l, v, t]) => <div key={l} title={t}><span>{l}</span><strong>{fmt(du.d(v), du.dg)}</strong><em>{du.unit}</em></div>)}
                    <div title={b.why}><span>Balance</span><strong className={`tx-${b.tone} wb-small`}>{b.status}</strong></div>
                </div>
            </Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1.12fr 0.7fr 1.3fr', height: U(196) }}>
            <Panel title="Risk Trend" sub="(indicator scores 0–100, not %)" tag={data.simulated ? ['simulated'] : null}>
                {trend.some(x => isNum(x.loss) || isNum(x.stuck)) ? <TimeChart rows={trend} domain={domain} span={span} u={u} digits={0} yLeft={{ label: 'Score', domain: [0, 100] }}
                    lines={RISKS.map(([k, l]) => ({ key: k, name: `${l}`, color: RISK_C[k], connect: true }))} /> : <NA>Not enough evaluable inputs in this period.</NA>}
            </Panel>
            <Panel title="Risk Indicators">
                <KV rows={[
                    ['Gain / Loss (unexpl.)', isNum(c.unexplained_m3) ? `${sgn(c.unexplained_m3)}${fmt(c.unexplained_m3, 2)} m³` : '--', c.unexplained_m3 ? 'tx-warn' : 'tx-ok'],
                    ['Return Flow', ret],
                    ['Annular Velocity', c.av_level, `tx-${LV_TONE[c.av_level]}`],
                    ['Cuttings Risk', c.cut_level, `tx-${LV_TONE[c.cut_level]}`],
                    ['SPP Trend', spp?.status || '--', `tx-${LV_TONE[spp?.status] || 'muted'}`, isNum(h.spp_change_pct) ? `${fmt(h.spp_change_pct, 1)} % in 30 min` : ''],
                    ['Pore Pressure Margin', isNum(b.margins?.overbalance_sg) ? `${fmt(du.d(b.margins.overbalance_sg), du.dm)} ${du.unit}` : '--'],
                    ['Fracture Margin', isNum(b.margins?.frac_margin_sg) ? `${fmt(du.d(b.margins.frac_margin_sg), du.dm)} ${du.unit}` : '--'],
                    ['Torque Trend', tq?.status || '--', `tx-${LV_TONE[tq?.status] || 'muted'}`, isNum(tq?.value) ? `${fmt(tq.value, 1)} % change` : ''],
                    ['Drag Trend', dr?.status || '--', `tx-${LV_TONE[dr?.status] || 'muted'}`, isNum(dr?.value) ? `${fmt(dr.value, 1)} t` : 'needs trips in the period'],
                ]} />
            </Panel>
            <Panel title="Risk Assessment Matrix" tag={r.matrix.available ? [data.simulated ? 'sample method' : 'configured method'] : ['not configured']}><Matrix m={r.matrix} u={u} /></Panel>
        </div>
        <div className="ds-row" style={{ gridTemplateColumns: '1fr 0.86fr 1.36fr', height: U(186) }}>
            <Panel title="Depth Risk Profile" sub="(max score by bit depth)">
                <div className="wb-deprisk"><Schematic data={data} u={u} compact />
                    {dep.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={dep} layout="vertical" margin={{ top: 4, right: 8, bottom: 10, left: 0 }}>
                        <CartesianGrid stroke={GRID} /><XAxis type="number" domain={[0, 100]} tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} label={{ value: 'Score', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: fs }} />
                        <YAxis type="number" dataKey="md" width={36 * u} domain={[0, Math.ceil((data.depth.hole_md || 1) / 50) * 50]} allowDataOverflow tick={{ fill: AXIS, fontSize: fs }} stroke={GRID} tickFormatter={v => fmt(v, 0)} />
                        <Tooltip contentStyle={TIP} labelFormatter={v => `${fmt(v, 0)} m MD`} formatter={(v, n) => [fmt(v, 0), n]} isAnimationActive={false} />
                        <Legend verticalAlign="top" height={16 * u} iconSize={9} wrapperStyle={{ fontSize: fs }} />
                        <Line dataKey="stuck" name="Stuck Pipe" stroke={C.red} dot={{ r: 2 }} isAnimationActive={false} connectNulls />
                        <Line dataKey="packoff" name="Packoff" stroke={C.yellow} dot={{ r: 2 }} isAnimationActive={false} connectNulls />
                    </LineChart></ResponsiveContainer> : <NA>No bit-depth history in this period.</NA>}
                </div>
            </Panel>
            <Panel title="Contributing Factors" sub="(limit used, %)">
                {factors.length ? <div className="ds-hbars wb-factors">{factors.map(f => <div key={f.name} title={`${f.basis}. Value ${f.value} ${f.unit}, limit ${f.limit} ${f.unit}. Correlation with risk is not a confirmed cause.`}>
                    <span>{shortName(f.name)}</span><i><s style={{ width: `${Math.min(100, f.utilisation_pct)}%`, background: lvC(f.level) }} /></i><b>{fmt(f.utilisation_pct, 0)} %</b></div>)}</div>
                    : <NA>No contributor with an approved limit is evaluable.</NA>}
            </Panel>
            <Panel title="Active Risk Events" sub="(surface indicators — verify)">
                <Table cls="ds-table-tight" head={['Time', 'Event', 'Severity', 'Value', 'Status']}
                    rows={r.events.map(e => [fmtTime(e.t), <span key="e" title={e.basis}>{e.event}</span>, <span key="s" className={`wb-sev is-${sev[e.severity]}`}>{e.severity}</span>, e.value || '—', e.status])}
                    empty="No indicator events in the selected period." />
            </Panel>
        </div>
        <Panel className="wb-recs" title="Recommendations" sub="(rule-based, advisory)">
            <Checks items={data.recommendations} cols={2} />
        </Panel>
    </div>;
}
