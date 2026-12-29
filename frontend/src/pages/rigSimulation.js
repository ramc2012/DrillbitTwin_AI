// Simulated rig readings for the Drilling Overview drawing - demonstration and training only.
// Pure functions of the elapsed time. Nothing here is stored, sent to the server or the PLC, or used by any other page.
// The page shows these values only after the user starts the simulation, and marks them SIMULATED while they are shown.

export const SIM_SCENARIOS = [
    { id: 'drill', label: 'Drilling' },
    { id: 'trip', label: 'Tripping' },
    { id: 'bop', label: 'BOP test' },
];
export const SIM_MAX_MINUTES = 10;                  // stops by itself, so a control-room screen is never left on it
export const SIM_CAPS = { tank1: 60, tank2: 60, tank3: 60, tripTank: 10 };
export const SIM_UNITS = {
    HookLoad: ['t', 1], WOB: ['t', 1], RPM: ['rpm', 0], Torque: ['kN·m', 1], BlockPosition: ['m', 2], Crownomatic: ['m', 1], Depth: ['m', 2], BitDepth: ['m', 2],
    StandpipePressure: ['psi', 0], FlowRate: ['L/min', 0], FlowOutPercent: ['%', 0], PUMP1: ['spm', 0], PUMP2: ['spm', 0], TotalSPM: ['spm', 0], TotalStrokes: ['', 0],
    PitVolume1: ['m³', 1], PitVolume2: ['m³', 1], PitVolume3: ['m³', 1], TripTank1: ['m³', 1], GainLoss: ['m³', 2],
};
const HOLE = 640, JOINT = 9.5, STAND = 28.5;        // shallow hole, so the bit is seen moving while tripping
const SLIPS_IN = 0, SLIPS_OUT = 1;
const mix = (a, b, k) => a + (b - a) * Math.max(0, Math.min(1, k));
const IDLE = { RPM: 0, Torque: 0, WOB: 0, PUMP1: 0, PUMP2: 0, FlowRate: 0, FlowOutPercent: 0, StandpipePressure: 0 };
const pumping = (k, t) => ({ PUMP1: Math.round(62 * k + (k === 1 ? Math.sin(t / 3) : 0)), PUMP2: Math.round(58 * k), FlowRate: Math.round(1900 * k), FlowOutPercent: Math.round(46 * k), StandpipePressure: Math.round(2650 * k * k + (k === 1 ? 25 * Math.sin(t / 2) : 0)) });

/** Drill one joint, pick up, connection in slips, run back to bottom. The end joins the start of the next joint. */
function drilling(t) {
    const cycle = 100, n = Math.floor(t / cycle), c = t % cycle, top = HOLE + n * JOINT;
    if (c < 45) {
        const made = (c / 45) * JOINT;
        return { step: 'Drilling (rotary)', ...IDLE, ...pumping(1, t), RPM: 90, Torque: 12 + Math.sin(t / 2), WOB: 9 + Math.sin(t / 4), HookLoad: 61 - Math.sin(t / 4), Depth: top + made, BitDepth: top + made, BlockPosition: 13.5 - made, SLIPS_STAT: SLIPS_OUT };
    }
    const depth = top + JOINT;
    if (c < 57) { const up = ((c - 45) / 12) * 3; return { step: 'Pick up and circulate', ...IDLE, ...pumping(1, t), RPM: 40, Torque: 4, HookLoad: 71, Depth: depth, BitDepth: depth - up, BlockPosition: 4 + up, SLIPS_STAT: SLIPS_OUT }; }
    const off = { Depth: depth, BitDepth: depth - 3 };
    if (c < 63) return { step: 'Pumps off', ...IDLE, ...pumping(1 - (c - 57) / 6, t), HookLoad: 70, ...off, BlockPosition: 7, SLIPS_STAT: SLIPS_OUT };
    if (c < 83) return { step: 'Connection - pipe in slips', ...IDLE, HookLoad: 18, ...off, BlockPosition: mix(7, 16.5, (c - 66) / 12), SLIPS_STAT: SLIPS_IN };
    if (c < 90) return { step: 'Pumps on', ...IDLE, ...pumping(Math.min(1, (c - 83) / 6), t), HookLoad: 71, ...off, BlockPosition: 16.5, SLIPS_STAT: SLIPS_OUT };
    const down = ((c - 90) / 10) * 3;
    return { step: 'Back to bottom', ...IDLE, ...pumping(1, t), RPM: 40, Torque: 4, HookLoad: 70, Depth: depth, BitDepth: depth - 3 + down, BlockPosition: 16.5 - down, SLIPS_STAT: SLIPS_OUT };
}

