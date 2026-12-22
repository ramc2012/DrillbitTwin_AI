import { numeric } from '../../telemetry';
import edrCatalog from './catalog.json';

/*
 * EdrView — reusable, self-contained strip-chart Electronic Drilling Recorder.
 *
 * Rendering is a hand-rolled SVG strip renderer (no recharts) so we control the
 * strip look exactly: shared vertical index axis (time OR depth), multiple pens
 * per strip each on its OWN horizontal [min,max] scale + color, light gridlines,
 * a thin current-value marker, and a FIXED-HEIGHT bottom "variables" block whose
 * content adaptively compacts so every strip's block is the same height and the
 * blocks line up on a shared baseline regardless of pen count.
 *
 * Data plumbing reuses authenticated /api history/latest plus Drillbit's
 * native /ws/realtime stream. Polling remains as a fallback.
 */

// ---------------------------------------------------------------------------
// Catalog helpers
// ---------------------------------------------------------------------------
const METRIC_OPTIONS = edrCatalog.categories.flatMap(category => (
    category.fields.map(field => ({
        id: `${category.id}.${field.id}`,
        label: field.label,
        unit: field.unit || '',
        precision: field.precision ?? 1,
        defaultMin: field.defaultMin ?? 0,
        defaultMax: field.defaultMax ?? 1,
        plcTag: field.plcTag || '',
        categoryId: category.id,
        categoryLabel: category.label
    }))
));

export const METRIC_LOOKUP = new Map(METRIC_OPTIONS.map(o => [o.id, o]));

export const ALL_METRIC_IDS = METRIC_OPTIONS.map(o => o.id);

const PLC_EXPORT_CHANNEL_IDS = METRIC_OPTIONS
    .filter(option => option.plcTag && option.categoryId !== 'opcua_demo')
    .map(option => option.id);

export const DEPTH_INDEX_METRIC = 'drilling.hole_depth';

export const DEPTH_BIN_M = 0.5;

// Always-on left-band depth readouts (full mode only).
export const HOLE_DEPTH_METRIC = 'drilling.hole_depth';

export const BIT_DEPTH_METRIC = 'drilling.bit_depth';

// DAQ-10 strips use raw register IDs while the catalog uses grouped IDs.
// Keep their display metadata here so converted TLP torque is labeled correctly.
const RAW_DAQ_CHANNEL_META = {
    TONG_TRQ: { label: 'Tong Torque', unit: 'ft-lbf', precision: 0 },
    'Pipe Torque': { label: 'Tong Torque', unit: 'ft-lbf', precision: 0 },
    // Units below are copied from the register definitions in
    // backend/services/modbus_config.py - none of them are guessed.
    // Channels whose value is converted for display (ROP, GAIN_LSS, TANK_1/2/3,
    // TRIP_TNK, TOTAL_VOL, TORQUE, FLOW_IN) are intentionally absent until the
    // displayed unit is confirmed, so no reading is labelled wrongly.
    STP_PRS: { unit: 'psi' },
    TOT_SPM: { unit: 'spm' },
    MP1_SPM: { unit: 'spm' },
    MP2_SPM: { unit: 'spm' },
    SPM: { unit: 'spm' },
    WOH: { unit: 'ton' },
    WOB: { unit: 'ton' },
    RPM: { unit: 'rpm' },
    BH: { unit: 'm' },
    Depth: { unit: 'm' },
    BitDepth: { unit: 'm' },
    AccumulatorPressure: { unit: 'psi' },
    AnnularPressure: { unit: 'psi' },
    ManifoldPressure: { unit: 'psi' },
    RAP: { unit: 'psi' },
    H2S_BN: { unit: 'ppm' },
    H2S_SS: { unit: 'ppm' },
    LEL_BN: { unit: '%' },
    LEL_SS: { unit: '%' },
};

const channelMeta = (id) => RAW_DAQ_CHANNEL_META[id] || METRIC_LOOKUP.get(id);

export const channelLabel = (id) => channelMeta(id)?.label || id.replace(/[._]/g, ' ');

export const channelUnit = (id) => channelMeta(id)?.unit || '';

export const channelPrecision = (id) => channelMeta(id)?.precision ?? 1;

export const channelCategory = (id) => METRIC_LOOKUP.get(id)?.categoryLabel || '';

const numericOrZero = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
};

// Number(null) is 0: a plain Number() drew every missing sample as a measured zero.
export const numericOrNull = numeric;

export const firstNumericValue = (source, keys) => {
    for (const key of keys) {
        const value = numericOrNull(source?.[key]);
        if (value != null) return value;
    }
    return null;
};

