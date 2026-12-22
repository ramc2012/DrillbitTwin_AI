/**
 * Per-generator analytics for the Power Pack pages.
 *
 * Every figure here is worked out on the edge server and rendered as received. The browser does no
 * averaging, bucketing or accumulation of its own, so two people looking at the same generator see
 * the same numbers, and closing the page loses nothing.
 *
 * Nothing is shown that is not measured. Fuel burn, efficiency, running cost and any kind of
 * health score are absent, because this controller reports none of them and none can be derived
 * from load, power or running hours.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getPowerPlantProfile, getPowerPlantTimeline } from '../api';
import { STATE_VIEW } from './powerPlant';
import { duration } from '../hooks/usePowerPlant';

const STATE_ORDER = ['running_loaded', 'running_low_load', 'running_unloaded', 'stopped', 'unknown'];
const DIGI = '"Consolas", "JetBrains Mono", "Courier New", monospace';

const num = (value) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));
const kwh = (value) => {
    const parsed = num(value);
    if (parsed === null) return '--';
    if (Math.abs(parsed) >= 1000) return `${(parsed / 1000).toFixed(2)} MWh`;
    return `${parsed.toFixed(parsed < 10 ? 2 : 1)} kWh`;
};
const pct = (value, digits = 1) => {
    const parsed = num(value);
    return parsed === null ? '--' : `${parsed.toFixed(digits)}%`;
};

/**
 * A diesel generator set, drawn to show state rather than to portray any particular machine.
 * This is an original generic drawing: radiator, engine, alternator and skid. It carries no
 * manufacturer's name, marking or styling.
 */
function GeneratorSetArt({ state, color }: { state?: any; color?: any }) {
    const running = ['running_loaded', 'running_low_load', 'running_unloaded'].includes(state);
    const tone = STATE_VIEW[state]?.color || '#64748b';
    return (
        <svg viewBox="0 0 280 132" className="w-full" role="img" aria-label={`Generator set, ${STATE_VIEW[state]?.label || 'no data'}`}>
            <defs>
                <linearGradient id="gaBody" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#334155" /><stop offset="100%" stopColor="#1e293b" />
                </linearGradient>
                <linearGradient id="gaAlt" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#475569" /><stop offset="100%" stopColor="#273449" />
                </linearGradient>
            </defs>
            {/* skid */}
            <rect x="12" y="104" width="256" height="12" rx="3" fill="#1e293b" stroke="#334155" />
            <rect x="24" y="116" width="26" height="7" rx="2" fill="#0f172a" stroke="#334155" />
            <rect x="230" y="116" width="26" height="7" rx="2" fill="#0f172a" stroke="#334155" />
            {/* radiator */}
            <rect x="18" y="38" width="40" height="66" rx="4" fill="url(#gaBody)" stroke="#475569" />
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                <line key={i} x1="23" y1={45 + i * 7.5} x2="53" y2={45 + i * 7.5} stroke="#0f172a" strokeWidth="2" />
            ))}
            {/* engine block */}
            <rect x="62" y="46" width="96" height="58" rx="5" fill="url(#gaBody)" stroke="#475569" />
            {[0, 1, 2, 3, 4, 5].map((i) => (
                <rect key={i} x={70 + i * 15} y="34" width="9" height="14" rx="2" fill="#334155" stroke="#475569" />
            ))}
            {/* exhaust */}
            <path d="M150 34 L150 22 Q150 16 157 16 L176 16" fill="none" stroke="#475569" strokeWidth="6" strokeLinecap="round" />
            {running && (
                <g opacity="0.75">
                    <circle cx="186" cy="14" r="4" fill="#64748b">
                        <animate attributeName="cy" values="14;4" dur="2.4s" repeatCount="indefinite" />
                        <animate attributeName="opacity" values="0.6;0" dur="2.4s" repeatCount="indefinite" />
                    </circle>
                    <circle cx="192" cy="15" r="3" fill="#64748b">
                        <animate attributeName="cy" values="15;6" dur="2.4s" begin="0.8s" repeatCount="indefinite" />
                        <animate attributeName="opacity" values="0.5;0" dur="2.4s" begin="0.8s" repeatCount="indefinite" />
                    </circle>
                </g>
            )}
            {/* alternator */}
            <rect x="164" y="52" width="74" height="52" rx="8" fill="url(#gaAlt)" stroke="#475569" />
            <circle cx="201" cy="78" r="17" fill="#0f172a" stroke={tone} strokeWidth="2.5" />
            <circle cx="201" cy="78" r="7" fill={tone} opacity={running ? 0.9 : 0.35}>
                {running && <animate attributeName="opacity" values="0.45;0.95;0.45" dur="1.6s" repeatCount="indefinite" />}
            </circle>
            {running && (
                <g stroke={tone} strokeWidth="2" strokeLinecap="round" opacity="0.8">
                    <line x1="201" y1="61" x2="201" y2="66">
                        <animateTransform attributeName="transform" type="rotate" from="0 201 78" to="360 201 78" dur="1.1s" repeatCount="indefinite" />
                    </line>
                </g>
            )}
            {/* terminal box */}
            <rect x="242" y="64" width="20" height="28" rx="3" fill="#1e293b" stroke="#475569" />
            <circle cx="252" cy="72" r="2.5" fill={running ? tone : '#475569'} />
            <circle cx="252" cy="84" r="2.5" fill="#475569" />
            {/* control panel */}
            <rect x="66" y="56" width="30" height="20" rx="2" fill="#0f172a" stroke={tone} strokeWidth="1.5" opacity="0.9" />
            <rect x="70" y="60" width="22" height="5" rx="1" fill={tone} opacity={running ? 0.85 : 0.3} />
            <rect x="70" y="68" width="14" height="4" rx="1" fill={color || '#38bdf8'} opacity={running ? 0.7 : 0.25} />
        </svg>
    );
}

