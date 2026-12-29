import React, { useEffect, useRef, useState } from 'react';
import { crankPose, hoistState, num } from './drillingOverviewModel';

// Rig and equipment of the Drilling Overview, drawn as vector graphics on the 1120 x 864 scene. No picture files.
// Schematic only: not to scale, not a certified drawing. Parts move only from live readings (see sceneMotion):
//   block, drill lines, drawworks drum ... block height        pumps .......... strokes per minute of each pump
//   top drive, drill pipe, bit ........... rotary RPM          mud in / out ... flow in / return flow
//   slips ................................ slips status        rams ........... position feedback
// Parts without a signal (agitators, shaker motor) are not shown as running.

export const CX = 262.5;                       // well centre line
export const FLOOR = 452;                      // rig floor
// Mud colours along its path: suction from the tanks, high pressure to the bit, return with cuttings to the shaker.
// Equipment colours stay clear of the status colours: amber, red and green are kept for limits, alarms and states.
export const MUD = {
    suction: { core: '#0f766e', edge: '#2dd4bf', dash: '#b9f5ea' },
    pressure: { core: '#1d5fd1', edge: '#60a5fa', dash: '#e3efff' },
    ret: { core: '#7d583a', edge: '#c49a72', dash: '#f1dcc6' },
};

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

/**
 * One animation loop for all turning and stroking parts. Phases are kept between readings, so a new SPM or RPM changes
 * the speed without a jump. It writes straight to the SVG nodes (no React render) and sleeps when nothing moves.
 */
