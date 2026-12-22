import React, { useId, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
    Area, Bar, BarChart, Brush, CartesianGrid, Cell, ComposedChart, LabelList, Legend, Line, Pie, PieChart,
    ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import api, { getPowerPlantProfile, getPowerPlantSeries } from '../api';
import { withHistoryGaps } from '../telemetry';
import { RUNNING_STATES } from './powerPlant';
import { usePowerPlant } from '../hooks/usePowerPlant';
import { makeEnerTwinDemo } from './enertwinDemo';
import EnergyDashboard from './EnergyDashboard';
import ongcLogo from '../assets/ongc_logo.png';
import './EnerTwin.css';

const colors = ['#73bf69', '#fade2a', '#5794f2', '#ff9830', '#e15274', '#b877d9', '#56aeb9'];
const ENERGY_DASHBOARD_UID = '074af656-b812-4136-a05a-8318ea006319';
const ranges = ['5m', '15m', '30m', '1h', '3h', '6h', '12h', '24h', '7d', '30d'];
const cadence = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
const minAgo = (text) => {
    const match = String(text).trim().match(/^(?:now-)?(\d+)([smhd])$/);
    return match ? +match[1] * cadence[match[2]] : null;
};
const toLocal = (value) => new Date(value - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const last = (values, skipNull) => skipNull ? values.findLast(v => v != null) : values.at(-1);
const palette = (i) => colors[i % colors.length];

// Grafana's named colours. Values measured from the Grafana instance that serves
// these same dashboards, so a name like "dark-blue" resolves exactly as it does there.
const GRAFANA_COLORS = {
    'super-light-green': '#C8F2C2', 'light-green': '#96D98D', green: '#73BF69',
    'semi-dark-green': '#56A64B', 'dark-green': '#37872D',
    'super-light-yellow': '#FFF899', 'light-yellow': '#FFEE52', yellow: '#FADE2A',
    'semi-dark-yellow': '#F2CC0C', 'dark-yellow': '#E0B400',
    'super-light-red': '#FFA6B0', 'light-red': '#FF7383', red: '#F2495C',
    'semi-dark-red': '#E02F44', 'dark-red': '#C4162A',
    'super-light-blue': '#C0D8FF', 'light-blue': '#8AB8FF', blue: '#5794F2',
    'semi-dark-blue': '#3274D9', 'dark-blue': '#1F60C4',
    'super-light-purple': '#DEB6F2', 'light-purple': '#CA95E5', purple: '#B877D9',
    'semi-dark-purple': '#A352CC', 'dark-purple': '#8F3BB8',
    'super-light-orange': '#FFCB7D', 'light-orange': '#FFB357', orange: '#FF9830',
    'semi-dark-orange': '#FF780A', 'dark-orange': '#FA6400',
    text: '#CCCCDC', transparent: 'transparent',
};
// A colour name the browser cannot read used to leave panels unpainted, which is why
// dark text ended up on a dark background. Anything already valid passes straight through.
const resolveColor = (value) => (value && GRAFANA_COLORS[value]) || value || null;

const isHex = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
function shade(hex, dl, dh) {
    const n = (i) => parseInt(hex.substr(i, 2), 16) / 255;
    const r = n(1), g = n(3), b = n(5);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0, l = (mx + mn) / 2, sat = 0;
    if (d) {
        sat = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
        h = 60 * (mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? ((b - r) / d + 2) : ((r - g) / d + 4));
    }
    h = (h + dh + 360) % 360;
    l = Math.min(1, Math.max(0, l + dl / 100));
    const c = (1 - Math.abs(2 * l - 1)) * sat, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const t = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
        : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return '#' + t.map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}
// Grafana's light-* shades all sit near 70% lightness. Lift any colour to that, so
// background-coloured stats read as light tints instead of full-strength colour.
function lightTint(c) {
    if (!isHex(c)) return c;
    const n = (i) => parseInt(c.substr(i, 2), 16) / 255;
    const l = (Math.max(n(1), n(3), n(5)) + Math.min(n(1), n(3), n(5))) / 2;
    return l >= 0.7 ? c : shade(c, (0.7 - l) * 100, 0);
}
// Grafana paints a background-coloured stat as a gradient of the chosen colour.
const bgGradient = (c) => (isHex(c) ? `linear-gradient(120deg, ${shade(c, -15, 8)}, ${shade(c, -5, -8)})` : null);
// and picks dark or light text for contrast, rather than assuming one of them.
function textOn(c) {
    if (!isHex(c)) return undefined;
    const lin = (v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    const r = lin(parseInt(c.substr(1, 2), 16) / 255);
    const g = lin(parseInt(c.substr(3, 2), 16) / 255);
    const b = lin(parseInt(c.substr(5, 2), 16) / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '#161719' : '#FFFFFF';
}
// Unfilled stat and gauge panels use the dark dashboard surface, not the
// configured colour as a background. Lift dark Grafana colours so demo and
// live readings remain legible without changing their threshold meaning.
function textOnDashboard(c) {
    if (!isHex(c)) return '#d8d9da';
    return textOn(c) === '#FFFFFF' ? shade(c, 55, 0) : c;
}

// Grafana unit ids -> the symbol an operator expects. `m` is the value's size in the
// base unit, so kWh scales up to MWh the way Grafana does; `flat` units never scale.
const UNITS = {
    kwatth: { s: 'Wh', m: 1e3 }, watth: { s: 'Wh', m: 1 }, mwatth: { s: 'Wh', m: 1e6 },
    kwatt: { s: 'W', m: 1e3 }, watt: { s: 'W', m: 1 }, megawatt: { s: 'W', m: 1e6 },
    kvoltamp: { s: 'VA', m: 1e3 }, voltamp: { s: 'VA', m: 1 },
    kvoltampreact: { s: 'VAr', m: 1e3 }, voltampreact: { s: 'VAr', m: 1 },
    amp: { s: 'A', m: 1 }, volt: { s: 'V', m: 1 }, hertz: { s: 'Hz', m: 1 },
    litre: { s: 'L', m: 1 }, m3: { s: 'm³', m: 1 },
    litreh: { s: 'L/h', flat: true }, 'Cu.M/Hr': { s: 'm³/h', flat: true },
    currencyINR: { s: '₹', m: 1, prefix: true },
    rotrpm: { s: 'rpm', flat: true }, celsius: { s: '°C', flat: true }, fahrenheit: { s: '°F', flat: true },
    pressurebar: { s: 'bar', flat: true }, pressurepsi: { s: 'psi', flat: true }, pressurekpa: { s: 'kPa', flat: true },
    percent: { s: '%', flat: true }, percentunit: { s: '%', flat: true, x100: true },
    h: { s: 'h', flat: true }, s: { s: 's', flat: true }, Kg: { s: 'kg', flat: true },
    M: { s: 'm', flat: true }, forceNm: { s: 'N·m', flat: true },
    short: { s: '', m: 1 }, none: { s: '', flat: true },
};
const SI = [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, '']];

function formatDate(value, pattern) {
    const date = new Date(value);
    const number = (n) => String(n).padStart(2, '0');
    const parts = {
        YYYY: date.getFullYear(), MMM: date.toLocaleDateString('en-GB', { month: 'short' }),
        MM: number(date.getMonth() + 1), DD: number(date.getDate()),
        HH: number(date.getHours()), mm: number(date.getMinutes()), ss: number(date.getSeconds()),
    };
    return pattern.replace(/YYYY|MMM|MM|DD|HH|mm|ss/g, key => parts[key]);
}

const interpolate = (text, period) => String(text || '').replace(
    /\$\{__(from|to):date:([^}]+)\}/g,
    (_, edge, pattern) => formatDate(period[edge === 'from' ? 'start' : 'stop'], pattern),
);

function panelSeries(result) {
    const series = [];
    for (const frame of result?.frames || []) {
        const fields = new Map();
        for (const row of frame.rows) {
            const columns = Object.keys(row).filter(k => !k.startsWith('_') && !(k in frame.labels));
            for (const field of ('_value' in row ? [row._field || frame.name || '_value'] : columns)) {
                if (!fields.has(field)) fields.set(field, []);
                fields.get(field).push({ t: row._time && Date.parse(row._time), value: '_value' in row ? row._value : row[field] });
            }
        }
        for (const [name, points] of fields) {
            series.push({ name, ref: frame.ref, labels: frame.labels, points, sampled: frame.sampled, summary: frame.summaries?.[name] });
        }
    }
    return series;
}

function fieldConfig(panel, series, index) {
    const config = { ...panel.fieldConfig?.defaults };
    for (const { matcher, properties } of panel.fieldConfig?.overrides || []) {
        const match = (matcher.id === 'byFrameRefID' && series.ref === matcher.options)
            || (matcher.id === 'byName' && series.name === matcher.options)
            || (matcher.id === 'byNames' && matcher.options.names?.includes(series.name))
            || (matcher.id === 'byType' && typeof series.points.find(p => p.value != null)?.value === matcher.options);
        if (match) for (const { id, value } of properties) config[id] = value;
    }
    const name = (config.displayName || series.name)
        .replace(/\$\{__field\.name\}/g, series.name)
        .replace(/\$\{__field\.labels\.(\w+)\}/g, (_, tag) => series.labels[tag] ?? '');
    config.custom = { ...config.custom };
    if (config['custom.hideFrom']) config.custom.hideFrom = config['custom.hideFrom'];
    const color = resolveColor(config.color?.fixedColor) || palette(index);
    return { ...series, name, config, color, key: 's' + index };
}

function mapValue(config, value) {
    if (value == null) return null;
    for (const mapping of config.mappings || []) {
        const opts = mapping.options;
        if (mapping.type === 'value' && Object.hasOwn(opts, String(value))) return opts[String(value)];
        if (mapping.type === 'range' && typeof value === 'number' && value >= opts.from && value <= opts.to) return opts.result;
        if (mapping.type === 'special' && opts.match === String(value)) return opts.result;
    }
    return null;
}

function display(config, value) {
    if (value == null) return config.noValue === 'Offline' ? 'Offline' : '\u2013\u2013';
    const mapped = mapValue(config, value);
    if (mapped?.text != null) return mapped.text;
    if (config.unit === 'bool_on_off' && [true, false, 0, 1].includes(value)) return value ? 'ON' : 'OFF';
    if (typeof value !== 'number') return String(value);
    const unit = (config.unit || '').replace(/^suffix:/, '');
    const spec = UNITS[unit];
    if (!spec) {
        const plain = Number.isInteger(config.decimals) ? value.toFixed(config.decimals) : String(+value.toPrecision(6));
        return [plain, unit].filter(Boolean).join(' ');
    }
    let scaled: any = value * (spec.x100 ? 100 : 1);
    let prefix: any = '';
    if (!spec.flat) {
        scaled *= spec.m ?? 1;
        const [divisor, si]: any = SI.find(([d]: any) => Math.abs(scaled) >= d) || [1, ''];
        scaled /= divisor;
        prefix = si;
    }
    const decimals = Number.isInteger(config.decimals) ? config.decimals
        : Math.abs(scaled) >= 100 ? 0 : Math.abs(scaled) >= 10 ? 1 : 2;
    const text = scaled.toFixed(decimals).replace(/\.0+$/, '');
    if (spec.prefix) return spec.s + text + prefix.toUpperCase();
    const symbol = (prefix + spec.s).trim();
    return symbol ? text + ' ' + symbol : text;
}

function tone(series, value) {
    if (value == null) return '#8e8e94';
    const mapped = mapValue(series.config, value);
    if (mapped?.color) return resolveColor(mapped.color);
    const config = series.config;
    let color = series.color;
    // Grafana applies thresholds only when the field's colour mode asks for them.
    // A field set to a fixed colour keeps that colour whatever the thresholds say.
    if (config.color?.mode && config.color.mode !== 'thresholds') return color;
    const relative = config.thresholds?.mode === 'percentage';
    const number = relative && config.max > config.min ? 100 * (value - config.min) / (config.max - config.min) : value;
    if (!relative || config.max > config.min) {
        for (const step of config.thresholds?.steps || []) {
            if (step.value == null || (typeof number === 'number' && number >= step.value)) color = resolveColor(step.color);
        }
    }
    return color;
}

function reduce(panel, series) {
    return series.summary?.[panel.options?.reduceOptions?.calcs?.[0] || 'lastNotNull'];
}

function chartRows(series) {
    const index = new Map();
    for (const s of series) {
        for (const point of s.points) {
            if (!Number.isFinite(point.t)) continue;
            if (!index.has(point.t)) index.set(point.t, { t: point.t });
            index.get(point.t)[s.key] = typeof point.value === 'number' ? point.value : null;
        }
    }
    return Array.from(index.values()).sort((a, b) => a.t - b.t);
}

function Chart({ panel, series, spark = false }: { panel?: any; series?: any; spark?: boolean }) {
    const shown = series.filter(s => !s.config.custom.hideFrom?.viz);
    const data = chartRows(shown);
    const axis = panel.fieldConfig?.defaults?.custom || {};
    const tick = t => formatDate(t, 'HH:mm:ss');
    return <ResponsiveContainer width="100%" height="100%" minHeight={1} minWidth={1}>
        <ComposedChart data={data} margin={spark ? { top: 1, right: 1, left: 1, bottom: 0 } : { top: 8, right: 14, left: 2, bottom: 0 }}>
            {!spark && <CartesianGrid stroke="#2a2b30" />}
            <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tickFormatter={tick} hide={spark} stroke="#98999f" tick={{ fontSize: 11 }} />
            <YAxis hide={spark || axis.axisPlacement === 'hidden'} stroke="#98999f" tick={{ fontSize: 11 }} tickFormatter={v => Number(v).toLocaleString()} />
            {!spark && panel.options?.tooltip?.mode !== 'none' && <Tooltip
                contentStyle={{ background: '#1d1e22', borderColor: '#404146' }}
                labelFormatter={t => formatDate(t, 'DD MMM YYYY HH:mm:ss')}
                formatter={(v, name, entry) => [display(shown.find(s => s.key === entry.dataKey)?.config || {}, v), name]} />}
            {!spark && panel.options?.legend?.showLegend && <Legend />}
            {shown.map(s => {
                const props = { dataKey: s.key, name: s.name, stroke: s.color, isAnimationActive: false,
                    dot: s.config.custom.showPoints === 'always', connectNulls: s.config.custom.spanNulls === true,
                    strokeWidth: s.config.custom.lineWidth ?? 1,
                    type: ({ smooth: 'monotone', stepAfter: 'stepAfter', stepBefore: 'stepBefore' })[s.config.custom.lineInterpolation] || 'linear' };
                return spark || s.config.custom.fillOpacity ? <Area {...props} key={s.key} fill={s.color} fillOpacity={(s.config.custom.fillOpacity || 20) / 100} />
                    : <Line {...props} key={s.key} />;
            })}
        </ComposedChart>
    </ResponsiveContainer>;
}

function Stat({ panel, series, light }: { panel?: any; series?: any; light?: any }) {
    const options = panel.options || {};
    return <div className={`et-stat et-${options.orientation || 'auto'}`}>{series.map(s => {
        const value = reduce(panel, s);
        const color = light ? lightTint(tone(s, value)) : tone(s, value);
        const mode = options.textMode || 'auto';
        const filled = options.colorMode?.startsWith('background') && value != null;
        const style = !filled ? { color: textOnDashboard(color) }
            : options.colorMode === 'background_solid' ? { backgroundColor: color, color: textOn(color) }
            : { backgroundColor: color, backgroundImage: bgGradient(color) || 'none', color: textOn(color) };
        return <div className={`et-stat-cell et-${options.colorMode || 'value'}`} key={s.key} style={style}>
            <div className="et-stat-content">
                {mode !== 'value' && mode !== 'none' && <span style={options.text?.titleSize ? { '--et-title-size': options.text.titleSize + 'px' } : undefined}>{s.name}</span>}
                {mode !== 'name' && mode !== 'none' && <strong style={options.text?.valueSize ? { '--et-value-size': options.text.valueSize + 'px' } : undefined}>{display(s.config, value)}</strong>}
            </div>
            {options.graphMode === 'area' && value != null && <div className="et-spark"><Chart panel={panel} series={[s]} spark /></div>}
        </div>;
    })}</div>;
}

function Gauge({ panel, series }: { panel?: any; series?: any }) {
    return <div className="et-gauges">{series.map(s => {
        const value = reduce(panel, s);
        const color = tone(s, value);
        const min = s.config.min ?? 0, max = s.config.max ?? 100;
        const fraction = Number.isFinite(value) && max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : null;
        return <div className="et-gauge" key={s.key}>
            <svg viewBox="0 0 160 101" role="img" aria-label={s.name + ': ' + display(s.config, value)}>
                <path d="M 16 83 A 64 64 0 0 1 144 83" pathLength="1" stroke="#292b31" strokeWidth="11" fill="none" />
                {fraction != null && <path d="M 16 83 A 64 64 0 0 1 144 83" pathLength="1"
                    stroke={color} strokeWidth="11" fill="none" strokeDasharray={fraction + ' 1'} />}
                <text x="80" y="77" textAnchor="middle" fill={textOnDashboard(color)}>{display(s.config, value)}</text>
                <text x="80" y="98" textAnchor="middle" className="et-gauge-label">{s.name}</text>
            </svg>
        </div>;
    })}</div>;
}

function Slices({ panel, series }: { panel?: any; series?: any }) {
    const data = series.map(s => ({ name: s.name, value: reduce(panel, s), color: s.color }))
        .filter(p => Number.isFinite(p.value) && p.value >= 0);
    if (!data.length) return <div className="et-empty">No data</div>;
    return <ResponsiveContainer width="100%" height="100%" minHeight={1} minWidth={1}>
        <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" outerRadius="90%"
                innerRadius={panel.options?.pieType === 'donut' ? '52%' : 0}
                isAnimationActive={false} label={panel.options?.displayLabels?.includes('name') ? true : undefined}>
                {data.map((p, i) => <Cell key={i} fill={p.color} stroke="#181b1f" />)}
            </Pie>
            {panel.options?.tooltip?.mode !== 'none' && <Tooltip contentStyle={{ background: '#1d1e22' }} />}
            {panel.options?.legend?.showLegend && <Legend />}
        </PieChart>
    </ResponsiveContainer>;
}

function Timeline({ panel, series, period }: { panel?: any; series?: any; period?: any }) {
    return <div className="et-timeline">{series.map(s => {
        const points = s.points.filter(p => Number.isFinite(p.t));
        const duration = period.stop - period.start;
        return <div className="et-lane" key={s.key}><span>{s.name}</span><div>
            {points.map((p, i) => {
                const step = Math.max(1000, Math.ceil(duration / 1000000) * 1000);
                const next = Math.min(points[i + 1]?.t ?? p.t + step, p.t + step, period.stop);
                const percent = Math.max(0, 100 * (next - p.t) / duration);
                const segment = tone(s, p.value);
                return p.value == null ? null : <b key={i} title={formatDate(p.t, 'DD MMM HH:mm:ss') + ' · ' + display(s.config, p.value)}
                    style={{ left: Math.max(0, (p.t - period.start) / duration * 100) + '%', width: percent + '%',
                        background: segment, color: textOn(segment) }}>{panel.options?.showValue === 'always' ? display(s.config, p.value) : ''}</b>;
            })}
        </div></div>;
    })}</div>;
}

function DataTable({ panel, series, table }: { panel?: any; series?: any; table?: any }) {
    if (table) {
        const columns = Array.from(new Set(table.items.flatMap(item => Object.keys(item.values)))).sort();
        return <div className="et-table"><table>
            {panel.options?.showHeader !== false && <thead><tr><th>{table.headers[0]}</th>
                {columns.map((c: any, i) => <th key={c}>{columns.length === 1 ? table.headers[1] : c === 'null' ? table.headers[1] + ' ' + (i + 1) : c}</th>)}</tr></thead>}
            <tbody>{table.items.map((item: any, i) => {
                const s = fieldConfig(panel, { ...item, points: [] }, i);
                return <tr key={s.key}><td>{s.name === item.name ? item.label : s.name}</td>
                    {columns.map((c: any) => <td key={c}>{display(s.config, item.values[c])}</td>)}</tr>;
            })}</tbody>
        </table></div>;
    }
    const transform = (id) => panel.transformations?.find(t => t.id === id)?.options;
    const organize = transform('organize') || {};
    const transpose = transform('transpose');
    const included = series.filter(s => !organize.excludeByName?.[s.name])
        .sort((a, b) => (organize.indexByName?.[a.name] ?? 999) - (organize.indexByName?.[b.name] ?? 999));
    return <div className="et-table"><table>
        {panel.options?.showHeader !== false && <thead><tr>
            <th>{transpose?.firstFieldName || 'Parameter'}</th><th>{transpose?.restFieldsName || 'Value'}</th>
        </tr></thead>}
        <tbody>{included.flatMap(s => {
            const rows = transpose ? [last(s.points, false)] : s.points;
            return rows.map((p, i) => <tr key={s.key + i}>
                <td>{organize.renameByName?.[s.name] || s.name}</td><td>{display(s.config, p?.value)}</td>
            </tr>);
        })}</tbody>
    </table></div>;
}

const permittedTags = new Set(['A', 'B', 'BR', 'DIV', 'EM', 'H1', 'H2', 'H3', 'IMG', 'P', 'SPAN', 'STRONG', 'TABLE', 'TBODY', 'TR', 'TD', 'UL', 'LI']);
function textTree(content, isMarkdown, known) {
    // Grafana's markdown panels may contain plain HTML, and it is rendered, not escaped.
    // Everything still goes through the tag allow-list and style filter below.
    const looksLikeHtml = /<[a-z][\s\S]*>/i.test(content);
    const html = isMarkdown
        ? content.replace(/^# (.*)$/gm, '<h1>$1</h1>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/\[(.*?)\]\((.*?)\)/g, '<a href="$2">$1</a>')
            .replace(/\n/g, looksLikeHtml ? '\n' : '<br>')
        : content;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const safeStyle = style => Object.fromEntries(Array.from(style)
        .filter((k: any) => /^[a-z-]+$/.test(k) && !/url|image-set|expression|@|\\/i.test(style.getPropertyValue(k)))
        .map((k: any) => [k.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), style.getPropertyValue(k)]));
    const walk = (node, key) => {
        if (node.nodeType === 3) return node.textContent;
        if (!permittedTags.has(node.tagName)) return null;
        if (node.tagName === 'BR') return <br key={key} />;
        const style = safeStyle(node.style);
        if (node.tagName === 'IMG') {
            const src = node.getAttribute('src');
            return /^\/static\/enertwin-assets\/[a-f0-9]{24}\.png$/.test(src) ? <img key={key} src={src} loading="lazy"
                width={node.getAttribute('width')} height={node.getAttribute('height')} style={style} alt="" /> : null;
        }
        const children = Array.from(node.childNodes).map(walk);
        if (node.tagName === 'A') {
            const href = node.getAttribute('href')?.replace(/\s+/g, '');
            const uid = href?.match(/^\/?d\/([\w-]+)/)?.[1];
            return known.has(uid) ? <Link key={key} to={'/enertwin/' + uid + (href.includes('?') ? '?' + href.split('?')[1] : '')} style={style}>{children}</Link>
                : <span key={key} title="Destination is not in the live dashboard inventory" style={style}>{children}</span>;
        }
        return React.createElement(node.tagName.toLowerCase(), { key, style }, children);
    };
    return Array.from(doc.body.childNodes).map(walk);
}

function Panel({ panel, data, period, known, status, light }: { panel?: any; data?: any; period?: any; known?: any; status?: any; light?: any }) {
    let series = panelSeries(data);
    const expression = panel.options?.reduceOptions?.fields;
    if (!data?.synthetic && expression?.startsWith('/') && expression.endsWith('/')) {
        const rx = new RegExp(expression.slice(1, -1));
        series = series.filter(s => rx.test(s.name) || rx.test(fieldConfig(panel, s, 0).name));
    }
    series = series.map((s, i) => fieldConfig(panel, s, i));
    const limited = Object.values(data?.targets || {}).includes('range_too_large');
    const failed = Object.values(data?.targets || {}).some(value => value !== 'ok');
    const renderer = { stat: Stat, gauge: Gauge, timeseries: Chart, piechart: Slices, table: DataTable, 'state-timeline': Timeline }[panel.type];
    const { x, y, h, w } = panel.gridPos;
    const content = panel.type === 'text' ? <div className="et-text">
        {textTree(interpolate(panel.options.content, period), panel.options.mode === 'markdown', known)}
    </div> : (series.length || data?.table?.items.length) && renderer ? React.createElement(renderer, { panel, series, period, table: data.table, light })
        : <div className="et-empty">{limited ? 'Result limit: narrow the time range' : failed ? 'Query unavailable'
            : status === 'disconnected' ? 'Historian disconnected' : status === 'loading' ? 'Loading' : 'No data'}</div>;
    return <section className={`et-panel ${panel.transparent ? 'et-transparent' : ''}`}
        style={{ gridColumn: `${x + 1} / span ${w}`, gridRow: `${y + 1} / span ${h}` }}>
        {panel.title && <header>{interpolate(panel.title, period)}</header>}
        <div className="et-panel-content">{content}</div>
        {!!series.length && failed && <small className="et-partial">{limited ? 'Some targets exceeded the result limit' : 'Some targets unavailable'}</small>}
    </section>;
}

const packColors = ['#149ef2', '#933fc6', '#f2495c'];
const packOperations = [
    ['DRILLING', 'Drilling', '#149ef2'], ['TRIP IN', 'Trip In', '#22c55e'],
    ['TRIP OUT', 'Trip Out', '#f2cc0c'], ['CASING', 'Casing', '#913fd0'],
];

/** The same three quantities from the generator controller's own history, for when the energy historian has none. */
function ControllerTrend({ slot, period }: { slot?: any; period?: any }) {
    const [rows, setRows] = useState(null);
    useEffect(() => {
        if (!(period.stop > period.start)) return undefined;      // the first result has not arrived yet
        let active = true;
        getPowerPlantSeries(slot, null, { start: new Date(period.start).toISOString(), stop: new Date(period.stop).toISOString() })
            .then(found => { if (active) setRows(withHistoryGaps(found.map(row => ({ ...row, timestamp: Date.parse(row.time) }))).map(row => ({ ...row, t: row.timestamp }))); });
        return () => { active = false; };
    }, [slot, period.start, period.stop]);
    const lines = [['active_power_in_use', 'Active Power', 'kW'], ['react_power_in_use', 'Reactive Power', 'kvar'], ['generator_current', 'Current', 'A']]
        .map(([key, name, unit], i) => ({ key, name, unit, color: packColors[i] })).filter(({ key }) => rows?.some(row => Number.isFinite(row[key])));
    if (!lines.length) return <p className="pp-empty">{rows ? 'No recorded electrical trend for this Powerpack' : 'Loading…'}</p>;
    return <div className="pp-chart"><UnitStack rows={rows} format="HH:mm" lines={lines} /></div>;
}

function PowerpackView({ doc, result, demoMode }: { doc?: any; result?: any; demoMode?: any }) {
    const slot = `gs${doc.uid.slice(-1)}`;
    const { generators } = usePowerPlant();
    const generator = generators?.[slot];
    const [profile, setProfile] = useState(null);
    const hours = Math.max(0.25, (result.period.stop - result.period.start) / 3600000);
    useEffect(() => {
        let active = true;
        setProfile(null);
        if (!demoMode && Number.isFinite(hours)) getPowerPlantProfile(slot, hours)
            .then(value => { if (active) setProfile(value); });
        return () => { active = false; };
    }, [slot, hours, result.period.stop, demoMode]);
    const fresh = demoMode || result.status === 'recent';
    const source = result.panels?.[4];
    const numberFor = (panel, ref) => {
        const series = panelSeries(panel).find(item => item.ref === ref);
        const value = series?.summary?.lastNotNull ?? series?.points?.at(-1)?.value;
        return Number.isFinite(Number(value)) && value !== null && value !== undefined ? Number(value) : null;
    };
    const stat = (ref) => fresh ? numberFor(source, ref) : null;
    const fmt = (value, unit = '', digits = 0) => value == null ? 'Unavailable'
        : `${value.toLocaleString('en-IN', { maximumFractionDigits: digits })}${unit ? ` ${unit}` : ''}`;
    const online = stat('A');
    const live = !demoMode && generator?.connected && generator?.data ? generator.data : null;
    const liveNumber = (...keys) => {
        if (!live) return null;
        for (const key of keys) if (typeof live[key] === 'number' && Number.isFinite(live[key])) return live[key];
        return null;
    };
    const trend = panelSeries(result.panels?.[6]);
    const trendRefs = ['A', 'B', 'C'].map(ref => trend.find(item => item.ref === ref));
    const rows = chartRows(trendRefs.filter(Boolean).map((item, index) => ({ ...item, key: ['A', 'B', 'C'].indexOf(item.ref).toString() })));
    const opFrames = result.panels?.[10]?.frames || [];
    const operations = packOperations.map(([code, label, color]) => {
        const hoursValue = opFrames.filter(frame => (frame.labels?.operationCategory || frame.rows?.[0]?.operationCategory) === code)
            .flatMap(frame => frame.rows || []).reduce((sum, row) => sum + (Number(row.RunHours ?? row._value) || 0), 0);
        return { label, color, value: hoursValue };
    });
    const operationTotal = operations.reduce((sum, item) => sum + item.value, 0);
    const knownCoverage = (profile?.window?.observed_s || 0) - (profile?.window?.durations_s?.unknown || 0);
    const energy = !demoMode && profile?.configured && knownCoverage > 0
        ? profile.window.energy_kwh : null;
    const parameters = [
        ['Engine RPM', liveNumber('engine_rpm', 'speed'), 'RPM'],
        ['Engine Load', null, '%'],
        ['Engine Hours', liveNumber('engine_hours', 'run_hours'), 'h'],
        ['Oil Pressure', liveNumber('engine_oil_pressure_kpa', 'oil_pressure_kpa'), 'kPa'],
        ['Coolant Temp.', liveNumber('engine_coolant_temp_c', 'coolant_temp'), '°C'],
        ['Fuel Level', liveNumber('fuel_level_pct', 'fuel_level'), '%'],
    ];
    // The energy historian is a separate database. Without it, the controller's own live readings are shown rather than nothing.
    const state = live && generator.state !== 'unknown' ? generator.state : null;
    const top = [
        [`PP${doc.uid.slice(-1)} Live Status`, online == null && state ? (RUNNING_STATES.includes(state) ? 'Online' : 'Stopped') : online == null
            ? generator?.configured === false ? 'Not configured' : generator && !generator.connected ? 'Offline' : 'Unknown'
            : online ? 'Online' : 'Stopped'],
        ['Active Power', fmt(stat('B') ?? liveNumber('active_power_in_use'), 'kW', 1)],
        ['Reactive Power', fmt(stat('C') ?? liveNumber('react_power_in_use'), 'kvar', 1)],
        ['Current', fmt(stat('D') ?? liveNumber('average_current', 'generator_current'), 'A', 1)],
    ];
    return <div className="pp-dashboard">
        <div className="pp-upper">
            <div className="pp-upper-left">
                <div className="pp-live-stats">{top.map(([label, value]) => <section className="pp-panel pp-live-stat" key={label}>
                    <h2>{label}</h2><strong className={value === 'Online' ? 'pp-ok' : ''}>{value}</strong>
                </section>)}</div>
                <section className="pp-panel pp-trend"><h2>Electrical Parameters Trend{!demoMode && <Link className="pp-live-link" to={`/engine/${doc.uid.slice(-1)}`}>Engine details and trends</Link>}</h2>
                    {rows.length ? <div className="pp-chart"><UnitStack rows={rows} format="HH:mm" lines={trendRefs.map((item, index) => item && { key: String(index),
                        name: ['Active Power', 'Reactive Power', 'Current'][index], unit: ['kW', 'kvar', 'A'][index], color: packColors[index] }).filter(Boolean)} /></div>
                        : demoMode ? <p className="pp-empty">No recorded electrical trend for this Powerpack</p> : <ControllerTrend slot={slot} period={result.period} />}
                </section>
            </div>
            <div className="pp-summary">
                {[["Real Energy", energy == null ? 'Unavailable' : fmt(energy / 1000, 'MWh', 2), 'blue'],
                    ['Diesel Consumed', 'Unavailable', 'orange'], ['Efficiency', 'Unavailable', 'green'],
                    ['Fuel Cost', 'Unavailable', 'mint']].map(([label, value, tone]) => <section key={label} className={`pp-summary-card ${value === 'Unavailable' ? 'is-missing' : `pp-${tone}`}`}>
                    <h2>{label}</h2><small>Selected time range</small><strong>{value}</strong></section>)}
            </div>
        </div>
        <div className="pp-middle">
            <section className="pp-panel pp-operations"><h2>Run Hours by Rig Operation</h2>
                {operationTotal > 0 ? <div className="pp-pie-layout"><div className="pp-pie"><ResponsiveContainer width="100%" height="100%">
                    <PieChart><Pie data={operations.filter(item => item.value > 0)} dataKey="value" nameKey="label"
                        outerRadius="85%" isAnimationActive={false}>{operations.filter(item => item.value > 0).map(item =>
                            <Cell key={item.label} fill={item.color} />)}</Pie><Tooltip /></PieChart>
                </ResponsiveContainer></div><div className="pp-operation-legend">{operations.map(item => <span key={item.label}>
                    <i style={{ background: item.color }} />{item.label} · {fmt(item.value, 'h', 1)} ({Math.round(item.value / operationTotal * 100)}%)
                </span>)}</div></div> : <p className="pp-empty">No verified Powerpack run-hour split for this period</p>}
            </section>
            <section className="pp-panel pp-parameters"><h2>Main Parameters</h2><div className="pp-parameter-grid">
                {parameters.map(([label, value, unit]: any) => <div className="pp-parameter" key={label}><span>{label}</span>
                    <strong>{fmt(value, unit, 1)}</strong></div>)}</div>
            </section>
        </div>
        <section className="pp-panel pp-service"><h2>Hours to Service</h2><div className="pp-service-grid">
            {['Service A', 'Service C', 'Service D'].map(label => <div className="pp-service-item" key={label}>
                <svg viewBox="0 0 200 110" aria-hidden="true"><path d="M20 95 A80 80 0 0 1 180 95" fill="none" stroke="#354156" strokeWidth="14" /></svg>
                <div><span>{label}</span><strong>N/A</strong><small>hours remaining</small></div></div>)}
        </div><p>Maintenance intervals and counters require verification before remaining hours can be shown.</p></section>
        {!demoMode && <p className="pp-data-note">Fuel volume, efficiency and service intervals are unavailable until verified. Engine load is not inferred from generator load.</p>}
    </div>;
}

const DGB_UID = 'rigEnergyCompare';
const GAS_SKID_UID = '23e59904-353c-4466-bdb8-d6743de7b454';
const skidCritical = [
    ['Inlet Gas Pressure', 'PT-101', 'E', 'psi', 'green'],
    ['Gas Inlet Temperature', 'TT-101', 'F', '°C', 'yellow'],
    ['Volumetric Gas Flow', 'MFM-101', 'D', 'm³/h', 'blue'],
    ['Outlet Pressure', 'PT-103', 'B', 'psi', 'orange'],
    ['Skid Outlet Temperature', 'TT-102', 'C', '°C', 'red'],
    ['Cumulative Gas Consumption', '', 'A', 'm³', 'purple'],
];
const skidValves = [
    ['Skid Inlet Valve'], ['Inlet Blowdown Valve'],
    ['Outlet Shut-Off Valve', '', 'Outlet Shut Off Valve'], ['Outlet Blowdown Valve'],
];
const auxValves = [['KOD Valve', 'LCV-101', 'KOD Valve LCV-101'], ['CF Filter Valve', 'LCV-102'],
    ['Cascade Inlet Valve', 'ESD-101A'], ['Condensate Drain Valve', 'LCV-103']];
/** One panel per unit over a shared time axis: two units never share a scale. */
function UnitStack({ rows, lines, xKey = 't', format, dots = false }: { rows?: any; lines?: any; xKey?: string; format?: any; dots?: boolean }) {
    const syncId = useId();
    return <div className="ra-stack">{lines.map(({ key, name, unit, color }, i) => <div key={key}>
        <p className="unit-stack-name"><i style={{ background: color }} />{name.replace(/ \([^)]*\)$/, '')} <small>{unit}</small></p>
        <ResponsiveContainer width="100%" height="100%"><ComposedChart data={rows} syncId={syncId} syncMethod={xKey === 't' ? 'value' : 'index'} margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#354156" vertical={false} />
            <XAxis dataKey={xKey} {...(xKey === 't' ? { type: 'number', scale: 'time', domain: ['dataMin', 'dataMax'], tickFormatter: t => formatDate(t, format) } : {})}
                hide={i < lines.length - 1} height={20} minTickGap={30} tick={{ fill: '#cdd3df', fontSize: 11 }} />
            <YAxis width={52} tickCount={3} domain={['auto', 'auto']} tick={{ fill: '#cdd3df', fontSize: 11 }} />
            <Tooltip contentStyle={{ background: '#161d2a', border: '1px solid #354156' }} itemStyle={{ color: '#f4f5f5' }} formatter={v => [`${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${unit}`, name]}
                labelFormatter={t => (xKey === 't' ? formatDate(t, 'DD MMM HH:mm:ss') : t)} />
            <Line dataKey={key} name={name} stroke={color} strokeWidth={2} dot={dots} connectNulls={false} isAnimationActive={false} />
        </ComposedChart></ResponsiveContainer>
    </div>)}</div>;
}

const skidTrends = [
    ['B', 'Gas flow (m³/h)', '#28ce50', 'm³/h'],
    ['A', 'Active power (kW)', '#5794f2', 'kW'],
    ['C', 'Diesel used per interval (L)', '#f2cc0c', 'L'],
];

function SkidTrend({ panel, period, correctedQueries }: { panel?: any; period?: any; correctedQueries?: any }) {
    const all = panelSeries(panel);
    const series = skidTrends.flatMap(([ref, name, color, unit]) => {
        if (ref === 'C' && !correctedQueries) return [];
        const matches = all.filter(s => s.ref === ref && s.points.some(p => Number.isFinite(p.t) && Number.isFinite(p.value)));
        return matches.length === 1 ? [{ ...matches[0], key: ref, name, color, unit }] : [];
    });
    const rows = chartRows(series);
    if (!rows.length) return <p className="skid-empty">No Data in the selected time range</p>;
    const spacing = Math.ceil((period.stop - period.start) / 640 / 1000) * 1000;
    const data = rows.flatMap((row, i) => i && row.t - rows[i - 1].t > spacing * 1.5
        ? [{ t: rows[i - 1].t + spacing }, row] : [row]);
    return <><div className="skid-plot"><UnitStack rows={data} format="HH:mm" dots={data.length < 3} lines={series.map(({ key, name, unit, color }) => ({ key, name, unit, color }))} /></div>
    {series.length < 3 && <small className="skid-note">Unavailable: {skidTrends.filter(([ref]) => !series.some(s => s.key === ref)).map(([, name]) => name).join(', ')}</small>}</>;
}

export function GasSkidView({ result }: { result?: any }) {
    const correctedQueries = result.gasSkidQueryVersion === 1;
    const value = (id, ref, field?: any) => {
        const panel = result.panels[id];
        if (result.synthetic || panel?.targets?.[ref] !== 'ok') return null;
        const items = panelSeries(panel).filter(s => s.ref === ref && (!field || s.name === field));
        if (items.length !== 1) return null;
        const point = items[0].points.at(-1);
        const age = Date.now() - point?.t;
        return age >= 0 && age <= 60000 && Number.isFinite(point.value) ? point.value : null;
    };
    const stat = (id, [label, tag, ref, unit, color]) => {
        const reading = value(id, ref);
        return <div className={`skid-card skid-${reading == null ? 'missing' : color}`} key={label}>
            <h3>{label}{tag && <small>{tag}</small>}</h3>
            <strong>{reading == null ? 'No Data' : reading.toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' ' + unit}</strong>
        </div>;
    };
    const valve = (id, ref, [label, tag, field]) => {
        const feedback = correctedQueries ? value(id, ref, field || label) : null;
        return <div className={`skid-card skid-${feedback === 1 ? 'green' : feedback === 0 ? 'red' : 'missing'}`} key={label}>
            <h3>{label}{tag && <small>{tag}</small>}</h3>
            <strong>{feedback === 1 ? 'OPEN' : feedback === 0 ? 'CLOSE' : 'UNKNOWN'}</strong>
        </div>;
    };
    return <div className="skid-board">
        <section className="skid-section skid-valves"><h2>Gas Skid Valve Status</h2><div>{skidValves.map((v: any) => valve(7, 'C', v))}</div></section>
        <section className="skid-section skid-critical"><h2>Gas Skid Critical Parameters</h2><div>{skidCritical.map((v: any) => stat(2, v))}</div></section>
        <section className="skid-section skid-trend"><h2>Gas Consumption Trend</h2><SkidTrend panel={result.panels[6]} period={result.period} correctedQueries={correctedQueries} /></section>
        <section className="skid-section skid-aux"><h2>Heater and Auxiliary Valve Parameters</h2><div>
            {stat(8, ['Heater Control Temperature', 'TT-104', 'E', '°C', 'blue'])}
            {stat(8, ['Heater Outlet Temperature', 'TT-103', 'F', '°C', 'orange'])}
            {auxValves.map((v: any) => valve(8, 'B', v))}
        </div></section>
        <section className="skid-section skid-efficiency"><h2>Engine Efficiency (%)</h2>
            <p className="skid-empty">No Data</p><small className="skid-note">Awaiting verification of gas meter basis, fuel attribution and electrical energy units.</small>
        </section>
    </div>;
}
const dgbStats = [
    ['Gas Used', 'Gas Volume(Cu.M)', 'm³', 'green'],
    ['Diesel Used', 'Total Diesel Consumed (L)', 'L', 'yellow'],
    ['Gas Energy Input', 'Gas Energy Input (kWh)', 'kWh', 'blue'],
    ['Diesel Equivalent of Gas', 'Diesle Equivalent Gas(L)', 'L', 'orange'],
    ['Gross Diesel Cost Avoided', 'Diesel Cost Savings (₹)', '₹', 'red'],
    ['Estimated CO₂ Avoided', 'Net CO₂ Reduction (kg)', 'kg', 'purple'],
];
const dgbPreview = [1200, 2520, 11928, 1209, 108766, 839];
const dgbDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => ({
    day, gas: [3500, 4200, 4400, 4900, 5200, 5500, 5100][i],
    diesel: [8200, 8600, 9200, 9800, 10200, 11000, 10500][i],
    saved: [132, 154, 166, 177, 187, 200, 193][i],
}));
const dgbHours = Array.from({ length: 25 }, (_, hour) => ({
    hour: String(hour).padStart(2, '0') + ':00',
    flow: Math.round(45 + hour * 0.39 + 3 * Math.cos(hour / 2 + 1.8) + Math.sin(hour * 2)),
    pressure: Math.round(219 + hour * 1.2 + 9 * Math.sin(hour / 2.2) + 3 * Math.cos(hour * 1.7)),
}));
const dgbTick = { fill: '#e4e7eb', fontSize: 12 };
const dgbTooltip = { backgroundColor: '#191d25', borderColor: '#414650' };