function Tile({ label, value, sub, tone = '#e2e8f0', title }: { label?: any; value?: any; sub?: any; tone?: string; title?: any }) {
    return (
        <div className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2" title={title}>
            <div className="text-[9px] font-black uppercase tracking-[0.14em] text-slate-400">{label}</div>
            <div className="mt-0.5 font-black leading-tight" style={{ color: tone, fontFamily: DIGI, fontSize: '1.05rem' }}>{value}</div>
            {sub && <div className="text-[9px] font-bold text-slate-400">{sub}</div>}
        </div>
    );
}

/** The operating state over the window, as one continuous coloured bar. */
function StateTimeline({ timeline }: { timeline?: any }) {
    const bands = timeline?.bands || [];
    const [hover, setHover] = useState(null);
    const hours = timeline?.hours || 24;
    const ticks = hours <= 24 ? 6 : 8;
    const startMs = timeline ? Date.parse(timeline.from) : null;
    return (
        <div>
            <div className="relative h-9 w-full overflow-hidden rounded-lg border border-white/10 bg-[#0b1220]">
                {bands.length === 0 && (
                    <div className="flex h-full items-center justify-center text-[10px] font-bold text-slate-400">
                        nothing recorded over this period
                    </div>
                )}
                {bands.map((band, index) => (
                    <div
                        key={index}
                        onMouseEnter={() => setHover(band)}
                        onMouseLeave={() => setHover(null)}
                        className="absolute top-0 h-full"
                        style={{
                            left: `${band.offset_pct}%`,
                            width: `${Math.max(band.width_pct, 0.18)}%`,
                            backgroundColor: STATE_VIEW[band.state]?.color || '#64748b',
                            opacity: hover && hover !== band ? 0.45 : 0.9,
                        }}
                        title={`${band.label} - ${duration(band.seconds) ?? ''}`}
                    />
                ))}
            </div>
            <div className="mt-1 flex justify-between text-[9px] font-bold text-slate-400">
                {Array.from({ length: ticks + 1 }, (_, i) => {
                    if (startMs === null) return <span key={i}>--</span>;
                    const at = new Date(startMs + (hours * 3600000 * i) / ticks);
                    return <span key={i}>{at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>;
                })}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                {STATE_ORDER.map((code) => (
                    <span key={code} className="flex items-center gap-1 text-[9px] font-bold text-gray-400">
                        <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: STATE_VIEW[code].color }} />
                        {STATE_VIEW[code].short}
                    </span>
                ))}
            </div>
            {hover && (
                <div className="mt-1 text-[10px] font-bold text-gray-300">
                    {hover.label} &middot; {duration(hover.seconds)} &middot;{' '}
                    {new Date(hover.from).toLocaleString([], { hour: '2-digit', minute: '2-digit' })} to{' '}
                    {new Date(hover.to).toLocaleString([], { hour: '2-digit', minute: '2-digit' })}
                </div>
            )}
        </div>
    );
}

