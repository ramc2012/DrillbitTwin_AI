import { ALL_METRIC_IDS, METRIC_LOOKUP } from './channels';

export const COLOR_RE = /^#[0-9a-f]{6}$/i;

export const PEN_COLORS = ['#38bdf8', '#fbbf24', '#4ade80', '#f472b6', '#a78bfa', '#fb7185', '#22d3ee', '#f97316'];

export const MAX_PENS = 3;

export const MAX_READOUTS = 6;

// ---------------------------------------------------------------------------
// Time window presets
// ---------------------------------------------------------------------------
export const TIME_WINDOWS = [
    { label: '1m', ms: 1 * 60 * 1000, range: '-1m' },
    { label: '5m', ms: 5 * 60 * 1000, range: '-5m' },
    { label: '15m', ms: 15 * 60 * 1000, range: '-15m' },
    { label: '30m', ms: 30 * 60 * 1000, range: '-30m' },
    { label: '1H', ms: 60 * 60 * 1000, range: '-1h' },
    { label: '2H', ms: 2 * 60 * 60 * 1000, range: '-2h' },
    { label: '4H', ms: 4 * 60 * 60 * 1000, range: '-4h' },
    { label: '6H', ms: 6 * 60 * 60 * 1000, range: '-6h' },
    { label: '12H', ms: 12 * 60 * 60 * 1000, range: '-12h' },
    { label: '24H', ms: 24 * 60 * 60 * 1000, range: '-24h' }
];

export const DEPTH_SPANS = [
    { label: '25m', m: 25 },
    { label: '50m', m: 50 },
    { label: '100m', m: 100 },
    { label: '250m', m: 250 },
    { label: '500m', m: 500 }
];

export const DEFAULT_TIME_WINDOW_INDEX = 1;

export const DEFAULT_DEPTH_SPAN_INDEX = 2;

export const GLOBAL_EDR_PREFS_KEY = 'edr-global-preferences';

// ---------------------------------------------------------------------------
// Config normalization / persistence
// ---------------------------------------------------------------------------
const upgradePenRange = (pen) => {
    if (!pen || !pen.channelId) return pen;
    const cid = pen.channelId.toLowerCase();

    // Upgrade SPM (if old max was 200 or 1)
    if ((cid.includes('spm') || cid.includes('pump1') || cid.includes('pump2') || cid.includes('pump 1') || cid.includes('pump 2')) && !cid.includes('total') && !cid.includes('tot_spm') && !cid.includes('press')) {
        if (pen.max === 200 || pen.max === 1) pen.max = 100;
    }
    // Upgrade Depth (if old max was 3000 or 5000)
    if (cid.includes('depth')) {
        if (pen.max === 3000 || pen.max === 5000) pen.max = 500;
    }
    // Upgrade Block position (if old max was 50 or 25000)
    if (cid.includes('bh') || cid.includes('block')) {
        if (pen.max === 50 || pen.max === 25000) pen.max = 35;
    }
    // Upgrade Tong Torque (if old max was 100 or 20000)
    if (cid.includes('tong') || cid.includes('pipe torque') || cid.includes('tong_trq')) {
        if (pen.max === 100 || pen.max === 20000) pen.max = 5000;
    }
    return pen;
};

export const normalizePen = (pen, fallbackColorIndex) => {
    const src = pen && typeof pen === 'object' ? pen : {};
    const channelId = typeof src.channelId === 'string' && src.channelId ? src.channelId : ALL_METRIC_IDS[0];
    const meta = METRIC_LOOKUP.get(channelId);
    let min = Number.isFinite(Number(src.min)) ? Number(src.min) : (meta?.defaultMin ?? 0);
    let max = Number.isFinite(Number(src.max)) ? Number(src.max) : (meta?.defaultMax ?? 1);
    if (max <= min) max = min + 1;
    const normalized = {
        channelId,
        min,
        max,
        color: COLOR_RE.test(src.color || '') ? src.color : PEN_COLORS[fallbackColorIndex % PEN_COLORS.length],
        enabled: src.enabled !== false
    };
    return upgradePenRange(normalized);
};

