import React, { useMemo } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import RigShell, { Badge, Card, Empty, Kpi, Loading } from './RigShell';
import { useApiGet, useEffective, useRigAnalytics } from './rigApi';
import { chartStyle } from './charts';
import { fmt, fmtDate, fmtTime, isNum } from './format';

const { GRID, AXIS, TOOLTIP } = chartStyle;
const TO_PSI = { psi: 1, bar: 14.5037738, 'kg/cm2': 14.2233433, kPa: 0.145037738, MPa: 145.037738 };
const TO_T = { t: 1, klbf: 0.45359237, kN: 0.10197162 };
const TO_GPM = { gpm: 1, lpm: 0.264172052, 'm3/min': 264.172052, 'bbl/min': 42 };

const rangeText = r => (r && (isNum(r.min) || isNum(r.max)) ? `${fmt(r.min, r.min % 1 ? 2 : 0)}–${fmt(r.max, r.max % 1 ? 2 : 0)} ${r.unit || '(unit?)'}` : (r?.text || '--'));
function convert(r, table) {
    if (!r || !r.unit || !table[r.unit] || (!isNum(r.min) && !isNum(r.max))) return null;
    return { min: isNum(r.min) ? r.min * table[r.unit] : null, max: isNum(r.max) ? r.max * table[r.unit] : null };
}
function interpPlan(plan, md) {
    const pts = (plan || []).filter(p => isNum(p.md)).sort((a, b) => a.md - b.md);
    if (!pts.length || md < pts[0].md || md > pts[pts.length - 1].md) return null;
    for (let i = 1; i < pts.length; i += 1) {
        if (md <= pts[i].md) {
            const f = (md - pts[i - 1].md) / Math.max(1e-9, pts[i].md - pts[i - 1].md);
            return { inc: pts[i - 1].inc + f * (pts[i].inc - pts[i - 1].inc), azi: pts[i].inc ? pts[i].azi : pts[i - 1].azi };
        }
    }
    return { inc: pts[pts.length - 1].inc, azi: pts[pts.length - 1].azi };
}

function ParamRow({ label, planned, plannedConv, unit, actual, digits = 0 }: { label?: any; planned?: any; plannedConv?: any; unit?: any; actual?: any; digits?: number }) {
    return <tr>
        <td>{label}</td>
        <td>{rangeText(planned)}{planned?.flag && <Badge tone="warn">check</Badge>}</td>
        <td>{plannedConv ? `${fmt(plannedConv.min, digits)}–${fmt(plannedConv.max, digits)} ${unit}` : '--'}</td>
        <td>{actual?.n ? `${fmt(actual.p10, digits)} / ${fmt(actual.median, digits)} / ${fmt(actual.p90, digits)} ${unit}` : 'no drilled intervals'}</td>
    </tr>;
}

