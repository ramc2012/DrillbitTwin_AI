import React from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import App from '../src/App';
import api from '../src/api';

// Every page of the app, with a rig that answers nothing: no page may fall over, and none may show a number nobody measured.
const routes = [...readFileSync('src/App.tsx', 'utf8').matchAll(/<Route path="(\/[^"*]*)"/g)].map(m => m[1])
    .flatMap(p => p.includes(':kind') ? ['fishing', 'skid', 'casing'].map(k => p.replace(':kind', k)) : [p.replace('/:uid?', '').replace(/:\w+/, '1')])
    .filter(p => !['/login', '/operator-autologin'].includes(p));

for (const [answer, reply] of Object.entries({
    'no answer': () => Promise.reject(Object.assign(new Error('Network Error'), { config: {} })),
    'empty lists': () => Promise.resolve({ data: [], status: 200, statusText: 'OK', headers: {}, config: {} }),
})) describe(answer, () => {
    const problems: string[] = [];
    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        localStorage.setItem('token', 'x');
        localStorage.setItem('user_role', 'admin');
        api.defaults.adapter = reply as never;
        vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
        problems.length = 0;
        vi.spyOn(console, 'error').mockImplementation((...a) => { if (/render error|error occurred in/.test(String(a[0]))) problems.push(a.map(String).join(' ').slice(0, 300)); });
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
    test.each(routes)('%s', async (route) => {
        window.history.replaceState(null, '', route);
        const { container } = render(<App />);
        for (let i = 0; i < 8; i += 1) await act(() => vi.advanceTimersByTimeAsync(1000));
        await vi.waitFor(() => expect(container.textContent).not.toMatch(/^\s*Loading\s*$/), { timeout: 15000 });
        await act(() => vi.advanceTimersByTimeAsync(3000));
        expect(problems).toEqual([]);
        expect(container.textContent).not.toMatch(/NaN|undefined|\[object Object\]|Infinity/);
        expect(container.textContent?.length).toBeGreaterThan(20);
    }, 30000);
});