function DgbPreviewBars({ saved = false }: { saved?: boolean }) {
    return <div className="dgb-plot"><ResponsiveContainer width="100%" height="100%">
        <BarChart data={dgbDays} margin={{ top: saved ? 16 : 8, right: 8, bottom: 1 }}>
            <CartesianGrid vertical={false} stroke="#343740" />
            <XAxis dataKey="day" tick={dgbTick} />
            <YAxis width={saved ? 52 : 66} tick={dgbTick} domain={[0, saved ? 300 : 20000]}
                label={{ value: saved ? 'Diesel saved (L)' : 'Energy input (kWh)', angle: -90, position: 'insideLeft', fill: '#e4e7eb', fontSize: 11 }}
                tickFormatter={v => v.toLocaleString('en-IN')} />
            <Tooltip contentStyle={dgbTooltip} itemStyle={{ color: '#f4f5f5' }} />
            {!saved && <Legend />}
            {saved ? <Bar dataKey="saved" name="Diesel equivalent (L)" fill="#ffb314" isAnimationActive={false}>
                <LabelList position="top" fill="#f4f5f5" formatter={value => value + ' L'} />
            </Bar> : <>
                <Bar dataKey="gas" name="Gas Energy (kWh)" stackId="fuel" fill="#00cd83" isAnimationActive={false} />
                <Bar dataKey="diesel" name="Diesel Energy (kWh)" stackId="fuel" fill="#ffb314" isAnimationActive={false} />
            </>}
        </BarChart>
    </ResponsiveContainer></div>;
}

