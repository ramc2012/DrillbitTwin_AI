import React from 'react';
import { AlertTriangle as TriangleAlert, CircleDot, CircleOff, CircleSlash, HelpCircle as CircleHelp } from 'lucide-react';
import { GENERATORS, genState, isRunning } from '../pages/powerPlant';
import { verifiedPressure } from '../bopPressure';
import { useBopOpcUa } from '../hooks/useBopOpcUa';
import './rigTiles.css';

// Tiles shared by the Rig Overview and the Drillbit Twin page. One rule for all of them: a state is shown only when the
// equipment reports it. No reading is its own state ("No data"), never "off", never zero.

const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const whole = (v) => (v == null ? '--' : Math.round(v).toLocaleString());

/** One generator from the live payload: its own slot (gs1..gs4), or the older flat PP<n>_RPM register. */
export function powerPackFrom(data, index) {
    const g = GENERATORS[index];
    const slot = data?.[g.id] && typeof data[g.id] === 'object' ? data[g.id] : null;
    const flatRpm = finite(data?.[`PP${index + 1}_RPM`]);
    if (!slot && flatRpm != null) {
        return { rpm: flatRpm, load: null, state: genState({ online: flatRpm > 500 ? 1 : 0 }) };
    }
    return { rpm: finite(slot?.speed), load: finite(slot?.load_percent), state: genState(slot) };
}

const STATE_ICONS = { running_loaded: CircleDot, running_low_load: TriangleAlert, running_unloaded: CircleDot, stopped: CircleOff, unknown: CircleHelp };

export function PowerPackTiles({ data, onOpen }: { data?: any; onOpen?: (...args: any[]) => void }) {
    return <div className="rt-grid rt-grid-2">
        {GENERATORS.map((g, i) => {
            const { rpm, load, state } = powerPackFrom(data, i);
            const Icon = STATE_ICONS[state.code] || CircleHelp;
            return <button type="button" key={g.id} className={`rt-tile rt-pack ${isRunning(state) ? 'is-on' : ''}`} style={{ '--state': state.color }}
                onClick={() => onOpen(i + 1)} title={state.why || state.label} aria-label={`Power pack ${i + 1}: ${state.label}`}>
                <span className="rt-head"><b>PP{i + 1}</b><span className="rt-state"><Icon size={13} aria-hidden="true" />{state.short}</span></span>
                <span className="rt-pair"><span><strong>{whole(rpm)}</strong><small>rpm</small></span><span><strong>{whole(load)}</strong><small>%<span className="rt-word"> load</span></small></span></span>
                <span className="rt-track" aria-hidden="true">{load != null && <i style={{ width: `${Math.max(0, Math.min(100, load))}%` }} />}</span>
            </button>;
        })}
    </div>;
}

const RAMS = [['Pipe ram', 'pipe'], ['Blind ram', 'blind'], ['Annular', 'annular']];
const PRESSURES = [['Annular', ['AnnularPressure']], ['Accumulator', ['AccumulatorPressure', 'AccumulatorPress']], ['Manifold', ['ManifoldPressure', 'ManifoldPress']]];

export function BopTiles({ data, unitFor, valueFor, onUnit }: { data?: any; unitFor?: any; valueFor?: any; onUnit?: (...args: any[]) => void }) {
    const opc = useBopOpcUa();
    const positions = opc?.positions || {};
    const readings = PRESSURES.map(([, keys]) => finite(opc?.pressures?.[keys[0]]) ?? verifiedPressure(data, keys)?.value ?? null);
    const nothing = readings.every(v => v == null) && RAMS.every(([, key]) => !positions[key]);
    return <div className="rt-bop">
        <div className="rt-grid rt-grid-3">
            {RAMS.map(([label, key]) => <div key={key} className="rt-tile"><span className="rt-label">{label}</span>
                <span className={`rt-position ${positions[key] ? '' : 'is-none'}`}>{positions[key] || '--'}</span></div>)}
            {PRESSURES.map(([label]: any, i) => {
                const key = `BOP_${label.toUpperCase()}`;
                return <div key={label} className="rt-tile"><span className="rt-label">{label}</span>
                    <span className={`rt-reading ${readings[i] == null ? 'is-none' : ''}`}><strong>{whole(readings[i] == null ? null : valueFor(key, readings[i], 'psi'))}</strong>
                        <button type="button" onClick={() => onUnit(key)} title="Change unit">{unitFor(key, 'psi')}</button></span></div>;
            })}
        </div>
        {nothing && <p className="rt-note"><CircleSlash size={13} aria-hidden="true" />No BOP sensor is reporting</p>}
    </div>;
}

export function PumpTile({ id, spm, valueClass, onClick }: { id?: any; spm?: any; valueClass?: any; onClick?: (...args: any[]) => void }) {
    const reading = finite(spm);
    const state: any = reading == null ? ['none', 'No data', CircleHelp] : reading > 0 ? ['on', 'Running', CircleDot] : ['off', 'Stopped', CircleOff];
    const Icon = state[2];
    return <div className={`rt-pump is-${state[0]} ${onClick ? 'cursor-pointer' : ''}`} onClick={onClick}>
        <span className="rt-pump-name"><b>Pump {id}</b><span><Icon size={14} aria-hidden="true" />{state[1]}</span></span>
        <span className="rt-pump-value"><strong className={valueClass}>{whole(reading)}</strong><small>spm</small></span>
    </div>;
}
