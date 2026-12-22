import type { ReactNode } from 'react';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { AreaChart, Area, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, BarChart, Bar, Cell, PieChart, Pie, Legend, LabelList } from 'recharts';
import { Flame, AlertTriangle, Zap, Target, X, RefreshCw, ChevronRight, Activity, Settings, ArrowDownCircle, MapPin } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getRigData, peekRigData, getPreference, setPreference } from '../api';
import RadialGauge from '../components/RadialGauge';
import { BopTiles, PowerPackTiles, PumpTile } from '../components/rigTiles';
import { availableTelemetry, formatReading, slipsState, withHistoryGaps } from '../telemetry';
import { ResponsiveGridLayout } from 'react-grid-layout';
import SinglePointModal from '../components/SinglePointModal';
import TwinstopSettingsModal from '../components/TwinstopSettingsModal';
import { useRigHooter } from '../plcWrite';
import { playAlarmTone } from '../alarmTone';
import ParameterSettingsModal, { getAlarmColorClass } from '../components/ParameterSettingsModal';
import NumericKeypad from '../components/NumericKeypad';
import { convertUnitValue, DisplayUnitMenu, getUnitFamily, readDisplayUnitPreferences, saveDisplayUnitPreference } from '../components/displayUnits';
import { canAccessCalibration, getStoredRole, isViewer } from '../auth';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import { subscribeLive } from '../liveSocket';

// Reusable Card component with a dark layout props via forwardRef
const Card = React.forwardRef(({ title, children, className = '', contentClassName = '', style, customHeader, dragEnabled = false, ...props }: { title?: any; children?: ReactNode; className?: string; contentClassName?: string; style?: any; customHeader?: any; dragEnabled?: boolean; [key: string]: any }, ref: any) => (
    <div ref={ref} style={style} className={`bg-nov-card border border-nov-border rounded-xl shadow-xl flex flex-col overflow-hidden ${className}`} {...props}>
        {title && (
            <div className={`bg-white/5 p-2 border-b border-nov-border flex items-center justify-between transition-colors relative group`}>
                <span className="text-sm text-gray-400 font-bold uppercase tracking-wider w-full text-center">{title}</span>
            </div>
        )}
        <div className={`p-4 flex-1 flex flex-col min-h-0 relative ${contentClassName}`}>
            {children}
        </div>
    </div>
));

// KPI Card for the left column, supports grid layout props
const KPICard = React.forwardRef(({ title, value, subtitle, valueColor = 'text-white', className = '', style, ...props }: { title?: any; value?: any; subtitle?: any; valueColor?: string; className?: string; style?: any; [key: string]: any }, ref: any) => (
    <div ref={ref} style={style} className={`bg-[#1a1c23] border border-white/5 rounded-xl flex flex-col items-center justify-center shadow-lg transition-colors ${className}`} {...props}>
        <span className="text-sm text-gray-400 font-bold mb-2 text-center uppercase">{title}</span>
        <span className={`text-4xl font-bold font-sans tabular-nums ${valueColor}`}>{value}</span>
        {subtitle && <span className="text-xs text-gray-500 mt-1">{subtitle}</span>}
    </div>
));

