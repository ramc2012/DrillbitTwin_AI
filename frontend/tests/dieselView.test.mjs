import test from 'node:test';
import assert from 'node:assert/strict';
import { dieselView } from '../src/pages/powerPlant.js';

const now = Date.parse('2026-12-22T04:30:00Z');       // 10:00 in India
const g = (litres, more) => ({ litres, from: '2026-12-22T00:30:00Z', to: '2026-12-22T04:29:00Z', ...more });
const day = more => ({ available: true, litres: 1234.6, reporting: 4, expected: 4, whole_day: true, from: '2026-12-22T00:30:00Z', to: '2026-12-22T04:29:00Z', timezone: 'Asia/Kolkata',
    generators: { gs1: g(600), gs2: g(634.6), gs3: g(0), gs4: g(0) }, ...more });

test('no counter reading is shown as -- with the reason, never as zero', () => {
    assert.equal(dieselView(null, now).value, '--');
    const v = dieselView({ available: false, litres: null, reason: 'The rig historian did not answer.' }, now);
    assert.equal(v.value, '--');
    assert.match(v.tip, /did not answer/);
    assert.equal(dieselView(day({ litres: 0 }), now).value, '0');
});

test('a full day so far shows litres and how many generators are in it', () => {
    const v = dieselView(day(), now);
    assert.equal(v.value, '1,235');
    assert.equal(v.sub, '4 of 4 reporting');
    assert.match(v.tip, /GS-1: 600 L \(06:00-09:59\)/);
});

test('a missing generator, a late start and an old total are stated', () => {
    const v = dieselView(day({ reporting: 3, whole_day: false, from: '2026-12-22T02:10:00Z', to: '2026-12-22T04:00:00Z', generators: { gs1: g(600, { resets: 1 }), gs2: g(1), gs3: g(1), gs4: { litres: null } } }), now);
    assert.equal(v.sub, '3 of 4 reporting, 07:40-09:30');
    assert.match(v.tip, /GS-4: no counter data/);
    assert.match(v.tip, /GS-1: .*counter was reset/);
});