const CRANK = { cx: 108, cy: 32, r: 13, rod: 46 };
export function useMachinery({ stroke1, stroke2, turn }) {
    const nodes = useRef({});
    const phase = useRef({ stroke1: 0, stroke2: 0, turn: 0 }).current;
    const speed = useRef({});
    speed.current = { stroke1, stroke2, turn };
    const [reg] = useState(() => { const made = {}; return name => (made[name] ||= el => { nodes.current[name] = el; }); });
    const active = stroke1 != null || stroke2 != null || turn != null;
    useEffect(() => {
        if (!active || reducedMotion()) return undefined;
        let raf = 0, last = performance.now();
        const step = now => {
            raf = requestAnimationFrame(step);
            if (now - last < 30 || document.hidden) return;             // about 30 pictures a second is enough
            const dt = Math.min(1, (now - last) / 1000); last = now;
            const n = nodes.current;
            ['stroke1', 'stroke2'].forEach(k => {
                if (speed.current[k] == null) return;
                phase[k] = (phase[k] + dt / speed.current[k]) % 1;
                const a = phase[k] * 2 * Math.PI, p = crankPose(a, CRANK);
                n[`${k}wheel`]?.setAttribute('transform', `translate(${CRANK.cx} ${CRANK.cy}) rotate(${(a * 180) / Math.PI})`);
                const rod = n[`${k}rod`];
                if (rod) { rod.setAttribute('x1', p.px); rod.setAttribute('y1', p.py); rod.setAttribute('x2', p.crosshead); }
                n[`${k}head`]?.setAttribute('transform', `translate(${p.crosshead} ${CRANK.cy})`);
            });
            if (speed.current.turn != null) {
                phase.turn = (phase.turn + dt / speed.current.turn) % 1;
                // seen from the side: the marks narrow and widen. RPM has no sign, so no direction is claimed.
                const c = Math.cos(phase.turn * 2 * Math.PI).toFixed(3);
                ['quill', 'pipe', 'bit'].forEach(k => n[k]?.setAttribute('transform', `translate(${CX} 0) scale(${c} 1)`));
            }
        };
        raf = requestAnimationFrame(step);
        return () => cancelAnimationFrame(raf);
    }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
    return reg;
}

/** Hoisting direction from the live block height; `tick` changes with every telemetry message. */
export function useHoist(height, tick) {
    const samples = useRef([]);
    const [state, setState] = useState(null);
    useEffect(() => {
        const h = num(height);
        if (h == null) { samples.current = []; setState(null); return; }
        const t = performance.now() / 1000;
        samples.current = [...samples.current.filter(p => t - p.t < 8), { t, h }];
        setState(hoistState(samples.current));
    }, [height, tick]);
    return state;
}

const G = ({ id, v, c }) => <linearGradient id={id} x1="0" y1="0" x2={v ? 0 : 1} y2={v ? 1 : 0}>{c.map((k, i) => <stop key={i} offset={i / (c.length - 1)} stopColor={k} />)}</linearGradient>;
export function RigDefs() {
    return <defs>
        <G id="rg-steel" c={['#475d6f', '#c6d3dd', '#415566']} /><G id="rg-steelv" v c={['#a9bac7', '#6c8293', '#3a4e5d']} />
        <G id="rg-blue" c={['#1b3f8f', '#5b8df0', '#173779']} /><G id="rg-bluev" v c={['#5b8df0', '#1f4aa6']} />
        <G id="rg-teal" c={['#0c5a66', '#35a8b8', '#0a4a55']} /><G id="rg-violet" c={['#3b3a78', '#8583d6', '#33326a']} /><G id="rg-violetv" v c={['#8583d6', '#403f86']} />
        <G id="rg-copper" c={['#5b3a2c', '#c08e72', '#4d3125']} /><G id="rg-dull" v c={['#6b7c8a', '#33434f']} /><G id="rg-deck" v c={['#7fa6cf', '#2d567f']} /><G id="rg-tank" v c={['#6f97b8', '#2c4d69']} />
        <radialGradient id="rg-glow"><stop offset="0" stopColor="#2a6fa0" stopOpacity=".38" /><stop offset="1" stopColor="#2a6fa0" stopOpacity="0" /></radialGradient>
        <linearGradient id="rg-side" x1="0" x2="1"><stop offset="0" stopColor="#0b1f2d" /><stop offset=".22" stopColor="#0b1f2d" stopOpacity="0" /><stop offset=".78" stopColor="#0b1f2d" stopOpacity="0" /><stop offset="1" stopColor="#0b1f2d" /></linearGradient>
        {/* usual lithology patterns: sand dots, shale dashes, limestone bricks */}
        <pattern id="rg-sand" width="12" height="10" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1" fill="#f3e3c8" /><circle cx="9" cy="8" r="1" fill="#f3e3c8" /></pattern>
        <pattern id="rg-shale" width="16" height="8" patternUnits="userSpaceOnUse"><path d="M1 2 H8 M9 6 H15" stroke="#cfdbe4" strokeWidth="1" /></pattern>
        <pattern id="rg-lime" width="18" height="12" patternUnits="userSpaceOnUse"><path d="M0 .5 H18 M0 6.5 H18 M5 .5 V6.5 M14 6.5 V12" stroke="#dbe7ea" strokeWidth=".9" fill="none" /></pattern>
    </defs>;
}

/** Pipe run: steel wall with a dark bore, or filled with the colour of the mud that is moving in it. */
export function Pipe({ d, w = 9, mud }) {
    return <g fill="none" strokeLinejoin="round"><path d={d} stroke="#0b151c" strokeWidth={w + 3} /><path d={d} stroke={mud ? mud.edge : '#7890a1'} strokeWidth={w} /><path d={d} stroke={mud ? mud.core : '#1c3442'} strokeWidth={w - 3} /></g>;
}

const M_TOP = 66;
const legX = (side, y) => (side < 0 ? 246 - ((y - M_TOP) / (FLOOR - M_TOP)) * 34 : 282 + ((y - M_TOP) / (FLOOR - M_TOP)) * 34);
const BAYS = Array.from({ length: 9 }, (_, i) => M_TOP + (i * (FLOOR - M_TOP)) / 8);

/** Mast with crown block, monkey board, rig floor, substructure and wellhead ground line. */
export function Mast({ drum }) {
    return <g className="rg-mast">
        {/* mast lattice */}
        <g stroke="#7e98ab" strokeWidth="1.6">
            {BAYS.slice(0, -1).map((y, i) => <g key={y}>
                <line x1={legX(-1, y)} y1={y} x2={legX(1, BAYS[i + 1])} y2={BAYS[i + 1]} /><line x1={legX(1, y)} y1={y} x2={legX(-1, BAYS[i + 1])} y2={BAYS[i + 1]} />
                <line x1={legX(-1, y)} y1={y} x2={legX(1, y)} y2={y} strokeWidth="2.2" /></g>)}
        </g>
        <path d={`M246 ${M_TOP} L212 ${FLOOR}`} stroke="#0b151c" strokeWidth="8" /><path d={`M282 ${M_TOP} L316 ${FLOOR}`} stroke="#0b151c" strokeWidth="8" />
        <path d={`M246 ${M_TOP} L212 ${FLOOR}`} stroke="#d3dee6" strokeWidth="5" /><path d={`M282 ${M_TOP} L316 ${FLOOR}`} stroke="#d3dee6" strokeWidth="5" />
        {/* monkey board */}
        <path d="M190 178 H238 M190 178 V160 H196 M204 178 V160 M220 178 V160 M190 166 H224 M194 180 L234 198" stroke="#c3d0da" strokeWidth="2.4" fill="none" />
        {/* crown block */}
        <rect x="236" y="57" width="56" height="11" rx="2" fill="url(#rg-bluev)" stroke="#0b151c" />
        {[252, 276].map(x => <Sheave key={x} x={x} y={66} r={8.5} angle={drum} />)}
        {/* drawworks: fast line from the crown, drum turns with the block */}
        <path d="M284 66 L352 424" stroke="#b9c5cf" strokeWidth="1.3" />
        <path d="M322 452 V428 H330 M368 452 V428 H360" stroke="#8583d6" strokeWidth="5" fill="none" />
        <Sheave x={345} y={432} r={16} angle={drum * 0.6} drum />
        {/* rig floor */}
        <path d="M188 452 V430 H210 M199 430 V452 M188 441 H210" stroke="#c3d0da" strokeWidth="1.8" fill="none" />
        <rect x="184" y="452" width="196" height="10" rx="2" fill="url(#rg-deck)" stroke="#0b151c" />
        {/* substructure */}
        <g stroke="#5f8fbd" strokeWidth="2" fill="none"><path d="M196 462 L340 560 M334 462 L190 560 M192 560 L342 660 M338 560 L188 660 M192 560 H338" opacity=".55" /></g>
        <path d="M196 462 L188 660 M334 462 L342 660" stroke="#0b151c" strokeWidth="9" /><path d="M196 462 L188 660 M334 462 L342 660" stroke="#5f8fbd" strokeWidth="5.5" />
    </g>;
}

export function Sheave({ x, y, r, angle = 0, drum }) {
    return <g transform={`translate(${x} ${y}) rotate(${angle.toFixed(1)})`}>
        <circle r={r} fill={drum ? '#403f86' : '#1b2f52'} stroke="#c6d3dd" strokeWidth="2.2" />
        <path d={`M${-r + 2} 0 H${r - 2} M0 ${-r + 2} V${r - 2}`} stroke="#c6d3dd" strokeWidth={drum ? 3 : 1.8} />
        <circle r={r * 0.3} fill="#c08e72" stroke="#4d3125" strokeWidth=".8" />
        {drum && <circle cx={r * 0.62} r="2.2" fill="#e8edf2" />}
    </g>;
}

/** Travelling block, hook, top drive and elevators. `y` is the top of the assembly (196 high). */
export function TravellingBlock({ y, angle, rotating, known, reg }) {
    return <g className="rg-block" transform={`translate(0 ${y.toFixed(2)})`} opacity={known ? 1 : 0.4}>
        <path d="M240 10 H288 L296 26 V48 L282 64 H246 L232 48 V26 Z" fill="url(#rg-blue)" stroke="#0b151c" strokeWidth="1.6" />
        <Sheave x={252} y={36} r={11} angle={-angle} /><Sheave x={276} y={36} r={11} angle={-angle} />
        <path d="M264 64 V78 M252 74 H276" stroke="#aebdc8" strokeWidth="6" strokeLinecap="round" />
        {/* top drive: motor, gearbox, gooseneck */}
        <rect x="238" y="78" width="52" height="46" rx="5" fill="url(#rg-teal)" stroke="#0b151c" strokeWidth="1.6" />
        <path d="M246 86 V116 M254 86 V116 M271 86 V116 M280 86 V116" stroke="#07353d" strokeWidth="2.4" />
        <path d="M284 92 H298" stroke="#9fb2c0" strokeWidth="10" strokeLinecap="round" />
        <path d="M244 124 H281 L275 142 H250 Z" fill="url(#rg-steel)" stroke="#0b151c" strokeWidth="1.4" />
        <circle cx="262.5" cy="101" r="5" fill={rotating ? '#34d399' : '#5b6b78'} stroke="#0b151c" />
        {/* quill with turning collar */}
        <rect x="256" y="142" width="13" height="52" fill="url(#dov-pipe)" />
        <g ref={reg('quill')} transform={`translate(${CX} 0)`}><rect x="-11" y="148" width="22" height="9" rx="2" fill="#dbe4ea" stroke="#0b151c" /><rect x="3" y="148" width="4" height="9" fill="#22323e" /></g>
        {/* links and elevators */}
        <path d="M245 132 L247 178 M280 132 L278 178" stroke="#9fb2c0" strokeWidth="3.4" />
        <rect x="243" y="176" width="39" height="10" rx="3" fill="url(#rg-copper)" stroke="#0b151c" />
        <title>Travelling block and top drive: position from block height, rotation from rotary RPM</title>
    </g>;
}

/** Marks on the drill pipe that turn with it. */
export function PipeMarks({ from, to, reg }) {
    const n = Math.max(0, Math.floor((to - from - 14) / 22));
    return <g ref={reg('pipe')} transform={`translate(${CX} 0)`}>
        {Array.from({ length: n }, (_, i) => <path key={i} d={`M-6.5 ${from + 12 + i * 22} L6.5 ${from + 6 + i * 22}`} stroke="#22323e" strokeWidth="2.4" />)}</g>;
}

/** Slips at the rotary table: closed on the pipe or lifted clear, from the slips status. Not drawn when unknown. */
export function Slips({ code }) {
    if (code !== 'SLIP_IN' && code !== 'SLIP_OUT') return null;
    const gap = code === 'SLIP_IN' ? 0 : 1;
    return <g className="rg-slips">
        <g transform={`translate(${-13 * gap} ${-3 * gap})`}><path d="M240 436 H255 V452 H248 Z" fill="url(#rg-copper)" stroke="#0b151c" /></g>
        <g transform={`translate(${13 * gap} ${-3 * gap})`}><path d="M285 436 H270 V452 H277 Z" fill="url(#rg-copper)" stroke="#0b151c" /></g>
    </g>;
}

/** Bell nipple, annular and ram bodies. The rods follow the position feedback; dashed when there is none. */
export function BopStack({ rams }) {
    return <g className="rg-bop">
        <rect x="246" y="462" width="34" height="14" fill="url(#rg-steel)" stroke="#0b151c" />
        <path d="M222 492 Q222 476 238 475 H288 Q304 476 304 492 Z" fill="url(#rg-violet)" stroke="#0b151c" />
        <rect x="242" y="488" width="42" height="150" fill="url(#rg-steel)" />
        {rams.map((r, i) => {
            const y = 499 + i * 47.5, closed = r.state === 'CLOSED', known = closed || r.state === 'OPEN';
            const d = closed ? 9 : 0;
            return <g key={r.name} strokeDasharray={known ? undefined : '4 3'}>
                <g className="rg-ram" style={{ transform: `translateX(${d}px)` }}><path d={`M197 ${y + 12} H226`} stroke="#c4d0d9" strokeWidth="6" /><rect x="190" y={y + 2} width="9" height="20" rx="2" fill={known ? '#a9a7ea' : '#22323e'} stroke="#8aa0b1" /></g>
                <g className="rg-ram" style={{ transform: `translateX(${-d}px)` }}><path d={`M302 ${y + 12} H331`} stroke="#c4d0d9" strokeWidth="6" /><rect x="329" y={y + 2} width="9" height="20" rx="2" fill={known ? '#a9a7ea' : '#22323e'} stroke="#8aa0b1" /></g>
                <rect x="212" y={y} width="104" height="24" rx="3" fill="url(#rg-violetv)" stroke="#0b151c" strokeDasharray="none" />
            </g>;
        })}
        <path d="M236 636 H290 V644 H282 V662 H244 V644 H236 Z" fill="url(#rg-steel)" stroke="#0b151c" />
    </g>;
}

const STRATA = [['#4b4636', 662, 'sand'], ['#3b4c5a', 692, 'shale'], ['#6a5139', 726, 'sand'], ['#3f5a5e', 766, 'lime'], ['#4a4560', 810, 'shale']];
/** Formation around the well (illustration only; layers are not formation data). */
export function Ground() {
    return <g className="rg-ground">
        {STRATA.map(([c, y, k], i) => { const p = `M160 ${y} q48 ${i % 2 ? 7 : -6} 96 0 t114 0 V${H_BOT} H160 Z`; return <g key={y}><path d={p} fill={c} /><path d={`M160 ${y} q48 ${i % 2 ? 7 : -6} 96 0 t114 0 V${(STRATA[i + 1]?.[1] ?? H_BOT) + 8} H160 Z`} fill={`url(#rg-${k})`} opacity=".28" /></g>; })}
        <rect x="158" y="655" width="214" height={H_BOT - 654} fill="url(#rg-side)" />
        <path d="M172 662 H356" stroke="#a89a78" strokeWidth="3" />
        <title>Formation layers are illustration only, not lithology data</title>
        {/* open hole down to the drawn hole bottom */}
        <path d="M242 662 V836 Q242 844 250 844 H275 Q283 844 283 836 V662 Z" fill="#07141b" stroke="#6f7f86" strokeWidth="1.6" />
    </g>;
}
const H_BOT = 864;

/** PDC bit; the blades turn with the rotary RPM. `top` = top of the bit, 52 high. */
export function Bit({ top, known, reg }) {
    return <g opacity={known ? 1 : 0.35} transform={`translate(0 ${(top - 4).toFixed(2)})`}>
        <rect x="255" y="0" width="15" height="14" fill="url(#rg-steel)" stroke="#0b151c" />
        <path d="M250 14 H275 L281 24 V38 Q262.5 58 244 38 V24 Z" fill="#4a3f38" stroke="#0b151c" strokeWidth="1.4" />
        <g ref={reg('bit')} transform={`translate(${CX} 0)`}>
            <path d="M-15 20 Q-19 34 -8 47 M0 17 V50 M15 20 Q19 34 8 47" stroke="#c08e72" strokeWidth="5" fill="none" strokeLinecap="round" />
            {[[-16, 28], [-14, 37], [-9, 45], [0, 40], [0, 49], [16, 28], [14, 37], [9, 45], [0, 30]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.3" fill="#0b151c" stroke="#e8edf2" strokeWidth=".9" />)}
        </g>
    </g>;
}

/** Triplex mud pump: crank, connecting rod and piston rod driven by its own SPM. 144 x 62, origin top left. */
export function MudPump({ x, y, id, spm, reg }) {
    const state = spm == null ? 'none' : spm > 0 ? 'run' : 'stop', p = crankPose(0, CRANK);
    const body = state === 'run' ? 'url(#rg-bluev)' : 'url(#rg-dull)';
    return <g transform={`translate(${x} ${y})`} opacity={state === 'none' ? 0.55 : 1}>
        <rect x="0" y="56" width="144" height="6" rx="1.5" fill="#5d7485" stroke="#0b151c" />
        <path d="M14 18 V10" stroke="#8aa0b1" strokeWidth="6" /><circle cx="14" cy="6" r="9.5" fill="url(#rg-copper)" stroke="#0b151c" />
        <rect x="2" y="17" width="38" height="39" rx="3" fill={state === 'run' ? 'url(#rg-copper)' : 'url(#rg-dull)'} stroke="#0b151c" />
        {[23, 32, 41].map(v => <rect key={v} x="6" y={v} width="16" height="5" rx="1" fill="#1c2c37" />)}
        {/* crosshead guide and power end, open to show the moving parts */}
        <path d="M40 22 H76 L84 6 H132 Q142 6 142 16 V56 H40 Z" fill={body} stroke="#0b151c" strokeWidth="1.4" />
        <path d="M40 26 H82 V38 H40 Z" fill="#08131a" /><circle cx="108" cy="32" r="20" fill="#08131a" />
        <g ref={reg(`${id}wheel`)} transform={`translate(${CRANK.cx} ${CRANK.cy})`}><circle r="17" fill="#22323e" stroke="#9fb2c0" strokeWidth="2.4" /><path d="M-15 0 H15 M0 -15 V15" stroke="#5d7485" strokeWidth="2.6" /><circle r="4" fill="#c4d0d9" /></g>
        <line ref={reg(`${id}rod`)} x1={p.px} y1={p.py} x2={p.crosshead} y2={CRANK.cy} stroke="#dbe4ea" strokeWidth="4" strokeLinecap="round" />
        <g ref={reg(`${id}head`)} transform={`translate(${p.crosshead} ${CRANK.cy})`}><rect x="-30" y="-2" width="28" height="4" fill="#c4d0d9" /><rect x="-6" y="-5" width="11" height="10" rx="1.5" fill="#e8edf2" stroke="#0b151c" /></g>
        <rect x="24" y="24" width="16" height="16" fill="#3d5262" stroke="#0b151c" strokeWidth=".8" />
    </g>;
}

/** Shale shaker with sand trap. It moves with the return flow: the shaker motor itself is not measured. */
export function Shaker({ flowing, cuttings }) {
    return <g>
        <path d="M534 632 V604 M668 632 V604" stroke="#5d7485" strokeWidth="6" />
        <path d="M526 584 H660 V608 Q660 618 650 618 H536 Q526 618 526 608 Z" fill="url(#rg-tank)" stroke="#0b151c" strokeWidth="1.4" />
        <path d="M660 566 H692 V632 H660 Z" fill="#22323e" stroke="#7f95a6" strokeWidth="1.4" />
        {cuttings && <path d="M664 632 L668 612 Q676 602 686 611 L690 632 Z" fill="#b08a63" />}
        <g className={flowing ? 'rg-shake' : ''}>
            <path d="M520 532 H550 V580 H520 Z" fill="url(#rg-copper)" stroke="#0b151c" strokeWidth="1.4" />
            <path d="M550 546 L676 536 V556 L550 580 Z" fill="url(#rg-violetv)" stroke="#0b151c" strokeWidth="1.4" />
            <path d="M550 556 L676 546" stroke="#08131a" strokeWidth="7" /><path d="M552 556 L674 546.5" stroke="#9fb2c0" strokeWidth="1.6" strokeDasharray="2 3" />
            <rect x="592" y="517" width="34" height="17" rx="4" fill="url(#rg-dull)" stroke="#0b151c" /><path d="M596 534 L590 543 M622 534 L628 540" stroke="#7f95a6" strokeWidth="3" />
        </g>
        <title>Shale shaker: moves with the return flow. The shaker motor itself has no signal.</title>
    </g>;
}

/** Steel shell of a mud tank around its live level window. */
export function TankShell({ x, y, w, h, agitator }) {
    return <g><rect x={x - 8} y={y - 8} width={w + 16} height={h + 26} rx="4" fill="url(#rg-tank)" stroke="#0b151c" strokeWidth="1.4" />
        <path d={`M${x - 4} ${y + h + 9} H${x + w + 4}`} stroke="#22323e" strokeWidth="3" strokeDasharray="10 6" />
        {agitator && <path d={`M${x + w / 2 - 9} ${y - 22} h18 v10 h-18 z M${x + w / 2 - 4} ${y - 12} h8 v4 h-8 z`} fill="url(#rg-dull)" stroke="#0b151c" />}</g>;
}
