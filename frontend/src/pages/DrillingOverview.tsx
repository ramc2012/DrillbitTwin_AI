import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useBopOpcUa } from '../hooks/useBopOpcUa';
import api, { getActiveWell, getModbusDevices, getPreference, setPreference } from '../api';
import { useRealtimeData } from '../hooks/useRealtimeData';
import { slipsState } from '../telemetry';
import { FIELD } from './cameraTrend';
import { TrendPanel, statValue, useMeta, usePrefs } from './Cameras';
import { fieldQuality, liveValue, gasState, ramState, operationState, num, fmt, bitPlacement, bitTopY, wobDisplay } from './drillingOverviewModel';
import DrillingOverviewScene from './DrillingOverviewScene';
import DrillingAlerts, { useOperationalAlerts } from './DrillingAlerts';
import { plantFrom } from './powerPlant';
import './Cameras.css';
import './DrillingOverview.css';

// Drilling Overview: rig column, power packs, rig-floor camera, process equipment and a vertical three-pen trend.
// Read-only. Live values come from the shared telemetry connection (no per-equipment polling); history from the
// existing history API through the shared trend panel. Unavailable values are "—", unknown states "Unknown".

const QLABEL = { STALE: 'stale', MISSING: 'not received', INVALID: 'invalid value', NO_DATA: 'no live data' };

/** Display value for a registry field: number only when LIVE and the unit is confirmed; raw (for animation) when LIVE. */
const UNIT_SHORT = { ton: 't', tons: 't', tonne: 't', m3: 'm³' };

/**
 * One reading for the page. Unit = the engineering-confirmed unit from Rig Analytics; for fields listed in REG_UNIT,
 * when that confirmation is not recorded, the unit configured on the DAQ-10 register (Modbus configuration, set by the
 * rig) is used instead - the same unit the DrillBit Twin page shows. No unit anywhere -> no value ("—").
 */
function useField(data, meta, regs) {
    return useCallback((key, liveKey = key, regName = null) => {
        const q = fieldQuality(data, liveKey);
        const raw = FIELD[key] ? (q === 'LIVE' ? FIELD[key].get(data) : null) : liveValue(data, liveKey);
        let sv: any = FIELD[key] ? statValue(key, data, meta) : { v: raw, unit: '', dp: 0 };
        const reg = regName && regs ? regs[regName.toUpperCase()] : null;
        if (q === 'LIVE' && sv.v == null && raw != null && reg?.unit) {
            sv = { v: raw, unit: UNIT_SHORT[String(reg.unit).toLowerCase()] || reg.unit, dp: FIELD[key]?.dp ?? 1,
                note: `Unit from the DAQ-10 register configuration (${reg.field_name}, address ${reg.address ?? '?'}${reg.scale != null ? `, scale ${reg.scale}` : ''}).` };
        }
        const note = q !== 'LIVE' ? `Live value ${QLABEL[q] || q.toLowerCase()}` : sv.note || '';
        return { v: q === 'LIVE' ? sv.v : null, unit: sv.unit || '', dp: sv.dp, note, raw, q };
    }, [data, meta, regs]);
}

const BOP_RAMS = [
    { name: 'UPPER PIPE', tags: ['PipeRamUpperStatus', 'PipeRamStatus', 'PIPE_RAM_UPPER_STATUS', 'PIPE_UPPER_STATUS'] },
    { name: 'LOWER PIPE', tags: ['PipeRamLowerStatus', 'PIPE_RAM_LOWER_STATUS', 'PIPE_LOWER_STATUS'] },
    { name: 'BLIND/SHEAR', tags: ['BlindRamStatus', 'BLIND_RAM_STATUS', 'BLIND_STATUS'] },
];
const CAP_KEY = 'drilling_overview_tank_capacity';
const TANKS = [['tank1', 'Tank 1 (suction)'], ['tank2', 'Tank 2'], ['tank3', 'Tank 3'], ['tripTank', 'Trip tank']];

