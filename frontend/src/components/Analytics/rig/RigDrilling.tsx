import React, { useMemo, useState } from 'react';
import { CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import RigShell, { Card, Empty, Kpi } from './RigShell';
import { useRigAnalytics } from './rigApi';
import { chartStyle } from './charts';
import { fmt, fmtDur, isNum } from './format';

const { GRID, AXIS, TOOLTIP } = chartStyle;
const MODE_COLORS = { rotary: '#3b82f6', slide: '#e0a53a' };

function ModeFilter({ value, onChange }: { value?: any; onChange?: (...args: any[]) => void }) {
    return <div className="ra-seg ra-seg-sm" role="group" aria-label="Drilling mode">
        {[['all', 'All drilling'], ['rotary', 'Rotary'], ['slide', 'Slide']].map(([v, l]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>)}
    </div>;
}

export default function RigDrilling({ part = 'all' }: { part?: string }) {
    const PARTS = { overview: ['kpis', 'depth', 'defs'], optimization: ['opt'], dysfunction: ['mse', 'kpis'] };
    const show = k => part === 'all' || (PARTS[part] || []).includes(k);
    const { data, loading, error, refresh, selection } = useRigAnalytics();
    const [mode, setMode] = useState('all');
    const [xParam, setXParam] = useState('wob');
    const rop = data?.rop;
    const bins = useMemo(() => (rop?.by_depth || []).filter(b => mode === 'all' || b.mode === mode), [rop, mode]);
    const covered = data?.quality?.covered_s;
    const intervalRop = rop && covered > 0 ? rop.footage_m / (covered / 3600) : null;
    const targetRop = data?.config?.targets?.target_rop;
    const mseBins = bins.filter(b => isNum(b.mse_psi));
    const xMeta = { wob: ['WOB', 't'], rpm: ['RPM', 'rpm'], spp: ['SPP', 'psi'], flow_in: ['Flow in', 'gpm'] }[xParam];
    const scatter = bins.filter(b => isNum(b[xParam]) && isNum(b.rop));

    return <RigShell title="Drilling performance" data={data} loading={loading} error={error} refresh={refresh} selection={selection}>
        {!data && !error && <Empty>{loading ? 'Loading analytics…' : 'No data'}</Empty>}
        {data && <>
            {show('kpis') && <>
            <div className="ra-kpis">
                <Kpi label="On-bottom ROP" value={rop?.on_bottom_rop_note ? 'Insufficient data' : fmt(rop?.on_bottom_rop_mph, 1)} unit={rop?.on_bottom_rop_note ? undefined : 'm/hr'} sub={rop?.on_bottom_rop_note ? 'Hole depth not increasing - check signal' : 'Footage while drilling ÷ drilling time'} tone={rop?.on_bottom_rop_note ? 'warn' : undefined}
                    info="Validated hole-depth increase during drilling states, divided by on-bottom drilling time. Excludes connections, trips, reaming, depth resets and data gaps." />
                <Kpi label="Interval-average ROP" value={fmt(intervalRop, 1)} unit="m/hr" sub="All footage ÷ covered period time"
                    info="Includes non-drilling time in the selected period (connections, circulating, etc.). Periods without data are excluded." />
                <Kpi label="Instantaneous ROP (sensor)" value={fmt(rop?.sensor_rop_median_mph, 1)} unit="m/hr" sub={`Median while drilling · P90 ${fmt(rop?.sensor_rop_p90_mph, 1)}`}
                    info="The DAQ ROP tag, only for samples classified as drilling. Shown for comparison; not used for the calculated ROP." />
                <Kpi label="Footage" value={fmt(rop?.footage_m, 1)} unit="m" sub={`${fmt(rop?.footage_other_m, 1)} m outside drilling states${rop?.footage_gap_m > 0 ? ` · ${fmt(rop.footage_gap_m, 1)} m during data gaps (not counted)` : ''}`}
                    info="Increase of the highest hole depth reached (a depth that dips and comes back is not counted twice). Depth gained while no data was received is shown separately and not counted." />
                <Kpi label="Drilling time" value={fmtDur(rop?.drilling_s)} sub="On bottom, weight on bit, pumping" />
                <Kpi label="Excluded readings" value={`${rop?.depth_resets?.length || 0} / ${rop?.rejected_depth_steps || 0}`} sub="Depth resets / implausible steps"
                    info={`Depth drops over ${data.config.depth_reset_m} m are resets. Steps faster than ${data.config.max_rop_mph} m/hr are rejected; depth gained across data gaps is reported separately.`}
                    tone={rop?.depth_resets?.length ? 'warn' : undefined} />
            </div>
            </>}

            <div className={part === 'all' ? 'ra-grid ra-grid-2' : 'ra-grid'}>
                {show('depth') && <>
                <Card title="ROP vs depth" info={`Each point is ${data.config.rop_bin_m} m of hole drilled: interval length ÷ drilling time inside it.`} action={<ModeFilter value={mode} onChange={setMode} />}>
                    {bins.length ? <div style={{ height: 300 }}><ResponsiveContainer width="100%" height="100%">
                        <ScatterChart margin={{ top: 8, right: 14, bottom: 4, left: 4 }}>
                            <CartesianGrid stroke={GRID} />
                            <XAxis type="number" dataKey="rop" name="ROP" unit=" m/hr" tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} label={{ value: 'ROP (m/hr)', position: 'insideBottom', offset: -2, fill: AXIS, fontSize: 10 }} />
                            <YAxis type="number" dataKey="depth" name="Depth" unit=" m" reversed domain={['auto', 'auto']} width={58} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} />
                            <ZAxis range={[18, 18]} />
                            <Tooltip contentStyle={TOOLTIP} formatter={(v, n) => [fmt(v, 1), n]} isAnimationActive={false} />
                            {isNum(targetRop) && <ReferenceLine x={targetRop} stroke="#e0a53a" strokeDasharray="4 3" label={{ value: 'Target', fill: '#e0a53a', fontSize: 10, position: 'insideTop' }} />}
                            {['rotary', 'slide'].map(m => <Scatter key={m} name={m === 'rotary' ? 'Rotary' : 'Slide'} data={bins.filter(b => b.mode === m)} fill={MODE_COLORS[m]} isAnimationActive={false} />)}
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                        </ScatterChart>
                    </ResponsiveContainer></div> : <Empty>No validated drilling intervals in this period.</Empty>}
                </Card>
                </>}
                {show('opt') && <>
                <Card title={`ROP vs ${xMeta[0]}`} info="Same depth intervals as ROP vs depth, filtered by drilling mode. Shows correlation only; no optimum is implied."
                    action={<div className="ra-seg ra-seg-sm" role="group">{[['wob', 'WOB'], ['rpm', 'RPM'], ['spp', 'SPP'], ['flow_in', 'Flow']].map(([v, l]) => <button key={v} type="button" aria-pressed={xParam === v} onClick={() => setXParam(v)}>{l}</button>)}</div>}>
                    {scatter.length ? <div style={{ height: 300 }}><ResponsiveContainer width="100%" height="100%">
                        <ScatterChart margin={{ top: 8, right: 14, bottom: 4, left: 4 }}>
                            <CartesianGrid stroke={GRID} />
                            <XAxis type="number" dataKey={xParam} name={xMeta[0]} unit={` ${xMeta[1]}`} domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} label={{ value: `${xMeta[0]} (${xMeta[1]})`, position: 'insideBottom', offset: -2, fill: AXIS, fontSize: 10 }} />
                            <YAxis type="number" dataKey="rop" name="ROP" unit=" m/hr" width={46} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} />
                            <ZAxis range={[18, 18]} />
                            <Tooltip contentStyle={TOOLTIP} formatter={(v, n) => [fmt(v, 1), n]} isAnimationActive={false} />
                            {['rotary', 'slide'].map(m => <Scatter key={m} name={m === 'rotary' ? 'Rotary' : 'Slide'} data={scatter.filter(b => b.mode === m)} fill={MODE_COLORS[m]} isAnimationActive={false} />)}
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                        </ScatterChart>
                    </ResponsiveContainer></div> : <Empty>{xMeta[0]} is not available for the drilled intervals.</Empty>}
                </Card>
                </>}
            </div>

            <div className={part === 'all' ? 'ra-grid ra-grid-2' : 'ra-grid'}>
                {show('mse') && <>
                <Card title="Mechanical specific energy (MSE)" info="Teale: MSE = 4·WOB/(π·d²) + 480·T·RPM/(d²·ROP), psi. WOB lbf, torque ft-lbf, d inches, ROP ft/hr.">
                    {mseBins.length ? <div style={{ height: 220 }}><ResponsiveContainer width="100%" height="100%">
                        <ScatterChart margin={{ top: 8, right: 14, bottom: 4, left: 4 }}>
                            <CartesianGrid stroke={GRID} />
                            <XAxis type="number" dataKey="mse_psi" name="MSE" unit=" psi" tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} />
                            <YAxis type="number" dataKey="depth" name="Depth" unit=" m" reversed width={58} domain={['auto', 'auto']} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} />
                            <ZAxis range={[18, 18]} />
                            <Tooltip contentStyle={TOOLTIP} isAnimationActive={false} />
                            <Scatter data={mseBins} fill="#c084fc" isAnimationActive={false} />
                        </ScatterChart>
                    </ResponsiveContainer></div> : <div className="ra-note">
                        <p><b>Not calculated.</b> MSE needs: bit diameter, torque in confirmed units ({data.config.torque_unit || 'not set'}), WOB, RPM and validated ROP.</p>
                        <p>Bit diameter: {data.config.bit_diameter_in ? `${data.config.bit_diameter_in} in` : 'not set'} · Torque samples in drilled intervals: {bins.some(b => isNum(b.torque)) ? 'yes' : 'none'}.</p>
                    </div>}
                </Card>
                </>}
                {show('defs') && <>
                <Card title="Definitions and exclusions">
                    <dl className="ra-defs">
                        <dt>Drilling state</dt><dd>Bit within {data.config.on_bottom_enter_m} m of hole depth (leaves at {data.config.on_bottom_exit_m} m), WOB ≥ {data.config.wob_on} t, pumps on. Rotary if RPM ≥ {data.config.rpm_on}, otherwise slide.</dd>
                        <dt>Footage</dt><dd>Sum of hole-depth increases. Drops over {data.config.depth_reset_m} m are resets; steps faster than {data.config.max_rop_mph} m/hr or across gaps over {fmt(data.config.gap_s, 0)} s are rejected.</dd>
                        <dt>On-bottom ROP</dt><dd>Footage in drilling states ÷ drilling time.</dd>
                        <dt>Interval ROP</dt><dd>All footage ÷ time covered by data in the selected period.</dd>
                        <dt>Instantaneous ROP</dt><dd>DAQ ROP tag (converted to m/hr), drilling samples only.</dd>
                        <dt>Targets</dt><dd>{isNum(targetRop) ? `Target ROP ${targetRop} m/hr from configuration.` : 'No target ROP configured; none is inferred from data.'}</dd>
                    </dl>
                </Card>
                </>}
            </div>
        </>}
    </RigShell>;
}
