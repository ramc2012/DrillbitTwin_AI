import { describe, expect, test } from 'vitest';
import { nearest, penLines, type Sample } from '../src/pages/edr/strokes';

const pen = { channelId: 'WOB', min: 0, max: 100 };
const area = { mode: 'time' as const, from: 0, to: 100000, left: 0, width: 100, height: 100, gapMs: 10000 };
const at = (timestamp: number, WOB: unknown): Sample => ({ timestamp, depth: null, values: { WOB } });
const xs = (line: number[]) => line.filter((_, i) => i % 2 === 0);

describe('EDR strokes', () => {
    test('a missing value and a long pause end the line; zero is a value', () => {
        expect(penLines([at(0, 0), at(5000, 10), at(10000, null), at(15000, 20), at(40000, 30)], pen, area)).toEqual([[0, 0, 10, 5], [20, 15], [30, 40]]);
        expect(penLines([at(0, 'n/a'), at(1, undefined), at(2, NaN)], pen, area)).toEqual([]);
    });
    test('values beyond the scale stay at its edge', () => {
        expect(penLines([at(0, -5), at(5000, 500)], pen, area)).toEqual([[0, 0, 100, 5]]);
    });
    test('every peak survives when many samples share a pixel row', () => {
        const samples = Array.from({ length: 100001 }, (_, t) => at(t, t === 50123 ? 99 : t === 50140 ? 1 : 50));
        const lines = penLines(samples, pen, area);
        expect(lines).toHaveLength(1);
        expect(lines[0].length).toBeLessThan(1700);
        const line = xs(lines[0]);
        expect(line.indexOf(99)).toBeGreaterThan(0);
        expect(line.indexOf(1)).toBe(line.indexOf(99) + 1);       // and in the order they were measured
    });
    test('depth mode does not cut the line at a pause in time', () => {
        const rows: Sample[] = [{ timestamp: 0, depth: 10, values: { WOB: 1 } }, { timestamp: 9e6, depth: 20, values: { WOB: 2 } }];
        expect(penLines(rows, pen, { ...area, mode: 'depth', from: 0, to: 100 })).toEqual([[1, 10, 2, 20]]);
    });
    test('the nearest sample', () => {
        const rows = [at(0, 1), at(10, 2), at(20, 3)];
        expect([-5, 4, 6, 15, 99].map(t => nearest(rows, 'time', t)?.values?.WOB)).toEqual([1, 1, 2, 2, 3]);
        expect(nearest([], 'time', 5)).toBeNull();
    });
});
