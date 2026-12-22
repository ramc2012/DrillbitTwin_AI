import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

// what a browser has and jsdom does not
const kept = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: unknown) => { kept.set(k, String(v)); }, removeItem: (k: string) => { kept.delete(k); }, clear: () => kept.clear() });
class Observer { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
vi.stubGlobal('ResizeObserver', Observer);
vi.stubGlobal('IntersectionObserver', Observer);
vi.stubGlobal('WebSocket', class { static OPEN = 1; readyState = 0; close() {} send() {} addEventListener() {} removeEventListener() {} });
vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} rect() {} arc() {} });
window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof window.matchMedia;
HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({ canvas: this, measureText: () => ({ width: 10 }) } as Record<string | symbol, unknown>, { get: (o, k) => (k in o ? o[k] : () => undefined), set: (o, k, v) => { o[k] = v; return true; } });
} as unknown as typeof HTMLCanvasElement.prototype.getContext;

Element.prototype.scrollIntoView = () => undefined;

beforeEach(() => localStorage.clear());
afterEach(cleanup);