/** Pull the string out stand by stand, then run it back in. */
function tripping(t) {
    const cycle = 24, stands = 20, n = Math.floor(t / cycle) % (2 * stands), c = t % cycle, out = n < stands;
    const done = out ? n : 2 * stands - n;                                       // stands already out of the hole
    const pulling = out ? c < 12 : c >= 12;                                      // block carries the string
    const k = Math.max(0, Math.min(1, pulling ? ((c % 12) - 1) / 10 : ((c % 12) - 1.5) / 9));
    const above = out ? (pulling ? done + k : done + 1) : (pulling ? done - k : done);
    const high = 31, low = high - STAND;
    const block = out === pulling ? mix(low, high, k) : mix(high, low, k);
    return { step: out ? (pulling ? 'Pulling a stand' : 'Racking back, block down') : (pulling ? 'Running a stand' : 'Picking up, block up'), ...IDLE,
        HookLoad: pulling ? 70 - above * 2 : 18, Depth: HOLE, BitDepth: HOLE - above * STAND, BlockPosition: block, SLIPS_STAT: pulling ? SLIPS_OUT : SLIPS_IN, TripTank1: 6.2 - above * 0.12 };
}

/** Pipe rams closed and opened one after the other: pipe hung off in slips, pumps off. Blind/shear rams stay open, as pipe is across the BOP. */
function bopTest(t) {
    const c = t % 24, i = Math.floor(c / 12), at = c % 12;
    const ram = j => (j !== i ? 'OPEN' : at < 3 ? 'CLOSING' : at < 8 ? 'CLOSED' : at < 11 ? 'OPENING' : 'OPEN');
    return { step: `${['Upper', 'Lower'][i]} pipe rams`, ...IDLE, HookLoad: 18, Depth: HOLE, BitDepth: 320, BlockPosition: 6, SLIPS_STAT: SLIPS_IN,
        PipeRamUpperStatus: ram(0), PipeRamLowerStatus: ram(1) };
}

/** Stroke counter: counts only while the pumps run (first 60 s and last 14 s of each 100 s joint). */
const strokes = t => { const c = t % 100; return Math.floor(2 * (74 * Math.floor(t / 100) + Math.min(c, 60) + Math.max(0, c - 86))); };

const generator = (kw, t) => ({ _state: 'running_loaded', active_power_in_use: Math.round(kw + 6 * Math.sin(t / 5)), react_power_in_use: Math.round(kw * 0.33), load_pct: Math.round(kw / 10.5) });

/** All simulated readings at `t` seconds after the start of a scenario. */
export function simulate(scenario, t) {
    const m = scenario === 'trip' ? tripping(t) : scenario === 'bop' ? bopTest(t) : drilling(t);
    const heavy = m.FlowRate > 0;
    if (scenario !== 'trip' && scenario !== 'bop') m.TotalStrokes = strokes(t);
    return {
        diesel: { _simulated: true, litres: Math.round(1840 + t * 0.09) },     // about 330 L/h
        _simulated: true, Crownomatic: 34, TotalSPM: m.PUMP1 + m.PUMP2, TotalStrokes: m.TotalStrokes ?? 0, GainLoss: 0.1 * Math.sin(t / 20),
        PitVolume1: 38 + 0.4 * Math.sin(t / 15), PitVolume2: 41, PitVolume3: 33 + 0.4 * Math.sin(t / 15 + 2), TripTank1: 6.2,
        LELGasSS: 0, LELGasBN: 0, H2SGasSS: 0, H2SGasBN: 0, PipeRamUpperStatus: 'OPEN', PipeRamLowerStatus: 'OPEN', BlindRamStatus: 'OPEN',
        gs1: generator(heavy ? 640 : 350, t), gs2: generator(heavy ? 610 : 330, t + 2), gs3: { _state: 'stopped' }, gs4: { _state: 'stopped' },
        ...m,
    };
}
