// Generator (power plant) readings for the Drilling Overview single-line view. Same rules as the Gen Set page
// (GenSetHub.jsx): live values only, "--" when a generator sends nothing, running = engine state or active power > 0.
export const GENERATORS = [
    { id: 'gs1', title: 'GS-1', color: '#38bdf8' },
    { id: 'gs2', title: 'GS-2', color: '#22c55e' },
    { id: 'gs3', title: 'GS-3', color: '#a3e635' },
    { id: 'gs4', title: 'GS-4', color: '#f59e0b' },
];
const ALIASES = {
    active_power_in_use: ['active_power_in_use', 'active_power', 'kw_output', 'kWOutput', 'power'],
    react_power_in_use: ['react_power_in_use', 'reactive_power', 'total_reactive_power', 'TotalReactivePower'],
    online: ['online', 'engine_state', 'running', 'EngineState'],
    // load in % as reported by the generator controller (engine registers LoadPercent / TotalPercentKW)
    load_pct: ['LoadPercent', 'load_percent', 'TotalPercentKW', 'percent_kw', 'total_percent_kw', 'load_pct'],
};

// The five states the server distinguishes. The server decides which one holds; nothing here
// recalculates it, so every page shows the same state for the same generator at the same moment.
export const STATE_VIEW = {
    running_loaded: { label: 'RUNNING - ON LOAD', short: 'ON LOAD', color: '#4ade80' },
    running_low_load: { label: 'RUNNING - LOW LOAD', short: 'LOW LOAD', color: '#fbbf24' },
    running_unloaded: { label: 'RUNNING - NO LOAD', short: 'NO LOAD', color: '#38bdf8' },
    stopped: { label: 'STOPPED', short: 'STOPPED', color: '#94a3b8' },
    unknown: { label: 'NO DATA', short: 'NO DATA', color: '#64748b' },
};
export const RUNNING_STATES = ['running_loaded', 'running_low_load', 'running_unloaded'];
const number = (v) => (v == null || v === '' || typeof v === 'boolean' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const read = (d, key) => (ALIASES[key] || [key]).map((k) => d?.[k]).find((v) => v !== undefined && v !== null);

export function genState(d) {
    // The server states which state a generator is in, including why, so prefer it. The reading
    // below is only used for a payload that predates the server-side classification.
    const served = d && d._state;
    if (served && STATE_VIEW[served]) {
        return { code: served, label: d._state_label ? String(d._state_label).toUpperCase() : STATE_VIEW[served].label,
                 short: STATE_VIEW[served].short, color: STATE_VIEW[served].color, why: d._why || '' };
    }
    const keys = Object.keys(d || {}).filter((k) => !k.startsWith('_') && k !== 'display_ranges');
    if (!keys.length) return { code: 'unknown', label: 'NO DATA', short: 'NO DATA', color: '#64748b' };
    const on = read(d, 'online');
    const running = on === true || String(on).toLowerCase() === 'running' || number(on) > 0 || number(read(d, 'active_power_in_use')) > 0;
    return running
        ? { code: 'running_loaded', label: 'RUNNING', short: 'RUNNING', color: '#4ade80' }
        : { code: 'stopped', label: 'STOPPED', short: 'STOPPED', color: '#94a3b8' };
}

/** True while this generator is turning, whichever running state it is in. */
export const isRunning = (state) => RUNNING_STATES.includes(state?.code);

/** plant summary from the live data (data.gs1 ... data.gs4 objects); stale/absent data -> no values */
export function plantFrom(data, stale) {
    const gens = GENERATORS.map((g) => {
        const d = (!stale && data && typeof data[g.id] === 'object' && data[g.id]) || {};
        return { ...g, st: genState(d), kw: number(read(d, 'active_power_in_use')), kvar: number(read(d, 'react_power_in_use')), load: number(read(d, 'load_pct')) };
    });
    const sum = (k) => { const v = gens.map((g) => g[k]).filter((x) => x != null); return { v: v.length ? v.reduce((a, b) => a + b, 0) : null, n: v.length }; };
    const kw = sum('kw'), kvar = sum('kvar');
    return { gens, kw: kw.v, kwN: kw.n, kvar: kvar.v,
             running: gens.filter((g) => isRunning(g.st)).length,
             noData: gens.filter((g) => g.st.code === 'unknown').length };
}

export const fmtKw = (v) => (v == null ? '--' : v.toFixed(Math.abs(v) < 10 ? 2 : 0));
