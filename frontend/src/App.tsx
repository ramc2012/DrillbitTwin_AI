import type { ReactNode } from 'react';
import React, { Suspense, lazy, useEffect, useState } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation, Link } from 'react-router-dom'

import WellManager from './components/WellManager'
import HomeModuleNav from './components/HomeModuleNav'
import ViewerTwin from './pages/ViewerTwin';

import { clearAuthSession, getStoredRole, hasStoredToken, isAdmin, isOperator, isViewer, normalizeRole, storeAuthSession } from './auth';
import { kioskLogin, whenNetworkQuiet } from './api';
import { PlcPinHost } from './plcWrite';
import ongcLogo from './assets/ongc_logo.png';

function lazyWithPreload(factory) {
    const Component: any = lazy(factory);
    Component.preload = factory;
    return Component;
}

const AnalyticsHealth = lazyWithPreload(() => import('./components/Analytics/rig/pages').then(m => ({ default: m.HealthPage })));
const AnalyticsReports = lazyWithPreload(() => import('./components/Analytics/rig/pages').then(m => ({ default: m.ReportsPage })));
const DrillingOverview = lazyWithPreload(() => import('./components/Analytics/rig/RigOverview'));
const DrillingPerformance = lazyWithPreload(() => import('./components/Analytics/rig/pages').then(m => ({ default: m.PerformancePage })));
const OperationsTime = lazyWithPreload(() => import('./components/Analytics/rig/pages').then(m => ({ default: m.DrillstringPage })));
const HydraulicsMud = lazyWithPreload(() => import('./components/Analytics/rig/pages').then(m => ({ default: m.WellborePage })));
const RigDataQuality = lazyWithPreload(() => import('./components/Analytics/rig/pages').then(m => ({ default: m.HealthPage })));
const DrillstringOperations = lazyWithPreload(() => import('./components/Analytics/rig/pages').then(m => ({ default: m.DrillstringPage })));
const DrillingTwin = lazyWithPreload(() => import('./pages/DrillingTwin'));
const Cameras = lazyWithPreload(() => import('./pages/Cameras'));
const DrillingOverviewPage = lazyWithPreload(() => import('./pages/DrillingOverview'));
const EDR = lazyWithPreload(() => import('./pages/EDR'));
const EdgeSyncPage = lazyWithPreload(() => import('./pages/EdgeSyncPage'));
const SpecializedServices = lazyWithPreload(() => import('./pages/SpecializedServices'));
const EnerTwin = lazy(() => import('./pages/EnerTwin'));
const GenSetHub = lazyWithPreload(() => import('./pages/GenSetHub'));
const EngineDetails = lazyWithPreload(() => import('./pages/EngineDetails'));
const Login = lazy(() => import('./pages/Login'));
const Home = lazy(() => import('./pages/Home'));
// Ask DrillBit Twin: read-only assistant, available on every page after sign-in
const AskPanel = lazy(() => import('./components/Analytics/rig/AskPanel'));
const MudPump = lazyWithPreload(() => import('./pages/MudPump'));
const Operation = lazyWithPreload(() => import('./pages/Operation'));
const PredictiveIntelligence = lazyWithPreload(() => import('./components/Analytics/rig/pages').then(m => ({ default: m.PredictivePage })));
const Reports = lazyWithPreload(() => import('./pages/Reports'));
const RigPerformance = lazyWithPreload(() => import('./components/Analytics/rig/pages').then(m => ({ default: m.RigKpiPage })));
const RigAnalyticsConfiguration = lazyWithPreload(() => import('./components/Analytics/rig/RigConfig'));
const Users = lazyWithPreload(() => import('./pages/Users'));
const WellPage = lazyWithPreload(() => import('./pages/WellPage'));
const WellboreIntelligence = lazyWithPreload(() => import('./components/Analytics/rig/pages').then(m => ({ default: m.WellborePage })));

function RouteFallback() {
    return (
        <div className="rig-console-bg flex h-full min-h-[180px] items-center justify-center text-slate-300">
            <div className="rig-console-surface rounded-lg px-4 py-3 text-xs font-black uppercase tracking-[0.24em]">
                Loading
            </div>
        </div>
    );
}

