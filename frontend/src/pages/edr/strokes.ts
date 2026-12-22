export interface Pen { channelId: string; min: number; max: number }
export interface Sample { timestamp: number; depth: number | null; values: Record<string, unknown> | null }
export interface Area { mode: 'time' | 'depth'; from: number; to: number; left: number; width: number; height: number; gapMs: number }

/**
 * The lines of one pen, as [x, y, x, y, …] in pixels. A line ends at a missing value and at a gap in time, so nothing is drawn
 * where nothing was measured. A pixel row that holds many samples keeps its first, lowest, highest and last: every peak stays.
 */
export function penLines(samples: Sample[], pen: Pen, area: Area): number[][] {
    const range = pen.max - pen.min || 1, span = area.to - area.from || 1;
    const lines: number[][] = [];
    let line: number[] | null = null, before = NaN;
    let row = NaN, first = 0, low = 0, high = 0, last = 0, lowFirst = true;
    const flush = () => {
        if (!line || Number.isNaN(row)) return;
        const xs = [first, ...(lowFirst ? [low, high] : [high, low]), last].filter((x, i, all) => i === 0 || x !== all[i - 1]);
        for (const x of xs) line.push(x, row);
        row = NaN;
    };
    const end = () => { flush(); if (line?.length) lines.push(line); line = null; };
    for (const s of samples) {
        const at = area.mode === 'depth' ? s.depth : s.timestamp;
        const v = s.values?.[pen.channelId];
        if (at == null || !Number.isFinite(at) || typeof v !== 'number' || !Number.isFinite(v) || s.values?._stale === true) { end(); before = NaN; continue; }
        if (area.mode === 'time' && s.timestamp - before > area.gapMs) end();
        const x = area.left + (Math.max(pen.min, Math.min(pen.max, v)) - pen.min) / range * area.width;
        const y = Math.round((at - area.from) / span * area.height * 2) / 2;
        line ||= [];
        if (y !== row) { flush(); row = y; first = low = high = x; lowFirst = true; }
        if (x < low) { low = x; lowFirst = false; }
        if (x > high) { high = x; lowFirst = true; }
        last = x;
        before = s.timestamp;
    }
    end();
    return lines;
}

/** The sample whose time or depth is closest; the samples are in order. */
export function nearest(samples: Sample[], mode: Area['mode'], at: number): Sample | null {
    const key = (s: Sample) => (mode === 'depth' ? s.depth ?? NaN : s.timestamp);
    let a = 0, b = samples.length - 1;
    if (b < 0) return null;
    while (a < b) { const m = (a + b) >> 1; if (key(samples[m]) < at) a = m + 1; else b = m; }
    return a > 0 && at - key(samples[a - 1]) <= key(samples[a]) - at ? samples[a - 1] : samples[a];
}