// Animated progress bar with high-fidelity glow effect
const ProgressBar = ({ title, value, max, displayValue, gradient, glowColor = 'rgba(6,182,212,0.3)' }: { title?: any; value?: any; max?: any; displayValue?: any; gradient?: any; glowColor?: string }) => {
    const percent = Math.min(100, Math.max(0, (value / max) * 100));
    const isActive = value > 0;
    return (
        <div className="w-full mb-1 group">
            <div className="flex justify-between items-baseline mb-1 px-1">
                <span className="text-[9px] font-black text-gray-500 uppercase tracking-[0.2em]">{title}</span>
                <span className={`text-xl font-sans tabular-nums font-black text-white ${isActive ? 'text-glow-green' : ''} drop-shadow-lg`}>{displayValue}</span>
            </div>
            <div className="h-2.5 w-full bg-slate-900/90 rounded-full overflow-hidden relative border border-white/5">
                <div 
                    className={`h-full bg-gradient-to-r ${gradient} rounded-full transition-all duration-1000 ease-in-out relative`}
                    style={{ 
                        width: `${percent}%`,
                        boxShadow: isActive ? `0 0 15px ${glowColor}, 0 0 5px ${glowColor}` : 'none'
                    }}
                >
                    {isActive && (
                        <>
                            <div className="absolute inset-0 bg-gradient-to-r from-white/0 via-white/20 to-white/0 animate-pulse rounded-full" />
                            <div className="absolute right-0 top-0 bottom-0 w-1 bg-white/60 blur-[2px]" />
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

function useActualContainerDimensions() {
    const [dimensions, setDimensions] = useState({ width: 1200, height: 700 });
    const ref = useRef(null);
    useEffect(() => {
        if (!ref.current) return;
        const observer = new ResizeObserver((entries) => {
            if (entries && entries.length > 0) {
                setDimensions({
                    width: entries[0].contentRect.width - 10,
                    height: entries[0].contentRect.height
                });
            }
        });
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, []);
    return { ref, ...dimensions };
}

const TWIN_LAYOUT_STORAGE_KEY = 'drillingTwinLayout_admin_v11';

function mergeWidgetsWithSavedLayout(defaultWidgets, savedLayout) {
    if (!Array.isArray(savedLayout) || savedLayout.length === 0) {
        return defaultWidgets;
    }

    const savedById = new Map(savedLayout.map((item) => [item.i || item.id, item]));

    return defaultWidgets.map((widget) => {
        const savedWidget = savedById.get(widget.i);
        if (!savedWidget) {
            return widget;
        }

        return {
            ...widget,
            x: typeof savedWidget.x === 'number' ? savedWidget.x : widget.x,
            y: typeof savedWidget.y === 'number' ? savedWidget.y : widget.y,
            w: typeof savedWidget.w === 'number' ? savedWidget.w : widget.w,
            h: typeof savedWidget.h === 'number' ? savedWidget.h : widget.h,
        };
    });
}



export default function DrillingTwin() {
    const navigate = useNavigate();
    const [realData, setRealData] = useState(() => peekRigData() || {});   // last values at once, polling refreshes
    const [displayUnits, setDisplayUnits] = useState(readDisplayUnitPreferences);
    const [activeUnitMenu, setActiveUnitMenu] = useState(null);
    const [history, setHistory] = useState([]);
    const [isSinglePointModalOpen, setIsSinglePointModalOpen] = useState(false);
    const [isTwinstopModalOpen, setIsTwinstopModalOpen] = useState(false);
    const [bgTheme, setBgTheme] = useState(() => {
        return localStorage.getItem('drillbit_twin_bg_theme') || '#0b0c10';
    });

    useEffect(() => {
        const handleThemeChange = () => {
            setBgTheme(localStorage.getItem('drillbit_twin_bg_theme') || '#0b0c10');
        };
        window.addEventListener('bg_theme_changed', handleThemeChange);
        return () => window.removeEventListener('bg_theme_changed', handleThemeChange);
    }, []);

    const isDemoMode = false;
    const data = availableTelemetry(realData) || {};
    const selectedUnit = (key, sourceUnit) => displayUnits[key] || sourceUnit;
    const valueInUnit = (key, value, sourceUnit) => convertUnitValue(value, sourceUnit, selectedUnit(key, sourceUnit));
    const updateDisplayUnit = (key, unit) => {
        saveDisplayUnitPreference(key, unit);
        setDisplayUnits(current => ({ ...current, [key]: unit }));
    };
    useEffect(() => {
        const syncUnits = event => setDisplayUnits(event.detail || readDisplayUnitPreferences());
        window.addEventListener('twin_unit_changed', syncUnits);
        return () => window.removeEventListener('twin_unit_changed', syncUnits);
    }, []);

    // Twinstop and Air Pressure Safety Alarms
    const livePopups = [];
    const bhVal = data.BlockPosition || data.BLOCK_POS || data.BLOCK_HEIGHT || 0;
    const crownLimitVal = data.Crownomatic || 0;
    const floorLimitVal = data.Flooromatic || 0;
    const offsetVal = data.AlarmOffset || 0;
    const airPressureVal = data.rap || 0;
    const airPressureSetPointVal = data.AirPressureSetPoint || 0;

    // 1. Crownomatic Setpoint => BH (Crown saver ON)
    if (crownLimitVal > 0 && bhVal >= crownLimitVal) {
        livePopups.push({
            id: 'crown_on',
            type: 'critical',
            title: 'Crown saver ON',
            message: `Block Height (${bhVal.toFixed(2)}m) has reached or exceeded the Crownomatic setpoint (${crownLimitVal.toFixed(2)}m)!`
        });
    }
    // 2. Alarm Offset => BH (CROWN SAVER alert)
    else if (crownLimitVal > 0 && offsetVal > 0 && bhVal >= (crownLimitVal - offsetVal)) {
        livePopups.push({
            id: 'crown_alert',
            type: 'warning',
            title: 'CROWN SAVER alert',
            message: `Block Height (${bhVal.toFixed(2)}m) has reached the warning zone (${(crownLimitVal - offsetVal).toFixed(2)}m)!`
        });
    }

    // 3. Flooromatic Setpoint =< BH (Floor saver ON)
    if (floorLimitVal > 0 && bhVal <= floorLimitVal) {
        livePopups.push({
            id: 'floor_on',
            type: 'critical',
            title: 'Floor saver ON',
            message: `Block Height (${bhVal.toFixed(2)}m) has reached or fallen below the Flooromatic setpoint (${floorLimitVal.toFixed(2)}m)!`
        });
    }
    // 4. Alarm Offset =< BH (Floor saver alert)
    else if (floorLimitVal > 0 && offsetVal > 0 && bhVal <= (floorLimitVal + offsetVal)) {
        livePopups.push({
            id: 'floor_alert',
            type: 'warning',
            title: 'Floor saver alert',
            message: `Block Height (${bhVal.toFixed(2)}m) has reached the warning zone (${(floorLimitVal + offsetVal).toFixed(2)}m)!`
        });
    }

    // 5. Air Pressure Setpoint =< Air Pressure (Rig air pressure low)
    if (airPressureSetPointVal > 0 && airPressureVal > 0 && airPressureVal <= airPressureSetPointVal) {
        livePopups.push({
            id: 'air_low',
            type: 'critical',
            title: 'Rig air pressure low',
            message: `Air Pressure (${airPressureVal.toFixed(1)} psi) is below or equal to setpoint (${airPressureSetPointVal.toFixed(1)} psi)!`
        });
    }

    const activePopupsToShow = livePopups;
    // Universal alarm config popup — set to { paramKey, label, unit, defaultMax } to open
    const [activeConfigParam, setActiveConfigParam] = useState(null);
    const role = getStoredRole();
    const calibrationEnabled = canAccessCalibration(role);
    const canConfigure = !isViewer(role); // viewer: read-only, cannot set alarm thresholds
    const canEditLayout = false;
    const { ref: containerRef, width: containerWidth, height: containerHeight } = useActualContainerDimensions();
    const calculatedRowHeight = useMemo(() => {
        // 8 rows, 7 gaps of 4 px and 18 px of padding fill the screen; small screens keep a readable height and scroll.
        return Math.max(76, Math.floor((containerHeight - 7 * 4 - 18) / 8));
    }, [containerHeight]);
    
    // Initial default widget configuration - perfectly matching the requested layout proportions
    const defaultWidgets = [
        { id: 'twinstop', i: 'twinstop', type: 'Graphic', title: 'TWINSTOP', x: 0, y: 0, w: 2, h: 4, minW: 2, minH: 3 },
        { id: 'mudPump', i: 'mudPump', type: 'PumpPanel', title: 'MUD PUMP', x: 2, y: 0, w: 6, h: 4, minW: 3, minH: 3 },
        { id: 'hookload', i: 'hookload', type: 'Gauge', title: 'HOOKLOAD', x: 8, y: 0, w: 4, h: 4, minW: 2, minH: 3, dataKey: 'HookLoad', subKey: 'WOV' },
        
        { id: 'bop', i: 'bop', type: 'BOPStatus', title: 'BOP STATUS', x: 0, y: 4, w: 3, h: 2, minW: 2, minH: 2,
          params: [
              { label: 'ANNULAR', key: 'AnnularPressure', color: 'purple', unit: 'psi' },
              { label: 'ACCUM', key: 'AccumPressure', color: 'sky', unit: 'psi' },
              { label: 'MANIFOLD', key: 'ManifoldPressure', color: 'violet', unit: 'psi' }
          ]
        },
        { id: 'mudVol', i: 'mudVol', type: 'MudVolume', title: 'MUD VOLUME', x: 3, y: 4, w: 5, h: 4, minW: 2, minH: 2,
          keys: ['PitVolume1', 'PitVolume2', 'PitVolume3', 'TripTank1']
        },
        { id: 'keyParams', i: 'keyParams', type: 'StatusGrid', title: 'KEY PARAMETERS', x: 8, y: 4, w: 4, h: 2, minW: 2, minH: 2, 
          params: [
              { label: 'ROT.RPM', key: 'RPM', color: 'cyan', icon: 'Activity', unit: '' },
              { label: 'ROT.TORQUE', key: 'Torque', color: 'amber', icon: 'Settings', unitKey: 'Torque_UNIT', unit: '' },
              { label: 'Air Pressure', key: 'rap', color: 'cyan', icon: 'Zap', unit: 'psi' },
              { label: 'TLP TORQUE', key: 'Pipe Torque', color: 'amber', icon: 'Settings', unit: 'ft-lbf', defaultMax: 5000 },
              { label: 'BLOCK HEIGHT', key: 'BlockPosition', fallbackKey: 'BLOCK_HEIGHT', color: 'cyan', unit: 'm', defaultMax: 50 },
              { label: 'ROP', key: 'ROP', color: 'emerald', unit: 'm/hr', defaultMax: 100 }
          ]
        },

        { id: 'powerPack', i: 'powerPack', type: 'PowerGrid', title: 'POWER PACK', x: 0, y: 6, w: 3, h: 2, minW: 2, minH: 2 },
        { id: 'gas', i: 'gas', type: 'StatusGrid', title: 'GAS MONITORING', x: 8, y: 6, w: 4, h: 2, minW: 2, minH: 2,
          params: [
              { label: 'LEL SS', key: 'LELGasSS', color: 'cyan', icon: 'Flame', unit: '%' },
              { label: 'LEL BN', key: 'LELGasBN', color: 'amber', icon: 'Flame', unit: '%' },
              { label: 'H2S SS', key: 'H2SGasSS', color: 'cyan', icon: 'AlertTriangle', unit: 'ppm' },
              { label: 'H2S BN', key: 'H2SGasBN', color: 'amber', icon: 'AlertTriangle', unit: 'ppm' }
          ]
        }
    ];

    console.log("🚀 MISSION CONTROL UI v22 ACTIVE");
    
    const [widgets, setWidgets] = useState(defaultWidgets);

    const isLayoutLoadedRef = useRef(false);

    useEffect(() => {
        const loadLayout = async () => {
            try {
                const saved = await getPreference(TWIN_LAYOUT_STORAGE_KEY);
                if (saved && Array.isArray(saved)) {
                    setWidgets(mergeWidgetsWithSavedLayout(defaultWidgets, saved));
                }
            } catch (e) {
                console.error("Failed to fetch layout from server", e);
            } finally {
                isLayoutLoadedRef.current = true;
            }
        };
        loadLayout();
    }, []);

    // Listen to real-time layout changes broadcasted by other admin actions via WebSocket
    useEffect(() => {
        // Layout changes from other screens arrive on the shared live connection (one per browser tab).
        return subscribeLive({
            onMessage: (message) => {
                if (message?._type === 'preference_updated' && message.key === TWIN_LAYOUT_STORAGE_KEY) {
                        console.log("🔄 Real-time Layout Update Received:", message.value);
                        setWidgets(mergeWidgetsWithSavedLayout(defaultWidgets, message.value));
                }
            },
        });
    }, []);

    const gridLayoutItems: any = widgets.map(widget => ({
        ...widget,
        static: !canEditLayout,
        isDraggable: canEditLayout,
        isResizable: canEditLayout,
        resizeHandles: canEditLayout ? ['s', 'e', 'se'] : [],
    }));

    const onLayoutChange = (currentLayout, allLayouts) => {
        setWidgets(prev => {
            const targetLayout = allLayouts.lg || currentLayout;
            const nextWidgets = prev.map(w => {
                const layoutItem = targetLayout.find(l => l.i === w.i);
                return layoutItem ? { ...w, ...layoutItem } : w;
            });
            // Admin only: if they move a widget, save the layout to the backend
            if (canEditLayout && isLayoutLoadedRef.current) {
                const layoutSnapshot = nextWidgets.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }));
                setPreference(TWIN_LAYOUT_STORAGE_KEY, layoutSnapshot).catch(e => console.error("Failed to sync layout", e));
            }
            return nextWidgets;
        });
    };

    useEffect(() => {
        const fetch = async () => {
            try {
                const rigData = await getRigData();
                if (rigData && !rigData.error) {
                    setRealData(rigData);
                }
            } catch (error) {
                // handle error
            }
        };
        fetch();
        const interval = setInterval(fetch, 1000);
        return () => clearInterval(interval);
    }, []);


    const checkCalibrationEnabled = () => {
        if (!calibrationEnabled) {
            alert('Viewer access is read-only. Sign in as operator or admin to use calibration controls.');
            return false;
        }
        return true;
    };

    // Mud Volumes mapped to telemetry keys
    const mudVolumes = [
        { name: 'Tank 1', value: data.PitVolume1 || data.TANK1_VOL || 0, fill: '#60A5FA' },
        { name: 'Tank 2', value: data.PitVolume2 || data.TANK2_VOL || 0, fill: '#34D399' },
        { name: 'Tank 3', value: data.PitVolume3 || data.TANK3_VOL || 0, fill: '#FBBF24' },
        { name: 'Trip Tank', value: data.TripTank1 || data.TT1_VOL || 0, fill: '#F87171' }
    ];

    // Pump Data mapped to telemetry keys
    const spm1 = data.SPM1 ?? data.MP1_SPM ?? null;
    const spm2 = data.SPM2 ?? data.MP2_SPM ?? null;
    const totalSpm = data.TotalSPM ?? data.TOT_SPM ?? (spm1 != null && spm2 != null ? spm1 + spm2 : null);
    const pumpPressure = data.StandpipePressure ?? data['Standpipe Pressure'] ?? null;
    const pump1Status = spm1 > 0 ? "ON" : "OFF";
    const pump2Status = spm2 > 0 ? "ON" : "OFF";


    // ── Live Alarm Scanner ───────────────────────────────────────────────────────
    // Scans all stored alarm configs and checks current data values.
    // Returns an array of active alarm events with severity.
    const [alarmsAck, setAlarmsAck] = useState(false);

    // Global Alarm State Listener
    const [globalAlarmsEnabled, setGlobalAlarmsEnabled] = useState(() => {
        return localStorage.getItem('global_alarms_enabled') !== 'false';
    });

    useEffect(() => {
        const handleToggle = () => {
            setGlobalAlarmsEnabled(localStorage.getItem('global_alarms_enabled') !== 'false');
        };
        window.addEventListener('global_alarms_toggled', handleToggle);
        return () => window.removeEventListener('global_alarms_toggled', handleToggle);
    }, []);

    // hasData: true only when the backend actually sent a numeric value (not a fallback 0)
    const allMonitoredParams = [
        // Hook Load / WOB
        { paramKey: 'WOH',        label: 'HOOK LOAD',         value: data.WOH  || data.HookLoad || 0, hasData: data.WOH != null || data.HookLoad != null },
        { paramKey: 'WOB',        label: 'WEIGHT ON BIT',     value: data.WOB  || 0,                  hasData: data.WOB != null },
        // Mud Pump
        { paramKey: 'MP1_SPM',    label: 'PUMP 1 SPM',        value: data.SPM1 || data.MP1_SPM || 0,  hasData: data.SPM1 != null || data.MP1_SPM != null },
        { paramKey: 'MP2_SPM',    label: 'PUMP 2 SPM',        value: data.SPM2 || data.MP2_SPM || 0,  hasData: data.SPM2 != null || data.MP2_SPM != null },
        { paramKey: 'STP_PRS',    label: 'STANDPIPE PRESSURE',value: data.StandpipePressure || 0,      hasData: data.StandpipePressure != null },
        // Rotary
        { paramKey: 'RPM',        label: 'ROTARY RPM',        value: data.RPM  || 0,                  hasData: data.RPM != null },
        { paramKey: 'Torque',     label: 'TORQUE',            value: data.Torque || 0,                hasData: data.Torque != null },
        { paramKey: 'rap',        label: 'Air Pressure',      value: data.rap  || 0,                  hasData: data.rap != null },
        // Gas
        { paramKey: 'LELGasSS',   label: 'LEL (SS)',          value: data.LELGasSS || 0,              hasData: data.LELGasSS != null },
        { paramKey: 'LELGasBN',   label: 'LEL (BN)',          value: data.LELGasBN || 0,              hasData: data.LELGasBN != null },
        { paramKey: 'H2SGasSS',   label: 'H2S (SS)',          value: data.H2SGasSS || 0,              hasData: data.H2SGasSS != null },
        { paramKey: 'H2SGasBN',   label: 'H2S (BN)',          value: data.H2SGasBN || 0,              hasData: data.H2SGasBN != null },
        // Mud Volume
        { paramKey: 'PitVolume1', label: 'TANK 1',            value: data.PitVolume1 || 0,            hasData: data.PitVolume1 != null },
        { paramKey: 'PitVolume2', label: 'TANK 2',            value: data.PitVolume2 || 0,            hasData: data.PitVolume2 != null },
        { paramKey: 'PitVolume3', label: 'TANK 3',            value: data.PitVolume3 || 0,            hasData: data.PitVolume3 != null },
        { paramKey: 'TripTank1',  label: 'TRIP TANK',         value: data.TripTank1  || 0,            hasData: data.TripTank1 != null },
        { paramKey: 'FlowRate',   label: 'FLOW RATE',         value: data.FlowRate   || 0,            hasData: data.FlowRate != null },
        { paramKey: 'GainLoss',   label: 'GAIN/LOSS',         value: data.GainLoss   || 0,            hasData: data.GainLoss != null },
    ];

    const activeAlarms = allMonitoredParams.reduce((acc, { paramKey, label, value, hasData }) => {
        if (!globalAlarmsEnabled) return acc;
        // Skip all alarm checks when no real data has arrived from the source.
        // This prevents false Low/LowLow alarms caused by the fallback 0 value
        // when no sensor/modbus input is connected.
        if (!hasData) return acc;

        const cfg = (() => { 
            try { 
                const stored = localStorage.getItem(`alarm_config_${paramKey}`);
                if (stored) return JSON.parse(stored);
                return null; 
            } catch { 
                return null; 
            } 
        })();
        if (!cfg) return acc;
        let severity = null;
        if (value >= cfg.highHigh && !['rap'].includes(paramKey))    severity = 'HH';
        else if (value >= cfg.high && !['rap'].includes(paramKey))   severity = 'H';
        // LOW-side alarms: skip when value is exactly 0 — this means the sensor
        // is offline / no signal received. A genuine 0 reading is indistinguishable
        // from "no data" at this layer, so we suppress to avoid false alarms.
        // Also bypass low alarms for gas, WOH, HookLoad, and WOB monitoring parameters.
        else if (value !== 0 && value <= cfg.lowLow && !['LELGasSS', 'LELGasBN', 'H2SGasSS', 'H2SGasBN', 'WOB'].includes(paramKey)) severity = 'LL';
        else if (value !== 0 && value <= cfg.low && !['LELGasSS', 'LELGasBN', 'H2SGasSS', 'H2SGasBN', 'WOB'].includes(paramKey))    severity = 'L';
        if (severity) acc.push({ paramKey, label, value, severity });
        return acc;
    }, []);


    // Reset ack when all alarms clear
    useEffect(() => {
        if (activeAlarms.length === 0) setAlarmsAck(false);
    }, [activeAlarms.length]);

    // ── Alarm Audio Engine (Web Audio API — no external files needed) ──────────
    const alarmAudioRef = useRef(null);   // holds the repeating interval ID

    useEffect(() => {
        // Clear any previous alarm interval
        if (alarmAudioRef.current) {
            clearInterval(alarmAudioRef.current);
            alarmAudioRef.current = null;
        }

        if (activeAlarms.length === 0 || alarmsAck) return;

        const hasCritical = activeAlarms.some(a => a.severity === 'HH' || a.severity === 'LL');

        // Play immediately then repeat
        playAlarmTone(hasCritical);
        alarmAudioRef.current = setInterval(() => playAlarmTone(hasCritical), hasCritical ? 1500 : 4000);

        return () => {
            if (alarmAudioRef.current) clearInterval(alarmAudioRef.current);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeAlarms.length, alarmsAck]);

    const hooterProblem = useRigHooter(activeAlarms.length > 0 && !alarmsAck);

    // Helper to render widget content based on type
    const renderWidgetContent = (w) => {
        switch(w.type) {
            case 'Gauge':
                const isHookload = w.id === 'hookload';
                const wohCfg = JSON.parse(localStorage.getItem('alarm_config_WOH') || localStorage.getItem('hookload_config') || '{}');
                const gaugeKey = isHookload ? 'WOH' : w.dataKey;
                const sourceGaugeUnit = isHookload ? 'ton' : (w.unit || '');
                const gaugeUnit = selectedUnit(gaugeKey, sourceGaugeUnit);
                const maxScale = valueInUnit(gaugeKey, isHookload ? (wohCfg.scaleMax || 200) : (w.max || 100), sourceGaugeUnit);
                const wohAlarm = isHookload ? activeAlarms.find(a => a.paramKey === 'WOH' && (a.severity === 'HH' || a.severity === 'H')) : null;

                return (
                    <div className="w-full h-full flex flex-col items-center justify-start relative pt-2">
                        {activeUnitMenu === gaugeKey && <DisplayUnitMenu sourceUnit={sourceGaugeUnit} value={gaugeUnit} onChange={unit => updateDisplayUnit(gaugeKey, unit)} onClose={() => setActiveUnitMenu(null)} />}
                        {/* Demo Mode Button Removed */}
                        {wohAlarm && (
                            <div className="absolute top-1.5 inset-x-0 z-30 flex flex-col items-center pointer-events-none px-2">
                                <div className={`${wohAlarm.severity === 'HH' ? 'bg-red-600 border border-red-500 text-white' : 'bg-amber-500 border border-amber-400 text-black'} font-black text-[8px] px-2.5 py-0.5 rounded shadow tracking-wider animate-pulse flex items-center gap-1`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${wohAlarm.severity === 'HH' ? 'bg-white' : 'bg-black'} animate-ping`} />
                                    HOOK LOAD {wohAlarm.severity === 'HH' ? 'HIGH HIGH ALARM' : 'HIGH ALARM'}
                                </div>
                            </div>
                        )}
                        <RadialGauge 
                            value={valueInUnit(gaugeKey, isHookload ? (data['HookLoad'] ?? data['WOH'] ?? null) : (data[w.dataKey] ?? null), sourceGaugeUnit)} 
                            min={0} max={maxScale} 
                            majorStep={isHookload ? (maxScale / 10) : 10}
                            minorStep={isHookload ? (maxScale / 50) : 2}
                            label={isHookload ? 'WOH' : w.title} 
                            unit={gaugeUnit} 
                            size="lg"
                            subValue={isHookload ? valueInUnit(gaugeKey, (data['WOB'] ?? null), 'ton') : (w.subKey ? data[w.subKey] : null)}
                            subLabel={isHookload ? 'WOB' : w.subLabel}
                            subUnit={isHookload ? gaugeUnit : undefined}
                            onUnitClick={getUnitFamily(sourceGaugeUnit).length > 1 ? () => setActiveUnitMenu(gaugeKey) : undefined}
                            onLabelClick={isHookload && canConfigure ? () => setActiveConfigParam({ paramKey:'WOH', label:'HOOK LOAD', unit:'ton', defaultMax:200 }) : undefined}
                            onSubLabelClick={isHookload && canConfigure ? () => setActiveConfigParam({ paramKey:'WOB', label:'WEIGHT ON BIT', unit:'ton', defaultMax:100 }) : undefined}
                        />
                    </div>
                );
            case 'MudVolume':
                const mudVolumes = [
                    { key: 'PitVolume1', name: 'Tank 1', value: data.PitVolume1 ?? null, unit: 'm³', fill: '#38bdf8', defaultMax: 62 },
                    { key: 'PitVolume2', name: 'Tank 2', value: data.PitVolume2 ?? null, unit: 'm³', fill: '#4ade80', defaultMax: 62 },
                    { key: 'PitVolume3', name: 'Tank 3', value: data.PitVolume3 ?? null, unit: 'm³', fill: '#fbbf24', defaultMax: 62 },
                    { key: 'TripTank1',  name: 'Trip Tank', value: data.TripTank1 ?? null, unit: 'm³', fill: '#f87171', defaultMax: 20 }
                ];
                return (
                    <div className="flex flex-col h-full gap-1 p-1">
                        <div className="rt-tanks">
                            {mudVolumes.map(tank => {
                                const tankCfg = JSON.parse(localStorage.getItem(`alarm_config_${tank.key}`) || '{}');
                                const tankUnit = selectedUnit(tank.key, tank.unit);
                                const tankValue = valueInUnit(tank.key, tank.value, tank.unit);
                                const tankMax = valueInUnit(tank.key, tankCfg.scaleMax || tank.defaultMax, tank.unit);
                                const level = tankValue == null ? null : Math.max(0, Math.min(100, (tankValue / tankMax) * 100));
                                return (
                                <div key={tank.key} className={`rt-tank ${canConfigure ? 'cursor-pointer' : ''}`} title={`${tank.name}: drawn on a scale of 0 to ${formatReading(tankMax, 0)} ${tankUnit}`}
                                     onClick={canConfigure ? () => setActiveConfigParam({ paramKey: tank.key, label: tank.name, unit: tank.unit, defaultMax: tank.defaultMax }) : undefined}>
                                    {activeUnitMenu === tank.key && <DisplayUnitMenu sourceUnit={tank.unit} value={tankUnit} onChange={unit => updateDisplayUnit(tank.key, unit)} onClose={() => setActiveUnitMenu(null)} />}
                                    <small>{formatReading(tankMax, 0)} {tankUnit} scale</small>
                                    <div className={`rt-vessel ${level == null ? 'is-none' : ''}`}>{level != null && <i style={{ height: `${level}%` }} />}</div>
                                    <div className={`rt-tank-read ${getAlarmColorClass(tank.value, tank.key, 'text-white')}`}><strong>{formatReading(tankValue, 1)}</strong>
                                        <button type="button" onClick={event => { event.stopPropagation(); if (getUnitFamily(tank.unit).length > 1) setActiveUnitMenu(tank.key); }}>{tankUnit}</button></div>
                                    <small>{tank.name}</small>
                                </div>
                                );
                            })}
                        </div>
                        <div className="flex w-full pt-2 pb-1.5 border-t border-white/5 bg-black/20 rounded-xl overflow-x-auto custom-scrollbar">
                             {[
                                 { key: 'TotalVolume',    label: 'TOTAL VOL.', val: data.TotalVolume ?? null, unit: 'm³', color: 'text-white', defaultMax: 800 },
                                 { key: 'FlowRate',       label: 'FLOW IN',   val: data.FlowRate ?? null, unit: 'gpm', color: 'text-white', defaultMax: 1200 },
                                 { key: 'FlowOutPercent', label: 'FLOW OUT',  val: data.FlowOutPercent ?? null, unit: '%',   color: 'text-white', defaultMax: 100 },
                                 { key: 'GainLoss',       label: 'GAIN/LOSS', val: data.GainLoss ?? null, unit: data.GainLoss_UNIT || '', color: 'text-white', defaultMax: 50 }
                             ].map((s, i) => {
                                 const unit = selectedUnit(s.key, s.unit);
                                 const displayValue = valueInUnit(s.key, s.val, s.unit);
                                 return (
                                 <div key={i}
                                      className={`flex flex-col items-center flex-1 rounded-lg transition-colors ${i === 1 ? 'border-x border-white/5' : ''} ${canConfigure ? 'cursor-pointer hover:bg-white/5' : 'cursor-default'}`}
                                      onClick={canConfigure ? () => setActiveConfigParam({ paramKey: s.key, label: s.label, unit: s.unit, defaultMax: s.defaultMax }) : undefined}>
                                     {activeUnitMenu === s.key && <DisplayUnitMenu sourceUnit={s.unit} value={unit} onChange={next => updateDisplayUnit(s.key, next)} onClose={() => setActiveUnitMenu(null)} />}
                                     <span className="text-[8px] text-gray-500 font-black tracking-widest mb-1 uppercase">{s.label}</span>
                                     <span className={`text-xl font-black font-sans tabular-nums leading-none drop-shadow-lg mb-0.5 ${getAlarmColorClass(s.val, s.key, s.color)}`}>{formatReading(displayValue, 1)}</span>
                                     <button type="button" onClick={event => { event.stopPropagation(); if (getUnitFamily(s.unit).length > 1) setActiveUnitMenu(s.key); }} className={`text-[7px] font-black uppercase tracking-widest ${getUnitFamily(s.unit).length > 1 ? 'cursor-pointer text-cyan-300' : 'cursor-default text-gray-600'}`}>{unit}</button>
                                 </div>
                             );})}
                        </div>
                    </div>
                );
            case 'StatusGrid':
                const gridClass = (w.params || []).length > 4 ? 'grid-cols-3 grid-rows-2' : 'grid-cols-2 grid-rows-2';
                const lelAlarms = w.id === 'gas' ? activeAlarms.filter(a => ['LELGasSS', 'LELGasBN'].includes(a.paramKey) && (a.severity === 'HH' || a.severity === 'H')) : [];
                const h2sAlarms = w.id === 'gas' ? activeAlarms.filter(a => ['H2SGasSS', 'H2SGasBN'].includes(a.paramKey) && (a.severity === 'HH' || a.severity === 'H')) : [];

                return (
                    <div className="w-full h-full relative">
                        {/* LEL Alarms - Upper side (between Gas Monitoring title and LEL boxes) */}
                        {lelAlarms.length > 0 && (
                            <div className="absolute top-0.5 inset-x-0 z-30 flex flex-col items-center pointer-events-none gap-0.5 px-2">
                                {lelAlarms.map((alarm, idx) => {
                                    const cleanLabel = alarm.paramKey === 'LELGasSS' ? 'LEL SS' : 'LEL BN';
                                    const isHighHigh = alarm.severity === 'HH';
                                    const alarmText = `${cleanLabel} ${isHighHigh ? 'HIGH HIGH ALARM' : 'HIGH ALARM'}`;
                                    const bgColor = isHighHigh ? 'bg-red-600 border border-red-500 text-white' : 'bg-amber-500 border border-amber-400 text-black';
                                    const dotColor = isHighHigh ? 'bg-white' : 'bg-black';

                                    return (
                                        <div key={idx} className={`${bgColor} font-black text-[8px] px-2.5 py-0.5 rounded shadow tracking-wider animate-pulse flex items-center gap-1`}>
                                            <span className={`w-1.5 h-1.5 rounded-full ${dotColor} animate-ping`} />
                                            {alarmText}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {/* H2S Alarms - Lower side (below H2S boxes) */}
                        {h2sAlarms.length > 0 && (
                            <div className="absolute bottom-0.5 inset-x-0 z-30 flex flex-col items-center pointer-events-none gap-0.5 px-2">
                                {h2sAlarms.map((alarm, idx) => {
                                    const cleanLabel = alarm.paramKey === 'H2SGasSS' ? 'H2S SS' : 'H2S BN';
                                    const isHighHigh = alarm.severity === 'HH';
                                    const alarmText = `${cleanLabel} ${isHighHigh ? 'HIGH HIGH ALARM' : 'HIGH ALARM'}`;
                                    const bgColor = isHighHigh ? 'bg-red-600 border border-red-500 text-white' : 'bg-amber-500 border border-amber-400 text-black';
                                    const dotColor = isHighHigh ? 'bg-white' : 'bg-black';

                                    return (
                                        <div key={idx} className={`${bgColor} font-black text-[8px] px-2.5 py-0.5 rounded shadow tracking-wider animate-pulse flex items-center gap-1`}>
                                            <span className={`w-1.5 h-1.5 rounded-full ${dotColor} animate-ping`} />
                                            {alarmText}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        <div className={`grid ${gridClass} gap-1 h-full pb-0.5 px-0.5`}>
                            {(w.params || []).map((item, idx) => {
                                const p = item.unitKey && data[item.unitKey] ? { ...item, unit: data[item.unitKey] } : item;
                                let val = typeof data[p.key] === 'number' ? data[p.key] : null;
                                if (val == null && p.fallbackKey && typeof data[p.fallbackKey] === 'number') {
                                    val = data[p.fallbackKey];
                                }
                                const colorClass = 'text-white';   // colour is reserved for configured alarms
                                const alarmClass = getAlarmColorClass(val, p.key, colorClass);
                                const paramLabel = p.label;
                                const paramUnit  = p.unit;
                                const displayUnit = selectedUnit(p.key, paramUnit);
                                const displayValue = valueInUnit(p.key, val, paramUnit);
                                const decimalPlaces = p.key.includes('TORQUE') || p.key.includes('Trq') ? 0 : (p.key === 'BlockPosition' || p.key === 'ROP' ? 2 : 1);
                                
                                return (
                                    <div key={idx}
                                         className={`bg-white/[0.03] border border-white/5 rounded-xl p-1 flex flex-col items-center justify-center relative transition-all group overflow-hidden ${p.key === 'BlockPosition' ? (calibrationEnabled ? 'cursor-pointer hover:bg-white/10' : 'cursor-default') : (canConfigure ? 'cursor-pointer hover:bg-white/10' : 'cursor-default')}`}
                                         onClick={() => {
                                             if (p.key === 'BlockPosition') {
                                                 if (checkCalibrationEnabled()) setIsSinglePointModalOpen(true);
                                             } else if (canConfigure) {
                                                 setActiveConfigParam({ paramKey: p.key, label: paramLabel, unit: paramUnit, defaultMax: p.defaultMax || 500 });
                                             }
                                         }}>
                                        {activeUnitMenu === p.key && <DisplayUnitMenu sourceUnit={paramUnit} value={displayUnit} onChange={next => updateDisplayUnit(p.key, next)} onClose={() => setActiveUnitMenu(null)} />}
                                        <span className="text-[8px] sm:text-[9px] text-gray-400 font-bold uppercase tracking-wide mb-0 z-10 w-full text-center leading-tight">{paramLabel}</span>
                                        <div className="flex items-baseline gap-1 z-10">
                                            <span className={`text-xl leading-none font-sans tabular-nums font-black ${alarmClass}`}>
                                                {val == null ? '--' : p.type === 'status'
                                                    ? (val > 0 ? 'ON' : 'OFF')
                                                    : formatReading(displayValue, decimalPlaces)
                                                }
                                            </span>
                                            {(!p.type && paramUnit) && <button type="button" onClick={event => { event.stopPropagation(); if (getUnitFamily(paramUnit).length > 1) setActiveUnitMenu(p.key); }} className={`text-[10px] font-bold uppercase tracking-wide ${getUnitFamily(paramUnit).length > 1 ? 'cursor-pointer text-cyan-300 hover:text-white' : 'text-gray-500'}`}>{displayUnit}</button>}
                                        </div>
                                        {/* Hover hint */}
                                        <div className="absolute bottom-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                            <svg width="10" height="10" viewBox="0 0 24 24" fill="#6B7280"><path d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" stroke="#6B7280" strokeWidth="2" fill="none"/></svg>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            case 'Graphic':
                if (w.id === 'twinstop') {
                    const rawHeight = data.BlockPosition || data.BLOCK_POS || data.BLOCK_HEIGHT || 0;
                    const bh = data.BlockPosition || data.BLOCK_HEIGHT || 0;
                    const hasBlockHeight = [data.BlockPosition, data.BLOCK_POS, data.BLOCK_HEIGHT].some(v => typeof v === 'number' && Number.isFinite(v));
                    const hasValidBh = Number.isFinite(bh) && bh > 0;
                    const crownLimit = data.Crownomatic || 0;
                    const floorLimit = data.Flooromatic || 0;
                    const alarmOffset = data.AlarmOffset || 0;
                    const isCrownSaverOn = hasValidBh && crownLimit > 0 && bh >= crownLimit;
                    const isCrownAlarm = !isCrownSaverOn && hasValidBh && crownLimit > 0 && alarmOffset > 0 && bh >= (crownLimit - alarmOffset);
                    const isFloorSaverOn = hasValidBh && floorLimit > 0 && bh <= floorLimit;
                    const isFloorAlarm = !isFloorSaverOn && hasValidBh && floorLimit > 0 && alarmOffset > 0 && bh <= (floorLimit + alarmOffset);
                    const isCrownActive = isCrownSaverOn || isCrownAlarm;
                    const isFloorActive = isFloorSaverOn || isFloorAlarm;
                    const airPressure = data.rap || 0;
                    const airPressureSP = data.AirPressureSetPoint || 0;
                    const isAirPressureLow = airPressureSP > 0 && airPressure > 0 && airPressure <= airPressureSP;
                    const maxLimit = data.Crownomatic || 34;
                    const travelY = 220 - (Math.max(0, Math.min(1, rawHeight / maxLimit)) * 190);
                    const rawSlip = data.SLIPS_STAT ?? null;
                    const slips = slipsState(rawSlip);
                    const isSlipIn = slips.code === 'SLIP_IN';
                    const isSlipOut = slips.code === 'SLIP_OUT';
                    const showStatus = slips.label.toUpperCase();
                    const toneClass = isSlipIn
                        ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400'
                        : isSlipOut
                            ? 'border-amber-500/25 bg-amber-500/10 text-amber-400'
                            : 'border-white/10 bg-white/5 text-gray-400';
                    const dotClass = isSlipIn ? 'bg-emerald-400' : isSlipOut ? 'bg-amber-400' : 'bg-gray-500';

                    return (
                        <div 
                            className="w-full h-full flex flex-col transition-colors group cursor-pointer hover:bg-white/5 relative"
                            onClick={() => setIsTwinstopModalOpen(true)}
                        >
                            {/* Demo Mode Button Removed */}



                            <div className="flex-1 min-h-0 flex items-center justify-center pointer-events-none relative overflow-hidden px-1 py-1">
                                {/* Floating Alarm HTML Overlays */}
                                <div className="absolute inset-0 z-30 flex flex-col justify-between items-center pointer-events-none py-10 px-4">
                                    {/* Top Crown Alarms */}
                                    <div className="flex flex-col items-center gap-1.5 w-full">
                                        {isCrownSaverOn && (
                                            <div className="bg-red-600/90 border border-red-500 text-white font-black text-[10px] px-3 py-1.5 rounded-lg shadow-lg tracking-widest animate-pulse flex items-center gap-1.5 backdrop-blur-sm whitespace-nowrap">
                                                <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                                                CROWN SAVER ON
                                            </div>
                                        )}
                                        {isCrownAlarm && (
                                            <div className="bg-amber-500 border border-amber-400 text-black font-black text-[10px] px-3 py-1.5 rounded-lg shadow-lg tracking-widest animate-pulse flex items-center gap-1.5 backdrop-blur-sm whitespace-nowrap">
                                                <span className="w-2 h-2 rounded-full bg-black animate-ping" />
                                                CROWN ALARM
                                            </div>
                                        )}
                                    </div>

                                    {/* Middle Air Pressure Alarms */}
                                    <div className="flex flex-col items-center gap-1.5 w-full">
                                        {isAirPressureLow && (
                                            <div className="bg-red-600/90 border border-red-500 text-white font-black text-[10px] px-3 py-1.5 rounded-lg shadow-lg tracking-widest animate-pulse flex items-center gap-1.5 backdrop-blur-sm whitespace-nowrap">
                                                <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                                                AIR PRESSURE LOW
                                            </div>
                                        )}
                                    </div>

                                    {/* Bottom Floor Alarms */}
                                    <div className="flex flex-col items-center gap-1.5 w-full">
                                        {isFloorSaverOn && (
                                            <div className="bg-red-600/90 border border-red-500 text-white font-black text-[10px] px-3 py-1.5 rounded-lg shadow-lg tracking-widest animate-pulse flex items-center gap-1.5 backdrop-blur-sm whitespace-nowrap">
                                                <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                                                FLOOR SAVER ON
                                            </div>
                                        )}
                                        {isFloorAlarm && (
                                            <div className="bg-amber-500 border border-amber-400 text-black font-black text-[10px] px-3 py-1.5 rounded-lg shadow-lg tracking-widest animate-pulse flex items-center gap-1.5 backdrop-blur-sm whitespace-nowrap">
                                                <span className="w-2 h-2 rounded-full bg-black animate-ping" />
                                                FLOOR ALARM
                                            </div>
                                        )}
                                    </div>
                                </div>

                                <svg viewBox="20 10 160 275" className="w-full h-full max-h-full drop-shadow-2xl" preserveAspectRatio="xMidYMid meet">
                                    <defs>
                                        <style>{`
                                            @keyframes alarmBlink {
                                                0%, 100% { opacity: 1; }
                                                50% { opacity: 0.3; }
                                            }
                                            @keyframes hudScanline {
                                                0% { transform: translateY(-100%); }
                                                100% { transform: translateY(100%); }
                                            }
                                            @keyframes hudGlow {
                                                0%, 100% { opacity: 0.4; filter: brightness(1); }
                                                50% { opacity: 0.8; filter: brightness(1.5); }
                                            }
                                            @keyframes textGlitch {
                                                0%, 90% { transform: skew(0deg); opacity: 1; }
                                                92% { transform: skew(10deg); opacity: 0.8; }
                                                94% { transform: skew(-10deg); opacity: 0.9; }
                                                96%, 100% { transform: skew(0deg); opacity: 1; }
                                            }
                                            .alarm-blink { animation: alarmBlink 0.8s ease-in-out infinite; }
                                            .hud-scanline { animation: hudScanline 4s linear infinite; }
                                            .hud-glow { animation: hudGlow 3s ease-in-out infinite; }
                                            .text-glitch { animation: textGlitch 5s ease-in-out infinite; }
                                        `}</style>
                                    </defs>
                                    {/* 1. Derrick Background Fill */}
                                    <polygon points="35,280 165,280 125,25 75,25" fill="#334155" />

                                    {/* Demo Mode Indicator Removed */}
                                    
                                    {/* 2. Top Safety Zones (Crown Saver) */}
                                    {/* Top Red Zone */}
                                    <polygon points="75,25 125,25 119,65 81,65" fill={isCrownActive ? "#dc2626" : "#ef4444"} />
                                    {/* Top Yellow Zone */}
                                    <polygon points="81,65 119,65 113,95 87,95" fill={isCrownAlarm ? "#f59e0b" : "#fbbf24"} />

                                    {/* 3. Bottom Safety Zones (Floor Saver) */}
                                    {/* Bottom Yellow Zone */}
                                    <polygon points="41,240 159,240 155,265 45,265" fill="#fbbf24" />
                                    {/* Bottom Red Zone */}
                                    <polygon points="45,265 155,265 151,280 49,280" fill={isFloorActive ? "#dc2626" : "#ef4444"} />


                                    {/* Crown Block with Dual Pulleys */}
                                    <rect x="70" y="10" width="60" height="15" rx="4" fill="#1e293b" stroke="#475569" strokeWidth="2" />
                                    <circle cx="85" cy="18" r="4" fill="none" stroke="#94a3b8" strokeWidth="1.5" />
                                    <circle cx="115" cy="18" r="4" fill="none" stroke="#94a3b8" strokeWidth="1.5" />

                                    {/* Vertical Rope Lines */}
                                    <line x1="85" y1="20" x2="85" y2="280" stroke="#1e293b" strokeWidth="1.5" />
                                    <line x1="115" y1="20" x2="115" y2="280" stroke="#1e293b" strokeWidth="1.5" />

                                    {/* Main Derrick Frame */}
                                    <line x1="75" y1="25" x2="35" y2="280" stroke="#1e293b" strokeWidth="4" />
                                    <line x1="125" y1="25" x2="165" y2="280" stroke="#1e293b" strokeWidth="4" />
                                    {/* Cross Bars */}
                                    {[80, 130, 180, 230].map((y, i) => {
                                        const t = (y - 25) / (280 - 25);
                                        const lx = 75 - t * (75 - 35);
                                        const rx = 125 + t * (165 - 125);
                                        return <line key={i} x1={lx} y1={y} x2={rx} y2={y} stroke="rgba(255,255,255,0.1)" strokeWidth="1.5" />;
                                    })}

                                    {/* Traveling Block (Moving) */}
                                    {hasBlockHeight && <g style={{ transform: `translateY(${travelY}px)`, transition: 'transform 0.5s ease-out' }}>
                                        <line x1="85" y1="-10" x2="85" y2="10" stroke="#94a3b8" strokeWidth="1.5" />
                                        <line x1="115" y1="-10" x2="115" y2="10" stroke="#94a3b8" strokeWidth="1.5" />
                                        <rect x="75" y="0" width="50" height="25" rx="6" fill="#f59e0b" stroke="#92400e" strokeWidth="1.5" className="shadow-lg" />
                                        <rect x="80" y="5" width="40" height="15" rx="3" fill="rgba(146, 64, 14, 0.2)" />
                                        
                                        {/* Block Position Display Pill (Attached to block) */}
                                        <g transform="translate(100, 32)">
                                            <rect x="-60" y="0" width="120" height="24" rx="6" fill="#0f172a" fillOpacity="0.85" stroke="#0ea5e9" strokeWidth="2" />
                                            <text x="-52" y="12" textAnchor="start" dominantBaseline="middle" fill="#9ca3af" fontSize="10" fontWeight="bold" letterSpacing="1">
                                                HEIGHT:
                                            </text>
                                            <text x="52" y="12" textAnchor="end" dominantBaseline="middle" fill="#0ea5e9" fontSize="13" fontWeight="900" fontFamily="sans-serif">
                                                {formatReading(data.BlockPosition ?? data.BLOCK_POS ?? data.BLOCK_HEIGHT ?? null, 2)}m
                                            </text>
                                        </g>
                                    </g>}
                                    {!hasBlockHeight && <text x="100" y="165" textAnchor="middle" fill="#cbd5e1" fontSize="12" fontWeight="700">No block height</text>}

                                    {/* Drill Floor / Base Line */}
                                    <line x1="25" y1="280" x2="175" y2="280" stroke="#1e293b" strokeWidth="6" strokeLinecap="round" />
                                </svg>
                            </div>
                            <div className="px-2 pb-2 w-full shrink-0">
                                <div className={`w-full rounded-xl border flex items-center justify-center gap-2 px-2 py-1 ${toneClass} shadow-inner`}>
                                    <div className={`w-2 h-2 rounded-full ${dotClass} shadow-[0_0_8px_currentColor]`} />
                                    <span className="text-[9px] text-gray-400 font-black uppercase tracking-wider">SLIPS:</span>
                                    <span className="text-xs font-black font-mono tracking-wider">
                                        {showStatus}
                                    </span>
                                </div>
                            </div>
                        </div>
                    );
                }
                return null;
            case 'StatCard':
                const statSourceUnit = w.unit || '';
                const statUnit = selectedUnit(w.dataKey, statSourceUnit);
                const statValue = valueInUnit(w.dataKey, data[w.dataKey], statSourceUnit);
                return (
                    <div 
                        className={`h-full flex flex-col items-center justify-center p-2 transition-colors group relative ${calibrationEnabled ? 'cursor-pointer hover:bg-white/5' : 'cursor-default'}`}
                        onClick={() => calibrationEnabled && checkCalibrationEnabled() && setIsSinglePointModalOpen(true)}
                    >
                         {activeUnitMenu === w.dataKey && <DisplayUnitMenu sourceUnit={statSourceUnit} value={statUnit} onChange={next => updateDisplayUnit(w.dataKey, next)} onClose={() => setActiveUnitMenu(null)} />}
                         <div className="flex items-baseline gap-2">
                             <span className="text-4xl font-black text-[#0ea5e9] font-sans tabular-nums leading-none drop-shadow-md group-hover:scale-110 transition-transform">
                                 {formatReading(statValue, 2)}
                             </span>
                             {statSourceUnit && <button type="button" onClick={event => { event.stopPropagation(); if (getUnitFamily(statSourceUnit).length > 1) setActiveUnitMenu(w.dataKey); }} className={`text-sm font-bold uppercase ${getUnitFamily(statSourceUnit).length > 1 ? 'cursor-pointer text-cyan-300 hover:text-white' : 'text-gray-500'}`}>{statUnit}</button>}
                         </div>
                         <div className="mt-2 text-[10px] text-gray-600 font-bold opacity-0 group-hover:opacity-100 transition-opacity uppercase tracking-tighter">
                            Click to Calibrate
                         </div>
                    </div>
                );
            case 'DualStatCard':
                return (
                    <div 
                        className="grid grid-cols-2 gap-2 h-full pb-1 px-1 w-full drag-handle"
                    >
                         {/* Block Height */}
                         <div 
                             className={`bg-slate-800/30 flex flex-col items-center justify-center rounded-xl border border-white/5 p-1 sm:p-2 transition-colors relative overflow-hidden group ${calibrationEnabled ? 'cursor-pointer hover:bg-white/5' : 'cursor-default'}`}
                             onClick={() => calibrationEnabled && checkCalibrationEnabled() && setIsSinglePointModalOpen(true)}
                         >
                             {activeUnitMenu === 'BlockPosition' && <DisplayUnitMenu sourceUnit="m" value={selectedUnit('BlockPosition', 'm')} onChange={unit => updateDisplayUnit('BlockPosition', unit)} onClose={() => setActiveUnitMenu(null)} />}
                             <span className="text-[9px] sm:text-[10px] text-[#0ea5e9] opacity-80 font-black uppercase tracking-wider mb-1 text-center leading-tight">BH</span>
                             <div className="flex items-baseline gap-1">
                                 <span className="text-xl sm:text-2xl font-black text-[#0ea5e9] font-sans tabular-nums leading-none drop-shadow-md">
                                     {formatReading(valueInUnit('BlockPosition', data.BlockPosition ?? data.BLOCK_HEIGHT ?? null, 'm'), 2)}
                                 </span>
                                 <button type="button" onClick={event => { event.stopPropagation(); setActiveUnitMenu('BlockPosition'); }} className="cursor-pointer text-[8px] sm:text-[10px] text-cyan-300 font-bold uppercase">{selectedUnit('BlockPosition', 'm')}</button>
                             </div>
                         </div>
                         {/* ROP */}
                         <div className="bg-slate-800/30 flex flex-col items-center justify-center rounded-xl border border-white/5 p-1 sm:p-2 hover:bg-white/5 transition-colors relative overflow-hidden">
                             {activeUnitMenu === 'ROP' && <DisplayUnitMenu sourceUnit="m/hr" value={selectedUnit('ROP', 'm/hr')} onChange={unit => updateDisplayUnit('ROP', unit)} onClose={() => setActiveUnitMenu(null)} />}
                             <span className="text-[9px] sm:text-[10px] text-[#4ade80] opacity-80 font-black uppercase tracking-wider mb-1 text-center leading-tight">ROP</span>
                             <div className="flex items-baseline gap-1">
                                 <span className="text-xl sm:text-2xl font-black text-[#4ade80] font-sans tabular-nums leading-none drop-shadow-md">
                                     {formatReading(valueInUnit('ROP', data.ROP ?? null, 'm/hr'), 2)}
                                 </span>
                                 <button type="button" onClick={() => setActiveUnitMenu('ROP')} className="cursor-pointer text-[8px] sm:text-[10px] text-cyan-300 font-bold uppercase">{selectedUnit('ROP', 'm/hr')}</button>
                             </div>
                         </div>
                    </div>
                );

            case 'PumpPanel':
                const pressure = data.StandpipePressure ?? null;
                const pressurePercent = Math.min(100, (pressure / 5000) * 100);
                const pressureDisplayUnit = selectedUnit('STP_PRS', 'psi');
                const pressureDisplayValue = valueInUnit('STP_PRS', pressure, 'psi');
                // SPM values come from DAQ-10 registers mapped dynamically by the backend
                const spm1Val = data.SPM1 ?? null;
                const spm2Val = data.SPM2 ?? null;
                // Total SPM: prefer the dedicated DAQ-10 register, fall back to computed
                const totalSpmVal = data.TotalSPM ?? (spm1Val != null && spm2Val != null ? spm1Val + spm2Val : null);
                return (
                    <div className="flex flex-col h-full px-1 gap-2">
                        {/* Pump Status Cards */}
                        <div className="flex gap-2">
                                                {[[1, spm1Val, 'MP1_SPM'], [2, spm2Val, 'MP2_SPM']].map(([id, spm, spmKey]) => <PumpTile key={id} id={id} spm={spm}
                                valueClass={getAlarmColorClass(spm, spmKey, '')}
                                onClick={canConfigure ? () => setActiveConfigParam({ paramKey: spmKey, label: `PUMP ${id} SPM`, unit: 'spm', defaultMax: 120 }) : undefined} />)}
                         </div>

                        {/* STROKES 1 / STROKES 2 Row — from DAQ-10 PumpStrokes registers */}
                        <div className="flex gap-2">
                                               {[
                                 { id: 1, val: data.PumpStrokes1 ?? null, accent: '#38bdf8', glow: 'rgba(56,189,248,0.35)', border: 'border-sky-500/30', bg: 'bg-sky-500/5',    label: 'STROKES 1', paramKey: 'STROKES1', dataKey: 'PumpStrokes1' },
                                 { id: 2, val: data.PumpStrokes2 ?? null, accent: '#a78bfa', glow: 'rgba(167,139,250,0.35)', border: 'border-violet-500/30', bg: 'bg-violet-500/5', label: 'STROKES 2', paramKey: 'STROKES2', dataKey: 'PumpStrokes2' },
                             ].map((item) => {
                                  const { id, val, accent, glow, border, bg, label, paramKey: sKey } = item;
                                 const isOn = val > 0;
                                 return (
                                     <div key={id}
                                          className={`flex-1 flex items-center justify-between ${bg} border ${border} rounded-xl px-3 py-1.5 transition-all duration-500 ${canConfigure ? 'cursor-pointer hover:brightness-110' : 'cursor-default'}`}
                                          onClick={canConfigure ? () => setActiveConfigParam({ 
                                              paramKey: sKey, 
                                              label, 
                                              unit: '', 
                                              defaultMax: 10000,
                                              address: data[item.dataKey + '_ADDR'],
                                              deviceId: data[item.dataKey + '_DEV']
                                          }) : undefined}>
                                         <span className="text-[10px] font-black uppercase tracking-widest" style={{ color: accent }}>{label}</span>
                                         <span className="text-2xl font-sans tabular-nums font-black transition-all duration-500" style={{
                                             color: isOn ? accent : '#4b5563',
                                             textShadow: isOn ? `0 0 12px ${glow}` : 'none',
                                         }}>
                                             {formatReading(val, 0)}
                                         </span>
                                     </div>
                                 );
                             })}
                        </div>

                        {/* Standpipe Pressure + Totals */}
                        <div
                             className={`flex-1 bg-black/40 border border-white/5 rounded-2xl p-4 flex flex-col justify-center relative overflow-hidden group ${canConfigure ? 'cursor-pointer hover:border-white/10' : 'cursor-default'}`}
                             onClick={canConfigure ? () => setActiveConfigParam({ paramKey: 'STP_PRS', label: 'STANDPIPE PRESSURE', unit: 'psi', defaultMax: 5000 }) : undefined}>
                             {activeUnitMenu === 'STP_PRS' && <DisplayUnitMenu sourceUnit="psi" value={pressureDisplayUnit} onChange={unit => updateDisplayUnit('STP_PRS', unit)} onClose={() => setActiveUnitMenu(null)} />}

                             <div className="flex justify-between items-end mb-4 relative z-10">
                                 <div className="flex flex-col">
                                     <span className="text-[10px] text-gray-400 font-black uppercase tracking-[0.2em] mb-2">Standpipe Pressure</span>
                                     <div className="h-2 bg-slate-900/90 rounded-full overflow-hidden border border-white/5 w-48 relative">
                                         <div
                                             className="h-full bg-gradient-to-r from-sky-600 to-blue-500 rounded-full transition-all duration-1000 ease-out"
                                             style={{
                                                 width: `${pressurePercent}%`,
                                                 boxShadow: pressure > 0 ? '0 0 15px rgba(56,189,248,0.5)' : 'none'
                                             }}
                                         />

                                     </div>
                                 </div>
                                 <div className="flex items-baseline gap-2">
                                     <span className={`text-5xl font-sans tabular-nums font-black tracking-tighter transition-colors duration-500 ${getAlarmColorClass(pressure, 'STP_PRS', 'text-white')}`}>
                                         {formatReading(pressureDisplayValue, 1)}
                                     </span>
                                     <button type="button" onClick={event => { event.stopPropagation(); setActiveUnitMenu('STP_PRS'); }} className="text-xs font-black text-cyan-300 uppercase tracking-widest">{pressureDisplayUnit}</button>
                                 </div>
                             </div>
                             <div className="grid grid-cols-2 gap-4 relative z-10 border-t border-white/5 pt-3">
                                 <div 
                                     className={`flex flex-col items-center border-r border-white/5 ${canConfigure ? 'cursor-pointer hover:bg-white/5' : 'cursor-default'} px-2 rounded-lg transition-colors`}
                                     onClick={canConfigure ? (e) => {
                                         e.stopPropagation();
                                         setActiveConfigParam({ paramKey: 'TOT_STRK', label: 'TOTAL STROKES', unit: '', defaultMax: 100000, address: data['TotalStrokes_ADDR'], deviceId: data['TotalStrokes_DEV'] });
                                     } : undefined}
                                 >
                                     <span className="text-xs text-gray-400 font-black uppercase tracking-widest mb-1">Total Strokes</span>
                                     <span className="text-3xl font-sans tabular-nums font-black text-emerald-400">{formatReading(data.TotalStrokes, 0)}</span>
                                 </div>
                                 <div className="flex flex-col items-center">
                                     <span className="text-xs text-gray-400 font-black uppercase tracking-widest mb-1">Total SPM</span>
                                     <span className="text-3xl font-sans tabular-nums font-black text-emerald-400">{formatReading(totalSpmVal, 0)}</span>
                                 </div>
                             </div>
                        </div>
                    </div>
                );
            case 'PowerGrid':
                return <PowerPackTiles data={data} onOpen={id => navigate(`/engine/${id}`)} />;
            case 'BOPStatus':
                return (
                    <div className="relative h-full">
                        {String(activeUnitMenu).startsWith('BOP_') && <DisplayUnitMenu sourceUnit="psi" value={selectedUnit(activeUnitMenu, 'psi')} onChange={unit => updateDisplayUnit(activeUnitMenu, unit)} onClose={() => setActiveUnitMenu(null)} />}
                        <BopTiles data={data} unitFor={selectedUnit} valueFor={valueInUnit} onUnit={setActiveUnitMenu} />
                    </div>
                );
            default:
                return null;
        }
    };

    return (
        <div className="w-full flex-1 flex flex-col relative transition-colors duration-500 overflow-hidden min-h-0" style={{ backgroundColor: bgTheme }}>

            {/* ── LIVE ALARM BAR ─────────────────────────────────────────────── */}
            {hooterProblem && <div role="alert" className="fixed left-1/2 top-3 z-[90] -translate-x-1/2 rounded-lg border border-amber-500/50 bg-amber-950 px-4 py-2 text-sm font-semibold text-amber-100 shadow-xl">{hooterProblem}</div>}
            {activeAlarms.length > 0 && !alarmsAck && (
                <div className="relative overflow-hidden border-b border-red-500/40 bg-black/80 backdrop-blur-sm"
                     style={{ animation: 'none' }}>
                    {/* Red/yellow pulsing background based on worst severity */}
                    <div className={`absolute inset-0 opacity-20 animate-pulse ${
                        activeAlarms.some(a => a.severity === 'HH' || a.severity === 'LL')
                            ? 'bg-red-600'
                            : 'bg-yellow-500'
                    }`} />

                    <div className="flex items-center gap-3 px-3 py-1.5 relative z-10">
                        {/* Bell icon */}
                        <div className={`flex items-center gap-1.5 shrink-0 ${
                            activeAlarms.some(a => a.severity === 'HH' || a.severity === 'LL')
                                ? 'text-red-400' : 'text-yellow-400'
                        }`}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="animate-bounce">
                                <path d="M12 22C13.1 22 14 21.1 14 20H10C10 21.1 10.9 22 12 22ZM18 16V11C18 7.93 16.36 5.36 13.5 4.68V4C13.5 3.17 12.83 2.5 12 2.5C11.17 2.5 10.5 3.17 10.5 4V4.68C7.63 5.36 6 7.92 6 11V16L4 18V19H20V18L18 16Z"/>
                            </svg>
                            <span className="text-[10px] font-black uppercase tracking-widest">
                                {activeAlarms.length} ALARM{activeAlarms.length > 1 ? 'S' : ''}
                            </span>
                        </div>

                        {/* Scrolling alarm ticker */}
                        <div className="flex-1 overflow-hidden">
                            <div className="flex gap-4 items-center flex-wrap">
                                {activeAlarms.map((alarm, i) => (
                                    <div key={i}
                                         className={`flex items-center gap-1.5 group ${canConfigure ? 'cursor-pointer' : 'cursor-default'}`}
                                         onClick={canConfigure ? () => setActiveConfigParam({ paramKey: alarm.paramKey, label: alarm.label, unit: '', defaultMax: 500 }) : undefined}>
                                        {/* Severity badge */}
                                        <span className={`text-[9px] font-black px-1.5 py-0.5 rounded font-mono tracking-widest ${
                                            alarm.severity === 'HH' || alarm.severity === 'LL'
                                                ? 'bg-red-600 text-white'
                                                : 'bg-yellow-500 text-black'
                                        }`}>
                                            {alarm.severity}
                                        </span>
                                        <span className="text-[10px] font-black text-white/80 uppercase tracking-wider group-hover:text-white transition-colors">
                                            {alarm.label}
                                        </span>
                                        <span className={`text-[10px] font-sans tabular-nums font-black ${
                                            alarm.severity === 'HH' || alarm.severity === 'LL' ? 'text-red-400' : 'text-yellow-400'
                                        }`}>
                                            {typeof alarm.value === 'number' ? alarm.value.toFixed(1) : alarm.value}
                                        </span>
                                        {i < activeAlarms.length - 1 && (
                                            <span className="text-gray-600 text-xs ml-1">|</span>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Silence button */}
                        <button
                            onClick={() => setAlarmsAck(true)}
                            className="shrink-0 text-[9px] font-black uppercase tracking-widest bg-white/10 hover:bg-white/20 border border-white/20 px-2 py-1 rounded transition-colors text-white/60 hover:text-white">
                            SILENCE
                        </button>
                    </div>
                </div>
            )}

            {/* Silenced indicator */}
            {activeAlarms.length > 0 && alarmsAck && (
                <div className="flex items-center gap-2 px-3 py-1 bg-gray-900/60 border-b border-white/5">
                    <div className="w-2 h-2 rounded-full bg-yellow-500 opacity-50" />
                    <span className="text-[9px] text-gray-500 font-black uppercase tracking-widest">
                        {activeAlarms.length} alarm{activeAlarms.length > 1 ? 's' : ''} silenced
                    </span>
                    <button onClick={() => setAlarmsAck(false)}
                            className="ml-2 text-[9px] text-gray-500 hover:text-white underline transition-colors">
                        show
                    </button>
                </div>
            )}

            <div ref={containerRef} className="flex-1 overflow-x-hidden overflow-y-auto px-2 pt-0 pb-2 custom-scrollbar">
                <ResponsiveGridLayout
                    key="layout-locked"
                    className="layout rig-twin-grid"
                    width={containerWidth || 1200}
                    layouts={{ lg: gridLayoutItems, md: gridLayoutItems, sm: gridLayoutItems, xs: gridLayoutItems, xxs: gridLayoutItems }}
                    breakpoints={{ lg: 1200, md: 996, sm: 768, xs: 480, xxs: 0 }}
                    cols={{ lg: 12, md: 12, sm: 12, xs: 12, xxs: 12 }}
                    rowHeight={calculatedRowHeight}
                    onLayoutChange={() => {}}
                    dragConfig={{ enabled: false }}
                    resizeConfig={{ enabled: false, handles: ['s', 'e', 'se'] }}
                    margin={[6, 4]}
                >
                {gridLayoutItems.map(w => (
                    <div key={w.i} className="h-full">
                        <Card 
                            title={w.title} 
                            dragEnabled={canEditLayout}
                            contentClassName={w.id === 'twinstop' ? 'px-2 pt-2 pb-1' : ''}
                            className="h-full border-white/5 transition-all duration-300 shadow-2xl relative group"
                        >
                            {renderWidgetContent(w)}
                        </Card>
                    </div>
                ))}
                </ResponsiveGridLayout>
            </div>



            {/* Legacy Modals */}
            <SinglePointModal isOpen={isSinglePointModalOpen} onClose={() => setIsSinglePointModalOpen(false)} data={data} />
            
            {/* Twinstop Setpoints Modal */}
            <TwinstopSettingsModal 
                isOpen={isTwinstopModalOpen} 
                onClose={() => setIsTwinstopModalOpen(false)} 
                data={data} 

            />

            {/* Universal Parameter Alarm Config Modal */}
            {activeConfigParam && (
                <ParameterSettingsModal
                    paramKey={activeConfigParam.paramKey}
                    label={activeConfigParam.label}
                    unit={activeConfigParam.unit}
                    defaultMax={activeConfigParam.defaultMax}
                    address={activeConfigParam.address}
                    deviceId={activeConfigParam.deviceId}
                    liveData={data}
                    onClose={() => setActiveConfigParam(null)}
                />
            )}        </div>
    );
}
