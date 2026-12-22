import React, { useEffect, useRef, useState } from 'react';
import { GENERATORS, fmtKw } from './powerPlant';
import { blockY, bitPlacement, bitTopY, pumpStrokeSeconds, rotationCycleSeconds, tankLevel, fmt } from './drillingOverviewModel';

// Drilling Overview scene: the approved reference artwork is the static equipment background (left rig column and the
// centre equipment area, 1120 x 864, bundled locally). Everything that carries information is a separate live layer on
// top: readings, states, the travelling block + top drive (cut out, moves with HEIGHT), drill lines and pipe, bit,
// flow, pump and rotation indicators. All sample numbers / sample labels of the artwork are covered.
// Schematic only - not to scale, not a certified piping drawing.

const BASE = (import.meta.env?.BASE_URL || '/') + 'static/dov5/';
// Pictures are fetched and decoded as soon as this page's code is loaded (the app pre-loads it in the background after
// start-up), and kept in memory, so the rig and equipment appear instantly when the page is opened.
const PRELOADED = typeof Image === 'undefined' ? [] : ['scene_bg.webp', 'block_sprite.png', 'bit_sprite.png'].map((f) => {
    const img = new Image(); img.decoding = 'async'; img.src = BASE + f;
    if (img.decode) img.decode().catch(() => { /* shown when it arrives */ });
    return img;
});
export const drillingOverviewPicturesReady = () => PRELOADED.every((img) => img.complete);
const W = 1120, H = 864;
const BOX = { fill: '#0d2230', stroke: '#3e5463' };
const NAVY = { fill: '#0e1c36', stroke: '#6f86c6' };
const AMBER = '#f5b324', LAV = '#c084fc', TEXT = '#e8edf2';
// travelling block: original artwork position = sprite at y 154. Travel range on the drawing (top of sprite).
const SPRITE = { x: 226, y: 154, w: 76, h: 196 };
const Y_TOP = 66, Y_BOT = 252;          // sprite top at the crown limit / at 0 m
const FLOOR = 452;

