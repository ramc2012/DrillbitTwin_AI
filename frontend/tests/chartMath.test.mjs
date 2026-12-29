import test from 'node:test';
import assert from 'node:assert/strict';
import { dropSpikes, placeTags, shareInRange, stripRange, timeTicks, unknownWithoutData, wellProgress } from '../src/components/Analytics/rig/chartMath.js';

const TZ = 'Asia/Kolkata';
const hm = t => new Date(t).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const at = s => Date.parse(`2026-12-23T${s}+05:30`);

test('time marks fall on whole rig hours, evenly spaced, also in a half-hour time zone', () => {
    assert.deepEqual(timeTicks(at('01:02:10'), at('07:02:10'), TZ).map(hm), ['02:00', '03:00', '04:00', '05:00', '06:00', '07:00']);
    assert.deepEqual(timeTicks(at('06:47:10'), at('07:02:10'), TZ).map(hm), ['06:50', '06:55', '07:00']);
    const day = timeTicks(at('07:08:00') - 86400000, at('07:08:00'), TZ);
    assert.deepEqual(day.map(hm), ['08:00', '12:00', '16:00', '20:00', '00:00', '04:00']);
    assert.deepEqual(timeTicks(5, 5, TZ), []);
});

test('several days are marked at midnight', () => {
    const t = timeTicks(at('05:00:00') - 5 * 86400000, at('05:00:00'), TZ);
    assert.equal(t.length, 5);
    assert.ok(t.every(x => hm(x) === '00:00'));
});

test('a false depth reading is taken out, a lasting correction is kept', () => {
    const rows = [1650, 1650.1, 0, 0, 1650.2, 1650.3].map((d, i) => ({ t: i * 5000, depth: d }));
    const r = dropSpikes(rows, 'depth');
    assert.equal(r.removed, 2);
    assert.deepEqual(r.rows.map(x => x.depth), [1650, 1650.1, null, null, 1650.2, 1650.3]);
    const step = [1650, 1650, 1600, 1600, 1600].map((d, i) => ({ t: i * 60000, depth: d }));
    assert.equal(dropSpikes(step, 'depth').removed, 0);
});

test('bit depth while tripping and a jump after a data gap are kept', () => {
    const trip = Array.from({ length: 50 }, (_, i) => ({ t: i * 5000, bit: 1650 - i * 5 }));
    assert.equal(dropSpikes(trip, 'bit').removed, 0);
    assert.equal(dropSpikes([{ t: 0, bit: 1650 }, { t: 3600000, bit: 900 }, { t: 3605000, bit: 1650 }], 'bit').removed, 0);
});

test('labels do not overlap and stay inside', () => {
    const y = placeTags([100, 101, 102], 20, 10, 110);
    assert.deepEqual(y, [70, 90, 110]);
    assert.deepEqual(placeTags([30, 80], 20, 10, 110), [30, 80]);
});

test('share inside an approved range', () => {
    assert.equal(shareInRange([7, 8, 14, 15], 8, 14), 50);
    assert.equal(shareInRange([1, null], null, null), null);
    assert.equal(shareInRange([], 1, 2), null);
});

test('small noise is not stretched to the full height, and a distant limit does not flatten the line', () => {
    const [a, b] = stripRange([100, 100.4], null, null);
    assert.ok(b - a >= 10);
    const wob = stripRange([10, 13], 8, 14);
    assert.ok(wob[0] <= 8 && wob[1] >= 14);
    assert.ok(stripRange([7, 8], null, 30)[1] < 15);
});

test('progress against the plan, in metres and days', () => {
    const day0 = Date.parse('2026-11-29T00:00:00+05:30') / 1000;
    const dd = { actual: [{ day_start: day0 + 86400, max_depth: 200 }, { day_start: day0 + 2 * 86400, max_depth: 250 }],
        milestones: { day_zero_date: '2026-11-29', items: [{ day: 0, md: 0, label: 'Spud' }, { day: 10, md: 1000, label: 'Casing' }] } };
    const p = wellProgress(dd, day0 + 2.5 * 86400);
    assert.deepEqual(p.actual, [{ day: 2, md: 200 }, { day: 2.5, md: 250 }]);
    assert.equal(p.metres, 0);
    assert.equal(p.days, 0);
    const late = wellProgress(dd, day0 + 2.75 * 86400);
    assert.equal(Math.round(late.metres), -25);
    assert.equal(late.days, -0.25);
});

test('no plan or no depth gives no comparison', () => {
    assert.equal(wellProgress({ actual: [{ day_start: 1e9, max_depth: 5 }] }, 1e9 + 60).metres, null);
    assert.equal(wellProgress({ actual: [], milestones: { day_zero_date: '2026-11-29', items: [] } }, 1e9).last, null);
    assert.equal(wellProgress(null, 1).last, null);
});

test('a strip can be told how small its range may get, so 4 m of new hole is not drawn as a flat line', () => {
    const [lo, hi] = stripRange([1746, 1750], undefined, undefined, 10);
    assert.ok(hi - lo < 15 && lo < 1746 && hi > 1750);
    const wide = stripRange([1746, 1750]);
    assert.ok(wide[1] - wide[0] > 150);
});

test('without any reading, metres and counts are unknown instead of zero, and crew-recorded NPT stays', () => {
    const empty = unknownWithoutData({ kpi: { covered_s: 0, meters: 0, ilt_s: 0, npt_s: 0 }, connections: { count: 0, ilt_s: 0 }, trips: { count: 0 } });
    assert.deepEqual([empty.kpi.meters, empty.kpi.ilt_s, empty.kpi.npt_s, empty.connections.count, empty.trips.count], [null, null, 0, '--', '--']);
    const quiet = { kpi: { covered_s: 3600, meters: 0, ilt_s: 0 }, connections: { count: 0 }, trips: { count: 0 } };
    assert.equal(unknownWithoutData(quiet), quiet);          // readings were received and nothing was drilled: a true zero
});
