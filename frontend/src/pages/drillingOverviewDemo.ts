// DEMO ONLY - simulated values for showing how the Drilling Overview animates.
// Used only while the user has switched Demo on for this page. Values are generated in the browser,
// never stored, never sent to the server, never mixed with rig data, and Demo is never switched on automatically.

const CYCLE = 96;                       // seconds per demo cycle
const CROWN = 34;                       // demo crown-saver limit (m)
/** Demo-only tank capacities (m³) so the fill animation can be shown; never used for rig data. */
export const DEMO_CAPS = { tank1: 60, tank2: 60, tank3: 55, tripTank: 8 };
const lerp = (a, b, k) => a + (b - a) * Math.max(0, Math.min(1, k));
const wave = (t, p, a) => a * Math.sin((2 * Math.PI * t) / p);

/**
 * One demo frame for time t (seconds since Demo was switched on).
 * Cycle: drill a stand (block down, rotating, pumping) -> pick up off bottom, pumps off -> raise empty block for the
 * connection -> run back to bottom, pumps on -> repeat. Hole depth only increases while drilling.
 */
export function demoFrame(t) {
    const n = Math.floor(t / CYCLE), c = t - n * CYCLE;
    const drilled = 27;                                   // metres drilled per cycle (one stand)
    const startDepth = 1500 + n * drilled;
    let phase, block, rpm, spm1, spm2, offBottom, hole;
    if (c < 54) {                                        // drilling
        const k = c / 54; phase = 'Drilling (rotary)';
        block = lerp(30, 3, k); hole = startDepth + drilled * k; offBottom = 0;
        rpm = 118 + wave(c, 9, 4); spm1 = 92 + wave(c, 13, 1.5); spm2 = 90 + wave(c, 11, 1.5);
    } else if (c < 62) {                                 // pick up off bottom, stop rotation and pumps
        const k = (c - 54) / 8; phase = 'Off bottom';
        hole = startDepth + drilled; block = lerp(3, 6, k); offBottom = lerp(0, 3, k);
        rpm = lerp(118, 0, k * 1.6); spm1 = lerp(92, 0, k * 1.4); spm2 = lerp(90, 0, k * 1.4);
    } else if (c < 80) {                                 // connection: raise the empty block to pick up the next stand
        const k = (c - 62) / 18; phase = 'Connection';
        hole = startDepth + drilled; block = lerp(6, 31, k); offBottom = 3; rpm = 0; spm1 = 0; spm2 = 0;
    } else {                                             // pumps on, rotate, run back to bottom
        const k = (c - 80) / 16; phase = 'Reaming to bottom';
        hole = startDepth + drilled; block = 31 - 1 * k; offBottom = lerp(3, 0, k);
        rpm = lerp(0, 118, k * 2); spm1 = lerp(0, 92, k * 2); spm2 = lerp(0, 90, k * 2);
    }
    if (rpm < 0.5) rpm = 0;
    if (spm1 < 0.5) spm1 = 0;
    if (spm2 < 0.5) spm2 = 0;
    const onBottom = offBottom < 0.05 && phase.startsWith('Drilling');
    const pumping = spm1 + spm2 > 0;
    const flowIn = (spm1 + spm2) * 3.95;
    const pits = Math.sin((2 * Math.PI * t) / 48);
    // trip tank: filled while the pumps are off (connection), drained back while circulating
    const trip = c < 54 ? lerp(5.6, 2.2, c / 30) : c < 80 ? lerp(2.2, 6.4, (c - 54) / 26) : lerp(6.4, 5.6, (c - 80) / 16);
    return {
        data: {
            _demo: true,
            HookLoad: (onBottom ? 101 : 112) + wave(t, 7, 1.2), WOB: onBottom ? 9.5 + wave(t, 6, 1.1) : 0,
            RPM: rpm, Torque: onBottom ? 14 + wave(t, 5, 1.5) : rpm > 0 ? 5 : 0,
            BlockPosition: block, Crownomatic: CROWN, Depth: hole, BitDepth: hole - offBottom,
            StandpipePressure: pumping ? 2400 * ((spm1 + spm2) / 182) + wave(t, 5, 25) : 0,
            FlowRate: flowIn, FlowOutPercent: pumping ? 42 * ((spm1 + spm2) / 182) + wave(t, 6, 1.5) : 0,
            PUMP1: spm1, PUMP2: spm2, TotalSPM: spm1 + spm2, TotalStrokes: 477000 + Math.floor(t * 3.03),
            PitVolume1: 32 + pits * 14, PitVolume2: 38 - pits * 9, PitVolume3: 30 + Math.sin((2 * Math.PI * t) / 36 + 1) * 10, TripTank1: trip,
            GainLoss: wave(t, 60, 0.3),
            LELGasBN: 1.2 + wave(t, 23, 0.6), H2SGasBN: 0, LELGasSS: 2.1 + wave(t, 19, 0.8), H2SGasSS: 1 + Math.max(0, wave(t, 31, 2)),
            PipeRamUpperStatus: 'OPEN', PipeRamLowerStatus: 'OPEN', BlindRamStatus: 'OPEN',
            ...Object.fromEntries([1, 2, 3, 4].flatMap(i => {
                const run = i <= 3; const load = run ? (pumping ? 58 : 30) + wave(t + i * 7, 17, 4) : 0;
                return [[`PP${i}_RPM`, run ? 1200 + wave(t + i * 5, 11, 15) : 0], [`PP${i}_LOAD`, load]];
            })),
        },
        operation: { label: phase, confidence: null, why: 'DEMO - simulated phase' },
    };
}
