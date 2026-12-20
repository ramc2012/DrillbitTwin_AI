import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import api, { getPreference, setPreference } from '../api';
import { Gauge, ArrowDownCircle, MapPin, ChevronDown, LayoutGrid, Zap, Database, TrendingUp, FileText, Settings, LogOut, ShieldAlert, Activity, RefreshCw, MessageSquare, Layers, Truck, Clock } from 'lucide-react';
import { useRealtimeData } from '../hooks/useRealtimeData';
import SetDepthModal from './SetDepthModal';
import WellManagementModal from './WellManagementModal';
import CentralMessageModal from './CentralMessageModal';
import { isViewer } from '../auth';
import { activityState } from '../telemetry';

export default function WellManager({ role }) {
    const navigate = useNavigate();
    const location = useLocation();
    const [activeWell, setActiveWell] = useState(null);
    const [isSetDepthModalOpen, setIsSetDepthModalOpen] = useState(false);
    const [isWellModalOpen, setIsWellModalOpen] = useState(false);
    const [isCentralMessageOpen, setIsCentralMessageOpen] = useState(false);
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const [currentTime, setCurrentTime] = useState(new Date());
    const [globalAlarmsEnabled, setGlobalAlarmsEnabled] = useState(() => {
        return localStorage.getItem('global_alarms_enabled') !== 'false';
    });
    
    const [rigName, setRigName] = useState('E 1400-5');
    const [isEditingRigName, setIsEditingRigName] = useState(false);
    const [tempRigName, setTempRigName] = useState('');

    useEffect(() => {
        getPreference('rig_name').then((pref) => {
            if (pref && pref.value) {
                setRigName(pref.value);
            }
        }).catch(err => console.error("Failed to load rig name", err));
    }, []);

    const { data: wsData } = useRealtimeData();
    const data = wsData || {};
    
    const getVal = (k) => {
        const val = data?.[k];
        return (typeof val === 'number') ? val : null;
    };

    const getActivityLabel = () => activityState(data.activity ?? data.RigActivity ?? data.RIG_ACTIVITY ?? data['RIG ACTIVITY'] ?? data.Rig_Activity).label.toUpperCase();

    const depth = getVal('Depth');
    const bitDepth = getVal('BitDepth');
    const rigActivity = getActivityLabel();
    const activityText =
        rigActivity === 'DRILLING' || rigActivity === 'ROTATING' || rigActivity === 'SLIDING'
            ? 'text-green-400'
            : rigActivity === 'TRIPPING' || rigActivity === 'CONNECTION' || rigActivity === 'REAMING'
                ? 'text-yellow-400'
                : rigActivity === 'CIRCULATING'
                    ? 'text-blue-400'
                    : 'text-cyan-400';

    const activityHex =
        activityText === 'text-green-400' ? '#4ade80'
            : activityText === 'text-yellow-400' ? '#facc15'
                : activityText === 'text-blue-400' ? '#60a5fa'
                    : '#22d3ee';

    const fetchWell = async () => {
        try {
            const response = await api.get('/wells/active');
            setActiveWell(response.data || null);
        } catch (err) { /* ignore */ }
    };

    useEffect(() => {
        fetchWell();
        const timer = setInterval(fetchWell, 15000);
        return () => clearInterval(timer);
    }, []);

    useEffect(() => {
        const handleActiveWellChanged = (event) => {
            if (event?.detail !== undefined) {
                setActiveWell(event.detail || null);
            } else {
                fetchWell();
            }
        };

        window.addEventListener('active_well_changed', handleActiveWellChanged);
        return () => {
            window.removeEventListener('active_well_changed', handleActiveWellChanged);
        };
    }, []);

    useEffect(() => {
        const timer = setInterval(() => {
            setCurrentTime(new Date());
        }, 1000);
        return () => clearInterval(timer);
    }, []);

    const handleTrigger = () => {
        setIsSetDepthModalOpen(true);
    };

    const toggleAlarms = () => {
        const newState = !globalAlarmsEnabled;
        setGlobalAlarmsEnabled(newState);
        localStorage.setItem('global_alarms_enabled', newState.toString());
        window.dispatchEvent(new Event('global_alarms_toggled'));
    };

    const [currentBg, setCurrentBg] = useState(() => {
        return localStorage.getItem('drillbit_twin_bg_theme') || '#0b0c10';
    });

    const THEME_PRESETS = {
        '#0b0c10': { bg: '#0b0c10', card: '#151e32', border: 'rgba(255, 255, 255, 0.08)', text: '#ffffff' }, // Navy (Classic)
        '#030712': { bg: '#030712', card: '#0f172a', border: 'rgba(255, 255, 255, 0.06)', text: '#ffffff' }, // Black
        '#1e293b': { bg: '#1e293b', card: '#0f172a', border: 'rgba(255, 255, 255, 0.06)', text: '#ffffff' }, // Slate
        '#020617': { bg: '#020617', card: '#0b1329', border: 'rgba(255, 255, 255, 0.08)', text: '#ffffff' }, // Midnight
        '#18181b': { bg: '#18181b', card: '#27272a', border: 'rgba(255, 255, 255, 0.1)',  text: '#ffffff' }, // Charcoal
        '#062016': { bg: '#062016', card: '#0a3625', border: 'rgba(255, 255, 255, 0.08)', text: '#ffffff' }, // Forest
        '#27050f': { bg: '#27050f', card: '#470b1d', border: 'rgba(255, 255, 255, 0.1)',  text: '#ffffff' }, // Burgundy
        '#e2e8f0': { bg: '#e2e8f0', card: '#ffffff', border: 'rgba(0, 0, 0, 0.08)',          text: '#0f172a' }, // Silver (Light)
        '#f8fafc': { bg: '#f8fafc', card: '#ffffff', border: 'rgba(0, 0, 0, 0.06)',          text: '#0f172a' }, // Ice (Light)
        '#f5f2eb': { bg: '#f5f2eb', card: '#ffffff', border: 'rgba(0, 0, 0, 0.06)',          text: '#0f172a' }  // Sand (Light)
    };

    const applyTheme = (color) => {
        const theme = THEME_PRESETS[color] || THEME_PRESETS['#0b0c10'];
        const root = document.documentElement;
        root.style.setProperty('--bg-theme', theme.bg);
        root.style.setProperty('--card-bg', theme.card);
        root.style.setProperty('--card-border', theme.border);
        root.style.setProperty('--text-color', theme.text);
        
        if (['#e2e8f0', '#f8fafc', '#f5f2eb'].includes(color)) {
            root.setAttribute('data-theme', 'light');
        } else {
            root.setAttribute('data-theme', 'dark');
        }
    };

    useEffect(() => {
        applyTheme(currentBg);
    }, [currentBg]);

    const selectTheme = (color) => {
        setCurrentBg(color);
        localStorage.setItem('drillbit_twin_bg_theme', color);
        window.dispatchEvent(new Event('bg_theme_changed'));
    };

    const allSidebarItems = [
        { icon: LayoutGrid, label: 'Rig Twin', path: '/twin' },
        { icon: Activity, label: 'EDR', path: '/edr' },
        { icon: TrendingUp, label: 'Rig Analytics', path: '/analytics' },
        { icon: Gauge, label: 'Mud Pump', path: '/mud-pump' },
        { icon: Zap, label: 'Energy Dashboard', path: '/energy' },
        { icon: Gauge, label: 'Gen Set', path: '/genset' },
        { icon: Database, label: 'Well Control', path: '/bop' },
        { icon: RefreshCw, label: 'Edge Sync', path: '/sync' },
        { icon: MapPin, label: 'Well', path: '/well' },
        { icon: Settings, label: 'Setup', path: '/setup' },
    ];

    const isOperatorRole = role === 'operator';
    const isViewerRole = isViewer(role);
    const sidebarItems = isOperatorRole
        ? allSidebarItems.filter(item => item.path === '/twin' || item.path === '/mud-pump')
        : isViewerRole
            ? allSidebarItems.filter(item => item.path !== '/setup')
            : allSidebarItems;

    const currentPath = location.pathname === '/' ? '/twin' : location.pathname;
    const pageNameAliases = {
        '/operation': 'Well Control',
        '/bop': 'Well Control',
        '/users': 'Setup',
        '/viewer-twin': 'Rig Twin',
    };
    const activeSidebarItem = [...sidebarItems.flatMap(item => item.children || [item])]
        .sort((a, b) => b.path.length - a.path.length)
        .find((item) => currentPath === item.path || currentPath.startsWith(`${item.path}/`));
    const headerPageName = pageNameAliases[currentPath] || activeSidebarItem?.label || 'DRILLBIT TWIN';

    return (
        <>
            {/* Dropdown Overlay */}
            {isMenuOpen && (
                <div className="fixed inset-0 z-40" onClick={() => setIsMenuOpen(false)} />
            )}

            <div className="hdr-d relative z-40 flex items-center gap-2 px-3" style={{ height: 58, background: 'linear-gradient(90deg, #0a1020, #0f1a33 50%, #0a1020)', borderBottom: '1px solid rgba(99,102,241,0.3)' }}>
                <style>{`
                    @media (max-width: 1599px) {
                        .hdr-d { gap: 6px !important; padding-left: 6px !important; padding-right: 6px !important; }
                        .hdr-d .hdr-pill { gap: 8px !important; padding-right: 10px !important; padding-left: 5px !important; }
                        .hdr-d .hdr-ic { width: 30px !important; height: 30px !important; }
                        .hdr-d .hdr-ic svg { width: 15px; height: 15px; }
                        .hdr-d .hdr-val { font-size: 16px !important; }
                        .hdr-d .hdr-sub { display: none; }
                        .hdr-d .hdr-pill > span:last-child > span:first-child { font-size: 9px !important; letter-spacing: 0.1em !important; }
                        .hdr-d .hdr-page { padding-left: 12px !important; padding-right: 8px !important; font-size: 12px !important; letter-spacing: 0.06em !important; }
                        .hdr-d .hdr-page svg { display: none; }
                    }
                `}</style>
                {/* Page button + page menu */}
                <div className="relative z-50 shrink-0">
                    <div className="flex overflow-hidden rounded-full" style={{ height: 40, background: 'linear-gradient(90deg,#4f46e5,#0891b2)', boxShadow: '0 0 16px rgba(99,102,241,0.45)' }}>
                        <button
                            type="button"
                            onClick={() => { navigate('/twin'); setIsMenuOpen(false); }}
                            className="hdr-page flex items-center gap-2 pl-4 pr-3 uppercase text-white transition-colors hover:bg-white/10"
                            style={{ fontSize: 12, fontWeight: 900, letterSpacing: '0.1em' }}
                            title={`Current page: ${headerPageName}`}
                        >
                            <Layers size={18} /> <span className="max-w-[220px] truncate">{headerPageName}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setIsMenuOpen((prev) => !prev)}
                            className="flex items-center pl-3 pr-4 transition-colors hover:bg-white/10"
                            style={{ borderLeft: '1px solid rgba(255,255,255,0.25)' }}
                            title="Open page menu"
                            aria-label="Open page menu"
                        >
                            <ChevronDown size={18} color="#fff" strokeWidth={3} className={`transition-transform ${isMenuOpen ? 'rotate-180' : ''}`} />
                        </button>
                    </div>
                        {isMenuOpen && (
                            <div className="absolute left-0 top-full mt-2 w-[290px] overflow-hidden rounded-2xl border border-white/10 bg-[#0b1220] shadow-2xl shadow-black/40">
                                <div className="py-2">
                                    {sidebarItems.map((item, idx) => {
                                        const Icon = item.icon;
                                        const isActive = currentPath === item.path || currentPath.startsWith(`${item.path}/`);
                                        return (
                                            <button
                                                key={idx}
                                                onClick={() => {
                                                    navigate(item.path);
                                                    setIsMenuOpen(false);
                                                }}
                                                className={`flex w-full items-center gap-4 px-5 py-3 text-left transition-colors ${
                                                    isActive ? 'bg-white/8 text-white' : 'text-gray-200 hover:bg-white/5 hover:text-white'
                                                }`}
                                            >
                                                <Icon size={18} className={isActive ? 'text-blue-400' : 'text-gray-400'} strokeWidth={1.8} />
                                                <span className={`text-[14px] ${isActive ? 'font-semibold' : 'font-normal'}`}>{item.label}</span>
                                            </button>
                                        );
                                    })}

                                    <div className="border-t border-white/5 my-1" />
                                </div>
                            </div>
                        )}
                </div>

                {/* Operator: global alarm toggle */}
                {isOperatorRole && (
                    <button
                        type="button"
                        onClick={toggleAlarms}
                        className="shrink-0 rounded-full px-4 uppercase transition-transform active:scale-95"
                        style={{ height: 40, fontSize: 11, fontWeight: 900, letterSpacing: '0.1em',
                                 color: globalAlarmsEnabled ? '#0b1220' : '#fff',
                                 background: globalAlarmsEnabled ? '#e2e8f0' : '#991b1b',
                                 border: globalAlarmsEnabled ? '1px solid #fff' : '1px solid #f87171',
                                 boxShadow: globalAlarmsEnabled ? '0 0 14px rgba(226,232,240,0.35)' : '0 0 14px rgba(248,113,113,0.5)' }}
                    >
                        Alarm {globalAlarmsEnabled ? 'enabled' : 'disabled'}
                    </button>
                )}

                <HdrPill icon={Gauge} label="Activity" value={rigActivity} color={activityHex} grow={1.15} />
                <HdrPill icon={ArrowDownCircle} label="Hole depth" value={depth == null ? '--' : depth.toFixed(2)} unit="m" color="#22d3ee"
                         onClick={!isViewerRole ? handleTrigger : undefined} title={!isViewerRole ? 'Click to set depth' : 'Hole Depth (read-only)'} />
                <HdrPill icon={MapPin} label="Bit position" value={bitDepth == null ? '--' : bitDepth.toFixed(2)} unit="m" color="#60a5fa"
                         onClick={!isViewerRole ? handleTrigger : undefined} title={!isViewerRole ? 'Click to set depth' : 'Bit Position (read-only)'} />
                <HdrPill icon={Truck} label="Rig name" color="#a78bfa"
                         onClick={!activeWell && !isEditingRigName ? () => { setTempRigName(rigName); setIsEditingRigName(true); } : undefined}
                         title={activeWell ? 'Rig ID from active well; edit it in Well Management' : 'Edit Rig Name'}
                         value={isEditingRigName && !activeWell ? (
                             <input
                                 type="text"
                                 autoFocus
                                 value={tempRigName}
                                 onChange={(e) => setTempRigName(e.target.value)}
                                 onBlur={() => {
                                     if (tempRigName.trim() && tempRigName.trim() !== rigName) {
                                         setRigName(tempRigName.trim());
                                         setPreference('rig_name', { value: tempRigName.trim() });
                                     }
                                     setIsEditingRigName(false);
                                 }}
                                 onKeyDown={(e) => {
                                     if (e.key === 'Enter') {
                                         if (tempRigName.trim() && tempRigName.trim() !== rigName) {
                                             setRigName(tempRigName.trim());
                                             setPreference('rig_name', { value: tempRigName.trim() });
                                         }
                                         setIsEditingRigName(false);
                                     } else if (e.key === 'Escape') {
                                         setIsEditingRigName(false);
                                     }
                                 }}
                                 className="w-[130px] rounded border border-cyan-500/50 bg-white/10 px-1 py-0.5 text-[15px] font-black text-white outline-none focus:border-cyan-400"
                             />
                         ) : (activeWell ? (activeWell.rig?.trim() || 'NOT SET') : rigName)} />
                <HdrPill icon={Layers} label="Active well" color="#34d399" valueId="activewellid"
                         value={activeWell ? activeWell.name : 'NO WELL LOADED'}
                         onClick={isViewerRole ? undefined : () => setIsWellModalOpen(true)}
                         title={isViewerRole ? 'Well management is disabled in viewer mode' : 'Open Well Management'} />
                <HdrPill icon={Clock} label="Time" color="#38bdf8" grow={0.95}
                         value={currentTime.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}
                         sub={currentTime.toLocaleDateString('en-GB')} />

                <button
                    type="button"
                    onClick={() => { localStorage.removeItem('token'); localStorage.removeItem('role'); localStorage.removeItem('user'); window.location.href = '/login'; }}
                    className="flex shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-indigo-300/60"
                    style={{ width: 38, height: 38, border: '1px solid rgba(165,180,252,0.35)', color: '#c7d2fe' }}
                    title="Logout"
                    aria-label="Logout"
                >
                    <LogOut size={17} strokeWidth={2} />
                </button>

            <SetDepthModal 
                isOpen={isSetDepthModalOpen}
                onClose={() => setIsSetDepthModalOpen(false)}
                currentDepth={depth}
                currentBitDepth={bitDepth}
            />
            <WellManagementModal 
                isOpen={isWellModalOpen}
                onClose={() => setIsWellModalOpen(false)}
                onWellChanged={fetchWell}
            />
            <button
                onClick={() => setIsCentralMessageOpen(true)}
                className="fixed bottom-4 left-4 z-[110] inline-flex items-center gap-2 rounded-2xl border border-cyan-400/40 bg-cyan-500 px-4 py-2.5 text-xs font-black uppercase tracking-[0.14em] text-[#041726] shadow-[0_14px_40px_rgba(34,211,238,0.28)] transition hover:translate-y-[-1px] hover:bg-cyan-400 md:bottom-5 md:left-5"
                title="Open Central Message Centre"
            >
                <MessageSquare size={18} strokeWidth={2.6} />
                Central Messages
            </button>
            <CentralMessageModal
                isOpen={isCentralMessageOpen}
                onClose={() => setIsCentralMessageOpen(false)}
                role={role}
            />
        </div>

            {/* Page navigation bar (below the activity row) */}
            <nav aria-label="Pages" className="relative z-30 flex items-center gap-1 overflow-x-auto px-2 py-1 custom-scrollbar"
                 style={{ background: 'linear-gradient(180deg, #0b1220, #0a1020)', borderBottom: '1px solid rgba(56,189,248,0.18)' }}>
                {sidebarItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = currentPath === item.path || currentPath.startsWith(`${item.path}/`);
                    return (
                        <button
                            key={item.path}
                            type="button"
                            onClick={() => { navigate(item.path); setIsMenuOpen(false); }}
                            aria-current={isActive ? 'page' : undefined}
                            className="flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-[12px] font-bold uppercase tracking-wider transition-colors"
                            style={isActive
                                ? { color: '#fff', background: 'rgba(56,189,248,0.16)', border: '1px solid rgba(56,189,248,0.7)', boxShadow: '0 0 12px rgba(56,189,248,0.25)' }
                                : { color: '#cbd5e1', background: 'transparent', border: '1px solid transparent' }}
                            onMouseEnter={(e) => { if (!isActive) { e.currentTarget.style.background = 'rgba(255,255,255,0.05)'; e.currentTarget.style.color = '#fff'; } }}
                            onMouseLeave={(e) => { if (!isActive) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#cbd5e1'; } }}
                        >
                            <Icon size={15} strokeWidth={2} style={{ color: isActive ? '#38bdf8' : '#94a3b8' }} />
                            <span className="whitespace-nowrap">{item.label}</span>
                        </button>
                    );
                })}
            </nav>
        </>
    );
}