export const normalizeStrips = (strips) => {
    if (!Array.isArray(strips)) return [];
    return strips.map((strip, si) => ({
        title: typeof strip?.title === 'string' && strip.title ? strip.title : `Track ${si + 1}`,
        pens: (Array.isArray(strip?.pens) ? strip.pens : [])
            .slice(0, MAX_PENS)
            .map((pen, pi) => normalizePen(pen, si + pi))
    }));
};

// Keep saved readout ids stable across reloads. Catalog ids are valid, and DAQ-10
// raw register ids are also allowed so readouts do not disappear on remount before
// the device metadata finishes loading.
export const normalizeReadouts = (ids) => {
    if (!Array.isArray(ids)) return [];
    const seen = new Set();
    const out = [];
    ids.forEach(id => {
        if (typeof id === 'string' && id && !seen.has(id)) {
            seen.add(id);
            out.push(id);
        }
    });
    return out.slice(0, MAX_READOUTS);
};

export const normalizeSelectableIds = (ids, channels, maxCount = MAX_READOUTS) => {
    if (!Array.isArray(ids)) return [];
    const options = Array.isArray(channels) ? channels : [];
    const allowedIds = options
        .map(option => (typeof option === 'string' ? option : option?.id))
        .filter(Boolean);
    if (!allowedIds.length) return normalizeReadouts(ids);
    const allowed = new Set(allowedIds);
    const seen = new Set();
    const out = [];
    ids.forEach(id => {
        if (allowed.has(id) && !seen.has(id)) {
            seen.add(id);
            out.push(id);
        }
    });
    return out.slice(0, maxCount);
};

export const guessDaqRange = (channelId, label = '') => {
    const key = `${channelId} ${label}`.toLowerCase();
    if (key.includes('wob')) return { min: 0, max: 15 };
    if (key.includes('woh') || key.includes('hook load')) return { min: 0, max: 150 };
    if (key.includes('bh') || key.includes('block position') || key.includes('block height')) return { min: 0, max: 35 };
    if (key.includes('rotary rpm') || key === 'rpm' || key.includes(' rpm')) return { min: 0, max: 100 };
    if (key.includes('engine rpm')) return { min: 0, max: 2000 };
    if (key.includes('tong') || key.includes('pipe torque') || key.includes('tong_trq')) return { min: 0, max: 5000 };
    if (key.includes('rotary torque') || key.includes('torque')) return { min: 0, max: 100 };
    if (key.includes('standpipe pressure') || key.includes('pump pressure') || key.includes('stp_prs') || key.includes('spp')) return { min: 0, max: 5000 };
    if (key.includes('rap') || key.includes('air pressure') || key.includes('air_pressure')) return { min: 0, max: 200 };
    if (key.includes('tot_spm') || key.includes('total spm')) return { min: 0, max: 200 };
    if (key.includes('spm') || key.includes('pump1') || key.includes('pump2') || key.includes('pump 1') || key.includes('pump 2')) return { min: 0, max: 100 };
    if (key.includes('tot_strk') || key.includes('total strokes')) return { min: 0, max: 100000 };
    if (key.includes('strokes1') || key.includes('strokes2') || key.includes('stroke')) return { min: 0, max: 100000 };
    if (key.includes('flow in') || key.includes('flow_in') || key.includes('flow_rt')) return { min: 0, max: 1200 };
    if (key.includes('flow out') || key.includes('flow_out')) return { min: 0, max: 100 };
    if (key.includes('trip_tnk') || key.includes('trip tank')) return { min: 0, max: 10 };
    if (key.includes('tank') && key.includes('gain')) return { min: -50, max: 50 };
    if (key.includes('tank')) return { min: 0, max: 60 };
    if (key.includes('gas') || key.includes('lel') || key.includes('h2s')) return { min: 0, max: 100 };
    return { min: 0, max: 1 };
};

export const resolveDaqChannelMeta = (channelId, label = '', unit = '', fallbackMax = 1) => {
    const guessed = guessDaqRange(channelId, label);
    return {
        id: channelId,
        label: label || channelId,
        unit: unit || '',
        defaultMin: guessed.min,
        defaultMax: Number.isFinite(Number(guessed.max)) ? Number(guessed.max) : (Number.isFinite(Number(fallbackMax)) ? Number(fallbackMax) : 1)
    };
};

