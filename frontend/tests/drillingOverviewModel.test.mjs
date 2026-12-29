import test from 'node:test';
import assert from 'node:assert/strict';
import { crankPose, hoistState, pumpStrokeSeconds, sceneMotion } from '../src/pages/drillingOverviewModel.js';
import { SIM_SCENARIOS, SIM_UNITS, simulate } from '../src/pages/rigSimulation.js';

test('missing readings never start a movement', () => {
    const none = { rpm: null, spm1: undefined, spm2: null, flowIn: null, flowOut: null, bitState: 'unknown' };
    assert.ok(Object.values(sceneMotion(none)).every(v => v === false));
    assert.ok(Object.values(sceneMotion({ ...none, rpm: 0, spm1: 0, spm2: 0, flowIn: 0, flowOut: 0 })).every(v => v === false));
    assert.equal(pumpStrokeSeconds(null), null);
    assert.equal(pumpStrokeSeconds(0), null);
});

test('each part follows its own reading', () => {
    const m = sceneMotion({ rpm: 0, spm1: 60, spm2: 0, flowIn: 1900, flowOut: null, bitState: 'on-bottom' });
    assert.deepEqual(m, { rotating: false, pump1: true, pump2: false, flowIn: true, flowOut: false, cuttings: false });
    assert.equal(sceneMotion({ rpm: 80, flowIn: 1900, bitState: 'on-bottom' }).cuttings, true);
    assert.equal(sceneMotion({ rpm: 80, flowIn: 1900, bitState: 'off-bottom' }).cuttings, false);
});

test('hoisting direction comes from the change of block height', () => {
    const run = (h0, v) => [0, 1, 2, 3].map(t => ({ t, h: h0 + v * t }));
    assert.equal(hoistState(run(10, 0.3)), 'up');
    assert.equal(hoistState(run(10, -0.3)), 'down');
    assert.equal(hoistState(run(10, 0.001)), 'hold');
    assert.equal(hoistState([{ t: 0, h: 10 }]), null);
    assert.equal(hoistState([]), null);
    // an old movement does not count once the block has stopped
    assert.equal(hoistState([{ t: 0, h: 5 }, { t: 1, h: 9 }, { t: 6, h: 9 }, { t: 7, h: 9 }]), 'hold');
});

test('pump crank: the connecting rod keeps its length and the piston makes one full stroke', () => {
    const g = { cx: 108, cy: 32, r: 13, rod: 46 };
    const xs = Array.from({ length: 36 }, (_, i) => { const p = crankPose((i * Math.PI) / 18, g); assert.ok(Math.abs(Math.hypot(p.px - p.crosshead, p.py - 32) - 46) < 1e-9); return p.crosshead; });
    assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - 26) < 1e-9);
});

test('simulated readings are marked, complete and within the drawing range', () => {
    for (const { id } of SIM_SCENARIOS) for (let t = 0; t <= 1000; t += 0.5) {
        const d = simulate(id, t);
        assert.equal(d._simulated, true);
        for (const k of Object.keys(SIM_UNITS)) assert.ok(Number.isFinite(d[k]), `${id} ${t} ${k}`);
        assert.ok(d.BlockPosition >= 0 && d.BlockPosition <= d.Crownomatic && d.BitDepth >= 0 && d.BitDepth <= d.Depth + 1e-9 && d.TripTank1 > 0, `${id} ${t}`);
        if (d.SLIPS_STAT === 0) assert.ok(d.RPM === 0 && d.WOB === 0, `${id} ${t}: rotating or weight in slips`);
    }
});

test('the simulated block and bit move without jumps, and move together when out of slips', () => {
    for (const id of ['drill', 'trip']) for (let t = 0; t < 1000; t += 0.1) {
        const a = simulate(id, t), b = simulate(id, t + 0.1);
        assert.ok(Math.abs(a.BlockPosition - b.BlockPosition) < 0.6, `${id} block ${t}`);
        assert.ok(Math.abs(a.BitDepth - b.BitDepth) < 0.6, `${id} bit ${t}`);
        if (a.SLIPS_STAT === 1 && b.SLIPS_STAT === 1) assert.ok(Math.abs((a.BlockPosition - b.BlockPosition) - (b.BitDepth - a.BitDepth)) < 1e-6, `${id} together ${t}`);
        if (a.SLIPS_STAT === 0 && b.SLIPS_STAT === 0) assert.ok(Math.abs(a.BitDepth - b.BitDepth) < 1e-9, `${id} pipe held ${t}`);
    }
});

test('simulated strokes count only while pumping, and blind/shear rams never close on pipe', () => {
    for (const { id } of SIM_SCENARIOS) for (let t = 0; t < 400; t += 0.5) {
        const a = simulate(id, t), b = simulate(id, t + 0.5);
        assert.ok(b.TotalStrokes >= a.TotalStrokes, `${id} ${t}`);
        if (a.TotalSPM === 0 && b.TotalSPM === 0) assert.equal(a.TotalStrokes, b.TotalStrokes, `${id} ${t}`);
        assert.equal(a.BlindRamStatus, 'OPEN');
    }
});