export const applyDepthAliases = (values, source = null) => {
    const holeDepth = firstNumericValue(
        { ...(source || {}), ...(values || {}) },
        [HOLE_DEPTH_METRIC, 'Depth', 'DEPTH', 'HoleDepth', 'HOLE_DEPTH']
    );
    if (holeDepth != null) {
        values[HOLE_DEPTH_METRIC] = holeDepth;
        if (values.Depth == null) values.Depth = holeDepth;
        if (values.DEPTH == null) values.DEPTH = holeDepth;
    }
    const bitDepth = firstNumericValue(
        { ...(source || {}), ...(values || {}) },
        [BIT_DEPTH_METRIC, 'BitDepth', 'BITDEPTH', 'BIT_DEPTH', 'Bit_Position', 'BIT_POSITION']
    );
    if (bitDepth != null) {
        values[BIT_DEPTH_METRIC] = bitDepth;
        if (values.BitDepth == null) values.BitDepth = bitDepth;
        if (values.BITDEPTH == null) values.BITDEPTH = bitDepth;
    }
    return values;
};

// Saved EDR layouts from earlier installs use grouped IDs, while DAQ-10 history
// is returned under current register and dashboard names. Keep old layouts live.
export const ENGINE_CHANNEL = /^(cat_engine|gs\d+|engine|generator)\./i;

export const EDR_HISTORY_VALUE_ALIASES = {
    'drilling.wob': ['WOB', 'WeightOnBit', 'DAQ10_WOB_FLOAT32'],
    'drilling.rop': ['ROP', 'DAQ10_ROP_FLOAT32'],
    'drilling.rpm': ['RPM', 'DAQ10_RPM_FLOAT32'],
    'drilling.torque': ['TORQUE', 'Torque', 'DAQ10_TORQUE_FLOAT32'],
    'drilling.tong_torque': ['TONG_TRQ', 'Pipe Torque', 'DAQ10_TONG_TRQ_FLOAT32'],
    'drawworks.hook_load': ['WOH', 'HookLoad', 'DAQ10_WOH_FLOAT32'],
    'drawworks.block_position': ['BH', 'BlockPosition', 'DAQ10_BH_FLOAT32'],
    'htd.rpm': ['RPM', 'DAQ10_RPM_FLOAT32'],
    'htd.torque': ['TORQUE', 'Torque', 'DAQ10_TORQUE_FLOAT32'],
    'mudpump.pressure': ['STP_PRS', 'StandpipePressure', 'DAQ10_STP_PRS_FLOAT32'],
    'mudpump.spm': ['TOT_SPM', 'TotalSPM', 'DAQ10_TOT_SPM_FLOAT32'],
    'mudpump.total_spm': ['TOT_SPM', 'TotalSPM', 'DAQ10_TOT_SPM_FLOAT32'],
    'mudpump.pump_1_spm': ['PUMP1', 'MP1_SPM', 'SPM1', 'DAQ10_PUMP1_FLOAT32'],
    'mudpump.pump_2_spm': ['PUMP2', 'MP2_SPM', 'SPM2', 'DAQ10_PUMP2_FLOAT32'],
    'mudpump.flow_in': ['FLOW_IN', 'FLOW_RT', 'FlowRate', 'DAQ10_FLOW_IN_FLOAT32'],
    'mudpump.flow_out_percentage': ['FLOW_OUT', 'FlowOutPercent', 'DAQ10_FLOW_OUT_FLOAT32'],
    'drilling.hole_depth': ['Depth', 'DAQ10_Depth_FLOAT32'],
    'drilling.bit_depth': ['BitDepth', 'DAQ10_BitDepth_FLOAT32'],
};

export const fmtValue = (value, precision) => {
    // no value (PLC disconnected, stale, not received) -> "—", never a made-up 0.0
    if (value == null || value === '' || !Number.isFinite(Number(value))) return '—';
    return numericOrZero(value).toFixed(precision);
};

// Trim trailing zeros for compact scale text (0…500 not 0.0…500.0).
export const fmtScale = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return '--';
    return String(Math.round(n * 100) / 100);
};

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const fmtAxisDateTime = (value) => {
    const d = new Date(value);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]}, ${hh}:${mm}`;
};

export const TELEMETRY_STALE_MS = 10000;

export function isZeroedDisconnectedPoint(values, depth) {
    // Measured zero is valid. Disconnects are represented by null values / timestamp gaps.
    return values?._stale === true;
}
