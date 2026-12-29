import test from 'node:test';
import assert from 'node:assert/strict';
import { fmt } from '../src/components/Analytics/rig/format.js';

test('a value that rounds to zero is shown without a minus sign', () => {
    assert.equal(fmt(-0.001, 2), '0.00');
    assert.equal(fmt(-0, 1), '0.0');
    assert.equal(fmt(0, 0), '0');
});

test('real negative values and missing values are unchanged', () => {
    assert.equal(fmt(-0.01, 2), '-0.01');
    assert.equal(fmt(-1234.5, 1), (-1234.5).toLocaleString(undefined, { minimumFractionDigits: 1 }));
    assert.equal(fmt(null), '--');
    assert.equal(fmt(NaN), '--');
});