/* Top-row pill (design D): icon, label and value. Display only; clicks are passed in. */
function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function HdrPill({ icon: Icon, label, value, unit, sub, color, grow = 1, onClick, title, valueId }) {
    return (
        <div
            onClick={onClick}
            title={title}
            className={`hdr-pill flex min-w-0 items-center gap-3 rounded-full pl-2 transition-[filter,transform] ${onClick ? 'cursor-pointer hover:brightness-125' : ''}`}
                     style={{ flex: `${grow} 1 0`, paddingRight: 12, height: 40,
                     background: `linear-gradient(90deg, ${hexA(color, 0.24)}, rgba(15,23,42,0.6))`,
                     border: `1px solid ${hexA(color, 0.45)}`, boxShadow: `0 0 18px -6px ${hexA(color, 0.7)}` }}
        >
            <span className="hdr-ic flex shrink-0 items-center justify-center rounded-full" style={{ width: 28, height: 28, background: color, color: '#0b1220', boxShadow: `0 0 12px ${color}` }}>
                <Icon size={15} strokeWidth={2.5} />
            </span>
            <span className="flex min-w-0 flex-col" style={{ gap: 4 }}>
                <span className="truncate uppercase" style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.16em', color: '#cbd5e1', lineHeight: 1 }}>{label}</span>
                <span className="flex min-w-0 items-baseline gap-1.5" style={{ lineHeight: 1 }}>
                    <span id={valueId} className="hdr-val truncate tabular-nums" style={{ fontSize: 16, fontWeight: 900, color: '#fff' }}>{value}</span>
                    {unit && <span style={{ fontSize: 12, fontWeight: 800, color }}>{unit}</span>}
                    {sub && <span className="hdr-sub truncate" style={{ fontSize: 11, fontWeight: 800, color: '#a5b4fc', marginLeft: 6 }}>{sub}</span>}
                </span>
            </span>
        </div>
    );
}

