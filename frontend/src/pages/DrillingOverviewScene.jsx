import React, { useEffect, useRef, useState } from 'react';
import { GENERATORS, dieselView, fmtKw, isRunning } from './powerPlant';
import { blockY, bitPlacement, bitTopY, pumpStrokeSeconds, rotationCycleSeconds, sceneMotion, tankLevel, fmt } from './drillingOverviewModel';
import { Bit, BopStack, Ground, Mast, MudPump, Pipe, PipeMarks, RigDefs, Shaker, Slips, TankShell, TravellingBlock, FLOOR, MUD, useHoist, useMachinery } from './RigGraphics';

// Drilling Overview scene (1120 x 864). The rig and equipment are vector graphics (RigGraphics.jsx); readings, states and
// moving mud are drawn on top. Everything that moves is driven by a live reading: no reading, no movement.
// Schematic only - not to scale, not a certified piping drawing.

const W = 1120, H = 864;
const BOX = { fill: '#0d2230', stroke: '#3e5463' };
const NAVY = { fill: '#0e1c36', stroke: '#6f86c6' };
const TEXT = '#e8edf2';
// travelling block + top drive: rest position without a reading, height, and travel range on the drawing (top of the assembly)
const BLOCK = { y: 154, h: 196 };
const Y_TOP = 66, Y_BOT = 252;          // at the crown limit / at 0 m
// mud pipework: suction (tank 1 -> pumps) and discharge (pumps -> standpipe), return line (bell nipple -> shaker)
const SUCTION = "M1052 634 V651 Q1052 657 1046 657 H794 Q788 657 788 663 V710", SUCTION_1 = "M794 657 H566 Q560 657 560 663 V710";
const DISCHARGE_1 = "M530 732 H516 Q508 732 508 740 V751 Q508 759 500 759", DISCHARGE_2 = "M758 732 H724 Q716 732 716 740 V751 Q716 759 708 759 H500";
const STANDPIPE = "M500 759 H490 Q482 759 482 751 V722 Q482 714 474 714 H378 Q366 714 366 702 V356";
const RETURN = "M280 469 H340 Q350 469 350 479 V540 Q350 550 360 550 H522";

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

const val = (s, dp) => (s?.v == null ? (s?.text || '--') : fmt(s.v, dp ?? s.dp ?? 1));

function Reading({ x, y, w, h, label, s, color = TEXT, style = BOX, labelSize = 16, valueSize = 26, dp, note, accent }) {
    const v = val(s, dp);
    return <g className="dov-read">
        <rect x={x} y={y} width={w} height={h} rx="8" fill={style.fill} stroke={style.stroke} strokeWidth="1.6" />
        {accent && <rect x={x + 10} y={y + h - 4} width={w - 20} height="3" rx="1.5" fill={accent} />}
        <text x={x + w / 2} y={y + labelSize + 4} textAnchor="middle" className="dov-lbl" style={{ fontSize: labelSize }}>{label}</text>
        <text x={x + w / 2} y={y + h - 9} textAnchor="middle" className="dov-val" style={{ fill: color, fontSize: valueSize }}>{v}
            {v !== '--' && s.unit ? <tspan className="dov-unit" style={{ fill: color }} dx="4">{s.unit}</tspan> : null}</text>
        <title>{`${label}: ${v === '--' ? (s?.note || 'no live value') : `${v} ${s.unit || ''}`}${note ? ` - ${note}` : ''}`}</title>
    </g>;
}

