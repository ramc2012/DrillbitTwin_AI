import React, { useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import RigShell, { EmbeddedContext, Loading, useSubTab } from './RigShell';
import { rangeParams, useApiGet, useEffective, useRigAnalytics } from './rigApi';
import RigDrilling from './RigDrilling';
import { DsPage } from './drillstringTabs';
import { PerfPage } from './performanceTabs';
import { PredPage } from './predictiveTabs';
import { HealthPageBody } from './healthTabs';
import { WbPage } from './wellboreIntelTabs';
import { DpPage } from './drillPerfTabs';
import RigConnectionsTrips from './RigConnectionsTrips';
import RigNpt from './RigNpt';
import RigTrends from './RigTrends';
import RigDataQuality from './RigDataQuality';
import RigEquipment from './RigEquipment';
import RigReports from './RigReports';
import { AnalyticsAccuracy, BitPerformance, Correlation, DataExplorer, DataStatistics, ModelPerformance, ObservedWindows,
    OffsetComparison, PredefinedReports, RiskForecast, TrendAnalysis, Unavailable, setShift, setToday } from './extras';

function Page({ title, tabs, render }: { title?: any; tabs?: any; render?: any }) {
    const a = useRigAnalytics();
    const tab = useSubTab(tabs);
    return <RigShell title={`${title} — ${tab}`} data={a.data} loading={a.loading} error={a.error} refresh={a.refresh} selection={a.selection} subtabs={tabs}>
        <Loading data={a.data} loading={a.loading} error={a.error} />
        {a.data && <EmbeddedContext.Provider value>{render(tab)}</EmbeddedContext.Provider>}
    </RigShell>;
}

const PERF = ['Overview', 'Optimization', 'Bit Performance', 'Drilling Dysfunction'];
export function PerformancePage() {
    const tab = useSubTab(PERF);
    const { sel }: any = useEffective();
    const params = rangeParams(sel);
    const q = useApiGet('/analytics/drilling-performance', params, [JSON.stringify(params)]);
    const reloadRef = useRef(q.reload);
    reloadRef.current = q.reload;
    useEffect(() => { if (sel.range === 'custom') return undefined; const id = window.setInterval(() => reloadRef.current(), 60000); return () => window.clearInterval(id); }, [sel.range]);
    return <RigShell title={`Drilling performance — ${tab}`} data={q.data} loading={q.loading} error={q.error} refresh={q.reload} selection={sel} hideSummary>
        <DpPage tab={tab} tabs={PERF} data={q.data} error={q.error} />
    </RigShell>;
}

const WELL = ['Overview', 'Well Balance', 'Hole Cleaning', 'Hydraulics', 'Wellbore Risk'];
export function WellborePage() {
    const tab = useSubTab(WELL);
    const { sel }: any = useEffective();
    const params = rangeParams(sel);
    const q = useApiGet('/analytics/wellbore', params, [JSON.stringify(params)]);
    const reloadRef = useRef(q.reload);
    reloadRef.current = q.reload;
    useEffect(() => { if (sel.range === 'custom') return undefined; const id = window.setInterval(() => reloadRef.current(), 60000); return () => window.clearInterval(id); }, [sel.range]);
    return <RigShell title={`Wellbore intelligence — ${tab}`} data={q.data} loading={q.loading} error={q.error} refresh={q.reload} selection={sel} hideSummary>
        <WbPage tab={tab} tabs={WELL} data={q.data} error={q.error} />
    </RigShell>;
}

const DS = ['Connection', 'Trip', 'Torque & Drag', 'BHA / Drillstring', 'String Speed'];
export function DrillstringPage() {
    const a = useRigAnalytics();
    const tab = useSubTab(DS);
    return <RigShell title={`Drillstring & operations — ${tab}`} data={a.data} loading={a.loading} error={a.error} refresh={a.refresh} selection={a.selection} hideSummary>
        <Loading data={a.data} loading={a.loading} error={a.error} />
        {a.data && <DsPage tab={tab} tabs={DS} data={a.data} />}
    </RigShell>;
}

const KPI = ['Today', 'Shift', 'Connections', 'Trips', 'ILT / NPT'];
export function RigKpiPage() {
    const tab = useSubTab(KPI);
    const { sel } = useEffective();
    const view = tab === 'Shift' ? 'shift' : 'today';
    const q = useApiGet('/analytics/performance', { view, rig: sel.rig || undefined, well: sel.well || undefined }, [view, sel.rig, sel.well]);
    const reloadRef = useRef(q.reload);
    reloadRef.current = q.reload;
    useEffect(() => { const id = window.setInterval(() => reloadRef.current(), 60000); return () => window.clearInterval(id); }, [view]);
    return <RigShell title={`Rig performance — ${tab}`} data={q.data} loading={q.loading} error={q.error} refresh={q.reload} hideSummary hideRange>
        <PerfPage tab={tab} tabs={KPI} data={q.data} error={q.error} />
    </RigShell>;
}

const PRED = ['Risk Forecast', 'Optimization', 'Offset Comparison', 'Anomaly Detection'];
export function PredictivePage() {
    const tab = useSubTab(PRED);
    const { sel }: any = useEffective();
    const params = rangeParams(sel);
    const q = useApiGet('/analytics/predictive', params, [JSON.stringify(params)]);
    const reloadRef = useRef(q.reload);
    reloadRef.current = q.reload;
    useEffect(() => { if (sel.range === 'custom') return undefined; const id = window.setInterval(() => reloadRef.current(), 60000); return () => window.clearInterval(id); }, [sel.range]);
    return <RigShell title={`Predictive — ${tab}`} data={q.data} loading={q.loading} error={q.error} refresh={q.reload} selection={sel} hideSummary>
        <PredPage tab={tab} tabs={PRED} data={q.data} error={q.error} />
    </RigShell>;
}

const HEALTH = ['Data Confidence', 'Analytics Accuracy', 'Sensor Health', 'Model Performance'];
export function HealthPage() {
    const tab = useSubTab(HEALTH);
    const { sel }: any = useEffective();
    const params = rangeParams(sel);
    const q = useApiGet('/analytics/health', params, [JSON.stringify(params)]);
    const reloadRef = useRef(q.reload);
    reloadRef.current = q.reload;
    useEffect(() => { if (sel.range === 'custom') return undefined; const id = window.setInterval(() => reloadRef.current(), 60000); return () => window.clearInterval(id); }, [sel.range]);
    return <RigShell title={`Analytics health — ${tab}`} data={q.data} loading={q.loading} error={q.error} refresh={q.reload} selection={sel} hideSummary>
        <HealthPageBody tab={tab} tabs={HEALTH} data={q.data} error={q.error} />
    </RigShell>;
}

const REP = ['Predefined Reports', 'Custom Reports', 'Data Explorer', 'Trend Analysis', 'Parameter Correlation', 'Data Statistics', 'Raw Data Viewer'];
export function ReportsPage() {
    const [params, setParams] = useSearchParams();
    const navigate = useNavigate();
    const openReport = target => {
        if (target === 'Wellbore') return navigate('/analytics/wellbore');
        if (target === 'Equipment') return navigate('/analytics/health?tab=Sensor%20Health');
        if (target === 'Trips') return navigate('/analytics/drillstring?tab=Trip');
        const next = new URLSearchParams(params); next.set('tab', target); setParams(next, { replace: true });
        return undefined;
    };
    return <Page title="Reports & data explorer" tabs={REP} render={tab => ({
        'Predefined Reports': <PredefinedReports openReport={openReport} />,
        'Custom Reports': <RigReports />,
        'Data Explorer': <DataExplorer />,
        'Trend Analysis': <TrendAnalysis />,
        'Parameter Correlation': <Correlation />,
        'Data Statistics': <DataStatistics />,
        'Raw Data Viewer': <DataExplorer />,
    }[tab])} />;
}

export function LegacyRedirect({ to }: { to?: any }) {
    const navigate = useNavigate();
    useEffect(() => { navigate(to, { replace: true }); }, [navigate, to]);
    return null;
}