/** How the generator's running time was spread across load bands. */
function LoadHistogram({ load }: { load?: any }) {
    const buckets = load?.buckets || [];
    const peak = Math.max(...buckets.map((b) => num(b.share_pct) || 0), 1);
    const measured = (load?.observed_s || 0) > 0;
    return (
        <div>
            {!measured && (
                <div className="py-6 text-center text-[10px] font-bold text-slate-400">
                    no load readings recorded over this period
                </div>
            )}
            {measured && (
                <div className="flex items-end gap-1" style={{ height: 136 }}>
                    {buckets.map((bucket) => {
                        const share = num(bucket.share_pct) || 0;
                        const band = bucket.to <= 5 ? 'running_unloaded' : bucket.to <= 30 ? 'running_low_load' : 'running_loaded';
                        // The bar is sized in pixels against a fixed plot height: a percentage
                        // height would resolve against a parent with no height of its own and the
                        // bar would not be drawn at all.
                        const plot = 110;
                        const height = share > 0 ? Math.max((share / peak) * plot, 3) : 0;
                        return (
                            <div key={`${bucket.from}-${bucket.to}`} className="flex flex-1 flex-col items-center justify-end"
                                style={{ height: '100%' }}
                                title={`${bucket.from} to ${bucket.to}% load: ${duration(bucket.seconds) ?? '0s'} (${share.toFixed(1)}%)`}>
                                <div className="text-[8px] font-black text-slate-400" style={{ height: 12 }}>
                                    {share >= 1 ? share.toFixed(0) : ''}
                                </div>
                                <div className="w-full rounded-t"
                                    style={{ height, backgroundColor: STATE_VIEW[band].color, opacity: 0.85 }} />
                                <div className="mt-1 text-[8px] font-bold text-slate-400">{bucket.from}</div>
                            </div>
                        );
                    })}
                </div>
            )}
            <div className="mt-1 text-[9px] font-bold text-slate-400">load %, time-weighted</div>
        </div>
    );
}

