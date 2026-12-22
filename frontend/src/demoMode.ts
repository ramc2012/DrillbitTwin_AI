import { useSearchParams } from 'react-router-dom';

export function useDemoMode() {
    const [params, setParams] = useSearchParams();
    const enabled = params.get('demo') !== '0';
    const setEnabled = (next) => {
        const updated = new URLSearchParams(params);
        if (next) updated.set('demo', '1');
        else updated.set('demo', '0');
        setParams(updated, { replace: true });
    };
    return { enabled, setEnabled };
}

export function demoEnergyData(timestamp = Date.now()) {
    const phase = timestamp / 60000;
    const output = (base, swing) => Math.round((base + Math.sin(phase / 3) * swing) * 10) / 10;
    const generators = [360, 335, 280, 120].map((power, index) => ({
        active_power_in_use: output(power, 18 + index * 3),
        react_power_in_use: output(70 + index * 8, 5),
        speed: output(1500 + index * 20, 8),
        average_current: output(420 + index * 22, 12),
        coolant_temp: output(82 + index * 2, 1),
        oil_pressure: output(64 - index, 1),
        fuel_consumption: output(18 + index * 2, 1),
        fuel_level: 420 - index * 38,
        run_hours: 1450 + index * 210,
        power_factor: 0.92,
        online: 1,
        rated_power_kw: 600,
    }));
    const totalPower = generators.reduce((sum, generator) => sum + generator.active_power_in_use, 0);
    return {
        _demo: true,
        gs1: generators[0], gs2: generators[1], gs3: generators[2], gs4: generators[3],
        power_pack: { total_active_power_in_use: totalPower, total_apparant_power_in_use: totalPower / 0.92, total_reactive_power_in_use: 320, number_of_engine_online: 4 },
        timestamp,
    };
}

export function demoEnergyTrends(timestamp = Date.now()) {
    return Array.from({ length: 24 }, (_, index) => ({ hour: `${String(index).padStart(2, '0')}:00`, powerKw: 950 + Math.sin(index / 2.8) * 90 + index * 4 }));
}

export function demoEnergyOverview() {
    return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, index) => ({ day, mwh: 19 + index * 0.8 }));
}

export function demoEfficiencyTrend() {
    return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, index) => ({ day, efficiency: 3.8 + index * 0.08, fuel: 2700 + index * 80 }));
}

export function demoCorrelation() {
    return ['Drilling', 'Connection', 'Tripping', 'Circulation', 'Idle'].map((name, index) => ({ name, x: index + 1, y: 0.12 + index * 0.03, z: 360, color: ['#3B82F6', '#06B6D4', '#F59E0B', '#8B5CF6', '#84CC16'][index], mwLabel: `${(0.12 + index * 0.03).toFixed(2)} MW` }));
}
