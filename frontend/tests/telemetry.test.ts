import { test } from 'vitest';
import assert from 'node:assert/strict';
import { availableTelemetry, activityState, numeric, resetAwareDelta, withHistoryGaps, formatReading } from '../src/telemetry';
import { adaptTelemetry } from '../src/components/Analytics/analyticsTelemetry';
import { readAnalyticsValues, normalizeHistory, summarizeTrend, trendActivityEntries, downsampleTrend } from '../src/components/Analytics/analyticsData';

test('analytics chart downsampling preserves history gaps and their boundaries', () => {
    const rows: { timestamp: number; rop: number | null; _gap?: boolean }[] = Array.from({ length: 1000 }, (_, timestamp) => ({ timestamp, rop: timestamp }));
    rows[513] = { timestamp: 513, _gap: true, rop: null };
    const sampled = downsampleTrend(rows, 40);
    assert.ok(sampled.some(row => row.timestamp === 512));
    assert.ok(sampled.some(row => row.timestamp === 513 && row._gap));
    assert.ok(sampled.some(row => row.timestamp === 514));
    assert.equal(sampled[0].timestamp, 0);
    assert.equal(sampled.at(-1).timestamp, 999);
});

test('ROP: API 30.48 m/h remains 30.48 in live, history and report cells', () => {
    const adapted = adaptTelemetry({ ROP: 30.48, time: '2026-09-06T10:00:00Z' });
    assert.equal(readAnalyticsValues(adapted).rop, 30.48);
    assert.equal(normalizeHistory([adapted])[0].rop, 30.48);
    assert.equal(formatReading(readAnalyticsValues(adapted).rop, 2), '30.48');
});
test('Block Height: API 20 m remains 20 m', () => {
    assert.equal(readAnalyticsValues(adaptTelemetry({ BH: 20 })).blockPosition, 20);
});
test('RPM canonical group; rotary and tong torque are distinct, gated quantities', () => {
    const sample = adaptTelemetry({ RPM: 100, Torque: 5, TONG_TRQ: 990 });
    assert.equal(sample.htd.rpm, 100);
    assert.equal(sample.htd.torque, 5);
    assert.equal(sample.tong.torque, 990);
    assert.equal(readAnalyticsValues(sample).rpm, 100);
    assert.equal(readAnalyticsValues(sample).torque, null);
    assert.equal(readAnalyticsValues(sample).tongTorque, null);
});
test('Null and invalid readings stay unavailable, not zero', () => {
    for (const value of [null, undefined, '', true, NaN, Infinity, 'invalid']) assert.equal(numeric(value), null);
    const values = readAnalyticsValues(adaptTelemetry({ ROP: null, BH: null }));
    for (const key of ['rop','rpm','blockPosition','spm','tankVolume','flowIn','spp']) assert.equal(values[key], null, key);
    assert.equal(formatReading(null), '--');
});
test('True measured zero stays zero including direct totals', () => {
    const values = readAnalyticsValues(adaptTelemetry({ ROP: 0, BH: 0, STP_PRS: 0, FLOW_IN: 0, TOT_SPM: 0, PUMP1: 3, PUMP2: 4 }));
    for (const key of ['rop','blockPosition','spm','spp','flowIn']) assert.equal(values[key], 0, key);
    assert.equal(formatReading(0), '0.0');
});
test('Totals require all inputs and tank membership is not guessed', () => {
    assert.equal(readAnalyticsValues(adaptTelemetry({ PUMP1: 12 })).spm, null);
    assert.equal(readAnalyticsValues(adaptTelemetry({ PUMP1: 12, PUMP2: 8 })).spm, 20);
    assert.equal(readAnalyticsValues(adaptTelemetry({ TANK_1: 1, TANK_2: 2, TANK_3: 3, TRIP_TNK: 4 })).tankVolume, null);
    assert.equal(readAnalyticsValues(adaptTelemetry({ TOTAL_VOL: 6 })).tankVolume, 6);
});
test('Per-tag stale value stays unavailable while another tag is fresh', () => {
    const now = Date.parse('2026-09-12T10:00:00Z');
    const sample = { WOB: 10, RPM: 0, _quality: {
        WOB: { quality: 'LIVE', timestamp: '2026-09-12T09:59:00Z' },
        RPM: { quality: 'LIVE', timestamp: '2026-09-12T10:00:00Z' },
    }};
    const result = availableTelemetry(sample, now);
    assert.equal(result.WOB, null);
    assert.equal(result._quality.WOB.quality, 'STALE');
    assert.equal(result.RPM, 0);
});
test('Constant readings recover freshness; offline preserves no artificial zeros', () => {
    const now = Date.now();
    const source = { WOB: 10, _quality: { WOB: { quality: 'LIVE', timestamp: new Date(now).toISOString() } } };
    assert.equal(availableTelemetry(source, now).WOB, 10);
    assert.equal(availableTelemetry({ ...source, _stale: true }, now).WOB, null);
    assert.equal(availableTelemetry(source, now + 1000).WOB, 10);
});
test('Ten-minute outage is a visible null gap, never idle/productive/NPT', () => {
    const rows = [{ timestamp: 1000000, rop: 20, operationMode: 1 }, { timestamp: 1600000, rop: 21, operationMode: 1 }];
    const plotted = withHistoryGaps(rows);
    assert.equal(plotted.length, 3);
    assert.equal(plotted[1].rop, null);
    assert.equal(plotted[1]._gap, true);
    const entries = trendActivityEntries(rows);
    assert.equal(entries[0].code, 'UNKNOWN');
    assert.equal(entries[0].durationSec, 600);
    assert.equal(summarizeTrend(rows).productiveSec, null);
});
test('Valid aggregate sampling does not create false outage markers', () => {
    assert.equal(withHistoryGaps([{ timestamp: 1000000 }, { timestamp: 1030000, _interval_ms: 30000 }]).length, 2);
});
test('Only activity codes confirmed by the rig are named; others are not guessed or rounded', () => {
    assert.deepEqual([0, 1, 2].map(code => activityState(code).code), ['TRIP_IN', 'DRILLING', 'TRIP_OUT']);
    for (const value of [3, 7, 0.5, 1.4, -1, null, 'x']) assert.equal(activityState(value).code, 'UNKNOWN', String(value));
});
test('Counters: reset-aware increments, zero, and missing sample invalidation', () => {
    assert.equal(resetAwareDelta([100,110,3,8]), 18);
    assert.equal(resetAwareDelta([0,0]), 0);
    assert.equal(resetAwareDelta([100,null,110]), null);
    assert.equal(resetAwareDelta([100]), null);
});

test('a missing sample is missing, never a measured zero', () => {
    for (const absent of [null, undefined, '', false]) assert.equal(numeric(absent), null);
    assert.equal(numeric(0), 0);
    assert.equal(numeric('0'), 0);
});
