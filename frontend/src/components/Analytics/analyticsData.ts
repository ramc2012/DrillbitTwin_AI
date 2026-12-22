import { activityState, numeric, withHistoryGaps } from '../../telemetry';
export { numeric } from '../../telemetry';
export const FIELDS = {
    wellDepth: ['drilling.hole_depth', 'Well Depth', 'm'], bitDepth: ['drilling.bit_depth', 'Bit Depth', 'm'],
    rop: ['drilling.rop', 'ROP', 'm/hr'], wob: ['drilling.wob', 'WOB', 't'],
    hookLoad: ['drawworks.hook_load', 'Hookload', 't'], rpm: ['htd.rpm', 'Top Drive RPM', 'rpm'],
    torque: ['htd.torque', 'Torque', 'kNm'], htdTorqueNm: ['htd.torque_nm', 'Top Drive Torque', 'kNm', .001],
    spp: ['mudpump.pressure', 'SPP', 'psi'],
    flowIn: ['mudpump.flow_in', 'Flow In', 'gpm'], returnFlow: ['mudpump.flow_out', 'Return Flow', '%'],
    tongTorque: ['tong.torque', 'Tong Torque (unverified calibration)', 'ft-lbf'],
    pump1: ['mudpump.pump1', 'Pump 1 SPM', 'spm'], pump2: ['mudpump.pump2', 'Pump 2 SPM', 'spm'],
    spm: ['mudpump.spm', 'Total SPM', 'spm'], blockPosition: ['drawworks.block_position', 'Block Position', 'm'],
    blockSpeed: ['drawworks.block_speed', 'Block Speed', 'm/s'], stringRpm: ['drilling.rpm', 'String Speed', 'rpm'],
    tankVolume: ['fluid.total_tank_volume', 'Reported Total Volume', 'm3'], gainLoss: ['fluid.tank_gain_loss', 'Gain / Loss', 'm3'],
    tank1: ['fluid.tank_1', 'Tank 1', 'm3'], tank2: ['fluid.tank_2', 'Tank 2', 'm3'],
    tank3: ['fluid.tank_3', 'Tank 3', 'm3'], tank4: ['fluid.tank_4', 'Tank 4', 'm3'],
    fuelRate: ['cat_engine.fuel_rate', 'Fuel Rate', 'L/hr'], engineLoad: ['cat_engine.load', 'Engine Load', '%'],
    gs1Fuel: ['gs1.fuel_rate', 'GS-1 Fuel', 'L/hr'], gs2Fuel: ['gs2.fuel_rate', 'GS-2 Fuel', 'L/hr'],
    gs3Fuel: ['gs3.fuel_rate', 'GS-3 Fuel', 'L/hr'], gs4Fuel: ['gs4.fuel_rate', 'GS-4 Fuel', 'L/hr'],
    gs1Power: ['gs1.active_power_in_use', 'GS-1 Power', 'kW'], gs2Power: ['gs2.active_power_in_use', 'GS-2 Power', 'kW'],
    gs3Power: ['gs3.active_power_in_use', 'GS-3 Power', 'kW'], gs4Power: ['gs4.active_power_in_use', 'GS-4 Power', 'kW'],
};
export function readAnalyticsValues(payload: any = {}) {
    const values = Object.fromEntries(Object.entries(FIELDS).map(([key, [path, , , scale = 1]]: any) => {
        const [group, field] = path.split('.');
        const value = payload._unverified?.includes(key) ? null : numeric(payload[group]?.[field]);
        return [key, value == null ? null : value * scale];
    }));
    const generatorFuel = ['gs1Fuel', 'gs2Fuel', 'gs3Fuel', 'gs4Fuel']
        .map(key => values[key])
        .filter(value => value != null);
    if (values.fuelRate == null && generatorFuel.length === 4) values.fuelRate = generatorFuel.reduce((sum, value) => sum + value, 0);
    if (values.torque == null && values.htdTorqueNm != null) values.torque = values.htdTorqueNm;
    return { ...values, operationMode: numeric(payload.drilling?.operation_mode) };
}
export function normalizeHistory(rows) {
    return (Array.isArray(rows) ? rows : []).map(row => {
        const normalized: any = {
        timestamp: row.timestamp == null ? Date.parse(row.time || '') : Number(row.timestamp),
        _interval_ms: row._interval_ms,
        operationMode: numeric(row.drilling?.operation_mode ?? row['drilling.operation_mode']),
        ...Object.fromEntries(Object.entries(FIELDS).map(([key, [path, , , scale = 1]]: any) => {
            const value = row._unverified?.includes(key) ? null : numeric(row[path]);
            return [key, value == null ? null : value * scale];
        })),
        };
        if (normalized.torque == null && normalized.htdTorqueNm != null) normalized.torque = normalized.htdTorqueNm;
        return normalized;
    }).filter(row => Number.isFinite(row.timestamp)).sort((a, b) => a.timestamp - b.timestamp);
}
export function sampleToTrend(sample) {
    const raw = sample?._meta?.ts ?? sample?.timestamp;
    const timestamp = typeof raw === 'number' ? raw : Date.parse(raw);
    return { timestamp, _interval_ms: sample?._interval_ms, ...readAnalyticsValues(sample) };
}
export function mergeTrend(previous, incoming, now = Date.now(), windowMs = 7200000, startMs = null) {
    const rows = new Map();
    const cutoff = Number.isFinite(startMs) ? startMs : now - windowMs;
    [...previous, ...incoming].forEach(row => {
        if (!row._gap && row.timestamp >= cutoff && row.timestamp <= now) rows.set(row.timestamp, row);
    });
    return withHistoryGaps([...rows.values()].sort((a, b) => a.timestamp - b.timestamp));
}