/** Two readings in one panel (label above, value right-aligned), e.g. Hook Load + WOB, Rotary RPM + Torque. */
function PairPanel({ y, h, rows, valueSize = 28, labelSize = 16 }) {
    const half = h / 2;
    const row = (ry, label, r, color, dp) => {
        const v = val(r, dp);
        return <g key={label}>
            <text x="20" y={ry + labelSize + 8} className="dov-lbl" style={{ fontSize: labelSize }}>{label}</text>
            <text x="168" y={ry + half - 10} textAnchor="end" className="dov-val" style={{ fill: r?.text && r.v == null ? '#94a3b8' : color, fontSize: r?.text && r.v == null ? Math.min(valueSize, 24) : valueSize }}>{v}
                {v !== '--' && r.v != null && r.unit ? <tspan className="dov-unit" style={{ fill: color }} dx="4">{r.unit}</tspan> : null}</text>
            <title>{`${label}: ${r?.v == null ? (r?.note || 'no live value') : `${v} ${r.unit || ''}`}`}</title>
        </g>;
    };
    return <g className="dov-read">
        <rect x="8" y={y} width="168" height={h} rx="8" fill={BOX.fill} stroke={BOX.stroke} strokeWidth="1.6" />
        {row(y, ...rows[0])}
        <line x1="20" y1={y + half} x2="166" y2={y + half} stroke="#2f4656" strokeWidth="1.2" />
        {row(y + half, ...rows[1])}
    </g>;
}

/** Gas detector readout: name, live reading, unit; border/fill by alarm state. No reading -> "—" (never 0). */
function GasDisplay({ cx, cy, label, g, unit }) {
    const hh = g.state === 'HH', hi = g.state === 'H';
    const w = 74, h = 50, x = cx - w / 2, y = cy - h / 2;
    const fill = hh ? '#7f1d1d' : hi ? '#713f12' : '#0b161d';
    const edge = hh ? '#f87171' : hi ? '#fbbf24' : g.v == null ? '#3b4b59' : '#3d6b5a';
    return <g className="dov-gas">
        <rect x={x} y={y} width={w} height={h} rx="7" fill={fill} stroke={edge} strokeWidth="1.8" />
        <text x={cx} y={y + 18} textAnchor="middle" className="dov-gas-l">{label}</text>
        <text x={cx} y={y + 41} textAnchor="middle" className="dov-gas-v">{g.v == null ? '--' : fmt(g.v, unit === 'ppm' ? 0 : 1)}{g.v != null && <tspan dx="3" className="dov-gas-u">{unit}</tspan>}</text>
        {(hh || hi) && <text x={cx} y={y - 6} textAnchor="middle" className="dov-alarm">{g.label}</text>}
        <title>{`${label}: ${g.v == null ? 'no live reading (not zero)' : `${fmt(g.v, unit === 'ppm' ? 0 : 1)} ${unit} - ${g.label}`}. ${g.note || ''}`}</title>
    </g>;
}

const RAM_FILL = { OPEN: '#14532d', CLOSED: '#7c2d12', CONFLICT: '#7f1d1d', 'IN TRANSITION': '#713f12' };
function RamPlate({ y, r }) {
    return <g><rect x="221" y={y} width="86" height="38" rx="6" fill={RAM_FILL[r.state] || '#050f1a'} stroke="#43566a" strokeWidth="1.4" />
        <text x="264" y={y + 16} textAnchor="middle" className="dov-ram">{r.name}</text>
        <text x="264" y={y + 33} textAnchor="middle" className="dov-ramst">{r.state}</text><title>{r.note}</title></g>;
}

function TankWindow({ x, y, w, h, name, vol, cap, sub, demo, onEdit }) {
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
        <text x={x + w / 2} y={y + h * .56} textAnchor="middle" className="dov-tank-p">{lv ? fmt(lv.pct, 0) : '--'}<tspan className="dov-tank-u" dx="3">%</tspan></text>
        <text x={x + w / 2} y={y + h * (sub ? .9 : .84)} textAnchor="middle" className="dov-tank-v">{val(vol, 1)}{known ? <tspan className="dov-tank-u" dx="3">{vol.unit || 'm³'}</tspan> : null}</text>
        <title>{`${name}${name === 'TANK 1' ? ' (suction tank)' : ''}: ${known ? `${fmt(vol.v, 2)} ${vol.unit || 'm³'} (DAQ-10)` : (vol.note || 'no live volume')}. ${lv ? `Level ${fmt(lv.pct, 1)} % of ${fmt(cap, 1)} capacity${demo ? ' (demo capacity)' : ''}${lv.over ? ' - ABOVE the entered capacity, check the capacity value' : ''}.` : 'Level % not shown: no tank capacity set (double-click the tank to set it).'}`}</title>
    </g>;
}