/** Tank capacities, entered by the user (same unit as the DAQ volumes). Saved as a shared app setting. */
function CapacityDialog({ caps, unit, onClose, onSaved }: { caps?: any; unit?: any; onClose?: (...args: any[]) => void; onSaved?: (...args: any[]) => void }) {
    const [form, setForm] = useState(() => Object.fromEntries(TANKS.map(([k]) => [k, caps?.[k] ?? ''])));
    const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
    const save = async () => {
        const out = {};
        for (const [k, label] of TANKS) {
            const t = String(form[k]).trim(); if (t === '') continue;
            const n = Number(t); if (!Number.isFinite(n) || n <= 0) { setErr(`${label}: enter a capacity above 0, or leave it empty`); return; }
            out[k] = n;
        }
        setBusy(true); setErr('');
        try { await setPreference(CAP_KEY, out); onSaved(out); } catch { setErr('Could not save - check that you are signed in.'); } finally { setBusy(false); }
    };
    return <div className="dov-capdlg" role="dialog" aria-label="Tank capacity">
        <h4>TANK CAPACITY</h4>
        <p>Usable capacity of each tank, in the same unit as its DAQ volume ({unit || 'm³'}). The level % and the fill are volume ÷ capacity. Leave empty if not known - that tank then shows "—".</p>
        {TANKS.map(([k, label]) => <label key={k}><span>{label}</span>
            <input type="number" min="0" step="0.1" value={form[k]} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} /><em>{unit || 'm³'}</em></label>)}
        {err && <div className="dov-caperr">{err}</div>}
        <div className="dov-capbtns"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="pri" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></div>
    </div>;
}

const GAS = { lelBN: 'LELGasBN', h2sBN: 'H2SGasBN', lelSS: 'LELGasSS', h2sSS: 'H2SGasSS' };
function alarmCfg(key) { try { return JSON.parse(localStorage.getItem(`alarm_config_${key}`) || 'null'); } catch { return null; } }

