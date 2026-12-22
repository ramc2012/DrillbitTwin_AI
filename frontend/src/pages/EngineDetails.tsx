import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronLeft, CircleDot, CircleOff, HelpCircle } from 'lucide-react';
import { getRigData } from '../api';
import GeneratorAnalytics, { GeneratorSelector } from './GeneratorAnalytics';
import PowerPackTrends from '../components/PowerPackTrends';
import { finite, show } from '../components/StackedTrends';
import { RUNNING_STATES, STATE_VIEW } from './powerPlant';
import './EngineDetails.css';

function extractEngineData(id, rawData) {
    // Each power pack publishes under its own slot (gs1..gs4), written by the edge server from
    // that controller alone. The flat PP<n>_ names below are kept as a fallback for a rig whose
    // generator data still arrives that way.
    const slot = rawData?.[`gs${id}`] || null;
    const prefix = `PP${id}_`;
    const fromSlot = (slotKey, flatKey) => {
        const value = slot ? slot[slotKey] : undefined;
        if (value !== undefined && value !== null) return value;
        return rawData?.[`${prefix}${flatKey}`] ?? null;
    };
    const data = {
        RPM: fromSlot('speed', 'RPM'),
        OilPressure: fromSlot('oil_pressure_kpa', 'OilPressure'),
        CoolantTemp: fromSlot('coolant_temp', 'CoolantTemp'),
        ExhaustTemp: fromSlot('exhaust_temp', 'ExhaustTemp'),
        OilTemperature: fromSlot('oil_temp', 'OilTemperature'),
        FuelRate: fromSlot('fuel_rate', 'FuelRate'),
        RunHours: fromSlot('run_hours', 'RunHours'),
        LoadPercent: fromSlot('load_percent', 'LoadPercent'),
        InstFuelCons: fromSlot('fuel_rate', 'InstFuelCons'),
        TotalFuelCons: fromSlot('fuel_consumption', 'TotalFuelCons'),
        TotalPercentKW: fromSlot('load_percent', 'TotalPercentKW'),
        kWOutput: fromSlot('active_power_in_use', 'kWOutput'),
        TotalReactivePow: fromSlot('react_power_in_use', 'TotalReactivePow'),
        OverallPowerFact: fromSlot('power_factor', 'OverallPowerFact'),
        PedalPosition: rawData?.[`${prefix}PedalPosition`] ?? null,
        FuelPressure: rawData?.[`${prefix}FuelPressure`] ?? null,
        FuelTemp: rawData?.[`${prefix}FuelTemp`] ?? null,
        BatteryVoltage: fromSlot('battery_voltage', 'BatteryVoltage'),
        CoolantLevel: rawData?.[`${prefix}CoolantLevel`] ?? null,   // not on the CAT register set
        FuelLevel: fromSlot('fuel_level', 'FuelLevel'),
        _state: slot?._state ?? null,
        _state_label: slot?._state_label ?? null,
        _why: slot?._why ?? null,
        _connected: slot?._connected ?? null,
    };
    // An engine without its own readings shows none. Engine 1 used to borrow the unprefixed RPM, which on this rig is the
    // speed of the drill string.
    return data;
}

// percent: true draws a level bar. Other channels have no approved limits, so no bar suggests one.
const CHANNELS = [
    { key: 'RPM', label: 'Engine speed', unit: 'rpm', digits: 0 },
    { key: 'LoadPercent', label: 'Engine load', unit: '%', digits: 1, percent: true },
    { key: 'OilPressure', label: 'Oil pressure', unit: 'kPa', digits: 0 },
    { key: 'OilTemperature', label: 'Oil temperature', unit: '°C', digits: 0 },
    { key: 'CoolantTemp', label: 'Coolant temperature', unit: '°C', digits: 0 },
    { key: 'BatteryVoltage', label: 'Battery voltage', unit: 'V', digits: 1 },
    { key: 'FuelLevel', label: 'Fuel level', unit: '%', digits: 0, percent: true },
    { key: 'FuelRate', label: 'Fuel rate', unit: 'L/h', digits: 1 },
    { key: 'TotalFuelCons', label: 'Total fuel used', unit: 'L', digits: 1 },
    { key: 'FuelTemp', label: 'Fuel temperature', unit: '°C', digits: 0 },
    { key: 'CoolantLevel', label: 'Coolant level', unit: '%', digits: 0, percent: true },
    { key: 'PedalPosition', label: 'Accelerator pedal', unit: '%', digits: 0, percent: true },
];

function Reading({ channel, value }: { channel?: any; value?: any }) {
    return <article className="eng-card">
        <h3>{channel.label}</h3>
        <p><strong>{show(value, channel.digits)}</strong><span>{channel.unit}</span></p>
        {channel.percent && <div className="eng-level" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(100, finite(value) ?? 0))}%` }} /></div>}
    </article>;
}

export default function EngineDetails() {
    const { id = '1' } = useParams();
    const [reading, setReading] = useState(null);      // null until the first answer

    useEffect(() => {
        let active = true;
        setReading(null);
        const load = async () => { const raw = await getRigData(); if (active) setReading(extractEngineData(id, raw || {})); };
        load();
        const interval = setInterval(load, 2000);
        return () => { active = false; clearInterval(interval); };
    }, [id]);

    const engine = reading || {};
    // The edge server decides the operating state; this page reports it rather than deciding again.
    const state = STATE_VIEW[engine._state] ? engine._state : 'unknown';
    const running = RUNNING_STATES.includes(state);
    const view = STATE_VIEW[state];
    const Icon = running ? CircleDot : state === 'stopped' ? CircleOff : HelpCircle;
    const reported = CHANNELS.filter(c => finite(engine[c.key]) !== null);
    const silent = CHANNELS.filter(c => finite(engine[c.key]) === null);
    return <div className="eng-page">
        <header className="eng-head">
            <Link to="/enertwin" className="eng-back"><ChevronLeft size={16} aria-hidden="true" />Energy</Link>
            <h1>Power Pack {id}</h1>
            <GeneratorSelector current={id} />
            <span className="eng-state" style={{ '--state': view.color }} title={engine._why || undefined}><Icon size={17} aria-hidden="true" />{engine._state_label || (!reading ? 'Loading' : state === 'unknown' ? 'No data' : view.label)}</span>
            <dl><div><dt>Active power</dt><dd>{show(engine.kWOutput)} <small>kW</small></dd></div>
                <div><dt>Load</dt><dd>{show(engine.LoadPercent, 1)} <small>%</small></dd></div>
                <div><dt>Run hours</dt><dd>{show(engine.RunHours, 1)} <small>h</small></dd></div></dl>
        </header>
        <div className="eng-body">
            <div>
                {reported.length ? <div className="eng-cards">{reported.map(c => <Reading key={c.key} channel={c} value={engine[c.key]} />)}</div>
                    : <p className="eng-empty">{reading ? 'No live reading from this power pack.' : 'Loading…'}</p>}
                {!!silent.length && !!reported.length && <p className="eng-silent"><b>Not reported by this controller:</b> {silent.map(c => c.label.toLowerCase()).join(', ')}.</p>}
                <GeneratorAnalytics id={id} color={view.color} />
            </div>
            <PowerPackTrends id={id} />
        </div>
    </div>;
}