const PP = { x: 430, y: 10, w: 684, h: 400 };
/** Generators -> breakers -> main busbar -> rig load, plus fleet totals. Live readings only; nothing when absent. */
function PowerPlant({ plant, diesel, demo }) {
    const fuel = dieselView(diesel);
    const xs = [505, 620, 735, 850], busY = 262, anyRun = plant.running > 0;
    const offline = plant.noData === GENERATORS.length;
    return <g className="dov-plant">
        <rect x={PP.x} y={PP.y} width={PP.w} height={PP.h} rx="12" fill="#0c1b27" stroke="#2f4656" strokeWidth="1.6" />
        <path d="M452 34 l8 -10 v7 h6 l-8 10 v-7 z" fill="#38bdf8" />
        <text x="476" y="41" className="dov-plant-title">{`POWER PLANT · ${demo ? 'SIMULATED' : 'LIVE'} SINGLE-LINE VIEW`}</text>
        <circle cx="1000" cy="36" r="5" fill={demo ? '#c084fc' : offline ? '#64748b' : '#34d399'} />
        <text x="1010" y="41" className="dov-plant-st" style={{ fill: demo ? '#d8b4fe' : offline ? '#94a3b8' : '#34d399' }}>{demo ? 'SIMULATED' : offline ? 'NO GEN DATA' : 'GEN DATA LIVE'}</text>
        {/* busbar and rig load */}
        <rect x="460" y={busY - 5} width="440" height="10" rx="5" fill={anyRun ? '#38bdf8' : '#334155'} />
        <text x="462" y={busY + 26} className="dov-plant-lbl">MAIN BUSBAR</text>
        <line x1="680" y1={busY + 5} x2="680" y2="318" stroke={anyRun ? '#38bdf8' : '#334155'} strokeWidth="4" className={anyRun ? 'dov-plant-flow' : ''} />
        <rect x="592" y="318" width="176" height="62" rx="10" fill="#0b1620" stroke={anyRun ? '#38bdf8' : '#3b4b59'} strokeWidth="1.6" />
        <text x="680" y="342" textAnchor="middle" className="dov-plant-lbl">RIG LOAD</text>
        <text x="680" y="370" textAnchor="middle" className="dov-plant-big">{plant.kw == null ? '--' : `${fmtKw(plant.kw)} kW`}</text>
        {plant.gens.map((g, i) => {
            const x = xs[i], on = isRunning(g.st), c = on ? g.color : '#475569';
            const feeding = on && g.st.code !== 'running_unloaded';      // no load reading on the busbar: the breaker is not claimed closed
            return <g key={g.id}>
                <text x={x} y="68" textAnchor="middle" className="dov-plant-kw" style={{ fill: on ? '#f8fafc' : '#94a3b8' }}>{fmtKw(g.kw)}<tspan className="dov-plant-u" dx="4">kW</tspan></text>
                {/* load % from the generator controller; bar only when a reading exists */}
                <text x={x - 44} y="89" className="dov-plant-lbl" style={{ fontSize: 11 }}>LOAD</text>
                <text x={x + 44} y="89" textAnchor="end" className="dov-plant-load" style={{ fill: g.load == null ? '#94a3b8' : g.load >= 90 ? '#f87171' : g.load >= 80 ? '#fbbf24' : '#f8fafc' }}>{g.load == null ? '--' : Math.round(g.load)}<tspan className="dov-plant-u" dx="2">%</tspan></text>
                <rect x={x - 44} y="94" width="88" height="6" rx="3" fill="#1e293b" />
                {g.load != null && <rect x={x - 44} y="94" width={88 * Math.max(0, Math.min(1, g.load / 100))} height="6" rx="3" fill={g.load >= 90 ? '#f87171' : g.load >= 80 ? '#fbbf24' : g.color} />}
                <circle cx={x - 30} cy="114" r="4.5" fill={g.st.color} />
                <text x={x - 21} y="118.5" className="dov-plant-st" style={{ fill: g.st.color }}>{g.st.short || g.st.label}</text>
                <circle cx={x} cy="160" r="33" fill="#0b1620" stroke={c} strokeWidth="2.6" />
                {on && <circle cx={x} cy="160" r="28.5" className="rg-gen" fill="none" stroke={g.color} strokeWidth="3" strokeDasharray="9 20.8" />}
                <text x={x} y="154" textAnchor="middle" className="dov-plant-g" style={{ fill: on ? g.color : '#94a3b8' }}>G</text>
                <path d={`M ${x - 12} 163 q 6 -9 12 0 t 12 0`} fill="none" stroke={on ? g.color : '#94a3b8'} strokeWidth="2.2" />
                <text x={x} y="183" textAnchor="middle" className="dov-plant-name" style={{ fontSize: 12 }}>{g.title}</text>
                <line x1={x} y1="193" x2={x} y2={busY - 5} stroke={feeding ? c : '#475569'} strokeWidth="4" className={feeding ? 'dov-plant-flow' : ''} />
                <rect x={x - 11} y="216" width="22" height="22" rx="3" fill={feeding ? g.color : '#0b1620'} stroke={feeding ? g.color : '#64748b'} strokeWidth="2" />
                <text x={x + 17} y="232" className="dov-plant-cb">{feeding ? 'CB CLOSED' : 'CB --'}</text>
                <title>{`${g.title}: ${g.st.label}${g.kw != null ? `, ${fmtKw(g.kw)} kW` : ''}${g.load != null ? `, load ${Math.round(g.load)} % (generator controller)` : ', load: no reading'}${g.kvar != null ? `, ${fmtKw(g.kvar)} kVAR` : ''}`}</title>
            </g>;
        })}
        {/* fleet totals */}
        {[
            [52, 'TOTAL ACTIVE POWER', plant.kw == null ? '--' : fmtKw(plant.kw), 'kW', TEXT, `sum of ${plant.kwN} reporting`],
            [140, 'TOTAL REACTIVE POWER', plant.kvar == null ? '--' : fmtKw(plant.kvar), 'kVAR', TEXT, ''],
            [228, 'GENERATORS RUNNING', `${plant.running}/${GENERATORS.length}`, '', TEXT, plant.noData ? `${plant.noData} without data` : ''],
            [316, 'DIESEL SINCE 06:00', fuel.value, 'L', TEXT, fuel.sub, fuel.tip],
        ].map(([y, l, v, u, c, sub, tip]) => <g key={l}>
            {tip && <title>{tip}</title>}
            <rect x="914" y={y} width="190" height="82" rx="9" fill="#0b1620" stroke={c} strokeOpacity=".45" strokeWidth="1.4" />
            <text x="926" y={y + 20} className="dov-plant-lbl" style={{ fontSize: 11.5, letterSpacing: '.06em' }}>{l}</text>
            <text x="926" y={y + 51} className="dov-plant-big" style={{ fill: c, fontSize: 28 }}>{v}{u && <tspan className="dov-plant-u" dx="6" style={{ fontSize: 16, fill: '#e2e8f0' }}>{u}</tspan>}</text>
            {sub && <text x="926" y={y + 71} className="dov-plant-sub" style={{ fontSize: 11.5 }}>{sub}</text>}
        </g>)}
    </g>;
}