export default function DrillingOverview() {
    const { data: live } = useRealtimeData();
    const data = live || {};
    const meta = useMeta();
    const [prefs, setPrefs] = usePrefs('drilling_overview');
    const [rigName, setRigName] = useState('');
    const [caps, setCaps] = useState({});
    const [capOpen, setCapOpen] = useState(false);
    const [current, setCurrent] = useState(null);
    const [hidden, setHidden] = useState(document.hidden);
    const [regs, setRegs] = useState(null);
    useEffect(() => {
        let gone = false;
        // DAQ-10 register configuration (read-only here): field name -> configured unit / address / scale
        getModbusDevices().then(devices => {
            if (gone) return;
            const daq = (Array.isArray(devices) ? devices : []).filter(d => String(d.device_type || d.type || '').toLowerCase().replace(/[^a-z0-9]/g, '') === 'daq10');
            const map = {};
            daq.flatMap(d => d.registers || []).forEach(r => { const n = String(r.field_name || '').trim().toUpperCase(); if (n && !map[n]) map[n] = r; });
            setRegs(map);
        }).catch(() => { if (!gone) setRegs({}); });
        return () => { gone = true; };
    }, []);
    const f = useField(data, meta, regs);

    useEffect(() => { let gone = false; getPreference(CAP_KEY).then(v => { if (!gone && v && typeof v === 'object') setCaps(v); }); return () => { gone = true; }; }, []);
    useEffect(() => {
        let gone = false;
        Promise.allSettled([getActiveWell(), getPreference('rig_name')]).then(([w, p]) => {
            if (gone) return;
            const fromWell = w.status === 'fulfilled' ? w.value?.rig : '';
            const fromPref = p.status === 'fulfilled' && typeof p.value === 'string' ? p.value : '';
            setRigName(fromWell || fromPref || '');
        });
        return () => { gone = true; };
    }, []);
    useEffect(() => { const h = () => setHidden(document.hidden); document.addEventListener('visibilitychange', h); return () => document.removeEventListener('visibilitychange', h); }, []);
    // Current operation from the existing Rig Analytics classifier (server-cached); only while this page is visible.
    useEffect(() => {
        if (hidden) return undefined;
        let gone = false;
        const load = () => api.get('/analytics/current', { params: { range: '-15m' }, timeout: 30000 })
            .catch(e => (e?.response?.status === 404 ? api.get('/analytics/drilling', { params: { range: '-15m' }, timeout: 30000 }) : Promise.reject(e)))
            .then(r => { if (!gone) setCurrent(r.data?.current || null); }).catch(() => { if (!gone) setCurrent(null); });
        load();
        const t = setInterval(load, 30000);
        return () => { gone = true; clearInterval(t); };
    }, [hidden]);

    const s = useMemo(() => {
        const r = ({
        hookLoad: f('HookLoad'), rpm: f('RPM', 'RPM', 'RPM'), torque: f('Torque'), wob: f('WOB', 'WOB', 'WOB'), height: f('BlockPosition'), crown: f('Crownomatic'),
        holeDepth: f('Depth'), bitDepth: f('BitDepth'), spp: f('StandpipePressure'), flowIn: f('FlowRate'), flowOut: f('FlowOutPercent'),
        spm1: f('PUMP1'), spm2: f('PUMP2'), totSpm: f('TotalSPM'), totStrokes: f('TotalStrokes'),
        tank1: f('PitVolume1'), tank2: f('PitVolume2'), tank3: f('PitVolume3'), tripTank: f('TripTank1'), gainLoss: f('GainLoss'),
        });
        // WOB as on the DAQ-10 screen: shown on bottom; "In slips" / "Off bottom" otherwise (raw value in the tooltip)
        r.wob = wobDisplay(r.wob, bitPlacement(r.bitDepth.raw, r.holeDepth.raw), slipsState(data.SLIPS_STAT ?? null).code);
        return r;
    }, [f, data]);
    const gas = useMemo(() => Object.fromEntries(Object.entries(GAS).map(([k, key]) => {
        const v = liveValue(data, key); const g = gasState(v, alarmCfg(key));
        return [k, { v, ...g, note: 'Unit as configured on the DrillBit Twin gas panel; limits from this browser\'s DrillBit Twin alarm settings.' }];
    })), [data]);
    const rams = useMemo(() => BOP_RAMS.map(r => {
        const tag = r.tags.find(t => data[t] != null);
        return { name: r.name, state: ramState({ status: tag ? data[tag] : null }), note: tag ? `Feedback tag ${tag}` : 'No ram position feedback mapped - Unknown' };
    }), [data]);
    const plant = useMemo(() => plantFrom(live, !live || !!live._stale), [live]);
    const operation = operationState(current);
    const alertFeed = useOperationalAlerts(hidden);   // central backend alerts (same on every PC), polled while visible
    const noLive = !live || !Object.keys(live).length || !!live._stale;
    const opc = useBopOpcUa(!hidden);
    // the scene is stretched (at most 25 % wider / 15 % narrower than the artwork) to fill the space left of the trend;
    // text is counter-scaled so lettering keeps its normal shape
    const stageRef = useRef(null);
    useEffect(() => {
        const el = stageRef.current; if (!el || typeof ResizeObserver === 'undefined') return undefined;
        // wider than the artwork: lettering is narrowed back to its normal shape; narrower (square monitors): text is
        // narrowed together with its boxes so it always fits inside them
        const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); if (r.height > 0) el.style.setProperty('--ik', String(Math.min(1, (1120 / 864) / (r.width / r.height)))); });
        ro.observe(el); return () => ro.disconnect();
    }, []);

    // The page fills exactly the space below the app header on every screen / browser zoom (the header height differs
    // between PCs), so the whole scene is always visible without scrolling. Very small windows: the page scrolls.
    const rootRef = useRef(null);
    useEffect(() => {
        const el = rootRef.current; if (!el) return undefined;
        const fit = () => { const top = Math.max(0, el.getBoundingClientRect().top + (window.scrollY || 0)); el.style.height = `${Math.max(420, Math.floor(window.innerHeight - top - 4))}px`; };
        fit(); const t = setTimeout(fit, 300);
        window.addEventListener('resize', fit);
        return () => { clearTimeout(t); window.removeEventListener('resize', fit); };
    }, []);

    return <div ref={rootRef} className={`dov${hidden ? ' is-hidden' : ''}`}>
        <div className="dov-left">
            <div className="dov-stage" ref={stageRef}>
                <DrillingOverviewScene s={s} rams={rams} gas={gas} plant={plant} rigName={rigName} operation={operation} caps={caps} onEditCaps={() => setCapOpen(true)} />
                <DrillingAlerts feed={alertFeed} onReload={alertFeed.reload} bitTop={bitTopY(bitPlacement(s.bitDepth.raw, s.holeDepth.raw))} />
                {capOpen && <CapacityDialog caps={caps} unit={s.tank1.unit} onClose={() => setCapOpen(false)} onSaved={v => { setCaps(v); setCapOpen(false); }} />}
                {noLive && <div className="dov-stalebar">No live PLC data - values show "—", animation stopped. History remains available.</div>}
            </div>
        </div>
        <div className="dov-right">
            <Link to="/operation?tab=bop" className="dov-bop-link">
                <strong>BOP OPC UA</strong> <span>{opc?.status || 'Checking…'}</span>
                {opc?.status === 'Reporting' && <small>{[['annular', 'Annular'], ['pipe', 'Pipe'], ['blind', 'Blind'], ['shear', 'Shear']]
                    .map(([key, label]) => `${label}: ${opc.positions?.[key] || 'Unknown'}`).join(' · ')}</small>}
            </Link>
            <TrendPanel data={live || {}} meta={meta} prefs={prefs} setPrefs={setPrefs} selectedHistoryOnly />
        </div>
    </div>;
}