// Keep the complete selected history window for analysis, but avoid mounting thousands
// of SVG points in every chart when the live feed updates every few seconds.
export function downsampleTrend(rows = [], maxPoints = 240) {
    if (!Array.isArray(rows) || rows.length <= maxPoints) return rows;
    const required = new Set([0, rows.length - 1]);
    rows.forEach((row, index) => {
        if (!row._gap) return;
        required.add(index);
        if (index > 0) required.add(index - 1);
        if (index + 1 < rows.length) required.add(index + 1);
    });
    const budget = Math.max(0, maxPoints - required.size);
    for (let index = 0; index < budget; index += 1) {
        required.add(Math.round((index + 1) * (rows.length - 1) / (budget + 1)));
    }
    return [...required].sort((a, b) => a - b).map(index => rows[index]);
}

export const finiteValues = (rows, key) => (Array.isArray(rows) ? rows : [])
    .map(row => numeric(row?.[key]))
    .filter(value => value != null);

export const average = (rows, key) => {
    const values = finiteValues(rows, key);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
};

export const maximum = (rows, key) => {
    const values = finiteValues(rows, key);
    return values.length ? Math.max(...values) : null;
};

export const delta = (rows, key) => {
    const values = (Array.isArray(rows) ? rows : [])
        .filter(row => numeric(row?.[key]) != null)
        .map(row => numeric(row[key]));
    return values.length > 1 ? Math.max(0, values[values.length - 1] - values[0]) : null;
};

export const trendSlope = (rows, key) => {
    const points = (Array.isArray(rows) ? rows : [])
        .map(row => ({ t: numeric(row?.timestamp), v: numeric(row?.[key]) }))
        .filter(point => point.t != null && point.v != null);
    if (points.length < 3) return null;
    const first = points[0];
    const last = points[points.length - 1];
    const hours = (last.t - first.t) / 3600000;
    return hours > 0 ? (last.v - first.v) / hours : null;
};

export function inferRigState(row: any = {}) {
    return activityState(row.operationMode);
}

export function summarizeTrend(rows = []) {
    const ordered = [...rows].filter(row => Number.isFinite(row.timestamp)).sort((a, b) => a.timestamp - b.timestamp);
    const entries = trendActivityEntries(ordered);
    const intervals = entries.reduce((map, entry) => {
        const existing = map.get(entry.code) || { code: entry.code, label: entry.label, productive: entry.productive, durationSec: 0 };
        existing.durationSec += entry.durationSec;
        map.set(entry.code, existing);
        return map;
    }, new Map());
    const totalSec = [...intervals.values()].reduce((sum, state) => sum + state.durationSec, 0);
    const productiveSec = null;
    return {
        totalSec,
        productiveSec,
        distribution: [...intervals.values()].sort((a, b) => b.durationSec - a.durationSec),
        avgRop: average(ordered, 'rop'),
        maxRop: maximum(ordered, 'rop'),
        drilledDepth: delta(ordered, 'wellDepth'),
        avgWob: average(ordered, 'wob'),
        avgRpm: average(ordered, 'rpm'),
        avgTorque: average(ordered, 'torque'),
        avgSpp: average(ordered, 'spp'),
        avgHookLoad: average(ordered, 'hookLoad'),
        avgBlockSpeed: average(ordered, 'blockSpeed'),
        ropSlope: trendSlope(ordered, 'rop'),
        torqueSlope: trendSlope(ordered, 'torque'),
        sppSlope: trendSlope(ordered, 'spp')
    };
}

export function trendActivityEntries(rows = []) {
    const ordered = [...rows].filter(row => Number.isFinite(row.timestamp)).sort((a, b) => a.timestamp - b.timestamp);
    const entries = [];
    for (let i = 1; i < ordered.length; i += 1) {
        const previous = ordered[i - 1];
        const current = ordered[i];
        const seconds = Math.max(0, (current.timestamp - previous.timestamp) / 1000);
        if (!seconds) continue;
        const state = previous._gap || seconds > Math.max(10, (current._interval_ms || 0) / 1000 * 1.5)
            ? { code: 'UNKNOWN', label: 'Unknown / data gap', productive: null } : inferRigState(previous);
        const prior = entries[entries.length - 1];
        if (prior && prior.code === state.code && prior.rawCode === state.rawCode && prior.label === state.label) {
            prior.durationSec += seconds;
            prior.end = new Date(current.timestamp).toISOString();
        } else {
            entries.push({
                ...state,
                start: new Date(previous.timestamp).toISOString(),
                end: new Date(current.timestamp).toISOString(),
                durationSec: seconds
            });
        }
    }
    return entries;
}