function Flow({ d, color, on, reverse }) {
    return on ? <path d={d} className={`dov-flow${reverse ? ' rev' : ''}`} stroke={color} fill="none" /> : null;
}

export default function DrillingOverviewScene({ s, rams, gas, plant, diesel, rigName, slips, caps = {}, demo, onEditCaps }) {
    const blk = blockY(s.height.raw, s.crown.raw, Y_TOP, Y_BOT);
    const sy = useGlide(blk.y ?? BLOCK.y);                // crown limit: live Crownomatic, else the rig's 34 m
    const rot = rotationCycleSeconds(s.rpm.raw);
    const bit = bitPlacement(s.bitDepth.raw, s.holeDepth.raw);
    const { flowIn, flowOut, cuttings, pump1, pump2 } = sceneMotion({ rpm: s.rpm.raw, spm1: s.spm1.raw, spm2: s.spm2.raw, flowIn: s.flowIn.raw, flowOut: s.flowOut.raw, bitState: bit.state });
    const p1 = pumpStrokeSeconds(s.spm1.raw), p2 = pumpStrokeSeconds(s.spm2.raw);
    const tdBottom = sy + BLOCK.h - 6, blockTop = sy + 12;
    const reg = useMachinery({ stroke1: p1, stroke2: p2, turn: rot });
    const hoist = useHoist(s.height.raw, s);
    const drum = (sy - Y_TOP) * 6;                          // drum and sheaves turn with the block, both ways
    const bitKnown = bit.state !== 'unknown';
    const bitTop = useGlide(bitTopY(bit)) ?? 790;          // bit follows Bit Depth over the whole well (rig structure -> hole bottom)
    const heightTxt = s.height.v == null ? '--' : fmt(s.height.v, 2);
    const neck = sy + 92;                                  // gooseneck of the top drive
    const hose = `M366 358 C366 ${Math.min(330, neck + 60)} 344 ${neck} 300 ${neck}`;
    return <svg className="dov-scene" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Drilling overview">
        <defs>
            <pattern id="dov-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="9" stroke="#2a8f86" strokeWidth="2.5" /></pattern>
            <linearGradient id="dov-bgfill" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#0a1a2a" /><stop offset=".55" stopColor="#0c2130" /><stop offset="1" stopColor="#0d2430" /></linearGradient>
            <linearGradient id="dov-liquid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#14b8a6" stopOpacity=".85" /><stop offset="1" stopColor="#0f5f5a" stopOpacity=".95" /></linearGradient>
            <linearGradient id="dov-pipe" x1="0" x2="1"><stop offset="0" stopColor="#6f7a85" /><stop offset=".45" stopColor="#d5dbe1" /><stop offset="1" stopColor="#6f7a85" /></linearGradient>
        </defs>
        <RigDefs />
        <rect x="0" y="0" width={W} height={H} fill="url(#dov-bgfill)" />
        <ellipse cx="264" cy="300" rx="270" ry="360" fill="url(#rg-glow)" />
        {/* equipment, back to front */}
        <Ground />
        <Pipe d={RETURN} w={11} mud={flowOut && MUD.ret} />
        <Pipe d={STANDPIPE} mud={flowIn && MUD.pressure} />
        <Mast drum={drum} />
        <Pipe d={SUCTION} w={10} mud={pump2 && MUD.suction} />{pump1 && !pump2 && <Pipe d={SUCTION.slice(0, SUCTION.indexOf(' Q788'))} w={10} mud={MUD.suction} />}<Pipe d={SUCTION_1} w={10} mud={pump1 && MUD.suction} />
        <Pipe d={DISCHARGE_2} mud={pump2 && flowIn && MUD.pressure} /><Pipe d={DISCHARGE_1} mud={pump1 && flowIn && MUD.pressure} />
        <Pipe d="M640 611 H706" w={11} mud={flowOut && MUD.ret} /><Pipe d="M804 620 H852" w={11} /><Pipe d="M954 620 H1002" w={11} />
        <Shaker flowing={flowOut} cuttings={cuttings && flowOut} />
        <TankShell x={698} y={528} w={110} h={82} agitator /><TankShell x={848} y={528} w={112} h={82} agitator /><TankShell x={998} y={528} w={110} h={82} agitator />
        <TankShell x={991} y={706} w={98} h={86} />
        <MudPump x={530} y={692} id="stroke1" spm={s.spm1.raw} reg={reg} /><MudPump x={758} y={692} id="stroke2" spm={s.spm2.raw} reg={reg} />

        {/* drill lines crown -> block, drill pipe top drive -> rotary table (follow the block) */}
        {[-12, -4, 4, 12].map(o => <line key={o} x1={265 + o} y1="62" x2={265 + o} y2={blockTop} stroke="#c3cbd3" strokeOpacity=".75" strokeWidth="1.3" />)}
        {bitKnown && <rect x="256" y={FLOOR} width="13" height={Math.max(0, bitTop - FLOOR)} fill="url(#dov-pipe)" />}
        {tdBottom < FLOOR && <rect x="256" y={tdBottom} width="13" height={FLOOR - tdBottom} fill="url(#dov-pipe)" opacity={blk.y == null ? 0.4 : 1} />}
        <PipeMarks from={tdBottom} to={FLOOR} reg={reg} />
        <Slips code={slips?.code} />
        <BopStack rams={rams} />
        {/* rotary hose: standpipe -> top drive gooseneck (moves with the top drive) */}
        <path d={hose} stroke="#0b151c" strokeWidth="12" fill="none" strokeLinecap="round" />
        <path d={hose} stroke={flowIn ? MUD.pressure.core : '#33475a'} strokeWidth="8.5" fill="none" strokeLinecap="round" />
        <Flow on={flowIn} color={MUD.pressure.dash} d={hose} />
        <TravellingBlock y={sy} angle={drum} rotating={rot != null} known={blk.y != null} reg={reg} />
        {/* HEIGHT beside the block (same value that positions it) */}
        <line x1="296" y1={sy + 45} x2="323" y2={sy + 45} stroke="#e8edf2" strokeWidth="2" /><circle cx="296" cy={sy + 45} r="4" fill="#e8edf2" />
        <g className="dov-read"><rect x="323" y={sy + 12} width="98" height="60" rx="7" fill={NAVY.fill} stroke={NAVY.stroke} strokeWidth="1.6" />
            <text x="372" y={sy + 33} textAnchor="middle" className="dov-lbl" style={{ fontSize: 18 }}>HEIGHT</text>
            <text x="372" y={sy + 62} textAnchor="middle" className="dov-val" style={{ fontSize: 24 }}>{heightTxt}{heightTxt !== '--' && <tspan className="dov-unit" dx="4">m</tspan>}</text></g>

        {/* left readings  */}
        <PairPanel y={66} h={152} valueSize={36} labelSize={18} rows={[['Hook Load', s.hookLoad, TEXT], ['WOB', s.wob, TEXT]]} />
        <PairPanel y={228} h={152} valueSize={32} labelSize={18} rows={[['Rotary RPM', s.rpm, TEXT], ['Rotary Torque', s.torque, TEXT]]} />
        <GasDisplay cx={95} cy={432} label="LEL BN" g={gas.lelBN} unit="%LEL" />
        <GasDisplay cx={175} cy={432} label="H₂S BN" g={gas.h2sBN} unit="ppm" />
        {rams.map((r, i) => <RamPlate key={r.name} y={492 + i * 47.5} r={r} />)}
        <g className="dov-state">
            <text x="376" y="428" style={{ fill: '#94a3b8' }}>DRAWWORKS<tspan dx="7" style={{ fill: hoist === 'up' || hoist === 'down' ? '#7dd3fc' : '#94a3b8' }}>{{ up: '▲ HOISTING', down: '▼ LOWERING', hold: 'HOLDING' }[hoist] || '--'}</tspan></text>
            <text x="392" y="450" style={{ fill: '#94a3b8' }}>SLIPS<tspan dx="7" style={{ fill: slips?.code === 'SLIP_IN' ? '#34d399' : slips?.code === 'SLIP_OUT' ? '#7dd3fc' : '#94a3b8' }}>{{ SLIP_IN: 'IN', SLIP_OUT: 'OUT' }[slips?.code] || '--'}</tspan></text>
            <title>Drawworks direction from the change of block height; slips from the slips status</title>
        </g>

        {/* well: bit placement from Bit Depth vs Hole Depth (schematic) */}
        {flowOut && [[243.5, 12], [269.5, 12]].map(([x, w]) => <rect key={x} x={x} y="663" width={w} height="178" fill={MUD.ret.core} opacity=".85" />)}
        {flowIn && bitKnown && <rect x="259" y="663" width="7" height={Math.max(0, bitTop - 665)} fill={MUD.pressure.core} />}
        <Bit top={bitTop} known={bitKnown} reg={reg} />
        <Flow on={flowIn} color={MUD.pressure.dash} d={`M262.5 662 V${bitTop - 2}`} />
        <Flow on={flowOut} color={MUD.ret.dash} reverse d={`M248 ${bitTop + 30} V662`} />
        <Flow on={flowOut} color={MUD.ret.dash} reverse d={`M277 ${bitTop + 30} V662`} />
        {cuttings && [251, 274].map(x => <path key={x} className="rg-cuttings" d={`M${x} ${bitTop + 34} V664`} />)}
        {bit.state === 'inconsistent' && <text x="290" y="760" className="dov-warn">Bit depth &gt; hole depth</text>}
        <Reading x={56} y={760} w={160} h={62} label="Hole Depth" s={s.holeDepth} style={NAVY} labelSize={18} valueSize={26} dp={2} />
        <Reading x={300} y={760} w={156} h={62} label="Bit Depth" s={s.bitDepth} style={NAVY} labelSize={18} valueSize={26} dp={2} />

        {/* power plant: live single-line view (same data and rules as the Gen Set page) */}
        <PowerPlant plant={plant} diesel={diesel} demo={demo} />

        {/* process area */}
        <GasDisplay cx={553} cy={464} label="H₂S SS" g={gas.h2sSS} unit="ppm" />
        <GasDisplay cx={637} cy={464} label="LEL SS" g={gas.lelSS} unit="%LEL" />
        <Reading x={392} y={474} w={120} h={62} label="FLOW OUT" s={s.flowOut} labelSize={17} valueSize={26} dp={0} accent={MUD.ret.edge} note="return flow paddle, flowline before the shaker" />
        <Reading x={370} y={648} w={120} h={62} label="FLOW IN" s={s.flowIn} labelSize={17} valueSize={26} dp={0} accent={MUD.pressure.edge} note="measured, common pump discharge" />
        <g><rect x="798" y="430" width="217" height="48" rx="8" fill={BOX.fill} stroke={BOX.stroke} strokeWidth="1.6" />
            <text x="906" y="452" textAnchor="middle" className="dov-lbl" style={{ fontSize: 20, fill: TEXT }}>GAIN / LOSS <tspan className="dov-val" style={{ fontSize: 22 }} dx="6">{val(s.gainLoss, 2)}</tspan>{s.gainLoss.v != null && s.gainLoss.unit ? <tspan className="dov-unit" dx="4">{s.gainLoss.unit}</tspan> : null}</text>
            <text x="906" y="471" textAnchor="middle" className="dov-sub">{demo ? 'Simulated value' : s.gainLoss.unit ? 'DAQ-10 reported, active pits' : 'DAQ-10 reported - unit not verified'}</text>
            <title>{s.gainLoss.note || 'DAQ-10 GAIN_LSS register (not Flow In minus Flow Out).'}</title></g>
        <TankWindow x={698} y={528} w={110} h={82} name="TANK 3" vol={s.tank3} cap={caps.tank3} demo={demo} onEdit={onEditCaps} />
        <TankWindow x={848} y={528} w={112} h={82} name="TANK 2" vol={s.tank2} cap={caps.tank2} demo={demo} onEdit={onEditCaps} />
        <TankWindow x={998} y={528} w={110} h={82} name="TANK 1" vol={s.tank1} cap={caps.tank1} demo={demo} onEdit={onEditCaps} />
        <TankWindow x={991} y={706} w={98} h={86} name="TRIP TANK" vol={s.tripTank} cap={caps.tripTank} demo={demo} onEdit={onEditCaps} />
        {/* moving mud: suction, discharge, return */}
        <Flow on={pump1 || pump2} color={MUD.suction.dash} d={pump2 ? SUCTION : SUCTION.slice(0, SUCTION.indexOf(' Q788'))} />
        <Flow on={pump1} color={MUD.suction.dash} d={SUCTION_1} />
        <Flow on={pump1 && flowIn} color={MUD.pressure.dash} d={DISCHARGE_1} /><Flow on={pump2 && flowIn} color={MUD.pressure.dash} d={DISCHARGE_2} />
        <Flow on={flowIn} color={MUD.pressure.dash} d={STANDPIPE} />
        <Flow on={flowOut} color={MUD.ret.dash} d={RETURN} />
        {/* mud colour key */}
        {[[800, 'SUCTION', MUD.suction], [882, 'PRESSURE', MUD.pressure], [978, 'RETURN', MUD.ret]].map(([x, n, m]) => <g key={n} className="dov-key"><rect x={x} y="672" width="12" height="6" rx="3" fill={m.edge} /><text x={x + 16} y="679">{n}</text></g>)}
        {/* pump readouts (independent; stop at 0 SPM or without live data) */}
        {[[s.spm1, 530, 'MP1'], [s.spm2, 758, 'MP2']].map(([sp, x, n]) => <g key={n}>
            <rect x={x} y="765" width="144" height="40" rx="7" fill={BOX.fill} stroke={BOX.stroke} strokeWidth="1.6" />
            <text x={x + 10} y="782" className="dov-lbl" style={{ fontSize: 15, fill: TEXT, fontWeight: 700 }}>{n}</text>
            {sp.raw != null && <g>
                <circle cx={x + 15} cy="794" r="4" fill={sp.raw > 0 ? '#34d399' : '#64748b'} />
                <text x={x + 23} y="798.5" className="dov-state" style={{ fontSize: 12, fill: sp.raw > 0 ? '#34d399' : '#94a3b8' }}>{sp.raw > 0 ? 'RUN' : 'STOP'}</text>
            </g>}
            <text x={x + 134} y="793" textAnchor="end" className="dov-pv" style={{ fontSize: 24 }}>{val(sp, 0)}<tspan className="dov-unit" dx="4">spm</tspan></text>
            <title>{`${n}: ${val(sp, 0)} SPM. Per-pump discharge pressure is not on the DAQ-10 - pump pressure (standpipe) is shown in the bottom strip.`}</title></g>)}
        <g className="dov-totals"><rect x="466" y="808" width="534" height="54" rx="8" fill={BOX.fill} stroke={BOX.stroke} strokeWidth="1.6" />
            {[
                [555, 'Total SPM', val(s.totSpm, 0), s.totSpm.v != null ? 'spm' : '', TEXT, 'DAQ-10 TOT_SPM'],
                [733, 'Total Strokes', s.totStrokes.v == null ? '--' : fmt(s.totStrokes.v, 0), '', TEXT, 'DAQ-10 TOT_STRK counter as reported by the PLC (not summed from SPM).'],
                [911, 'Pump Pressure', val(s.spp, 0), s.spp.v != null && s.spp.unit ? s.spp.unit : '', TEXT, `Pump pressure = standpipe pressure (DAQ-10 STP_PRS), the common discharge of both pumps.${s.spp.v == null ? ` ${s.spp.note || 'No live value.'}` : ''}`],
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