export const shouldApplyAutoRange = (pen, meta) => {
    if (!pen || !meta) return false;
    const min = Number(pen.min);
    const max = Number(pen.max);
    if (!Number.isFinite(min) || !Number.isFinite(max)) return true;
    if (max <= min) return true;
    if (min === 0 && max === 1) return true;
    return false;
};

export const loadPersisted = (storageKey, defaultStrips, defaultReadouts) => {
    const fallback = {
        strips: normalizeStrips(defaultStrips),
        indexMode: 'time',
        readouts: normalizeReadouts(defaultReadouts),
        timeWinIdx: DEFAULT_TIME_WINDOW_INDEX,
        depthSpanIdx: DEFAULT_DEPTH_SPAN_INDEX,
        customStart: '',
        customEnd: '',
        customRange: null
    };
    if (!storageKey) return fallback;
    try {
        const localParsed = JSON.parse(localStorage.getItem(storageKey) || 'null');
        const globalParsed = JSON.parse(localStorage.getItem(GLOBAL_EDR_PREFS_KEY) || 'null');
        const parsed = localParsed || globalParsed;
        if (!parsed) return fallback;
        const localStrips = Array.isArray(localParsed)
            ? localParsed
            : localParsed?.strips;
        const strips = normalizeStrips(localStrips);
        // Only adopt a persisted readout list if the key has one saved; otherwise
        // fall back to the prop default (covers first run after this feature ships).
        const readouts = Array.isArray(parsed?.readouts)
            ? normalizeReadouts(parsed.readouts)
            : fallback.readouts;
        const savedTimeWinIdx = Number.isInteger(parsed?.timeWinIdx) && parsed.timeWinIdx >= 0 && parsed.timeWinIdx < TIME_WINDOWS.length
            ? parsed.timeWinIdx
            : null;
        const savedDepthSpanIdx = Number.isInteger(parsed?.depthSpanIdx) && parsed.depthSpanIdx >= 0 && parsed.depthSpanIdx < DEPTH_SPANS.length
            ? parsed.depthSpanIdx
            : null;
        const savedTimeWindowKey = typeof parsed?.timeWindowKey === 'string' ? parsed.timeWindowKey : '';
        const resolvedTimeWinIdx = savedTimeWinIdx ?? Math.max(
            0,
            TIME_WINDOWS.findIndex(opt => opt.range === savedTimeWindowKey)
        );
        const savedDepthSpanM = Number(parsed?.depthSpanM);
        const resolvedDepthSpanIdx = savedDepthSpanIdx ?? Math.max(
            0,
            DEPTH_SPANS.findIndex(opt => opt.m === savedDepthSpanM)
        );
        const savedCustomRange = parsed?.customRange || parsed?.customTimeRange;
        return {
            strips: strips.length ? strips : fallback.strips,
            indexMode: parsed?.indexMode === 'depth' ? 'depth' : 'time',
            readouts,
            timeWinIdx: resolvedTimeWinIdx >= 0 ? resolvedTimeWinIdx : fallback.timeWinIdx,
            depthSpanIdx: resolvedDepthSpanIdx >= 0 ? resolvedDepthSpanIdx : fallback.depthSpanIdx,
            customStart: typeof parsed?.customStart === 'string' ? parsed.customStart : fallback.customStart,
            customEnd: typeof parsed?.customEnd === 'string' ? parsed.customEnd : fallback.customEnd,
            customRange: savedCustomRange && Number.isFinite(savedCustomRange.start) && Number.isFinite(savedCustomRange.stop)
                ? savedCustomRange
                : fallback.customRange
        };
    } catch (e) {
        return fallback;
    }
};

export const toDateTimeLocal = (ts) => {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const loadPersistedReadoutsOnly = (storageKey) => {
    if (!storageKey) return [];
    try {
        const raw = localStorage.getItem(storageKey);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed?.readouts) ? normalizeReadouts(parsed.readouts) : [];
    } catch (e) {
        return [];
    }
};