function AutoLogin({ setAuth, setRole }: { setAuth?: any; setRole?: any }) {
    const [error, setError] = useState('');
    const [timerFinished, setTimerFinished] = useState(false);
    const [loginData, setLoginData] = useState(null);

    React.useEffect(() => {
        const timer = setTimeout(() => {
            setTimerFinished(true);
        }, 3000);

        const doLogin = async () => {
            try {
                const data = await kioskLogin();
                setLoginData(data);
            } catch (err) {
                setError(err?.response?.data?.detail || 'The server could not be reached. Please sign in when it is back.');
            }
        };
        doLogin();

        return () => clearTimeout(timer);
    }, []);

    React.useEffect(() => {
        if (timerFinished && loginData) {
            storeAuthSession(loginData);
            setAuth(true);
            setRole(normalizeRole(loginData.role));
            window.location.href = '/';
        }
    }, [timerFinished, loginData, setAuth, setRole]);

    return (
        <div className="rig-console-bg min-h-screen flex flex-col justify-between px-4 py-12">
            {/* Top / Upper Side: Logo */}
            <div className="flex-1 flex items-center justify-center">
                <img src={ongcLogo} alt="ONGC Drilling Services" className="h-32 w-auto md:h-40 object-contain" />
            </div>

            {/* Center: Status Box */}
            <div className="rig-console-surface max-w-md w-full mx-auto p-8 rounded-2xl my-8 text-center">
                {error ? (
                    <div className="bg-red-500/20 text-red-500 p-3 rounded-lg text-sm border border-red-500/30">{error}</div>
                ) : (
                    <div className="text-nov-accent font-bold animate-pulse text-sm tracking-wider uppercase">
                        Starting Drillbit Twin...
                    </div>
                )}
            </div>

            {/* Bottom Side: Branding Text */}
            <div className="flex-1 flex flex-col justify-end text-center">
                <h1 className="text-5xl md:text-6xl font-extrabold text-white tracking-wide drop-shadow-lg">
                    DRILLBIT_TWIN
                </h1>
                <p className="text-2xl md:text-3xl font-bold text-nov-accent mt-3 tracking-widest uppercase">
                    (Drilling Services ANKLESHWAR)
                </p>
            </div>
        </div>
    );
}

class AppErrorBoundary extends React.Component<{ children?: React.ReactNode }, { hasError: boolean; message?: string }> {
    constructor(props) {
        super(props)
        this.state = { hasError: false, message: '' }
    }

    static getDerivedStateFromError(error) {
        return { hasError: true, message: error?.message || 'Unexpected application error' }
    }

    componentDidCatch(error) {
        console.error('App render error:', error)
    }

    handleReset = () => {
        clearAuthSession()
        window.location.href = '/login'
    }

    render() {
        if (this.state.hasError) {
            return (
                <div className="rig-console-bg min-h-screen flex items-center justify-center text-white px-6">
                    <div className="rig-console-surface max-w-lg w-full border border-red-500/20 rounded-2xl p-8 text-center shadow-2xl">
                        <h1 className="text-2xl font-black mb-3">Application Recovery</h1>
                        <p className="text-red-300 mb-2">The page hit a client-side error while loading.</p>
                        <p className="text-sm text-slate-400 mb-6">{this.state.message}</p>
                        <button
                            onClick={this.handleReset}
                            className="px-5 py-3 rounded-lg bg-nov-accent text-white font-bold hover:bg-nov-accent/80 transition-colors"
                        >
                            Reset Session And Open Login
                        </button>
                    </div>
                </div>
            )
        }

        return this.props.children
    }
}

function ProtectedRoute({ children, isAuthenticated }: { children?: ReactNode; isAuthenticated?: any }) {
    if (!isAuthenticated) return <Navigate to="/login" />;
    return children;
}

