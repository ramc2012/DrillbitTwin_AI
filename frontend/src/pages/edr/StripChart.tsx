import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Typography } from '@mui/material';
import { TELEMETRY_STALE_MS, channelLabel, channelPrecision, channelUnit, fmtScale, fmtValue } from './channels';
import { nearest, penLines } from './strokes';

// ---------------------------------------------------------------------------
// Strip chart: the pens on a canvas, the cursor line and its values above it
// ---------------------------------------------------------------------------
export function StripChart({
    strip,
    samples,
    indexMode,
    indexDomain,
    accentColor,
    gridColor,
    axisTextColor,
    surface,
    border,
    subText,
    textColor,
    cursorFrac,
    onCursorMove,
    onCursorLeave,
    fallbackTooltipValues,
    includeCursorDate = false
}: { strip?: any; samples?: any; indexMode?: any; indexDomain?: any; accentColor?: any; gridColor?: any; axisTextColor?: any; surface?: any; border?: any; subText?: any; textColor?: any; cursorFrac?: any; onCursorMove?: (...args: any[]) => void; onCursorLeave?: (...args: any[]) => void; fallbackTooltipValues?: any; includeCursorDate?: boolean }) {
    const ref = useRef(null);
    const [size, setSize] = useState({ w: 240, h: 260 });
    useEffect(() => {
        const el = ref.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(entries => {
            const cr = entries[0]?.contentRect;
            if (cr) setSize({ w: Math.max(40, cr.width), h: Math.max(40, cr.height) });
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const enabledPens = useMemo(() => strip.pens.filter(p => p.enabled), [strip.pens]);
    const canvas = useRef<HTMLCanvasElement>(null);
    const { w, h } = size;
    const padX = 6;
    const innerW = Math.max(1, w - padX * 2);

    // Horizontal gridlines map to the shared index domain.
    const [d0, d1] = indexDomain;
    const span = d1 - d0 || 1;
    // Long history requests are intentionally down-sampled by the backend (3 s up to 15 min, 10 s up to 1 h,
    // 30 s up to 6 h, 2 min up to 24 h). The break threshold must stay above that spacing for every window:
    // span / 288 gave 25 s for 2H while its samples are 30 s apart, so every point was cut off and nothing drew.
    // span / 120 keeps at least 1.5x the spacing in every window; longer outages still show as gaps.
    const telemetryGapMs = indexMode === 'time'
        ? Math.max(TELEMETRY_STALE_MS, Math.min(5 * 60 * 1000, span / 120))
        : TELEMETRY_STALE_MS;
    const hTickCount = Math.max(2, Math.min(8, Math.round(h / 48)));

    useEffect(() => {
        const el = canvas.current, ctx = el?.getContext('2d');
        if (!el || !ctx) return;
        const dpr = window.devicePixelRatio || 1;
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        for (let i = 0; i <= hTickCount; i += 1) { ctx.moveTo(0, i / hTickCount * h); ctx.lineTo(w, i / hTickCount * h); }
        for (const f of [0.25, 0.5, 0.75]) { ctx.moveTo(padX + f * innerW, 0); ctx.lineTo(padX + f * innerW, h); }
        ctx.stroke();
        ctx.lineWidth = 1.6;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        for (const pen of enabledPens) {
            ctx.strokeStyle = pen.color;
            ctx.beginPath();
            for (const line of penLines(samples, pen, { mode: indexMode, from: d0, to: d1, left: padX, width: innerW, height: h, gapMs: telemetryGapMs })) {
                ctx.moveTo(line[0], line[1]);
                if (line.length === 2) ctx.lineTo(line[0], line[1]);      // a single sample shows as a dot
                for (let i = 2; i < line.length; i += 2) ctx.lineTo(line[i], line[i + 1]);
            }
            ctx.stroke();
        }
    }, [samples, enabledPens, indexMode, d0, d1, w, h, innerW, telemetryGapMs, gridColor, hTickCount]);

    // --- Hover crosshair / tooltip plumbing ---
    // Pointer Y -> fraction of height, scheduled on rAF so mousemove can't thrash.
    const handleMove = (e) => {
        const el = ref.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (!rect.height) return;
        const frac = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        onCursorMove?.(frac);
    };
    const handleLeave = () => {
        onCursorLeave?.();
    };

    // Index value under the cursor (timestamp in time mode, depth in depth mode).
    const cursorIndex = cursorFrac == null ? null : d0 + cursorFrac * span;

    const nearestSample = useMemo(() => (cursorIndex == null ? null : nearest(samples, indexMode, cursorIndex)), [cursorIndex, samples, indexMode]);
    const tooltipSample = useMemo(() => {
        if (nearestSample) return nearestSample;
        if (cursorIndex == null || !fallbackTooltipValues) return null;
        return {
            timestamp: indexMode === 'time' ? cursorIndex : null,
            depth: indexMode === 'depth' ? cursorIndex : null,
            values: fallbackTooltipValues
        };
    }, [cursorIndex, fallbackTooltipValues, indexMode, nearestSample]);

    const fmtIndex = (v) => {
        if (indexMode === 'depth') return `${fmtScale(v)} m`;
        const d = new Date(v);
        if (includeCursorDate) {
            return d.toLocaleString([], {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false
            });
        }
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    };

    // Tooltip box geometry — clamp inside the strip and flip side near edges.
    const showCursorOverlay = cursorFrac != null;
    const showTooltip = showCursorOverlay && tooltipSample != null && enabledPens.length > 0;
    const tooltipNearBottom = (cursorFrac ?? 0) > 0.72;
    const tooltipNearTop = (cursorFrac ?? 0) < 0.14;
    const tipRows = showTooltip
        ? enabledPens.map(pen => ({
            color: pen.color,
            name: channelLabel(pen.channelId),
            unit: channelUnit(pen.channelId),
            value: fmtValue(tooltipSample?.values?.[pen.channelId], channelPrecision(pen.channelId))
        }))
        : [];

    return (
        <Box
            ref={ref}
            onPointerMove={handleMove}
            onPointerLeave={handleLeave}
            sx={{ position: 'relative', width: '100%', height: '100%' }}
        >
            <canvas ref={canvas} style={{ display: 'block', width: '100%', height: '100%' }} role="img" aria-label={`${strip.title}: ${enabledPens.map(p => channelLabel(p.channelId)).join(', ') || 'no pens'}`} />
            {/* thin horizontal line at the hovered time or depth, shared by all strips */}
            {showCursorOverlay && <Box sx={{ position: 'absolute', left: 0, right: 0, top: `${cursorFrac * 100}%`, borderTop: `1px solid ${accentColor}`, opacity: 0.85, pointerEvents: 'none' }} />}
            {/* hover tooltip — index value + per-pen color/name/value at nearest sample */}
            {showTooltip && (
                <Box
                    sx={{
                        position: 'absolute',
                        left: cursorFrac > 0.5 ? 4 : 'auto',
                        right: cursorFrac > 0.5 ? 'auto' : 4,
                        // place near the cursor but keep the box on-screen vertically
                        top: `${Math.max(3, Math.min(97, cursorFrac * 100))}%`,
                        transform: tooltipNearBottom
                            ? 'translateY(calc(-100% - 6px))'
                            : (tooltipNearTop ? 'translateY(6px)' : 'translateY(-50%)'),
                        zIndex: 5,
                        pointerEvents: 'none',
                        bgcolor: surface,
                        border: `1px solid ${border}`,
                        borderRadius: 1,
                        boxShadow: 3,
                        px: 0.85,
                        py: 0.6,
                        maxWidth: '92%',
                        minWidth: 0
                    }}
                >
                    <Typography sx={{ color: subText, fontSize: '0.6rem', fontWeight: 800, letterSpacing: 0.3, mb: 0.35, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {fmtIndex(cursorIndex)}
                    </Typography>
                    {tipRows.map((r, i) => (
                        <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, lineHeight: 1.25 }}>
                            <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: r.color, flex: '0 0 auto' }} />
                            <Typography component="span" sx={{ color: textColor, fontSize: '0.62rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 110 }}>
                                {r.name}
                            </Typography>
                            <Typography component="span" sx={{ color: r.color, fontSize: '0.66rem', fontWeight: 900, ml: 'auto', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                                {r.value}{r.unit ? <Box component="span" sx={{ color: subText, fontSize: '0.85em', fontWeight: 700, ml: 0.25 }}>{r.unit}</Box> : null}
                            </Typography>
                        </Box>
                    ))}
                </Box>
            )}
            {enabledPens.length === 0 && (
                <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
                    <Typography sx={{ color: axisTextColor, fontSize: '0.7rem', opacity: 0.6 }}>No pens</Typography>
                </Box>
            )}
        </Box>
    );
}
