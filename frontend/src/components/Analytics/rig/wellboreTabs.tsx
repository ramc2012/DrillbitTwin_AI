import React, { useState } from 'react';
import { Area, AreaChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge, Card, Empty, Kpi } from './RigShell';
import { useRigAnalytics, useSeriesRows } from './rigApi';
import { EventsTable, SyncTrends, chartStyle, hasValues } from './charts';
import { fmt, fmtMs, fmtTime, isNum, tickTime } from './format';
import RigWellbore from './RigWellbore';

const { GRID, AXIS, TOOLTIP } = chartStyle;
const LEVEL_TONE = { Normal: 'ok', Watch: 'warn', Alert: 'bad', Unknown: 'muted', 'No limit set': 'muted' };
const UNIT_KEY = 'drillbit.rigAnalytics.densityUnit';

function useDensityUnit() {
    const [unit, setUnit] = useState(() => { try { return window.localStorage.getItem(UNIT_KEY) || 'sg'; } catch { return 'sg'; } });
    const set = u => { setUnit(u); try { window.localStorage.setItem(UNIT_KEY, u); } catch { /* optional */ } };
    const d = v => (isNum(v) ? (unit === 'ppg' ? v * 8.33 : v) : null);
    return { unit, set, d, label: unit, digits: unit === 'ppg' ? 1 : 2 };
}

function UnitSwitch({ du }: { du?: any }) {
    return <div className="ra-seg ra-seg-sm" role="group" aria-label="Density unit">{['sg', 'ppg'].map(u => <button key={u} type="button" aria-pressed={du.unit === u} onClick={() => du.set(u)}>{u}</button>)}</div>;
}

function Stat({ label, value, unit, status, tone, sub, icon }: { label?: any; value?: any; unit?: any; status?: any; tone?: any; sub?: any; icon?: any }) {
    return <div className={`ra-stat is-${tone || 'muted'}`}>
        {icon && <span className="ra-stat-icon">{icon}</span>}
        <div><span>{label}</span><strong>{value ?? '--'}{value != null && value !== '--' && unit && <small>{unit}</small>}</strong>
            {status && <em>{status}</em>}{sub && <i>{sub}</i>}</div>
    </div>;
}

function useWb() {
    const a = useRigAnalytics();
    return { ...a, wb: a.data?.wellbore };
}

function NotAvailable({ wb }: { wb?: any }) {
    if (!wb) return <Empty>Wellbore analytics not loaded. Restart DrillBit Twin to load the latest service.</Empty>;
    if (!wb.available) return <Empty>{wb.reason}</Empty>;
    return null;
}

function Missing({ cur }: { cur?: any }) {
    if (!cur?.missing?.length && !cur?.cleaning_missing) return null;
    return <div className="ra-summary"><span><b>Inputs needed:</b> {[...(cur.missing || []), cur.cleaning_missing].filter(Boolean).join(' · ')}. Enter them in Configure › Records (mud check, bit/BHA) or the Well programme.</span></div>;
}