function App() {
    const [isAuthenticated, setIsAuthenticated] = useState(hasStoredToken());
    const [role, setRole] = useState(getStoredRole());

    const handleLogout = () => {
        clearAuthSession();
        setIsAuthenticated(false);
        setRole('viewer');
    };

    return (
        <AppErrorBoundary>
            <BrowserRouter>
                <Routes>
                    <Route path="/login" element={
                        <Suspense fallback={<RouteFallback />}>
                            <Login setAuth={setIsAuthenticated} setRole={setRole} />
                        </Suspense>
                    } />
                    <Route path="/operator-autologin" element={<AutoLogin setAuth={setIsAuthenticated} setRole={setRole} />} />

                    <Route path="/*" element={
                        <ProtectedRoute isAuthenticated={isAuthenticated}>
                            <AppShell
                                role={role}
                                handleLogout={handleLogout}
                            />
                        </ProtectedRoute>
                    } />
                </Routes>
            </BrowserRouter>
        </AppErrorBoundary>
    );
}

function AppShell({ role, handleLogout }: { role?: any; handleLogout?: any }) {
    const location = useLocation();
    const isHomePage = location.pathname === '/';
    const operatorOnly = isOperator(role);
    const viewerOnly = isViewer(role);
    const isViewerTwinPage = location.pathname === '/viewer-twin';
    const isTwinPage = location.pathname === '/twin' || location.pathname === '/viewer-twin' || location.pathname === '/';
    const isEdrPage  = location.pathname === '/edr';
    const isDrillingOverviewPage = location.pathname === '/drilling-overview';
    const isScrollableMode = isAdmin(role) || isViewer(role);
    const contentPaddingClass = isHomePage
        ? 'min-h-0 p-0 overflow-y-auto custom-scrollbar'
        : isDrillingOverviewPage
        ? 'min-h-0 p-0 overflow-hidden flex flex-col'      // full-bleed: the overview fills the whole area under the header
        : isEdrPage
        ? (isScrollableMode ? 'p-0 overflow-y-auto custom-scrollbar flex flex-col' : 'min-h-0 overflow-hidden flex flex-col')
        : isTwinPage
            ? (isViewerTwinPage
                ? 'min-h-0 px-1 pt-1 pb-4 overflow-y-auto overflow-x-hidden custom-scrollbar flex flex-col'
                : 'min-h-0 px-1 pt-1 pb-4 overflow-hidden flex flex-col')
            : 'p-6 overflow-y-auto custom-scrollbar';

    useEffect(() => {
        const warmApplicationPages = () => {
            const pages = [
                DrillingOverviewPage,      // first: also fetches its rig/equipment pictures, so the page opens complete
                EDR,
                AnalyticsHealth,
                AnalyticsReports,
                DrillingOverview,
                DrillingPerformance,
                RigAnalyticsConfiguration,
                DrillingTwin,
                EdgeSyncPage,
                GenSetHub,
                Cameras,
                EngineDetails,
                MudPump,
                Operation,
                OperationsTime,
                HydraulicsMud,
                DrillstringOperations,
                PredictiveIntelligence,
                RigPerformance,
                Users,
                WellPage,
                WellboreIntelligence,
            ];
            // Warm routes without competing with the active page's first render or data requests.
            let i = 0;
            const idle: any = window.requestIdleCallback || ((cb) => window.setTimeout(cb, 200));
            const next = () => {
                if (cancelled || i >= pages.length) return;
                if (document.hidden || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) {
                    timer = window.setTimeout(() => idle(next), 2000);
                    return;
                }
                // Prefer a quiet connection, but do not wait forever for continuously polling pages.
                whenNetworkQuiet()
                    .then(() => {
                        if (cancelled) return;
                        const page: any = pages[i++];
                        return page.preload();
                    })
                    .catch(() => {}).finally(() => {
                        if (!cancelled) timer = window.setTimeout(() => idle(next), 800);
                    });
            };
            idle(next);
        };
        let cancelled = false;
        let timer = window.setTimeout(warmApplicationPages, 2000);
        return () => { cancelled = true; window.clearTimeout(timer); };
    }, []);

    return (
        <div className="rig-console-bg flex h-screen w-full text-white overflow-hidden">
            <main className="flex-1 flex flex-col overflow-hidden relative w-full">
                {!isHomePage && <><WellManager role={role} /><HomeModuleNav role={role} /></>}
                <div className={`flex-1 ${contentPaddingClass}`}>
                    <Suspense fallback={<RouteFallback />}>
                        <Routes>
                            <Route path="/" element={<Home role={role} onLogout={handleLogout} />} />
                            <Route path="/twin" element={viewerOnly ? <Navigate to="/drilling-overview" replace /> : <DrillingTwin key="hmi-twin" />} />
                            {!operatorOnly && <Route path="/viewer-twin" element={viewerOnly ? <Navigate to="/drilling-overview" replace /> : <ViewerTwin key="viewer-twin" />} />}
                            {!operatorOnly && <Route path="/drilling-overview" element={<DrillingOverviewPage />} />}
                            {!operatorOnly && <Route path="/cameras" element={<Cameras />} />}
                            {!operatorOnly && <Route path="/operation" element={<Operation />} />}
                            <Route path="/specialized/:kind" element={<SpecializedServices role={role} />} />
                            {!operatorOnly && <Route path="/analytics" element={<DrillingOverview />} />}
                            {!operatorOnly && <Route path="/analytics/drilling-performance" element={<DrillingPerformance />} />}
                            {!operatorOnly && <Route path="/analytics/operations-time" element={<OperationsTime />} />}
                            {!operatorOnly && <Route path="/analytics/hydraulics-mud" element={<HydraulicsMud />} />}
                            {!operatorOnly && <Route path="/analytics/data-quality" element={<RigDataQuality />} />}
                            {!operatorOnly && <Route path="/analytics/wellbore" element={<WellboreIntelligence />} />}
                            {!operatorOnly && <Route path="/analytics/drillstring" element={<DrillstringOperations />} />}
                            {!operatorOnly && <Route path="/analytics/rig-performance" element={<RigPerformance />} />}
                            {!operatorOnly && <Route path="/analytics/predictive" element={<PredictiveIntelligence />} />}
                            {!operatorOnly && <Route path="/analytics/health" element={<AnalyticsHealth />} />}
                            {!operatorOnly && <Route path="/analytics/reports" element={<AnalyticsReports />} />}
                            {!operatorOnly && <Route path="/analytics/configuration" element={<RigAnalyticsConfiguration />} />}
                            <Route path="/mud-pump/:pumpId" element={<MudPump />} />
                            <Route path="/mud-pump" element={<Navigate to="/mud-pump/1" replace />} />
                            {!operatorOnly && <Route path="/energy" element={<Navigate to="/enertwin" replace />} />}
                            {!operatorOnly && <Route path="/enertwin/:uid?" element={<EnerTwin />} />}
                            {!operatorOnly && <Route path="/genset" element={<GenSetHub />} />}
                            {!operatorOnly && <Route path="/bop" element={<Navigate to="/operation?tab=bop" replace />} />}
                            {!operatorOnly && <Route path="/edr" element={<EDR />} />}
                            {!operatorOnly && <Route path="/sync" element={<EdgeSyncPage />} />}
                            {!operatorOnly && <Route path="/well" element={<WellPage />} />}
                            {!operatorOnly && <Route path="/reports" element={<WellPage />} />}
                            {!operatorOnly && <Route path="/users" element={isAdmin(role) ? <Users /> : <Navigate to="/twin" replace />} />}
                            {!operatorOnly && <Route path="/engine/:id" element={<EngineDetails />} />}
                            <Route path="*" element={<Navigate to="/" replace />} />
                        </Routes>
                    </Suspense>
                </div>
                {!isHomePage && <Suspense fallback={null}><AskPanel /></Suspense>}
                <PlcPinHost />
            </main>
        </div>
    );
}

function NavLink({ to, icon, label, isOpen, setOpen }: { to?: any; icon?: any; label?: any; isOpen?: any; setOpen?: any }) {
    return (
        <Link
            to={to}
            onClick={() => setOpen(false)}
            className={`flex items-center text-gray-300 hover:text-white hover:bg-white/5 rounded-lg transition-colors group ${isOpen ? 'gap-3 px-4 py-3' : 'justify-center py-3'}`}
            title={!isOpen ? label : undefined}
        >
            <span className="text-gray-400 group-hover:text-nov-accent transition-colors flex-shrink-0">{icon}</span>
            {isOpen && <span className="font-medium whitespace-nowrap truncate">{label}</span>}
        </Link>
    )
}

export default App