function DgbPreviewTrend() {
    return <div className="dgb-plot"><UnitStack rows={dgbHours} xKey="hour" lines={[{ key: 'flow', name: 'Gas flow', unit: 'm³/h', color: '#00e68a' },
        { key: 'pressure', name: 'Skid outlet pressure', unit: 'psi', color: '#00c6ed' }]} /></div>;
}

function DgbSavingsView({ result, variables, doc, demoMode }: { result?: any; variables?: any; doc?: any; demoMode?: any }) {
    const panel = result.panels?.[13];
    const figure = ref => {
        if (panel?.targets?.[ref] !== 'ok') return null;
        const series = panelSeries(panel).find(item => item.ref === ref);
        const raw = series?.summary?.lastNotNull ?? series?.points?.at(-1)?.value;
        return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    };
    const gasShare = demoMode ? 32.4 : result.synthetic ? null : figure('B');
    const mix = gasShare != null && gasShare >= 0 && gasShare <= 100 ? gasShare : null;
    const sharePosition = angle => ({
        left: `${50 + 40 * Math.sin(angle)}%`, top: `${50 - 40 * Math.cos(angle)}%`,
    });
    const factor = name => variables[name] ?? doc.variables.find(item => item.name === name)?.current?.value;
    const format = (value, unit) => value == null ? 'Unavailable'
        : `${unit === '₹' ? '₹' : ''}${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })}${unit !== '₹' ? ` ${unit}` : ''}`;
    const noChart = 'No verified time-series data for this period';
    return <div className="dgb-dashboard">
        <div className="dgb-stat-row">{dgbStats.map(([label, ref, unit, color], index) => <section className={`dgb-stat ${(demoMode ? dgbPreview[index] : result.synthetic ? null : figure(ref)) == null ? 'is-missing' : `dgb-${color}`}`} key={label}>
            <h2>{label}</h2><strong>{format(demoMode ? dgbPreview[index] : result.synthetic ? null : figure(ref), unit)}</strong></section>)}</div>
        <div className="dgb-chart-row">
            <section className="dgb-panel"><h2>DGB Fuel Substitution</h2>
                {mix == null ? <p className="dgb-empty">{noChart}</p> : <><div className="dgb-donut" role="img" aria-label={`Gas ${mix.toFixed(1)} percent, diesel ${(100 - mix).toFixed(1)} percent`}
                    style={{ '--dgb-share': `${mix}%` }}><span><b>Fuel<br />Input<br />Mix</b></span>
                    {mix >= 9 && <strong style={sharePosition(mix * Math.PI / 100)}>{mix.toFixed(1)}%</strong>}
                    {mix <= 91 && <strong style={sharePosition(Math.PI + mix * Math.PI / 100)}>{(100 - mix).toFixed(1)}%</strong>}
                    </div>
                    <div className="dgb-legend"><span>Gas {mix.toFixed(1)}%</span><span>Diesel {(100 - mix).toFixed(1)}%</span></div></>}
            </section>
            <section className="dgb-panel"><h2>Gas vs Diesel Energy Input (Daily, Stacked)</h2>{demoMode ? <DgbPreviewBars /> : <p className="dgb-empty">{noChart}</p>}</section>
            <section className="dgb-panel"><h2>Gas Flow and Skid Outlet Pressure{demoMode && ' (24 Hours)'}</h2>{demoMode ? <DgbPreviewTrend /> : <p className="dgb-empty">{noChart}</p>}</section>
        </div>
        <div className="dgb-lower-row">
            <section className="dgb-panel"><h2>Daily Diesel Saved (Litres)</h2>{demoMode ? <DgbPreviewBars saved /> : <p className="dgb-empty">{noChart}</p>}</section>
            <section className="dgb-panel"><h2>DGB Communication Status</h2>
                {demoMode ? <p className="dgb-online" aria-label="Online, demo status">ONLINE</p>
                    : <p className="dgb-empty">{result.status === 'disconnected' ? 'Historian disconnected' : 'Unavailable: no verified communication signal'}</p>}</section>
            <section className="dgb-panel"><h2>Calculation Notes</h2><div className="dgb-notes">
                <p>Gross diesel cost avoided excludes gas purchase cost.</p>
                <p>CO₂ avoided is an estimate using configured emission factors.</p>
                <p>Factors: gas {factor('gas_energy_kWh_per_m3') ?? '—'} kWh/m³; diesel {factor('diesel_kWh_per_L') ?? '—'} kWh/L;
                    diesel price ₹{factor('dieselCost_per_L') ?? '—'}/L; diesel CO₂ {factor('dieselCO2_kg_per_L') ?? '—'} kg/L;
                    gas CO₂ {factor('gasCO2_kg_per_m3') ?? '—'} kg/m³.</p>
                {!demoMode && <p>Fuel counters and historian units require commissioning verification.</p>}
            </div></section>
        </div>
    </div>;
}