/** Moves a number toward its target linearly (no overshoot), stops at the target, waits while the tab is hidden. */
function useGlide(target, ms = 900) {
    const [v, setV] = useState(target);
    const cur = useRef(target);
    useEffect(() => {
        if (target == null) return undefined;
        const from = cur.current ?? target; const t0 = performance.now(); let raf = 0;
        const step = (now) => {
            if (document.hidden) { raf = requestAnimationFrame(step); return; }
            const k = Math.min(1, (now - t0) / ms);
            cur.current = from + (target - from) * k; setV(cur.current);
            if (k < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        return () => cancelAnimationFrame(raf);
    }, [target, ms]);
    return target == null ? null : v;
}

const val = (s, dp) => (s?.v == null ? (s?.text || '—') : fmt(s.v, dp ?? s.dp ?? 1));

function Reading({ x, y, w, h, label, s, color = TEXT, style = BOX, labelSize = 16, valueSize = 26, dp, note }: { x?: any; y?: any; w?: any; h?: any; label?: any; s?: any; color?: any; style?: any; labelSize?: number; valueSize?: number; dp?: any; note?: any }) {
    const v = val(s, dp);
    return <g className="dov-read">
        <rect x={x} y={y} width={w} height={h} rx="8" fill={style.fill} stroke={style.stroke} strokeWidth="1.6" />
        <text x={x + w / 2} y={y + labelSize + 4} textAnchor="middle" className="dov-lbl" style={{ fontSize: labelSize }}>{label}</text>
        <text x={x + w / 2} y={y + h - 9} textAnchor="middle" className="dov-val" style={{ fill: color, fontSize: valueSize }}>{v}
            {v !== '—' && s.unit ? <tspan className="dov-unit" style={{ fill: color }} dx="4">{s.unit}</tspan> : null}</text>
        <title>{`${label}: ${v === '—' ? (s?.note || 'no live value') : `${v} ${s.unit || ''}`}${note ? ` - ${note}` : ''}`}</title>
    </g>;
}

/** Two readings in one panel (label above, value right-aligned), e.g. Hook Load + WOB, Rotary RPM + Torque. */
function PairPanel({ y, h, rows, valueSize = 28, labelSize = 16 }: { y?: any; h?: any; rows?: any; valueSize?: number; labelSize?: number }) {
    const half = h / 2;
    const row = (ry: number, [label, r, color, dp]: any[]) => {
        const v = val(r, dp);
        return <g key={label}>
            <text x="20" y={ry + labelSize + 8} className="dov-lbl" style={{ fontSize: labelSize }}>{label}</text>
            <text x="168" y={ry + half - 10} textAnchor="end" className="dov-val" style={{ fill: r?.text && r.v == null ? '#94a3b8' : color, fontSize: r?.text && r.v == null ? Math.min(valueSize, 24) : valueSize }}>{v}
                {v !== '—' && r.v != null && r.unit ? <tspan className="dov-unit" style={{ fill: color }} dx="4">{r.unit}</tspan> : null}</text>
            <title>{`${label}: ${r?.v == null ? (r?.note || 'no live value') : `${v} ${r.unit || ''}`}`}</title>
        </g>;
    };
    return <g className="dov-read">
        <rect x="8" y={y} width="168" height={h} rx="8" fill={BOX.fill} stroke={BOX.stroke} strokeWidth="1.6" />
        {row(y, rows[0])}
        <line x1="20" y1={y + half} x2="166" y2={y + half} stroke="#2f4656" strokeWidth="1.2" />
        {row(y + half, rows[1])}
    </g>;
}

/** Gas detector readout: name, live reading, unit; border/fill by alarm state. No reading -> "—" (never 0). */
function GasDisplay({ cx, cy, label, g, unit }: { cx?: any; cy?: any; label?: any; g?: any; unit?: any }) {
    const hh = g.state === 'HH', hi = g.state === 'H';
    const w = 74, h = 50, x = cx - w / 2, y = cy - h / 2;
    const fill = hh ? '#7f1d1d' : hi ? '#713f12' : '#0b161d';
    const edge = hh ? '#f87171' : hi ? '#fbbf24' : g.v == null ? '#3b4b59' : '#3d6b5a';
    return <g className="dov-gas">
        <rect x={x} y={y} width={w} height={h} rx="7" fill={fill} stroke={edge} strokeWidth="1.8" />
        <text x={cx} y={y + 18} textAnchor="middle" className="dov-gas-l">{label}</text>
        <text x={cx} y={y + 41} textAnchor="middle" className="dov-gas-v">{g.v == null ? '—' : fmt(g.v, unit === 'ppm' ? 0 : 1)}{g.v != null && <tspan dx="3" className="dov-gas-u">{unit}</tspan>}</text>
        {(hh || hi) && <text x={cx} y={y - 6} textAnchor="middle" className="dov-alarm">{g.label}</text>}
        <title>{`${label}: ${g.v == null ? 'no live reading (not zero)' : `${fmt(g.v, unit === 'ppm' ? 0 : 1)} ${unit} - ${g.label}`}. ${g.note || ''}`}</title>
    </g>;
}

const RAM_FILL = { OPEN: '#14532d', CLOSED: '#7c2d12', CONFLICT: '#7f1d1d', 'IN TRANSITION': '#713f12' };
function RamPlate({ y, r }: { y?: any; r?: any }) {
    return <g><rect x="221" y={y} width="86" height="38" rx="6" fill={RAM_FILL[r.state] || '#050f1a'} stroke="#43566a" strokeWidth="1.4" />
        <text x="264" y={y + 16} textAnchor="middle" className="dov-ram">{r.name}</text>
        <text x="264" y={y + 33} textAnchor="middle" className="dov-ramst">{r.state}</text><title>{r.note}</title></g>;
}

function TankWindow({ x, y, w, h, name, vol, cap, sub, demo, onEdit }: { x?: any; y?: any; w?: any; h?: any; name?: any; vol?: any; cap?: any; sub?: any; demo?: any; onEdit?: (...args: any[]) => void }) {
    // Level = live volume / capacity entered in "Tank capacity" (no capacity -> no level drawn, "—").
    const known = vol.v != null;
    const lv = known ? tankLevel(vol.v, cap) : null;
    const fill = useGlide(lv ? lv.fill : null, 1200);
    const top = y + 24, inner = h - 26;                     // liquid area below the tank name
    const fy = fill == null ? null : top + inner * (1 - fill);
    const id = `dov-tank-${name.replace(/\W/g, '')}`;
    return <g className={`dov-tank${lv?.over ? ' is-over' : ''}`} onDoubleClick={onEdit} style={onEdit ? { cursor: 'pointer' } : undefined}>
        <defs><clipPath id={id}><rect x={x} y={y} width={w} height={h} rx="5" /></clipPath></defs>
        <rect x={x} y={y} width={w} height={h} rx="5" fill={known ? '#0b3a3d' : '#10232b'} />
        {known && lv == null && <rect x={x} y={y} width={w} height={h} rx="5" fill="url(#dov-hatch)" opacity=".55" />}
        {fy != null && <g clipPath={`url(#${id})`}>
            <rect x={x} y={fy} width={w} height={y + h - fy} fill="url(#dov-liquid)" />
            <path className="dov-wave" d={`M${x - 20} ${fy} q 10 -3 20 0 t 20 0 t 20 0 t 20 0 t 20 0 t 20 0 t 20 0 t 20 0 V${fy + 4} H${x - 20} Z`} fill="#5eead4" opacity=".55" />
        </g>}
        <text x={x + w / 2} y={y + 19} textAnchor="middle" className="dov-tank-n">{name}</text>
        <text x={x + w / 2} y={y + h * .56} textAnchor="middle" className="dov-tank-p">{lv ? fmt(lv.pct, 0) : '—'}<tspan className="dov-tank-u" dx="3">%</tspan></text>
        <text x={x + w / 2} y={y + h * (sub ? .9 : .84)} textAnchor="middle" className="dov-tank-v">{val(vol, 1)}{known ? <tspan className="dov-tank-u" dx="3">{vol.unit || 'm³'}</tspan> : null}</text>
        <title>{`${name}${name === 'TANK 1' ? ' (suction tank)' : ''}: ${known ? `${fmt(vol.v, 2)} ${vol.unit || 'm³'} (DAQ-10)` : (vol.note || 'no live volume')}. ${lv ? `Level ${fmt(lv.pct, 1)} % of ${fmt(cap, 1)} capacity${demo ? ' (demo capacity)' : ''}${lv.over ? ' - ABOVE the entered capacity, check the capacity value' : ''}.` : 'Level % not shown: no tank capacity set (double-click the tank to set it).'}`}</title>
    </g>;
}

const OP_STYLE = {
    DRILLING_ROTARY: { bg: '#16a34a', edge: '#86efac', fg: '#ffffff' },
    DRILLING_SLIDE: { bg: '#15803d', edge: '#86efac', fg: '#ffffff' },
    REAMING: { bg: '#f59e0b', edge: '#fde68a', fg: '#1c1305' },
    CIRCULATING: { bg: '#0891b2', edge: '#67e8f9', fg: '#ffffff' },
    CONNECTION: { bg: '#7c3aed', edge: '#c4b5fd', fg: '#ffffff' },
    TRIP_IN: { bg: '#2563eb', edge: '#93c5fd', fg: '#ffffff' },
    TRIP_OUT: { bg: '#1d4ed8', edge: '#93c5fd', fg: '#ffffff' },
    STATIONARY: { bg: '#475569', edge: '#cbd5e1', fg: '#ffffff' },
    UNKNOWN: { bg: '#334155', edge: '#94a3b8', fg: '#e2e8f0' },
};
const OP_BY_LABEL = { 'drilling (slide)': 'DRILLING_SLIDE', drilling: 'DRILLING_ROTARY', reaming: 'REAMING', circulating: 'CIRCULATING', connection: 'CONNECTION', 'trip in': 'TRIP_IN', 'trip out': 'TRIP_OUT', stationary: 'STATIONARY' };
Object.entries(OP_BY_LABEL).forEach(([k, v]) => { OP_STYLE[k] = OP_STYLE[v]; });

const PP = { x: 430, y: 10, w: 684, h: 400 };
/** Generators -> breakers -> main busbar -> rig load, plus fleet totals. Live readings only; nothing when absent. */
function PowerPlant({ plant }: { plant?: any }) {
    const xs = [505, 620, 735, 850], busY = 262, anyRun = plant.running > 0;
    const offline = plant.noData === GENERATORS.length;
    return <g className="dov-plant">
        <rect x={PP.x} y={PP.y} width={PP.w} height={PP.h} rx="12" fill="#0c1b27" stroke="#2f4656" strokeWidth="1.6" />
        <path d="M452 34 l8 -10 v7 h6 l-8 10 v-7 z" fill="#38bdf8" />
        <text x="476" y="41" className="dov-plant-title">POWER PLANT · LIVE SINGLE-LINE VIEW</text>
        <circle cx="1000" cy="36" r="5" fill={offline ? '#64748b' : '#4ade80'} />
        <text x="1010" y="41" className="dov-plant-st" style={{ fill: offline ? '#94a3b8' : '#86efac' }}>{offline ? 'NO GEN DATA' : 'GEN DATA LIVE'}</text>
        {/* busbar and rig load */}
        <rect x="460" y={busY - 5} width="440" height="10" rx="5" fill={anyRun ? '#38bdf8' : '#334155'} />
        <text x="462" y={busY + 26} className="dov-plant-lbl">MAIN BUSBAR</text>
        <line x1="680" y1={busY + 5} x2="680" y2="318" stroke={anyRun ? '#38bdf8' : '#334155'} strokeWidth="4" className={anyRun ? 'dov-plant-flow' : ''} />
        <rect x="592" y="318" width="176" height="62" rx="10" fill="#0b1620" stroke={anyRun ? '#38bdf8' : '#3b4b59'} strokeWidth="1.6" />
        <text x="680" y="342" textAnchor="middle" className="dov-plant-lbl">RIG LOAD</text>
        <text x="680" y="370" textAnchor="middle" className="dov-plant-big">{plant.kw == null ? '--' : `${fmtKw(plant.kw)} kW`}</text>
        {plant.gens.map((g, i) => {
            const x = xs[i], on = g.st.code === 'run', c = on ? g.color : '#475569';
            return <g key={g.id}>
                <text x={x} y="68" textAnchor="middle" className="dov-plant-kw" style={{ fill: on ? '#f8fafc' : '#94a3b8' }}>{fmtKw(g.kw)}<tspan className="dov-plant-u" dx="4">kW</tspan></text>
                {/* load % from the generator controller; bar only when a reading exists */}
                <text x={x - 44} y="89" className="dov-plant-lbl" style={{ fontSize: 11 }}>LOAD</text>
                <text x={x + 44} y="89" textAnchor="end" className="dov-plant-load" style={{ fill: g.load == null ? '#94a3b8' : g.load >= 90 ? '#f87171' : g.load >= 80 ? '#fbbf24' : '#f8fafc' }}>{g.load == null ? '--' : Math.round(g.load)}<tspan className="dov-plant-u" dx="2">%</tspan></text>
                <rect x={x - 44} y="94" width="88" height="6" rx="3" fill="#1e293b" />
                {g.load != null && <rect x={x - 44} y="94" width={88 * Math.max(0, Math.min(1, g.load / 100))} height="6" rx="3" fill={g.load >= 90 ? '#ef4444' : g.load >= 80 ? '#f59e0b' : g.color} />}
                <circle cx={x - 30} cy="114" r="4.5" fill={g.st.color} />
                <text x={x - 21} y="118.5" className="dov-plant-st" style={{ fill: g.st.color }}>{g.st.short || g.st.label}</text>
                <circle cx={x} cy="160" r="33" fill="#0b1620" stroke={c} strokeWidth="2.6" />
                <text x={x} y="154" textAnchor="middle" className="dov-plant-g" style={{ fill: on ? g.color : '#94a3b8' }}>G</text>
                <path d={`M ${x - 12} 163 q 6 -9 12 0 t 12 0`} fill="none" stroke={on ? g.color : '#94a3b8'} strokeWidth="2.2" />
                <text x={x} y="183" textAnchor="middle" className="dov-plant-name" style={{ fontSize: 12 }}>{g.title}</text>
                <line x1={x} y1="193" x2={x} y2={busY - 5} stroke={c} strokeWidth="4" className={on ? 'dov-plant-flow' : ''} />
                <rect x={x - 11} y="216" width="22" height="22" rx="3" fill={on ? g.color : '#0b1620'} stroke={on ? g.color : '#64748b'} strokeWidth="2" />
                <text x={x + 17} y="232" className="dov-plant-cb">{on ? 'CB CLOSED' : 'CB —'}</text>
                <title>{`${g.title}: ${g.st.label}${g.kw != null ? `, ${fmtKw(g.kw)} kW` : ''}${g.load != null ? `, load ${Math.round(g.load)} % (generator controller)` : ', load: no reading'}${g.kvar != null ? `, ${fmtKw(g.kvar)} kVAR` : ''}`}</title>
            </g>;
        })}
        {/* fleet totals */}
        {[
            [58, 'TOTAL ACTIVE POWER', plant.kw == null ? '--' : fmtKw(plant.kw), 'kW', '#4ade80', `sum of ${plant.kwN} reporting`],
            [176, 'TOTAL REACTIVE POWER', plant.kvar == null ? '--' : fmtKw(plant.kvar), 'kVAR', '#fbbf24', ''],
            [294, 'GENERATORS RUNNING', `${plant.running}/${GENERATORS.length}`, '', '#38bdf8', plant.noData ? `${plant.noData} without data` : ''],
        ].map(([y, l, v, u, c, sub]) => <g key={l}>
            <rect x="914" y={y} width="190" height="106" rx="9" fill="#0b1620" stroke={c} strokeOpacity=".45" strokeWidth="1.4" />
            <text x="926" y={y + 26} className="dov-plant-lbl" style={{ fontSize: 11.5, letterSpacing: '.06em' }}>{l}</text>
            <text x="926" y={y + 64} className="dov-plant-big" style={{ fill: c, fontSize: 30 }}>{v}{u && <tspan className="dov-plant-u" dx="6" style={{ fontSize: 16, fill: '#e2e8f0' }}>{u}</tspan>}</text>
            {sub && <text x="926" y={y + 90} className="dov-plant-sub" style={{ fontSize: 11.5 }}>{sub}</text>}
        </g>)}
    </g>;
}

function Flow({ d, color, on, reverse }: { d?: any; color?: any; on?: any; reverse?: any }) {
    return on ? <path d={d} className={`dov-flow${reverse ? ' rev' : ''}`} stroke={color} fill="none" /> : null;
}

export default function DrillingOverviewScene({ s, rams, gas, plant, rigName, operation, caps = {}, demo, onEditCaps }: { s?: any; rams?: any; gas?: any; plant?: any; rigName?: any; operation?: any; caps?: any; demo?: any; onEditCaps?: (...args: any[]) => void }) {
    const blk = blockY(s.height.raw, s.crown.raw, Y_TOP, Y_BOT);
    const sy = useGlide(blk.y ?? SPRITE.y);                // crown limit: live Crownomatic, else the rig's 34 m
    const dy = sy - SPRITE.y;
    const rot = rotationCycleSeconds(s.rpm.raw);
    const bit = bitPlacement(s.bitDepth.raw, s.holeDepth.raw);
    const flowIn = (s.flowIn.raw ?? 0) > 0, flowOut = (s.flowOut.raw ?? 0) > 0;
    const p1 = pumpStrokeSeconds(s.spm1.raw), p2 = pumpStrokeSeconds(s.spm2.raw);
    const tdBottom = sy + SPRITE.h - 6, blockTop = sy + 12;
    const bitTop = useGlide(bitTopY(bit)) ?? 790;          // bit follows Bit Depth over the whole well (rig structure -> hole bottom)
    const heightTxt = s.height.v == null ? '—' : fmt(s.height.v, 2);
    const hose = `M366 360 V350 C366 ${320 + dy * 0.5} 330 ${312 + dy} 296 ${312 + dy}`;
    return <svg className="dov-scene" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Drilling overview">
        <defs>
            <pattern id="dov-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="9" stroke="#2a8f86" strokeWidth="2.5" /></pattern>
            <linearGradient id="dov-bgfill" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#09181f" /><stop offset=".55" stopColor="#0c1f29" /><stop offset="1" stopColor="#0d2430" /></linearGradient>
            <linearGradient id="dov-liquid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#14b8a6" stopOpacity=".85" /><stop offset="1" stopColor="#0f5f5a" stopOpacity=".95" /></linearGradient>
            <linearGradient id="dov-pipe" x1="0" x2="1"><stop offset="0" stopColor="#6f7a85" /><stop offset=".45" stopColor="#d5dbe1" /><stop offset="1" stopColor="#6f7a85" /></linearGradient>
        </defs>
        <image href={`${BASE}scene_bg.webp`} x="0" y="0" width={W} height={H} preserveAspectRatio="none" />

        {/* artwork power-pack strip and camera panel replaced: plain background, the larger power-pack panel is drawn below */}
        <rect x="406" y="0" width="714" height="431" fill="url(#dov-bgfill)" />
        {/* crown plate: current operation (Rig Analytics classifier), coloured by operation */}
        {(() => {
            const st = OP_STYLE[operation.op] || OP_STYLE[Object.keys(OP_BY_LABEL).find(k => operation.label.toLowerCase().startsWith(k))] || OP_STYLE.UNKNOWN;
            const label = operation.label || 'Unknown';
            const fs = label.length > 15 ? 13 : label.length > 11 ? 14.5 : 16;
            return <g className="dov-opplate">
                <rect x="203" y="24" width="136" height="32" rx="5" fill={st.bg} stroke={st.edge} strokeWidth="2" />
                <text x="271" y={44.5} textAnchor="middle" className="dov-optxt" style={{ fill: st.fg, fontSize: fs }}>{label.toUpperCase()}</text>
                <title>{`Operation: ${label}${operation.confidence != null ? ` (confidence ${operation.confidence} %)` : ''}${rigName ? ` - rig ${rigName}` : ''}. ${operation.why || 'Rig Analytics operation classifier (last 2 minutes).'}`}</title>
            </g>;
        })()}

        {/* drill lines crown -> block, drill pipe top drive -> rotary table (follow the block) */}
        {[-12, -4, 4, 12].map(o => <line key={o} x1={265 + o} y1="62" x2={265 + o} y2={blockTop} stroke="#c3cbd3" strokeOpacity=".75" strokeWidth="1.3" />)}
        {tdBottom < FLOOR && <rect x="256" y={tdBottom} width="13" height={FLOOR - tdBottom} fill="url(#dov-pipe)" />}
        {rot && tdBottom < FLOOR - 20 && <g className="dov-spin" style={{ animationDuration: `${rot}s` }}>
            {Array.from({ length: Math.floor((FLOOR - tdBottom - 10) / 18) }, (_, i) => <rect key={i} x="256" y={tdBottom + 8 + i * 18} width="13" height="4" fill="#ffffff" />)}</g>}
        {/* rotary hose: standpipe -> top drive gooseneck (moves with the top drive) */}
        <path d={hose} stroke="#14a9c4" strokeWidth="9" fill="none" strokeLinecap="round" />
        <path d={hose} stroke="#7fe8f8" strokeWidth="2.5" fill="none" strokeOpacity=".8" />
        <Flow on={flowIn} color="#e6fbff" d={hose} />
                <image preserveAspectRatio="none" href={`${BASE}block_sprite.png`} x={SPRITE.x} y={sy} width={SPRITE.w} height={SPRITE.h} />
        {/* HEIGHT beside the block (same value that positions it) */}
        <line x1="286" y1={sy + 45} x2="323" y2={sy + 45} stroke="#e8edf2" strokeWidth="2" /><circle cx="284" cy={sy + 45} r="5" fill="#e8edf2" />
        <g className="dov-read"><rect x="323" y={sy + 12} width="98" height="60" rx="7" fill={NAVY.fill} stroke={NAVY.stroke} strokeWidth="1.6" />
            <text x="372" y={sy + 33} textAnchor="middle" className="dov-lbl" style={{ fontSize: 18 }}>HEIGHT</text>
            <text x="372" y={sy + 62} textAnchor="middle" className="dov-val" style={{ fontSize: 24 }}>{heightTxt}{heightTxt !== '—' && <tspan className="dov-unit" dx="4">m</tspan>}</text></g>

        {/* left readings (same places and style as the artwork) */}
        <PairPanel y={66} h={152} valueSize={36} labelSize={18} rows={[['Hook Load', s.hookLoad, AMBER], ['WOB', s.wob, TEXT]]} />
        <PairPanel y={228} h={152} valueSize={32} labelSize={18} rows={[['Rotary RPM', s.rpm, LAV], ['Rotary Torque', s.torque, '#5eead4']]} />
        <GasDisplay cx={95} cy={432} label="LEL BN" g={gas.lelBN} unit="%LEL" />
        <GasDisplay cx={175} cy={432} label="H₂S BN" g={gas.h2sBN} unit="ppm" />
        {rams.map((r, i) => <RamPlate key={r.name} y={492 + i * 47.5} r={r} />)}
        <rect x="206" y="631" width="118" height="27" fill="#0a1e28" />{/* artwork sample-state tag removed */}

        {/* well: bit placement from Bit Depth vs Hole Depth (schematic) */}
        {bit.state === 'off-bottom' && bitTop < 789 && <>
            <rect x="244" y={bitTop + 20} width="40" height={842 - bitTop - 20} fill="#0b1a24" />
            <image preserveAspectRatio="none" href={`${BASE}bit_sprite.png`} x="244" y={bitTop - 4} width="40" height="52" /></>}
        {bit.state === 'unknown' && <rect x="244" y="786" width="40" height="54" fill="#0a1e28" opacity=".7" />}
        <Flow on={flowIn} color="#bff6ff" d={`M262 662 V${bitTop + 4}`} />
        <Flow on={flowOut} color="#ffd29a" reverse d={`M250 ${bitTop + 30} V662`} />
        <Flow on={flowOut} color="#ffd29a" reverse d={`M276 ${bitTop + 30} V662`} />
        {bit.state === 'inconsistent' && <text x="290" y="760" className="dov-warn">Bit depth &gt; hole depth</text>}
        <Reading x={56} y={760} w={160} h={62} label="Hole Depth" s={s.holeDepth} style={NAVY} labelSize={18} valueSize={26} dp={2} />
        <Reading x={300} y={760} w={156} h={62} label="Bit Depth" s={s.bitDepth} style={NAVY} labelSize={18} valueSize={26} dp={2} />

        {/* power plant: live single-line view (same data and rules as the Gen Set page) */}
        <PowerPlant plant={plant} />

        {/* process area */}
        <GasDisplay cx={553} cy={464} label="H₂S SS" g={gas.h2sSS} unit="ppm" />
        <GasDisplay cx={637} cy={464} label="LEL SS" g={gas.lelSS} unit="%LEL" />
        <Reading x={392} y={474} w={120} h={62} label="FLOW OUT" s={s.flowOut} labelSize={17} valueSize={26} dp={0} note="return flow paddle, flowline before the shaker" />
        <Reading x={370} y={648} w={120} h={62} label="FLOW IN" s={s.flowIn} labelSize={17} valueSize={26} dp={0} note="measured, common pump discharge" />
        <g><rect x="798" y="430" width="217" height="48" rx="8" fill={BOX.fill} stroke={BOX.stroke} strokeWidth="1.6" />
            <text x="906" y="452" textAnchor="middle" className="dov-lbl" style={{ fontSize: 20, fill: TEXT }}>GAIN / LOSS <tspan className="dov-val" style={{ fontSize: 22 }} dx="6">{val(s.gainLoss, 2)}</tspan>{s.gainLoss.v != null && s.gainLoss.unit ? <tspan className="dov-unit" dx="4">{s.gainLoss.unit}</tspan> : null}</text>
            <text x="906" y="471" textAnchor="middle" className="dov-sub">{s.gainLoss.unit ? 'DAQ-10 reported, active pits' : 'DAQ-10 reported - unit not verified'}</text>
            <title>{s.gainLoss.note || 'DAQ-10 GAIN_LSS register (not Flow In minus Flow Out).'}</title></g>
        <TankWindow x={698} y={528} w={110} h={82} name="TANK 3" vol={s.tank3} cap={caps.tank3} demo={demo} onEdit={onEditCaps} />
        <TankWindow x={848} y={528} w={112} h={82} name="TANK 2" vol={s.tank2} cap={caps.tank2} demo={demo} onEdit={onEditCaps} />
        <TankWindow x={998} y={528} w={110} h={82} name="TANK 1" vol={s.tank1} cap={caps.tank1} demo={demo} onEdit={onEditCaps} />
        <TankWindow x={991} y={706} w={98} h={86} name="TRIP TANK" vol={s.tripTank} cap={caps.tripTank} demo={demo} onEdit={onEditCaps} />
        {/* flow overlays on the artwork pipes (direction of the confirmed circulation) */}
        <Flow on={p1 != null || p2 != null} color="#bfe0ff" d="M1052 630 V647 Q1052 653 1046 653 H720 Q714 653 714 659 V673" />
        <Flow on={p1 != null} color="#bfe0ff" d="M714 673 H604 Q598 673 598 679 V698" />
        <Flow on={p2 != null} color="#bfe0ff" d="M714 673 H820 Q826 673 826 679 V698" />
        <Flow on={flowIn} color="#e6fbff" d="M520 762 H490 Q482 762 482 754 V722 Q482 714 474 714 H378 Q366 714 366 702 V360" />
        <Flow on={flowOut} color="#ffe0b8" d="M418 652 V552 Q418 542 428 542 H512" />
        {/* pump operating indicators (independent; stop at 0 SPM or without live data) */}
        {[[s.spm1, 556, 'MP1'], [s.spm2, 770, 'MP2']].map(([sp, x, n]) => <g key={n}>
            <rect x={x - 6} y="738" width="116" height="68" rx="8" fill={BOX.fill} stroke={BOX.stroke} strokeWidth="1.6" />
            <text x={x + 4} y="760" className="dov-lbl" style={{ fontSize: 18, fill: TEXT, fontWeight: 700 }}>{n}</text>
            {sp.v != null && <g>
                <circle cx={x + 56} cy="754" r="5" fill={sp.v > 0 ? '#22c55e' : '#64748b'} />
                <text x={x + 64} y="759" className="dov-state" style={{ fill: sp.v > 0 ? '#86efac' : '#94a3b8' }}>{sp.v > 0 ? 'RUN' : 'STOP'}</text>
            </g>}
            <text x={x + 52} y="794" textAnchor="middle" className="dov-pv" style={{ fontSize: 26 }}>{val(sp, 0)}<tspan className="dov-unit" dx="4">spm</tspan></text>
            <title>{`${n}: ${val(sp, 0)} SPM. Per-pump discharge pressure is not on the DAQ-10 - pump pressure (standpipe) is shown in the bottom strip.`}</title></g>)}
        <g className="dov-totals"><rect x="466" y="808" width="534" height="54" rx="8" fill={BOX.fill} stroke={BOX.stroke} strokeWidth="1.6" />
            {[
                [555, 'Total SPM', val(s.totSpm, 0), s.totSpm.v != null ? 'spm' : '', TEXT, 'DAQ-10 TOT_SPM'],
                [733, 'Total Strokes', s.totStrokes.v == null ? '—' : fmt(s.totStrokes.v, 0), '', TEXT, 'DAQ-10 TOT_STRK counter as reported by the PLC (not summed from SPM).'],
                [911, 'Pump Pressure', val(s.spp, 0), s.spp.v != null && s.spp.unit ? s.spp.unit : '', '#22d3ee', `Pump pressure = standpipe pressure (DAQ-10 STP_PRS), the common discharge of both pumps.${s.spp.v == null ? ` ${s.spp.note || 'No live value.'}` : ''}`],
            ].map(([cx, label, v, unit, color, tip]) => <g key={label}>
                <text x={cx} y="826" textAnchor="middle" className="dov-lbl" style={{ fontSize: 15 }}>{label}</text>
                <text x={cx} y="853" textAnchor="middle" className="dov-val" style={{ fill: color, fontSize: 22 }}>{v}{unit ? <tspan className="dov-unit" dx="4">{unit}</tspan> : null}</text>
                <title>{tip}</title>
            </g>)}
            <line x1="644" y1="816" x2="644" y2="854" stroke="#3e5463" strokeWidth="2" />
            <line x1="822" y1="816" x2="822" y2="854" stroke="#3e5463" strokeWidth="2" />
        </g>

    </svg>;
}
