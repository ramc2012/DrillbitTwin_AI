import React from 'react';
import { expect, test } from 'vitest';
import { render, screen } from '@testing-library/react';
import { columns, decimals } from '../src/components/TimeChart';
import StackedTrends from '../src/components/StackedTrends';

test('missing readings are gaps, zero is drawn, and samples out of order are left out', () => {
    expect(columns([{ t: 1, a: 0 }, { t: 2, a: null }, { t: 3 }, { t: 2, a: 9 }, { t: 4, a: '5' }, { t: 5, a: 7 }], 't', ['a'])).toEqual([[1, 2, 3, 4, 5], [0, null, null, null, 7]]);
});
test('a channel without data says so instead of drawing a line', () => {
    const rows = [{ timestamp: 1000, spm: 60 }, { timestamp: 2000, spm: 0 }];
    render(<StackedTrends rows={rows} start={0} stop={3000} syncId="x" channels={[{ key: 'spm', label: 'Pump speed', unit: 'spm' }, { key: 'spp', label: 'Pressure', unit: 'psi' }]} />);
    expect(screen.getByRole('img', { name: 'Pump speed over time' })).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'Pressure over time' })).toBeNull();
    expect(screen.getByText('not recorded in this period')).toBeTruthy();
    expect(screen.getByText(/latest/).textContent).toBe('latest 0 spm · low 0 · high 60');
});
test('axis labels get the decimals they need', () => {
    expect([1000, 1, 0.5, 0.2, 0.05, 0.001].map(decimals)).toEqual([0, 0, 1, 1, 2, 3]);
});