function InputsNote({ wb }: { wb?: any }) {
    const i = wb.inputs || {};
    return <p className="ra-foot">
        Calculated at {fmtTime(wb.current?.at_t, true)}{wb.current?.pumping_now ? '' : ' (last pumping sample in the period)'} · bit {fmt(i.bit_md, 0)} m MD / {fmt(i.tvd_m, 0)} m TVD ({i.trajectory}) ·
        hole {fmt(i.hole_in, 3)}" ({i.hole_source || 'unknown'}) · casing ID {i.casing_id_in ? `${fmt(i.casing_id_in, 3)}" to ${fmt(i.casing_shoe_md, 0)} m` : 'not set'} ·
        mud check {i.mud_check ? fmtTime(i.mud_check.t, true) : 'none'}{i.mud_check?.simulated ? ' (simulated)' : ''} · method: {wb.current?.method}.
    </p>;
}

function levelOf(wb, name) { return (wb.indicators || []).find(x => x.name.startsWith(name)); }

// ---------------------------------------------------------------- Overview
export function WbOverview() {
    const { wb } = useWb();
    const du = useDensityUnit();
    const na = NotAvailable({ wb });
    const cur = wb?.current || {};
    const w = wb?.window || {};
    return <>
        {!na && <>
            <div className="ra-statrow">
                <Stat label="Well balance (ECD)" value={fmt(du.d(cur.ecd_sg), du.digits)} unit={du.label} status={levelOf(wb, 'Fracture margin')?.level} tone={LEVEL_TONE[levelOf(wb, 'Fracture margin')?.level]} sub={`MW ${fmt(du.d(w.mw_sg), du.digits)} ${du.label}`} />
                <Stat label="Hole cleaning (cuttings)" value={fmt(cur.cuttings_conc_pct, 2)} unit="%" status={levelOf(wb, 'Cuttings')?.level} tone={LEVEL_TONE[levelOf(wb, 'Cuttings')?.level]} sub={`AV ${fmt(cur.va_openhole_mps, 2)} m/s`} />
                <Stat label="Hydraulics (bit HHP)" value={fmt(cur.bit_hhp_pct, 0)} unit="%" status={isNum(cur.unaccounted_psi) ? `Model vs SPP ${cur.unaccounted_psi > 0 ? '+' : ''}${fmt(cur.unaccounted_psi, 0)} psi` : null} tone="info" sub={`HSI ${fmt(cur.hsi, 2)}`} />
                <Stat label="Wellbore indicators" value={(wb.indicators || []).filter(i => ['Watch', 'Alert'].includes(i.level)).length} unit="to review" status={(wb.indicators || []).some(i => i.level === 'Alert') ? 'Alert' : (wb.indicators || []).some(i => i.level === 'Watch') ? 'Watch' : 'Normal'}
                    tone={(wb.indicators || []).some(i => i.level === 'Alert') ? 'bad' : (wb.indicators || []).some(i => i.level === 'Watch') ? 'warn' : 'ok'} />
                <div className="ra-card ra-keyparams"><header><h2>Key wellbore parameters</h2><UnitSwitch du={du} /></header><div>
                    {[['ECD', cur.ecd_sg, 'calculated'], ['Pore pressure', w.pp_sg, 'planned'], ['Fracture gradient', w.fg_sg, 'planned'], ['Mud weight', w.mw_sg, 'mud check']].map(([l, v, s]) => <div key={l}><span>{l}</span><strong>{fmt(du.d(v), du.digits)}</strong><em>{du.label} · {s}</em></div>)}
                </div></div>
            </div>
            <Missing cur={cur} />
        </>}
        {na}
        <RigWellbore />
    </>;
}

// ---------------------------------------------------------------- Well balance
function WindowBar({ w, du }: { w?: any; du?: any }) {
    const vals = [w.pp_sg, w.mw_sg, w.ecd_sg, w.fg_sg].filter(isNum);
    if (!isNum(w.pp_sg) || !isNum(w.fg_sg)) return <Empty>Planned pore pressure and fracture gradient for this depth are not in the active programme.</Empty>;
    const lo = Math.min(...vals) - 0.1, hi = Math.max(...vals) + 0.1;
    const pos = v => `${((v - lo) / (hi - lo)) * 100}%`;
    return <div className="ra-window">
        <div className="ra-window-bar">
            <i className="z-under" style={{ left: 0, width: pos(w.pp_sg) }} />
            <i className="z-safe" style={{ left: pos(w.pp_sg), width: `calc(${pos(w.fg_sg)} - ${pos(w.pp_sg)})` }} />
            <i className="z-frac" style={{ left: pos(w.fg_sg), right: 0 }} />
            {[['PP', w.pp_sg, 'pp'], ['MW', w.mw_sg, 'mw'], ['ECD', w.ecd_sg, 'ecd'], ['FG', w.fg_sg, 'fg']].filter(([, v]) => isNum(v)).map(([l, v, c]) =>
                <b key={l} className={`m-${c}`} style={{ left: pos(v) }}><span>{l} {fmt(du.d(v), du.digits)}</span></b>)}
        </div>
        <div className="ra-window-legend"><span className="z-under">Below pore pressure</span><span className="z-safe">Planned operating window</span><span className="z-frac">Above fracture gradient</span></div>
    </div>;
}

export function WellBalance() {
    const { data, wb } = useWb();
    const du = useDensityUnit();
    const na = NotAvailable({ wb });
    if (na) return na;
    const cur = wb.current || {};
    const w = wb.window || {};
    const prof = (wb.profile || []).map(p => ({ ...p, pp: du.d(p.pp_sg), fg: du.d(p.fg_sg), mw: du.d(p.mw_sg), ecd: du.d(p.ecd_sg) }));
    const series = (wb.series || []).map(s => ({ t: s.t * 1000, ecd: du.d(s.ecd_sg), mw: du.d(s.mw_sg), apl: s.annulus_loss_psi,
        fmargin: isNum(w.fg_sg) && isNum(s.ecd_sg) ? du.d(w.fg_sg) - du.d(s.ecd_sg) : null }));
    const span = data ? (data.stop - data.start) * 1000 : 0;
    const fm = levelOf(wb, 'Fracture margin'), ob = levelOf(wb, 'Overbalance');
    return <>
        <div className="ra-head-row"><span className="ra-hint">Pore pressure and fracture gradient are planned values from the well programme; mud weight from the latest mud check; ECD is calculated.</span><UnitSwitch du={du} /></div>
        <div className="ra-statrow ra-statrow-5">
            <Stat label="Mud weight" value={fmt(du.d(w.mw_sg), du.digits)} unit={du.label} status="Mud check" tone="info" />
            <Stat label="ECD (at bit)" value={fmt(du.d(cur.ecd_sg), du.digits)} unit={du.label} status={isNum(cur.apl_gradient_ppg) ? `+${fmt(du.unit === 'ppg' ? cur.apl_gradient_ppg : cur.apl_gradient_ppg / 8.33, du.digits + 1)} from APL` : null} tone="info" />
            <Stat label="Pore pressure (planned)" value={fmt(du.d(w.pp_sg), du.digits)} unit={du.label} status={w.formation || 'Not in programme'} tone={isNum(w.pp_sg) ? 'info' : 'muted'} />
            <Stat label="Fracture gradient (planned)" value={fmt(du.d(w.fg_sg), du.digits)} unit={du.label} status={w.formation || 'Not in programme'} tone={isNum(w.fg_sg) ? 'info' : 'muted'} />
            <Stat label="Margins" value={isNum(w.fracture_margin_sg) ? fmt(du.d(w.fracture_margin_sg), du.digits) : '--'} unit={du.label} status={`to FG: ${fm?.level || '--'} · overbalance ${fmt(du.d(w.overbalance_sg), du.digits)} (${ob?.level || '--'})`} tone={LEVEL_TONE[fm?.level]} />
        </div>
        <Missing cur={cur} />
        <div className="ra-grid ra-grid-3w">
            <Card title="Wellbore pressure profile" info="Equivalent density vs measured depth. ECD scales the current annular pressure loss with depth (approximation for display).">
                {prof.length ? <div style={{ height: 300 }}><ResponsiveContainer width="100%" height="100%"><LineChart data={prof} layout="vertical" margin={{ top: 8, right: 14, bottom: 4, left: 4 }}>
                    <CartesianGrid stroke={GRID} /><XAxis type="number" domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} label={{ value: du.label, position: 'insideBottom', offset: -2, fill: AXIS, fontSize: 10 }} />
                    <YAxis type="number" dataKey="md" width={50} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} />
                    <Tooltip contentStyle={TOOLTIP} formatter={(v, n) => [fmt(v, du.digits), n]} labelFormatter={v => `${fmt(v, 0)} m MD`} isAnimationActive={false} />
                    <Line dataKey="pp" name="Pore pressure" stroke="#4ade80" dot={false} isAnimationActive={false} connectNulls={false} />
                    <Line dataKey="mw" name="Mud weight" stroke="#60a5fa" dot={false} isAnimationActive={false} />
                    <Line dataKey="ecd" name="ECD" stroke="#facc15" dot={false} isAnimationActive={false} />
                    <Line dataKey="fg" name="Fracture gradient" stroke="#f87171" dot={false} isAnimationActive={false} connectNulls={false} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                </LineChart></ResponsiveContainer></div> : <Empty>No active programme for a depth profile.</Empty>}
            </Card>
            <Card title="Mud weight window (current depth)"><WindowBar w={w} du={du} /></Card>
            <Card title="Well balance status"><table className="ra-table"><tbody>
                <tr><td>Current mud weight</td><td>{fmt(du.d(w.mw_sg), du.digits)} {du.label}</td></tr>
                <tr><td>ECD at bit</td><td>{fmt(du.d(cur.ecd_sg), du.digits)} {du.label}</td></tr>
                <tr><td>Pore pressure (planned)</td><td>{fmt(du.d(w.pp_sg), du.digits)} {du.label}</td></tr>
                <tr><td>Fracture gradient (planned)</td><td>{fmt(du.d(w.fg_sg), du.digits)} {du.label}</td></tr>
                <tr><td>Margin to fracture</td><td>{fmt(du.d(w.fracture_margin_sg), du.digits)} {du.label} <Badge tone={LEVEL_TONE[fm?.level]}>{fm?.level}</Badge></td></tr>
                <tr><td>Overbalance</td><td>{fmt(du.d(w.overbalance_sg), du.digits)} {du.label} <Badge tone={LEVEL_TONE[ob?.level]}>{ob?.level}</Badge></td></tr>
                <tr><td>Annular pressure loss</td><td>{fmt(cur.annulus_loss_psi, 0)} psi</td></tr>
            </tbody></table></Card>
        </div>
        <div className="ra-grid ra-grid-2">
            <Card title="ECD and mud weight trend" info="ECD calculated for each pumping sample with the mud check in effect at that time. Gaps when pumps are off.">
                {series.some(s => isNum(s.ecd)) ? <div style={{ height: 220 }}><ResponsiveContainer width="100%" height="100%"><LineChart data={series} margin={{ top: 8, right: 14, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} /><XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={v => tickTime(v, span)} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} minTickGap={40} />
                    <YAxis domain={['auto', 'auto']} width={46} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} /><Tooltip contentStyle={TOOLTIP} labelFormatter={fmtMs} formatter={(v, n) => [fmt(v, du.digits + 1), n]} isAnimationActive={false} />
                    {isNum(w.fg_sg) && <ReferenceLine y={du.d(w.fg_sg)} stroke="#f87171" strokeDasharray="4 3" label={{ value: 'FG (planned)', fill: '#f87171', fontSize: 10, position: 'insideTopRight' }} />}
                    {isNum(w.pp_sg) && <ReferenceLine y={du.d(w.pp_sg)} stroke="#4ade80" strokeDasharray="4 3" label={{ value: 'PP (planned)', fill: '#4ade80', fontSize: 10, position: 'insideBottomRight' }} />}
                    <Line dataKey="ecd" name="ECD" stroke="#facc15" dot={false} isAnimationActive={false} connectNulls={false} />
                    <Line dataKey="mw" name="Mud weight" stroke="#60a5fa" dot={false} isAnimationActive={false} connectNulls={false} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                </LineChart></ResponsiveContainer></div> : <Empty>No pumping samples with complete inputs in this period.</Empty>}
            </Card>
            <Card title="Annular pressure loss trend">
                {series.some(s => isNum(s.apl)) ? <div style={{ height: 220 }}><ResponsiveContainer width="100%" height="100%"><AreaChart data={series} margin={{ top: 8, right: 14, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} /><XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={v => tickTime(v, span)} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} minTickGap={40} />
                    <YAxis width={46} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} /><Tooltip contentStyle={TOOLTIP} labelFormatter={fmtMs} formatter={v => [`${fmt(v, 0)} psi`, 'APL']} isAnimationActive={false} />
                    <Area dataKey="apl" name="APL" stroke="#38bdf8" fill="#38bdf8" fillOpacity={0.15} isAnimationActive={false} connectNulls={false} />
                </AreaChart></ResponsiveContainer></div> : <Empty>No data.</Empty>}
            </Card>
        </div>
        <Card title="Depth-wise pressure data"><div className="ra-table-wrap ra-scroll-240"><table className="ra-table">
            <thead><tr><th>MD (m)</th><th>TVD (m)</th><th>Mud weight</th><th>ECD</th><th>Pore pressure (planned)</th><th>Fracture gradient (planned)</th></tr></thead>
            <tbody>{prof.filter((_, i) => i % 4 === 0 || i === prof.length - 1).map(p => <tr key={p.md}><td>{fmt(p.md, 0)}</td><td>{fmt(p.tvd, 0)}</td><td>{fmt(p.mw, du.digits)}</td><td>{fmt(p.ecd, du.digits)}</td><td>{fmt(p.pp, du.digits)}</td><td>{fmt(p.fg, du.digits)}</td></tr>)}</tbody>
        </table></div></Card>
        <InputsNote wb={wb} />
    </>;
}

// ---------------------------------------------------------------- Hole cleaning
export function HoleCleaningWb() {
    const { data, wb } = useWb();
    const rows = useSeriesRows(data);
    const [zoom, setZoom] = useState(null);
    const na = NotAvailable({ wb });
    if (na) return na;
    const cur = wb.current || {};
    const latest = data?.latest || {};
    const ca = levelOf(wb, 'Cuttings'), av = levelOf(wb, 'Open-hole');
    const series = (wb.series || []).map(s => ({ t: s.t * 1000, ca: s.cuttings_conc_pct, av: s.va_openhole_mps, rt: s.transport_ratio }));
    const span = data ? (data.stop - data.start) * 1000 : 0;
    const limit = data?.config?.cuttings_max_pct, avMin = data?.config?.av_min_mps;
    const flowKeys = ['flow_in', 'flow_out_pct', 'active_vol'].filter(k => hasValues(rows, k));
    return <>
        <div className="ra-statrow ra-statrow-5">
            <Stat label="Cuttings concentration" value={fmt(cur.cuttings_conc_pct, 2)} unit="%" status={ca?.level} tone={LEVEL_TONE[ca?.level]} sub={isNum(limit) ? `limit ${limit} %` : 'no limit set'} />
            <Stat label="Annular velocity (open hole)" value={fmt(cur.va_openhole_mps, 2)} unit="m/s" status={av?.level} tone={LEVEL_TONE[av?.level]} sub={isNum(avMin) ? `minimum ${avMin} m/s` : 'no minimum set'} />
            <Stat label="Return flow" value={fmt(latest.flow_out_pct, 0)} unit="%" status="Paddle indicator" tone="info" sub={`Flow in ${fmt(latest.flow_in, 0)} gpm`} />
            <Stat label="Active pit volume" value={fmt(data?.mud?.active_end_m3, 1)} unit="m3" status={isNum(data?.mud?.active_change_m3) ? `${data.mud.active_change_m3 > 0 ? '+' : ''}${fmt(data.mud.active_change_m3, 2)} m3 in period` : null} tone="info" />
            <Stat label="Transport ratio" value={fmt(cur.transport_ratio, 2)} status={isNum(cur.slip_velocity_mps) ? `slip ${fmt(cur.slip_velocity_mps, 3)} m/s (Moore)` : null} tone="info" />
        </div>
        <Missing cur={cur} />
        <div className="ra-grid ra-grid-2">
            <Card title="Cuttings concentration trend" info="Ca = qs / (qs + Q·Rt), qs = ROP·Dh²/1471. Uses the configured cuttings size and density.">
                {series.some(s => isNum(s.ca)) ? <div style={{ height: 230 }}><ResponsiveContainer width="100%" height="100%"><LineChart data={series} margin={{ top: 8, right: 14, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} /><XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={v => tickTime(v, span)} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} minTickGap={40} />
                    <YAxis width={40} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} /><Tooltip contentStyle={TOOLTIP} labelFormatter={fmtMs} formatter={v => [`${fmt(v, 2)} %`, 'Cuttings']} isAnimationActive={false} />
                    {isNum(limit) && <ReferenceLine y={limit} stroke="#e0a53a" strokeDasharray="4 3" label={{ value: 'Limit', fill: '#e0a53a', fontSize: 10, position: 'insideTopRight' }} />}
                    <Line dataKey="ca" stroke="#fb923c" dot={false} isAnimationActive={false} connectNulls={false} />
                </LineChart></ResponsiveContainer></div> : <Empty>Needs pumping, ROP and cuttings size/density.</Empty>}
            </Card>
            <Card title="Flow in, return flow and active volume" info="Separate axes: flow in is gpm, return flow is a % paddle indicator; they are not subtracted.">
                {flowKeys.length ? <SyncTrends data={data} rows={rows} params={flowKeys} zoom={zoom} setZoom={setZoom} panelHeight={58} /> : <Empty>No flow data.</Empty>}
            </Card>
        </div>
        <div className="ra-grid ra-grid-2">
            <Card title="Hole cleaning status"><table className="ra-table"><tbody>
                <tr><td>Cuttings concentration</td><td>{fmt(cur.cuttings_conc_pct, 2)} % <Badge tone={LEVEL_TONE[ca?.level]}>{ca?.level}</Badge></td></tr>
                <tr><td>Annular velocity (slowest open-hole interval)</td><td>{fmt(cur.va_openhole_mps, 2)} m/s <Badge tone={LEVEL_TONE[av?.level]}>{av?.level}</Badge></td></tr>
                <tr><td>Slip velocity (Moore)</td><td>{fmt(cur.slip_velocity_mps, 3)} m/s</td></tr>
                <tr><td>Transport ratio</td><td>{fmt(cur.transport_ratio, 2)}</td></tr>
                <tr><td>Cuttings generation</td><td>{fmt(cur.cuttings_rate_gpm, 2)} gpm</td></tr>
                <tr><td>Apparent viscosity (annulus)</td><td>{fmt(cur.apparent_viscosity_cp, 1)} cP</td></tr>
                <tr><td>Circulating / reaming time</td><td>{fmt((data?.operation_totals || []).filter(t => ['CIRCULATING', 'REAMING'].includes(t.op)).reduce((s, t) => s + t.duration_s, 0) / 60, 0)} min</td></tr>
            </tbody></table></Card>
            <Card title="Annular velocity by interval"><table className="ra-table"><thead><tr><th>Interval</th><th>Length</th><th>Hole/casing ID</th><th>Pipe OD</th><th>Velocity</th><th>Regime</th></tr></thead>
                <tbody>{(cur.annulus || []).map((a, i) => <tr key={i}><td>{i + 1}</td><td>{fmt(a.length_m, 0)} m</td><td>{fmt(a.d_hole_in, 3)}"</td><td>{fmt(a.d_pipe_in, 3)}"</td><td>{fmt(a.va_mps, 2)} m/s</td><td>{a.regime}</td></tr>)}</tbody></table>
                <p className="ra-foot">Particle-size distribution and bed thickness need cuttings sampling or downhole measurements and are not calculated.</p></Card>
        </div>
        <InputsNote wb={wb} />
    </>;
}

// ---------------------------------------------------------------- Hydraulics
const LOSS_COLORS = ['#3b82f6', '#facc15', '#f87171', '#64748b'];
export function HydraulicsWb() {
    const { data, wb } = useWb();
    const na = NotAvailable({ wb });
    if (na) return na;
    const cur = wb.current || {};
    const pc = wb.pump_check || {};
    const series = (wb.series || []).map(s => ({ t: s.t * 1000, spp: s.spp, model: s.model_spp_psi, flow: s.flow_in, av: s.va_openhole_mps }));
    const span = data ? (data.stop - data.start) * 1000 : 0;
    const losses = [['Drill string', cur.string_loss_psi], ['Bit / nozzles', cur.bit_loss_psi], ['Annulus', cur.annulus_loss_psi], ['Surface + unaccounted', isNum(cur.unaccounted_psi) ? Math.max(0, cur.unaccounted_psi) : null]]
        .map(([name, v]) => ({ name, value: v })).filter(x => isNum(x.value));
    const total = losses.reduce((s, x) => s + x.value, 0);
    const active = (wb.pumps || []).filter(p => p.running).length;
    return <>
        <div className="ra-statrow ra-statrow-5">
            <Stat label="Standpipe pressure" value={fmt(cur.measured_spp_psi, 0)} unit="psi" status={isNum(cur.model_spp_psi) ? `model ${fmt(cur.model_spp_psi, 0)} psi` : null} tone="info" sub={isNum(cur.measured_spp_psi) ? `${fmt(cur.measured_spp_psi * 0.0689476, 0)} bar` : ''} />
            <Stat label="Flow rate" value={fmt(data?.latest?.flow_in, 0)} unit="gpm" status={isNum(pc.calculated_gpm) ? `pumps calc. ${fmt(pc.calculated_gpm, 0)} gpm` : null} tone="info" sub={isNum(data?.latest?.flow_in) ? `${fmt(data.latest.flow_in * 3.785, 0)} L/min` : ''} />
            <Stat label="Annular velocity" value={fmt(cur.va_openhole_mps, 2)} unit="m/s" status={levelOf(wb, 'Open-hole')?.level} tone={LEVEL_TONE[levelOf(wb, 'Open-hole')?.level]} />
            <Stat label="Active pumps" value={active} unit={`of ${(wb.pumps || []).length}`} status={active ? 'Running' : 'Stopped'} tone={active ? 'ok' : 'muted'} />
            <Stat label="Bit hydraulics" value={fmt(cur.bit_hhp_pct, 0)} unit="% HHP" status={isNum(cur.hsi) ? `HSI ${fmt(cur.hsi, 2)} hp/in²` : null} tone="info" sub={isNum(cur.jet_velocity_fts) ? `jet ${fmt(cur.jet_velocity_fts * 0.3048, 0)} m/s` : ''} />
        </div>
        <Missing cur={cur} />
        <div className="ra-grid ra-grid-3w">
            <Card title="Surface pressure: measured vs model" info="Model = drill string + bit + annulus losses (API RP 13D power law). The difference includes surface-equipment losses and model error.">
                {series.some(s => isNum(s.spp)) ? <div style={{ height: 240 }}><ResponsiveContainer width="100%" height="100%"><LineChart data={series} margin={{ top: 8, right: 14, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} /><XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={v => tickTime(v, span)} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} minTickGap={40} />
                    <YAxis width={50} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} /><Tooltip contentStyle={TOOLTIP} labelFormatter={fmtMs} formatter={(v, n) => [`${fmt(v, 0)} psi`, n]} isAnimationActive={false} />
                    <Line dataKey="spp" name="Measured SPP" stroke="#38bdf8" dot={false} isAnimationActive={false} connectNulls={false} />
                    <Line dataKey="model" name="Model SPP" stroke="#facc15" dot={false} strokeDasharray="5 3" isAnimationActive={false} connectNulls={false} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                </LineChart></ResponsiveContainer></div> : <Empty>No pressure data.</Empty>}
            </Card>
            <Card title="Pressure loss distribution">
                {total ? <div className="ra-donut-row"><div style={{ width: 170, height: 170, position: 'relative' }}><ResponsiveContainer width="100%" height="100%"><PieChart>
                    <Pie data={losses} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="92%" stroke="none" isAnimationActive={false}>{losses.map((x, i) => <Cell key={x.name} fill={LOSS_COLORS[i]} />)}</Pie>
                    <Tooltip contentStyle={TOOLTIP} formatter={v => `${fmt(v, 0)} psi`} /></PieChart></ResponsiveContainer>
                    <div className="ra-donut-center"><b>{fmt(cur.measured_spp_psi ?? total, 0)}</b><small>psi</small></div></div>
                    <div className="ra-breakdown ra-breakdown-1">{losses.map((x, i) => <div key={x.name}><i style={{ background: LOSS_COLORS[i] }} /><span>{x.name}</span><b>{fmt(x.value, 0)} psi</b><em>{fmt(100 * x.value / total, 0)}%</em></div>)}</div></div>
                    : <Empty>Needs mud check, string geometry and nozzles.</Empty>}
            </Card>
            <Card title="Hydraulic parameters"><table className="ra-table"><tbody>
                <tr><td>Measured SPP</td><td>{fmt(cur.measured_spp_psi, 0)} psi</td></tr>
                <tr><td>Model SPP</td><td>{fmt(cur.model_spp_psi, 0)} psi</td></tr>
                <tr><td>Drill pipe / BHA loss</td><td>{fmt(cur.dp_loss_psi, 0)} / {fmt(cur.bha_loss_psi, 0)} psi</td></tr>
                <tr><td>Bit loss</td><td>{fmt(cur.bit_loss_psi, 0)} psi</td></tr>
                <tr><td>Annular loss</td><td>{fmt(cur.annulus_loss_psi, 0)} psi</td></tr>
                <tr><td>Bit HHP / total HHP</td><td>{fmt(cur.hhp_bit, 0)} / {fmt(cur.hhp_total, 0)} hp</td></tr>
                <tr><td>Rheology (n / K)</td><td>{fmt(cur.n, 3)} / {fmt(cur.k, 3)}</td></tr>
                <tr><td>Flow regime DP / BHA</td><td>{cur.regimes?.drill_pipe || '--'} / {cur.regimes?.bha || '--'}</td></tr>
            </tbody></table></Card>
        </div>
        <div className="ra-grid ra-grid-2">
            <Card title="Pump performance" info="Calculated pump output = SPM × 0.0102 × liner² × stroke × volumetric efficiency, compared with the flow meter.">
                <div className="ra-pumps">{(wb.pumps || []).map(p => <div key={p.name} className="ra-pump"><h3>{p.name} <Badge tone={p.running ? 'ok' : 'muted'}>{p.running ? 'Running' : 'Stopped'}</Badge></h3>
                    <dl><dt>SPM</dt><dd>{fmt(p.spm, 0)}</dd><dt>Calculated output</dt><dd>{fmt(p.output_gpm, 0)} gpm</dd></dl></div>)}
                    <div className="ra-pump"><h3>Total</h3><dl><dt>Calculated</dt><dd>{fmt(pc.calculated_gpm, 0)} gpm</dd><dt>Flow meter</dt><dd>{fmt(pc.flow_meter_gpm, 0)} gpm</dd><dt>Difference</dt><dd>{isNum(pc.difference_pct) ? `${fmt(pc.difference_pct, 1)} %` : '--'}</dd></dl></div></div>
                <p className="ra-foot">{pc.basis}</p>
            </Card>
            <Card title="Annular velocity trend">
                {series.some(s => isNum(s.av)) ? <div style={{ height: 200 }}><ResponsiveContainer width="100%" height="100%"><LineChart data={series} margin={{ top: 8, right: 14, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} /><XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={v => tickTime(v, span)} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} minTickGap={40} />
                    <YAxis width={40} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} /><Tooltip contentStyle={TOOLTIP} labelFormatter={fmtMs} formatter={v => [`${fmt(v, 2)} m/s`, 'AV']} isAnimationActive={false} />
                    {isNum(data?.config?.av_min_mps) && <ReferenceLine y={data.config.av_min_mps} stroke="#e0a53a" strokeDasharray="4 3" label={{ value: 'Minimum', fill: '#e0a53a', fontSize: 10, position: 'insideBottomRight' }} />}
                    <Line dataKey="av" stroke="#34d399" dot={false} isAnimationActive={false} connectNulls={false} />
                </LineChart></ResponsiveContainer></div> : <Empty>No data.</Empty>}
            </Card>
        </div>
        <InputsNote wb={wb} />
    </>;
}

// ---------------------------------------------------------------- Wellbore risk (rule-based indicators)
export function WellboreRiskWb() {
    const { data, wb } = useWb();
    const na = NotAvailable({ wb });
    if (na) return na;
    const ind = wb.indicators || [];
    const groups = ['Losses', 'Influx', 'Influx / losses', 'Pack-off / washout', 'Stuck pipe / hole condition', 'Pack-off / hole cleaning', 'Hole cleaning'];
    const order = { Alert: 0, Watch: 1, Normal: 2, 'No limit set': 3, Unknown: 4 };
    const events = (data?.events || []).filter(e => /Surface volume|Depth reset|Data gap|Connection/.test(e.type));
    const checks = ind.filter(i => ['Watch', 'Alert'].includes(i.level));
    return <>
        <div className="ra-note ra-banner-note">Indicator levels compare measured or calculated values with the <b>approved limits</b> in Configure › Thresholds. They are not probabilities or forecasts; surface indicators are not kick or loss diagnoses.</div>
        <div className="ra-statrow ra-statrow-5">
            {['Losses', 'Influx', 'Pack-off', 'Stuck pipe', 'Hole cleaning'].map(g => {
                const mine = ind.filter(i => i.relates_to.includes(g));
                const worst = mine.sort((a, b) => order[a.level] - order[b.level])[0];
                return <Stat key={g} label={`${g} indicators`} value={worst ? worst.level : '--'} status={worst ? worst.name : 'No indicator'} tone={LEVEL_TONE[worst?.level]} sub={`${mine.length} rule(s)`} />;
            })}
        </div>
        <div className="ra-grid ra-grid-2">
            <Card title="Indicators and evidence"><div className="ra-table-wrap"><table className="ra-table">
                <thead><tr><th>Indicator</th><th>Relates to</th><th>Value</th><th>Approved limit</th><th>Level</th><th>Evidence</th></tr></thead>
                <tbody>{[...ind].sort((a, b) => groups.indexOf(a.relates_to) - groups.indexOf(b.relates_to)).map(i => <tr key={i.name}><td>{i.name}</td><td>{i.relates_to}</td>
                    <td>{isNum(i.value) ? `${fmt(i.value, 2)} ${i.unit}` : '--'}</td><td>{isNum(i.limit) ? `${i.limit} ${i.unit}` : 'not set'}</td>
                    <td><Badge tone={LEVEL_TONE[i.level]}>{i.level}</Badge></td><td className="ra-evidence">{i.evidence}</td></tr>)}</tbody>
            </table></div></Card>
            <Card title="Items to review" info="Generated from indicators at Watch or Alert. Guidance only; actions follow the rig's procedures.">
                {checks.length ? <ul className="ra-checklist">{checks.map(c => <li key={c.name} className={`is-${LEVEL_TONE[c.level]}`}><b>{c.name}</b> — {c.evidence}{isNum(c.limit) ? ` (limit ${c.limit} ${c.unit})` : ''}</li>)}</ul>
                    : <Empty>No indicator at Watch or Alert.</Empty>}
            </Card>
        </div>
        <Card title="Related events in the period"><EventsTable events={events} limit={15} /></Card>
    </>;
}
