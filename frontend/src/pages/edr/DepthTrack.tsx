import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Typography } from '@mui/material';
import { Gauge } from 'lucide-react';
import { BIT_DEPTH_METRIC, HOLE_DEPTH_METRIC, channelLabel, channelPrecision, channelUnit, fmtValue } from './channels';

// ---------------------------------------------------------------------------
// Depth track — the leftmost EDR column.
//
// Reuses the EXACT same row metrics as a pen strip (header height, chart band,
// fixed bottom-block height) so it is header-aligned and baseline-aligned with
// every other strip. The chart band hosts the shared depth/time axis: the same
// horizontal gridlines the strips draw (same hTickCount formula keyed off the
// measured chart height) plus tick labels sitting ON those gridlines, so a
// viewer reads the index across all strips on the same rows. A thin hole-depth
// trace is drawn in depth mode where the bin data supports it. The fixed bottom
// block holds the live HOLE DEPTH + BIT DEPTH readouts on the shared baseline.
//
// Drag-to-scroll on the chart band mirrors the old standalone axis behaviour.
// ---------------------------------------------------------------------------
function DepthAxisChart({
    indexMode,
    indexDomain,
    axisTicks,
    samples,
    maxDepth,
    gridColor,
    subText,
    accent,
    onPointerDown,
    onPointerMove,
    onPointerUp
}: { indexMode?: any; indexDomain?: any; axisTicks?: any; samples?: any; maxDepth?: any; gridColor?: any; subText?: any; accent?: any; onPointerDown?: (...args: any[]) => void; onPointerMove?: (...args: any[]) => void; onPointerUp?: (...args: any[]) => void }) {
    const ref = useRef(null);
    const [size, setSize] = useState({ w: 60, h: 260 });

    useEffect(() => {
        const el = ref.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(entries => {
            const cr = entries[0]?.contentRect;
            if (cr) setSize({ w: Math.max(20, cr.width), h: Math.max(40, cr.height) });
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    const { w, h } = size;

    // SAME horizontal gridline math as StripChart so labels land on the exact
    // rows the strips draw their gridlines.
    const hTickCount = Math.max(2, Math.min(8, Math.round(h / 48)));
    const hLines = Array.from({ length: hTickCount + 1 }, (_, i) => (i / hTickCount));

    // Thin hole-depth trace (depth mode only — the index IS depth, so the trace
    // is a monotonic diagonal that visually ties depth to the gridlines).
    const [d0, d1] = indexDomain;
    const span = d1 - d0 || 1;
    const depthTracePath = useMemo(() => {
        if (indexMode !== 'depth' || !samples.length) return '';
        // In depth mode the y-position already encodes depth; draw a guide line
        // from the top of the visible window down to the current max depth so the
        // operator sees how much of the window holds real (drilled) hole.
        const yMax = Math.max(0, Math.min(1, (maxDepth - d0) / span)) * h;
        if (yMax <= 0) return '';
        const x = w * 0.5;
        return `M${x.toFixed(1)},0L${x.toFixed(1)},${yMax.toFixed(1)}`;
    }, [indexMode, samples.length, maxDepth, d0, span, h, w]);

    return (
        <Box
            ref={ref}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerUp}
            sx={{ position: 'relative', width: '100%', height: '100%', cursor: 'ns-resize', userSelect: 'none', touchAction: 'none' }}
        >
            <svg width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ display: 'block' }}>
                {/* SAME horizontal gridlines as the strips */}
                {hLines.map((f, i) => (
                    <line key={`h${i}`} x1={0} x2={w} y1={f * h} y2={f * h} stroke={gridColor} strokeWidth={0.5} />
                ))}
                {/* thin hole-depth guide trace (depth mode) */}
                {depthTracePath && (
                    <path
                        d={depthTracePath}
                        fill="none"
                        stroke="#22d3ee"
                        strokeWidth={2}
                        strokeLinecap="round"
                        opacity={0.85}
                        vectorEffect="non-scaling-stroke"
                    />
                )}
            </svg>
            {/* axis unit caption */}
            <Typography sx={{ position: 'absolute', top: 4, left: 0, right: 0, textAlign: 'center', fontSize: '0.6rem', fontWeight: 800, color: subText, textTransform: 'uppercase', pointerEvents: 'none' }}>
                {indexMode === 'depth' ? 'm' : 'time'}
            </Typography>
            {/* tick labels pinned to the gridline fractions (axisTicks share the same domain) */}
            {axisTicks.map((t, i) => {
                const rawY = t.frac * h;
                const safeTop = indexMode === 'time' ? 24 : 14;
                const y = Math.max(safeTop, Math.min(h - 10, rawY));
                return (
                    <Box key={i} sx={{ position: 'absolute', left: 0, right: 0, top: `${y}px`, transform: 'translateY(-50%)', px: 0.25, pointerEvents: 'none' }}>
                        <Typography sx={{ fontSize: '0.62rem', color: subText, textAlign: 'center', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', lineHeight: 1 }}>
                            {t.label}
                        </Typography>
                    </Box>
                );
            })}
        </Box>
    );
}

export function DepthTrack({
    indexMode,
    indexDomain,
    axisTicks,
    samples,
    maxDepth,
    holeDepthVal,
    bitDepthVal,
    headerH,
    bottomH,
    chartBg,
    panelBg,
    border,
    gridColor,
    text,
    subText,
    accent,
    onPointerDown,
    onPointerMove,
    onPointerUp
}: { indexMode?: any; indexDomain?: any; axisTicks?: any; samples?: any; maxDepth?: any; holeDepthVal?: any; bitDepthVal?: any; headerH?: any; bottomH?: any; chartBg?: any; panelBg?: any; border?: any; gridColor?: any; text?: any; subText?: any; accent?: any; onPointerDown?: (...args: any[]) => void; onPointerMove?: (...args: any[]) => void; onPointerUp?: (...args: any[]) => void }) {
    // HOLE / BIT depth as the bottom block, on the SAME baseline + height as the
    // strips' StripVariables block. We mirror StripVariables' geometry (fixed
    // BOTTOM_H, mt: 0.5) exactly rather than hardcoding divergent values.
    const rows = [
        { id: HOLE_DEPTH_METRIC, value: holeDepthVal, color: '#22d3ee' },
        { id: BIT_DEPTH_METRIC, value: bitDepthVal, color: '#fbbf24' }
    ];
    return (
        <Box sx={{ flex: '0 0 198px', minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            {/* header — same height/style as a strip header, titled DEPTH */}
            <Box sx={{ height: headerH, display: 'flex', alignItems: 'center', gap: 0.5, mb: '4px' }}>
                <Gauge size={14} color={subText} style={{ flex: '0 0 auto' }} />
                <Typography sx={{ flex: 1, minWidth: 0, color: text, fontSize: '0.74rem', fontWeight: 900, textTransform: 'uppercase', letterSpacing: 0.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    Depth
                </Typography>
            </Box>
            {/* chart band — same chartTop..chartBottom band as the strips; hosts the depth axis */}
            <Box sx={{ flex: '1 1 auto', minHeight: 0, bgcolor: chartBg, border: `1px solid ${border}`, borderRadius: 1, overflow: 'hidden' }}>
                <DepthAxisChart
                    indexMode={indexMode}
                    indexDomain={indexDomain}
                    axisTicks={axisTicks}
                    samples={samples}
                    maxDepth={maxDepth}
                    gridColor={gridColor}
                    subText={subText}
                    accent={accent}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                />
            </Box>
            {/* fixed-height bottom block — mirrors StripVariables geometry for an exact baseline match */}
            <Box
                sx={{
                    flex: `0 0 ${bottomH}px`,
                    height: bottomH,
                    mt: 0.5,
                    bgcolor: panelBg,
                    border: `1px solid ${border}`,
                    borderRadius: 1,
                    px: 0.75,
                    py: 0.5,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-evenly',
                    overflow: 'hidden'
                }}
            >
                {rows.map((r) => {
                    const unit = channelUnit(r.id);
                    return (
                        <Box key={r.id} sx={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.05 }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
                                <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: r.color, flex: '0 0 auto' }} />
                                <Typography sx={{ color: subText, fontSize: '0.6rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {channelLabel(r.id)}
                                </Typography>
                            </Box>
                            <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.4, pl: 1.4 }}>
                                <Typography sx={{ color: text, fontSize: '1.35rem', fontWeight: 900, lineHeight: 1.05, fontVariantNumeric: 'tabular-nums' }}>
                                    {fmtValue(r.value, channelPrecision(r.id))}
                                </Typography>
                                <Typography sx={{ color: subText, fontSize: '0.66rem', fontWeight: 700 }}>{unit}</Typography>
                            </Box>
                        </Box>
                    );
                })}
            </Box>
        </Box>
    );
}