function Dashboard({ doc, dashboards, demoMode }: { doc?: any; dashboards?: any; demoMode?: any }) {
    const isPowerpack = /^powerpack[1-4]$/.test(doc.uid);
    // The gas pages are read at a glance and carry no time controls.
    const isGasPage = doc.uid === DGB_UID || doc.uid === GAS_SKID_UID;
    const linkParams = new URLSearchParams(window.location.search);
    const initial = String(linkParams.get('from') || doc.time?.from || 'now-1h').trim().replace(/^now-/, '');
    const [range, setRange] = useState(ranges.includes(initial) ? initial : '1h');
    const [refresh, setRefresh] = useState(doc.refresh || '');
    const [customStart, setStart] = useState(() => toLocal(Date.now() - 3600000));
    const [customEnd, setEnd] = useState(() => toLocal(Date.now()));
    const [variables, setVariables] = useState(() => Object.fromEntries(
        doc.variables.flatMap(v => {
            const values = linkParams.getAll('var-' + v.name).filter(x => v.choices.includes(x));
            return values.length ? [[v.name, v.multi ? values : values[0]]] : [];
        }),
    ));
    const [reload, setReload] = useState(0);
    const [result, setResult] = useState<any>({ status: 'loading', panels: {}, period: { start: Date.now(), stop: Date.now() } });
    useEffect(() => {
        let timer, controller, stopped = false;
        const load = async () => {
            controller?.abort();
            clearTimeout(timer);
            if (document.hidden || stopped) return;
            controller = new AbortController();
            const signal = controller.signal;
            const stop = range === 'custom' ? +new Date(customEnd) : Math.floor(Date.now() / 5000) * 5000;
            const start = range === 'custom' ? +new Date(customStart) : stop - minAgo(range);
            if (!Number.isFinite(start) || !Number.isFinite(stop) || start >= stop || stop - start > cadence.d * 31) {
                setResult(previous => ({ ...previous, panels: {}, status: 'invalid_range' }));
                return;
            }
            if (demoMode) {
                setResult(doc.uid === DGB_UID ? { status: 'demo', synthetic: true, panels: {}, period: { start, stop } }
                    : makeEnerTwinDemo(doc, start, stop));
                return;
            }
            setResult((previous: any) => previous.synthetic
                ? { status: 'loading', panels: {}, period: { start, stop } } : previous);
            try {
                const reply = await api.post(`/enertwin/dashboards/${encodeURIComponent(doc.uid)}/data`, {
                    start: new Date(start).toISOString(), stop: new Date(stop).toISOString(),
                    pixels: doc.uid === GAS_SKID_UID ? 640 : 1000, variables, panels: doc.panels
                        .filter(p => doc.uid === DGB_UID ? p.id === 13
                            : doc.uid === GAS_SKID_UID ? [2, 6, 7, 8].includes(p.id)
                            : !isPowerpack || [4, 6, 10].includes(p.id))
                        .map(p => p.id),
                }, { signal, timeout: 90000 });
                if (!signal.aborted) setResult({ ...reply.data, period: { start, stop } });
            } catch {
                if (!signal.aborted) setResult({ status: 'disconnected', panels: {}, period: { start, stop } });
            } finally {
                if (!signal.aborted && !stopped && refresh) timer = setTimeout(load, Math.max(minAgo(refresh) || 5000, 5000));
            }
        };
        load();
        document.addEventListener('visibilitychange', load);
        return () => { stopped = true; clearTimeout(timer); controller?.abort(); document.removeEventListener('visibilitychange', load); };
    }, [doc, variables, range, refresh, customStart, customEnd, reload, demoMode]);
    const states = { loading: 'LOADING', disconnected: 'DISCONNECTED', not_recent: 'STALE DATA',
        recent: 'LIVE', invalid_range: 'Choose a valid range up to 31 days', demo: 'DEMO' };
    const statusTone = { loading: 'is-loading', disconnected: 'is-down', not_recent: 'is-stale',
        recent: 'is-live', demo: 'is-demo' };
    const known = new Set(dashboards.map(d => d.uid));
    return <>
        {demoMode && doc.uid !== DGB_UID && <div className="et-demo-banner" role="status">DEMO MODE · Synthetic preview only · Not PLC or historical data</div>}
        {!isPowerpack && !isGasPage && <div className="et-toolbar">
            <label>Time range <select value={range} onChange={event => setRange(event.target.value)}>
                {ranges.map(r => <option key={r} value={r}>Last {r}</option>)}<option value="custom">Custom</option>
            </select></label>
            {range === 'custom' && <><label>From <input type="datetime-local" value={customStart} onChange={e => setStart(e.target.value)} /></label>
                <label>To <input type="datetime-local" value={customEnd} onChange={e => setEnd(e.target.value)} /></label></>}
            <label>Refresh <select value={refresh} onChange={e => setRefresh(e.target.value)}>
                {Array.from(new Set(['', ...(doc.timepicker?.refresh_intervals || []), '5s', '15s', '30s', '1m', '5m', ...(doc.refresh ? [doc.refresh] : [])]))
                    .filter(r => !r || minAgo(r) >= 5000).map(r => <option key={r} value={r}>{r || 'Off'}</option>)}
            </select></label>
            {doc.variables.filter(v => v.hide !== 2).map(v => {
                const fallback = v.current?.value ?? '';
                const value = variables[v.name] ?? fallback;
                const choices = Array.from(new Set([...v.choices, ...[fallback].flat().filter(Boolean)]));
                return <label className="et-variable-control" key={v.name}>{v.label || v.name}
                    <select multiple={!!v.multi} value={v.multi ? [value].flat() : value}
                        onChange={e => setVariables({ ...variables, [v.name]: v.multi ? Array.from(e.target.selectedOptions, o => o.value) : e.target.value })}>
                        {choices.map(c => <option key={c}>{c}</option>)}
                    </select>
                </label>;
            })}
            <button type="button" onClick={() => setReload(r => r + 1)}>Refresh now</button>
            <span className={`et-status ${statusTone[result.status] || ''}`} role="status">{states[result.status]}
                {result.recentSample && ` · updated ${formatDate(result.recentSample, 'DD MMM HH:mm:ss')}`}</span>
        </div>}
        {doc.uid === GAS_SKID_UID ? <GasSkidView result={result} />
            : isPowerpack ? <PowerpackView doc={doc} result={result} demoMode={demoMode} />
            : doc.uid === DGB_UID ? <DgbSavingsView result={result} variables={variables} doc={doc} demoMode={demoMode} />
            : <div className="et-grid">{doc.panels.map(panel => <Panel key={panel.id} panel={panel}
            data={result.panels[panel.id]} period={result.period} known={known} status={result.status}
            light={doc.uid === GAS_SKID_UID} />)}</div>
        }
    </>;
}