export function bestRopWindow(rows = []) {
    return [...rows]
        .filter(row => numeric(row.rop) != null && numeric(row.wob) != null && numeric(row.rpm) != null)
        .sort((a, b) => numeric(b.rop) - numeric(a.rop))[0] || null;
}

export function deviationStatus(current, baseline, warningPct = 15, criticalPct = 30) {
    const now = numeric(current);
    const base = numeric(baseline);
    if (now == null || base == null || Math.abs(base) < 1e-9) return { deviation: null, status: 'HISTORICAL DATA REQUIRED' };
    const deviation = ((now - base) / Math.abs(base)) * 100;
    const level = Math.abs(deviation) >= criticalPct ? 'CRITICAL' : Math.abs(deviation) >= warningPct ? 'WATCH' : 'NORMAL';
    return { deviation, status: level };
}

export function generateAnalyticsDemoPayload(timestamp = Date.now()) {
    const seconds = timestamp / 1000;
    const travel = (Math.sin(seconds / 18) + 1) / 2;
    const ropPulse = (Math.sin(seconds / 23) + 1) / 2;
    const blockPosition = 30000 * travel;
    const drilling = travel > 0.28 && travel < 0.82;
    const blockSpeed = Math.cos(seconds / 18) * 850;
    const rop = drilling ? 18 + ropPulse * 10 : 0.4 + ropPulse * 1.4;
    const rpm = drilling ? 86 + Math.sin(seconds / 11) * 12 : 18 + Math.sin(seconds / 13) * 8;
    const wob = drilling ? 10.5 + Math.sin(seconds / 15) * 2.2 : Math.max(0, 0.8 + Math.sin(seconds / 9) * 0.5);
    const torqueNm = drilling ? 14500 + Math.sin(seconds / 10) * 2600 : 2200 + Math.sin(seconds / 10) * 700;
    const spp = drilling ? 155 + Math.sin(seconds / 14) * 18 : 22 + Math.sin(seconds / 12) * 5;
    const flowIn = drilling ? 780 + Math.sin(seconds / 16) * 70 : 80 + Math.sin(seconds / 16) * 20;
    const depth = 3426 + Math.max(0, (timestamp - (Date.now() - 7200000)) / 3600000) * 8;
    return {
        _meta: { ts: new Date(timestamp).toISOString(), source: 'demo' },
        drilling: { hole_depth: depth, bit_depth: depth - (drilling ? 0.2 : 1.4), rop, wob, rpm, operation_mode: drilling ? 1 : (blockSpeed > 0 ? 2 : 3) },
        drawworks: { hook_load: drilling ? 88 + wob * 0.7 : 70 + travel * 28, block_position: blockPosition, block_speed: blockSpeed },
        htd: { rpm, torque_nm: torqueNm, work_mode: drilling ? 1 : 2, status: 2 },
        mudpump: { pressure: spp, flow_in: flowIn, flow_out: Math.min(104, 94 + Math.sin(seconds / 20) * 4), spm: drilling ? 112 + Math.sin(seconds / 14) * 9 : 12 },
        fluid: {
            total_tank_volume: 310 + Math.sin(seconds / 45) * 2,
            tank_gain_loss: Math.sin(seconds / 55) * 0.35,
            tank_1: 42 + Math.sin(seconds / 35), tank_2: 38 + Math.sin(seconds / 37),
            tank_3: 31 + Math.sin(seconds / 39), tank_4: 68 + Math.sin(seconds / 41)
        },
        gs1: { fuel_rate: 52, active_power_in_use: 360 },
        gs2: { fuel_rate: 48, active_power_in_use: 335 },
        gs3: { fuel_rate: 44, active_power_in_use: 280 },
        gs4: { fuel_rate: 18, active_power_in_use: 120 },
        cat_engine: { fuel_rate: 162, load: 1095 },
        _efficiency: {
            conversionPct: 87 + Math.sin(seconds / 30) * 3,
            circuits: [{ id: 'htd_rot', efficiency: 89 + Math.sin(seconds / 24) * 4 }]
        },
        _activity: { label: drilling ? 'Drilling Rotary' : blockSpeed > 0 ? 'Trip In' : 'Trip Out' }
    };
}

export function generateAnalyticsDemoTrend(now = Date.now(), count = 144) {
    const stepMs = 50000;
    return Array.from({ length: count }, (_, index) => sampleToTrend(generateAnalyticsDemoPayload(now - (count - index - 1) * stepMs)));
}