export default function RigWellbore() {
    const { data, loading, error, refresh, selection } = useRigAnalytics();
    const { sel } = useEffective();
    const prog = useApiGet('/analytics/programme', sel.well ? { well: sel.well } : {}, [sel.well]);
    const dd = useApiGet('/analytics/depth-days', sel.well ? { well: sel.well } : {}, [sel.well]);
    const records = useApiGet('/analytics/records', { well: sel.well || undefined, kind: 'survey,mud_check,equipment' }, [sel.well, data?.server_time]);
    const active = prog.data?.active;
    const p = active?.payload;
    const latestMd = data?.latest?.depth;
    const section = data?.programme_section;
    const comp = data?.section_comparison || [];
    const surveys = (records.data?.items || []).filter(r => r.kind === 'survey').sort((a, b) => (a.md || 0) - (b.md || 0));
    const mud = (records.data?.items || []).filter(r => r.kind === 'mud_check').sort((a, b) => b.event_time - a.event_time);
    const bits = (records.data?.items || []).filter(r => r.kind === 'equipment').sort((a, b) => b.event_time - a.event_time);
    const lastMud = mud[0];

    const ddRows = useMemo(() => {
        const ms = dd.data?.milestones;
        const actual = dd.data?.actual || [];
        if (!actual.length && !ms?.items?.length) return { actual: [], plan: [] };
        const day0 = ms?.day_zero_date ? Date.parse(`${ms.day_zero_date}T00:00:00Z`) / 1000 : (actual[0]?.day_start ?? null);
        return {
            day0,
            actual: actual.map(a => ({ day: day0 != null ? (a.day_start - day0) / 86400 : null, depth: a.max_depth })).filter(r => isNum(r.day)),
            plan: (ms?.items || []).filter(i => isNum(i.day) && isNum(i.md)).map(i => ({ day: i.day, plan: i.md, label: i.label })),
            basis: ms?.depth_basis,
        };
    }, [dd.data]);

    return <RigShell title="Wellbore — plan vs actual" data={data} loading={loading} error={error} refresh={refresh} selection={selection}>
        <Loading data={data} loading={loading} error={error} />
        {data && <>
            <div className="ra-kpis">
                <Kpi label="Programme" value={active ? `${p?.identity?.gto_number || 'Programme'} ${p?.identity?.gto_revision || ''}` : 'Not active'}
                    sub={active ? `${active.status} · effective ${fmtDate(active.effective_from)}${active.source === 'demo' ? ' · SAMPLE' : ''}` : 'Configure > Well programme'} tone={active ? undefined : 'warn'} />
                <Kpi label="Current section (by MD)" value={section?.name || (p ? 'Outside programme' : '--')} sub={isNum(latestMd) ? `Hole depth ${fmt(latestMd, 1)} m MD` : 'No depth'} />
                <Kpi label="Planned hole / casing" value={section ? `${fmt(section.hole_size_in, 3)}" / ${section.casing_size_in ? `${fmt(section.casing_size_in, 3)}"` : '--'}` : '--'} sub={section?.casing_shoe_md != null ? `Shoe ${fmt(section.casing_shoe_md, 0)} m MD` : ''} />
                <Kpi label="Bit in hole (record)" value={bits[0]?.payload?.bit_size_in ? `${fmt(bits[0].payload.bit_size_in, 3)}" ${bits[0].payload.bit_type || ''}` : 'Not recorded'}
                    sub={bits[0] ? `Run ${bits[0].payload.bit_run || '--'} since ${fmtTime(bits[0].event_time, true)}` : 'Records > Bit / BHA'} tone={bits[0] ? undefined : 'muted'} />
                <Kpi label="Target depth" value={isNum(p?.identity?.target_md_m) ? fmt(p.identity.target_md_m, 0) : '--'} unit="m MD" sub={isNum(p?.identity?.target_tvd_m) ? `${fmt(p.identity.target_tvd_m, 0)} m TVD` : ''} />
                <Kpi label="Depth datum" value={p?.depth_reference?.datum || '--'} sub={p ? 'MD/TVD below datum' : ''} />
            </div>

            <div className="ra-grid ra-grid-2">
                <Card title="Drilling parameters: planned reference vs actual" info="Planned ranges come from the active programme (references, not limits). Actual = P10 / median / P90 of drilled depth intervals in the selected period, by section (MD). Unit conversions use exact factors; values without a unit are not converted.">
                    {!p ? <Empty>No active well programme for this well.</Empty> : !comp.length ? <Empty>No drilled intervals in the selected period.</Empty> :
                        comp.filter(c => c.intervals > 0).map(c => <div key={c.section} className="ra-sec">
                            <h3>{c.section} <small>{fmt(c.md_from, 0)}–{fmt(c.md_to, 0)} m MD · {c.intervals} intervals</small></h3>
                            <div className="ra-table-wrap"><table className="ra-table">
                                <thead><tr><th>Parameter</th><th>Planned (as entered)</th><th>Planned (measured unit)</th><th>Actual P10 / median / P90</th></tr></thead>
                                <tbody>
                                    <ParamRow label="WOB" planned={c.planned.wob} plannedConv={convert(c.planned.wob, TO_T)} unit="t" actual={c.actual.wob} digits={1} />
                                    <ParamRow label="RPM" planned={c.planned.rpm} plannedConv={convert(c.planned.rpm, { rpm: 1 })} unit="rpm" actual={c.actual.rpm} />
                                    <ParamRow label="Standpipe pressure" planned={c.planned.spp} plannedConv={convert(c.planned.spp, TO_PSI)} unit="psi" actual={c.actual.spp} />
                                    <ParamRow label="Flow / discharge" planned={c.planned.discharge} plannedConv={convert(c.planned.discharge, TO_GPM)} unit="gpm" actual={c.actual.flow_in} />
                                </tbody>
                            </table></div>
                        </div>)}
                </Card>
                <Card title={`Depth vs days (${ddRows.basis || 'MD'})`} info="Actual: daily maximum validated hole depth. Planned: programme milestones placed from day zero. Milestones without a confirmed day are not plotted.">
                    {(ddRows.actual?.length || ddRows.plan?.length) ? <div style={{ height: 280 }}><ResponsiveContainer width="100%" height="100%">
                        <LineChart margin={{ top: 8, right: 14, bottom: 4, left: 4 }}>
                            <CartesianGrid stroke={GRID} />
                            <XAxis type="number" dataKey="day" domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} label={{ value: 'Day', position: 'insideBottom', offset: -2, fill: AXIS, fontSize: 10 }} />
                            <YAxis reversed width={52} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} domain={[0, 'auto']} />
                            <Tooltip contentStyle={TOOLTIP} formatter={(v, n) => [`${fmt(v, 0)} m`, n]} labelFormatter={v => `Day ${fmt(v, 1)}`} isAnimationActive={false} />
                            <Line data={ddRows.plan} dataKey="plan" name="Planned" stroke="#e0a53a" strokeDasharray="5 3" dot isAnimationActive={false} />
                            <Line data={ddRows.actual} dataKey="depth" name="Actual" stroke="#60a5fa" dot={false} strokeWidth={2} isAnimationActive={false} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                        </LineChart>
                    </ResponsiveContainer></div> : <Empty>{dd.error || 'No depth history or milestones for this well.'}</Empty>}
                    {ddRows.day0 != null && <p className="ra-foot">Day zero: {fmtDate(ddRows.day0)}{dd.data?.milestones?.day_zero_date ? ' (programme)' : ' (first data day — set day zero in the programme)'}.</p>}
                </Card>
            </div>

            <div className="ra-grid ra-grid-2">
                <Card title="Directional surveys vs plan" info="Accepted surveys entered in Records (or simulated in demo). Planned inclination/azimuth interpolated from the programme deviation plan.">
                    {surveys.length ? <div className="ra-table-wrap ra-scroll-240"><table className="ra-table">
                        <thead><tr><th>MD (m)</th><th>Inc (°)</th><th>Planned inc</th><th>Δ inc</th><th>Azi (°)</th><th>Planned azi</th><th>Time</th><th>Source</th></tr></thead>
                        <tbody>{[...surveys].reverse().slice(0, 60).map((s, i) => {
                            const plan = interpPlan(p?.deviation_plan, s.md);
                            return <tr key={i}><td>{fmt(s.md, 1)}</td><td>{fmt(s.payload.inc, 2)}</td><td>{plan ? fmt(plan.inc, 2) : '--'}</td>
                                <td>{plan ? fmt(s.payload.inc - plan.inc, 2) : '--'}</td><td>{fmt(s.payload.azi, 1)}</td><td>{plan ? fmt(plan.azi, 1) : '--'}</td>
                                <td>{fmtTime(s.event_time, true)}</td><td>{s.source === 'demo' ? <Badge tone="info">simulated</Badge> : s.created_by}</td></tr>;
                        })}</tbody></table></div> : <Empty>No accepted surveys. Add them in Configure › Records after each accepted survey.</Empty>}
                </Card>
                <Card title="Mud properties: latest check vs section plan" info="Manual mud checks (Records). Planned ranges from the current section. Never filled from planned values.">
                    {!lastMud ? <Empty>No mud check recorded. Add one in Configure › Records when a measurement is taken.</Empty> : <>
                        <p className="ra-foot">Check at {fmtTime(lastMud.event_time, true)}{isNum(lastMud.md) ? `, ${fmt(lastMud.md, 0)} m MD` : ''} {lastMud.source === 'demo' && <Badge tone="info">simulated</Badge>}</p>
                        <div className="ra-table-wrap"><table className="ra-table">
                            <thead><tr><th>Property</th><th>Measured</th><th>Planned range</th></tr></thead>
                            <tbody>{[['Mud weight', 'mud_weight_sg', 'mud_weight', 2], ['Funnel viscosity (s)', 'funnel_viscosity_s', 'funnel_viscosity', 0], ['Fluid loss (ml)', 'fluid_loss_ml', 'fluid_loss', 1],
                                ['PV (cP)', 'pv_cp', 'pv', 0], ['YP (lb/100ft²)', 'yp_lb100ft2', 'yp', 0], ['Gel 0/3', 'gel_0_3', 'gel_0_3', 0], ['Gel 10/30', 'gel_10_30', 'gel_10_30', 0], ['pH', 'ph', 'ph', 1]]
                                .map(([label, key, planKey, d]: any) => <tr key={key}><td>{label}</td><td>{isNum(lastMud.payload[key]) ? fmt(lastMud.payload[key], d) : '--'}</td>
                                    <td>{rangeText(section?.mud?.[planKey])}</td></tr>)}</tbody>
                        </table></div>
                        <p className="ra-foot">Mud system planned: {section?.mud?.system?.text || section?.mud?.system || '--'}</p>
                    </>}
                </Card>
            </div>

            {p?.flags?.length > 0 && <Card title="Programme review flags"><ul className="ra-list">{p.flags.map((f, i) => <li key={i}>{f}</li>)}</ul></Card>}
        </>}
    </RigShell>;
}

