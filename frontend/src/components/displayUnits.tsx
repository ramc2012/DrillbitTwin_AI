import React from 'react';

export const UNIT_PREFERENCE_KEY = 'drillingTwinUnits_v1';
const UNIT_FAMILIES = {
    pressure: [{ unit: 'psi', factor: 1 }, { unit: 'bar', factor: 1 / 14.5037738 }, { unit: 'kPa', factor: 6.89475729 }],
    length: [{ unit: 'm', factor: 1 }, { unit: 'ft', factor: 3.280839895 }],
    rate: [{ unit: 'm/hr', factor: 1 }, { unit: 'ft/hr', factor: 3.280839895 }],
    load: [{ unit: 'ton', factor: 1 }, { unit: 'klbf', factor: 2.20462262 }],
    flow: [{ unit: 'L/min', factor: 1 }, { unit: 'gpm', factor: 0.264172052 }],
    torque: [{ unit: 'ft-lbf', factor: 1 }, { unit: 'kN·m', factor: 1 / 737.562149 }],
    volume: [{ unit: 'm³', factor: 1 }, { unit: 'bbl', factor: 6.28981077 }],
};

const normalizeUnit = unit => String(unit || '').toLowerCase().replaceAll(' ', '').replace('m3', 'm³').replace('lpm', 'l/min').replace('m/h', 'm/hr').replace('ft/h', 'ft/hr').replace('knm', 'kn·m');

export function getUnitFamily(unit) {
    const normalized = normalizeUnit(unit);
    if (['psi', 'bar', 'kpa'].includes(normalized)) return UNIT_FAMILIES.pressure;
    if (['m', 'ft'].includes(normalized)) return UNIT_FAMILIES.length;
    if (['m/hr', 'ft/hr'].includes(normalized)) return UNIT_FAMILIES.rate;
    if (['ton', 'tons', 't', 'klbf'].includes(normalized)) return UNIT_FAMILIES.load;
    if (['l/min', 'gpm'].includes(normalized)) return UNIT_FAMILIES.flow;
    if (['m³', 'bbl'].includes(normalized)) return UNIT_FAMILIES.volume;
    if (['ft-lbf', 'kn·m'].includes(normalized)) return UNIT_FAMILIES.torque;
    return [];
}

export function convertUnitValue(value, sourceUnit, targetUnit) {
    if (value == null || value === '' || !Number.isFinite(Number(value)) || !targetUnit) return value;
    const family = getUnitFamily(sourceUnit);
    const source = family.find(option => normalizeUnit(option.unit) === normalizeUnit(sourceUnit));
    const target = family.find(option => normalizeUnit(option.unit) === normalizeUnit(targetUnit));
    if (!source || !target) return Number(value);
    return Number(value) / source.factor * target.factor;
}

export function readDisplayUnitPreferences() {
    try {
        const saved = JSON.parse(localStorage.getItem(UNIT_PREFERENCE_KEY) || '{}');
        return saved && typeof saved === 'object' ? saved : {};
    } catch { return {}; }
}

export function saveDisplayUnitPreference(key, unit) {
    const preferences = readDisplayUnitPreferences();
    preferences[key] = unit;
    localStorage.setItem(UNIT_PREFERENCE_KEY, JSON.stringify(preferences));
    window.dispatchEvent(new CustomEvent('twin_unit_changed', { detail: preferences }));
}

export function DisplayUnitMenu({ sourceUnit, value, onChange, onClose }: { sourceUnit?: any; value?: any; onChange?: (...args: any[]) => void; onClose?: (...args: any[]) => void }) {
    const options = getUnitFamily(sourceUnit);
    if (options.length < 2) return null;
    return <div className="absolute right-2 top-2 z-40 min-w-28 rounded-lg border border-cyan-500/40 bg-[#07111d] p-2 shadow-2xl" onClick={event => event.stopPropagation()}>
        <label className="mb-1 block text-[9px] font-black uppercase tracking-wider text-slate-400">Display unit</label>
        <select autoFocus value={value || sourceUnit} onChange={event => { onChange(event.target.value); onClose?.(); }} onBlur={onClose} className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs font-bold text-cyan-200 outline-none focus:border-cyan-400">
            {options.map(option => <option key={option.unit} value={option.unit}>{option.unit}</option>)}
        </select>
    </div>;
}
