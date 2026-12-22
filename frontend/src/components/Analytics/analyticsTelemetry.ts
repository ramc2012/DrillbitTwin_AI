import { FIELDS } from './analyticsData';
import { availableTelemetry } from '../../telemetry';
function first(source, keys) {
    for (const key of keys) {
        const value = source?.[key];
        if (value !== undefined && value !== null && value !== '') return value;
    }
    return null;
}

const numberOrNull = (value) => {
    if (value == null || value === '' || typeof value === 'boolean') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
};

const sumValues = (...values) => {
    const numericValues = values.map(numberOrNull);
    return numericValues.length && numericValues.every(value => value != null) ? numericValues.reduce((total, value) => total + value, 0) : null;
};

// Map E-1400-7's flat DAQ-10 data to AHWR Analytics' grouped field model.
export function adaptTelemetry(source: any = {}) {
    source = source?._stale || (source?._quality && Object.keys(source._quality).length) ? availableTelemetry(source) : (source || {});
    const value = (keys) => first(source, keys);
    // Read the DAQ-10 storage fields directly as a fallback while the API
    // applies its readable dashboard aliases. This keeps history live after a
    // Modbus field name or data-type change.
    const tank1 = value(['PitVolume1', 'TANK_1', 'TANK1', 'DAQ10_TANK_1_FLOAT32']);
    const tank2 = value(['PitVolume2', 'TANK_2', 'TANK2', 'DAQ10_TANK_2_FLOAT32']);
    const tank3 = value(['PitVolume3', 'TANK_3', 'TANK3', 'DAQ10_TANK_3_FLOAT32']);
    const tank4 = value(['TripTank1', 'TRIP_TNK', 'TRIP_TANK', 'TANK_4', 'TANK4', 'DAQ10_TRIP_TNK_FLOAT32']);
    const flowInGpm = value(['FlowRate', 'FLOW_RT', 'FLOW_IN', 'FLOW IN', 'DAQ10_FLOW_IN_FLOAT32']);
    const standpipePsi = value(['StandpipePressure', 'STP_PRS', 'PUMP_PRESSURE', 'DAQ10_STP_PRS_FLOAT32']);
    const ropMetresPerHour = value(['ROP', 'DAQ10_ROP_FLOAT32']);
    const totalSpm = value(['TotalSPM', 'TOT_SPM', 'SPM', 'DAQ10_TOT_SPM_FLOAT32']);
    const payload: any = {
        ...source,
        drilling: {
            hole_depth: value(['Depth', 'DEPTH', 'DAQ10_Depth_FLOAT32']),
            bit_depth: value(['BitDepth', 'BITDEPTH', 'BIT DEPTH', 'DAQ10_BitDepth_FLOAT32']),
            // HTTP latest/history already convert the archived ROP to m/hr.
            rop: numberOrNull(ropMetresPerHour),
            wob: value(['WOB', 'WeightOnBit', 'DAQ10_WOB_FLOAT32']),
            rpm: value(['RPM', 'TopDriveRPM', 'RotaryRPM', 'DAQ10_RPM_FLOAT32']),
            torque: null,
            operation_mode: value(['OperationMode', 'OP_MODE', 'RigActivity', 'RIG_ACTIVITY', 'activity', 'DAQ10_activity_FLOAT32']),
        },
        htd: {
            rpm: value(['RPM', 'TopDriveRPM', 'RotaryRPM', 'DAQ10_RPM_FLOAT32']),
            torque: value(['TORQUE', 'Torque', 'ROTARY TORQUE', 'DAQ10_TORQUE_FLOAT32']),
        },
        drawworks: {
            hook_load: value(['HookLoad', 'WOH', 'WOHLoad', 'DAQ10_WOH_FLOAT32']),
            block_position: value(['BH', 'BlockPosition', 'BLOCK_HEIGHT', 'BlockHeight', 'DAQ10_BH_FLOAT32']),
            block_speed: value(['BlockSpeed', 'BLOCK_SPEED']),
        },
        mudpump: {
            pressure: numberOrNull(standpipePsi),
            flow_in: numberOrNull(flowInGpm),
            flow_out: value(['FlowOutPercent', 'FLOW_OUT', 'FLOW OUT', 'DAQ10_FLOW_OUT_FLOAT32']),
            pump1: value(['PUMP1', 'MP1_SPM', 'SPM1', 'DAQ10_PUMP1_FLOAT32']),
            pump2: value(['PUMP2', 'MP2_SPM', 'SPM2', 'DAQ10_PUMP2_FLOAT32']),
            spm: totalSpm ?? sumValues(value(['PUMP1', 'MP1_SPM', 'SPM1']), value(['PUMP2', 'MP2_SPM', 'SPM2'])),
        },
        fluid: {
            total_tank_volume: value(['TotalVolume', 'TOTAL_VOL', 'DAQ10_TOTAL_VOL_FLOAT32']),
            tank_gain_loss: value(['GainLoss', 'GAIN_LSS', 'GAIN LOSS', 'DAQ10_GAIN_LSS_FLOAT32']),
            tank_1: tank1,
            tank_2: tank2,
            tank_3: tank3,
            tank_4: tank4,
        },
        cat_engine: { fuel_rate: value(['FuelRate', 'FUEL_RATE']), load: value(['EngineLoad', 'ENGINE_LOAD']) },
        tong: { torque: value(['TongTorque', 'Pipe Torque', 'TONG_TRQ', 'TONG TORQUE']) },
        _unverified: ['torque', 'tongTorque', 'gainLoss'],
    };
    Object.entries(FIELDS).forEach(([, [path]]: any) => {
        const [group, field] = path.split('.');
        payload[path] = payload[group]?.[field] ?? null;
    });
    payload.timestamp = typeof source.timestamp === 'number' ? source.timestamp : Date.parse(source.time || source._source_time || '');
    payload._meta = { ...(source._meta || {}), ts: payload.timestamp };
    return payload;
}