export default function GeneratorAnalytics({ id, color }: { id?: any; color?: any }) {
    const [profile, setProfile] = useState(null);
    const [timeline, setTimeline] = useState(null);
    const [hours, setHours] = useState(24);
    const [reachable, setReachable] = useState(null);
    const alive = useRef(true);

    useEffect(() => {
        alive.current = true;
        let timer = null;
        const slot = `gs${id}`;
        const tick = async () => {
            // Polling stops as soon as the page is hidden or unmounted: a dashboard left open on
            // another tab should not keep asking the edge server for work.
            if (document.hidden) { timer = setTimeout(tick, 5000); return; }
            const [p, t] = await Promise.all([
                getPowerPlantProfile(slot, hours),
                getPowerPlantTimeline(slot, hours),
            ]);
            if (!alive.current) return;
            if (p) { setProfile(p); setReachable(true); } else { setReachable(false); }
            if (t) setTimeline(t);
            timer = setTimeout(tick, 15000);
        };
        tick();
        const onVisible = () => { if (!document.hidden && alive.current) tick(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            alive.current = false;
            if (timer) clearTimeout(timer);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [id, hours]);

    const windowTotals = profile?.window;
    const periods = profile?.periods || {};
    const load = profile?.load;
    const activity = profile?.energy_by_activity;
    const continuous = profile?.continuous;
    const lifetime = profile?.lifetime;
    const state = lifetime?.last_state || 'unknown';

    const durations = windowTotals?.durations_s || {};

    return (
        <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-[320px_minmax(0,1fr)]">
            {/* generator set and the headline numbers */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                <div className="mb-1 flex items-center justify-between">
                    <div className="text-[9px] font-black uppercase tracking-[0.16em] text-slate-400">Generator Set</div>
                    <span className="rounded px-1.5 py-0.5 text-[9px] font-black"
                        style={{ color: STATE_VIEW[state]?.color, backgroundColor: `${STATE_VIEW[state]?.color}26` }}>
                        {STATE_VIEW[state]?.short || 'NO DATA'}
                    </span>
                </div>
                <GeneratorSetArt state={state} color={color} />
                <div className="mt-2 grid grid-cols-2 gap-2">
                    <Tile label="Running now for" value={continuous?.running ? (duration(continuous.seconds) ?? '--') : '--'}
                        sub={continuous?.running ? `since ${new Date(continuous.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'not running'}
                        tone={continuous?.running ? '#4ade80' : '#94a3b8'} />
                    <Tile label="Starts" value={windowTotals?.starts ?? '--'} sub={`in ${hours} h`} tone="#38bdf8"
                        title="Times this generator went from not running to running inside the window" />
                    <Tile label="Utilisation" value={pct(windowTotals?.utilization_pct, 0)} sub={`running time in ${hours} h`} tone="#a78bfa" />
                    <Tile label="Lifetime starts" value={lifetime?.starts ?? '--'} sub="since monitoring began" tone="#94a3b8" />
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                    <Tile label="Average load" value={pct(load?.average_pct)} sub="time-weighted" tone="#fbbf24" />
                    <Tile label="Maximum load" value={pct(load?.maximum_pct)} sub={`over ${hours} h`} tone="#fb923c" />
                </div>
                {reachable === false && (
                    <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] font-bold text-amber-300">
                        The edge server is not answering. The figures above are the last it sent.
                    </div>
                )}
            </div>

            <div className="flex flex-col gap-3">
                {/* time in each state + timeline */}
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                        <div className="text-[9px] font-black uppercase tracking-[0.16em] text-slate-400">
                            Operating state, last {hours} hours
                        </div>
                        <div className="flex gap-1">
                            {[8, 24, 72].map((h) => (
                                <button key={h} onClick={() => setHours(h)}
                                    className={`rounded px-2 py-0.5 text-[10px] font-black ${hours === h ? 'bg-cyan-500 text-white' : 'bg-white/[0.06] text-gray-400 hover:text-white'}`}>
                                    {h}h
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="mb-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
                        {STATE_ORDER.map((code) => (
                            <div key={code} className="rounded-lg px-2 py-1.5"
                                style={{ border: `1px solid ${STATE_VIEW[code].color}55`, background: `${STATE_VIEW[code].color}14` }}>
                                <div className="text-[8px] font-black uppercase tracking-[0.1em]" style={{ color: STATE_VIEW[code].color }}>
                                    {STATE_VIEW[code].short}
                                </div>
                                <div className="font-black text-gray-200" style={{ fontFamily: DIGI, fontSize: '0.86rem' }}>
                                    {duration(durations[code]) ?? '--'}
                                </div>
                            </div>
                        ))}
                    </div>
                    <StateTimeline timeline={timeline} />
                </div>

                {/* energy by period and by activity */}
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                        <div className="mb-2 text-[9px] font-black uppercase tracking-[0.16em] text-slate-400">
                            Energy generated (rig clock, IST)
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            <Tile label="This shift" value={kwh(periods.shift?.energy_kwh)} sub={duration(periods.shift?.running_s) ? `${duration(periods.shift.running_s)} running` : null} tone="#4ade80" />
                            <Tile label="Today" value={kwh(periods.day?.energy_kwh)} sub={duration(periods.day?.running_s) ? `${duration(periods.day.running_s)} running` : null} tone="#38bdf8" />
                            <Tile label="This week" value={kwh(periods.week?.energy_kwh)} sub={`${periods.week?.starts ?? '--'} starts`} tone="#a78bfa" />
                            <Tile label="This month" value={kwh(periods.month?.energy_kwh)} sub={`${periods.month?.starts ?? '--'} starts`} tone="#f59e0b" />
                        </div>
                        <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5">
                            <div className="flex items-center justify-between text-[10px] font-bold text-gray-400">
                                <span>Controller energy counter</span>
                                <span style={{ fontFamily: DIGI }} className="text-gray-200">{kwh(lifetime?.counter_energy_kwh)}</span>
                            </div>
                            <div className="mt-0.5 text-[9px] font-bold text-slate-400">
                                counted from the controller's own register, across {lifetime?.counter_rollovers ?? 0} rollover(s)
                                and {lifetime?.counter_resets ?? 0} reset(s). Integrated from active power: {kwh(lifetime?.energy_kwh)}.
                            </div>
                        </div>
                    </div>

                    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                        <div className="mb-2 text-[9px] font-black uppercase tracking-[0.16em] text-slate-400">
                            Energy by rig activity, last {hours} hours
                        </div>
                        {activity?.available ? (
                            <div className="space-y-1.5">
                                {activity.activities.slice(0, 7).map((row) => {
                                    const share = activity.total_kwh > 0 ? (row.energy_kwh / activity.total_kwh) * 100 : 0;
                                    return (
                                        <div key={row.activity}>
                                            <div className="flex justify-between text-[10px] font-bold">
                                                <span className="text-gray-300">{row.activity}</span>
                                                <span className="text-gray-400" style={{ fontFamily: DIGI }}>{kwh(row.energy_kwh)}</span>
                                            </div>
                                            <div className="mt-0.5 h-1.5 w-full rounded bg-white/[0.06]">
                                                <div className="h-full rounded" style={{ width: `${share}%`, backgroundColor: color || '#38bdf8' }} />
                                            </div>
                                        </div>
                                    );
                                })}
                                {activity.unattributed_kwh > 0 && (
                                    <div className="pt-1 text-[9px] font-bold text-slate-400">
                                        {kwh(activity.unattributed_kwh)} outside any classified activity
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="py-6 text-center text-[10px] font-bold text-slate-400">
                                {activity?.reason || 'Rig activity is not available for this period.'}
                            </div>
                        )}
                    </div>
                </div>

                {/* load distribution */}
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                    <div className="mb-2 flex items-center justify-between">
                        <div className="text-[9px] font-black uppercase tracking-[0.16em] text-slate-400">
                            Load distribution, last {hours} hours
                        </div>
                        <div className="text-[9px] font-bold text-slate-400">
                            {load?.observed_s ? `${duration(load.observed_s)} of readings` : ''}
                        </div>
                    </div>
                    <LoadHistogram load={load} />
                </div>
            </div>
        </div>
    );
}

/** The PP1 to PP4 selector, so any generator is one click away. */
export function GeneratorSelector({ current }: { current?: any }) {
    const colors = ['#38bdf8', '#22c55e', '#a3e635', '#f59e0b'];
    return (
        <div className="flex gap-1.5">
            {[1, 2, 3, 4].map((n) => {
                const active = String(n) === String(current);
                return (
                    <Link key={n} to={`/engine/${n}`}
                        className="rounded-lg border px-2.5 py-1 text-[11px] font-black transition"
                        style={{
                            borderColor: active ? colors[n - 1] : 'rgba(255,255,255,0.12)',
                            color: active ? '#fff' : '#94a3b8',
                            background: active ? `${colors[n - 1]}2e` : 'rgba(255,255,255,0.04)',
                        }}>
                        PP{n}
                    </Link>
                );
            })}
        </div>
    );
}