export default function EnerTwin() {
    // Marks the document while an EnerTwin page is open, so the shared floating
    // controls can be made compact here without altering any other page.
    useEffect(() => {
        document.body.classList.add('et-active');
        return () => document.body.classList.remove('et-active');
    }, []);
    const { uid = ENERGY_DASHBOARD_UID } = useParams();
    const [list, setList] = useState(null);
    const [doc, setDoc] = useState(null);
    const [error, setError] = useState('');
    const [demoMode, setDemoMode] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        api.get('/enertwin/dashboards', { signal: controller.signal }).then(r => setList(r.data))
            .catch(() => { if (!controller.signal.aborted) setError('EnerTwin catalog unavailable'); });
        return () => controller.abort();
    }, []);
    useEffect(() => {
        const controller = new AbortController();
        setError('');
        api.get('/enertwin/dashboards/' + encodeURIComponent(uid), { signal: controller.signal })
            .then(r => setDoc(r.data)).catch(() => { if (!controller.signal.aborted) setError('Dashboard unavailable'); });
        return () => controller.abort();
    }, [uid]);
    const isEnergyDashboard = uid === ENERGY_DASHBOARD_UID;
    const isPowerpack = /^powerpack[1-4]$/.test(uid);
    // The two gas pages carry their name in the tab strip above and are read without the
    // time controls, so the whole heading block is dropped, as on the Power Pack pages.
    const isGasPage = uid === DGB_UID || uid === GAS_SKID_UID;
    const dashboardControls = uid === GAS_SKID_UID ? null : <div className="et-dashboard-controls">
        <label className="et-demo-toggle"><input type="checkbox" checked={demoMode}
            onChange={e => setDemoMode(e.target.checked)} /> Demo mode</label></div>;
    return <main className={`ent-root ${demoMode ? 'et-demo' : ''} ${isEnergyDashboard ? 'et-energy-root' : ''} ${/^powerpack[1-4]$/.test(uid) ? 'et-powerpack-root' : ''} ${uid === DGB_UID ? 'et-dgb-root' : ''} ${uid === GAS_SKID_UID ? 'et-gas-root' : ''}`}>
        {isPowerpack && <nav className="pp-picker" aria-label="Select Powerpack">
            {[1, 2, 3, 4].map(number => {
                const target = `powerpack${number}`;
                return <Link key={number} to={`/enertwin/${target}`} aria-label={`Powerpack ${number}`}
                    aria-current={uid === target ? 'page' : undefined}>PP{number}</Link>;
            })}
        </nav>}
        {!isEnergyDashboard && !isPowerpack && uid !== GAS_SKID_UID && <header className="et-heading">
            {isGasPage ? null : uid === DGB_UID ? <div className="dgb-heading">
                <img src={ongcLogo} alt="ONGC" />
                <h1>ONGC Drillbit Twin | DGB Savings Dashboard</h1>
                <span>DGB (Gas Substitution &amp; Diesel Savings)</span>
                {demoMode && <strong role="status" title="Synthetic preview only. Not PLC or historical data.">DEMO DATA</strong>}
            </div> : <div><span>EnerTwin</span><h1>{doc?.uid === uid ? doc.title : 'Energy monitoring'}</h1></div>}
            {dashboardControls}
        </header>}
        {error ? <p role="alert">{error}</p> : doc?.uid === uid && list ? isEnergyDashboard
            ? <EnergyDashboard demoMode={demoMode} embedded dashboardControls={dashboardControls} />
            : <Dashboard key={uid} doc={doc} dashboards={list} demoMode={demoMode && !isPowerpack && uid !== GAS_SKID_UID} /> : <p>Loading</p>}
    </main>;
}
