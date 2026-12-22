import type { ReactNode } from 'react';
import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Activity, AlertTriangle, BarChart3, Check, HelpCircle, Info } from 'lucide-react';
import { analyticsColors } from './analyticsTheme';
import { ANALYTICS_RANGE_OPTIONS, useAnalyticsRange } from './useAnalyticsData';
import './analytics.css';

const ANALYTICS_PAGES = [
    ['Overview', '/analytics'],
    ['Performance', '/analytics/drilling-performance'],
    ['Wellbore', '/analytics/wellbore'],
    ['Drillstring', '/analytics/drillstring'],
    ['Rig KPI', '/analytics/rig-performance'],
    ['Predictive', '/analytics/predictive'],
    ['Health', '/analytics/health'],
    ['Reports', '/analytics/reports'],
    ['Configure', '/analytics/configuration'],
];

export function AnalyticsLayout({ title, subtitle, live, lastSourceData, gto, children }: { title?: any; subtitle?: any; live?: any; lastSourceData?: any; gto?: any; children?: ReactNode }) {
    const { pathname } = useLocation();
    useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
    return (
        <section className="analytics-shell">
            <header className="analytics-page-header">
                <div className="analytics-title-icon"><Activity size={25} /></div>
                <div><h1>{title}</h1><p>{subtitle}</p></div>
                <div className={`analytics-feed ${live ? 'is-live' : ''}`}><i />{live ? 'LIVE' : 'PLC OFFLINE'}{!live && lastSourceData ? ` · HISTORICAL ${lastSourceData}` : ''}</div>
            </header>
            <nav className="mb-5 flex flex-wrap gap-2" aria-label="Rig Analytics pages">
                {ANALYTICS_PAGES.map(([label, path]) => <Link key={path} to={path} className={`rounded-lg border px-3 py-2 text-xs font-black uppercase tracking-wide ${pathname === path ? 'border-cyan-400 bg-cyan-400/15 text-cyan-300' : 'border-white/10 bg-slate-900 text-slate-300 hover:border-slate-500'}`}>{label}</Link>)}
            </nav>
            {children}
        </section>
    );
}

export function TrendRangeControls() {
    const [selection, setSelection] = useAnalyticsRange();
    const [open, setOpen] = useState(false);
    const [start, setStart] = useState('');
    const [stop, setStop] = useState('');
    const [error, setError] = useState('');
    const localInput = (timestamp) => {
        const date = new Date(timestamp);
        return new Date(timestamp - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    };
    const apply = (event) => {
        event.preventDefault();
        const from = new Date(start).getTime(), to = new Date(stop).getTime();
        if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
            setError('Choose an end time after the start time.');
            return;
        }
        if (to - from > 31 * 86400000) {
            setError('Custom range cannot exceed 31 days.');
            return;
        }
        setSelection({ range: 'custom', start: from, stop: to });
        setOpen(false);
    };
    return <div className="analytics-trend-range" aria-label="Trend time range">
        <div className="analytics-trend-range-buttons">
            {[['15m', '-15m'], ['1hr', '-1h'], ['6hr', '-6h']].map(([label, range]) => <button key={range} type="button" aria-pressed={selection.range === range} onClick={() => { setOpen(false); setSelection({ range, start: null, stop: null }); }}>{label}</button>)}
            <button type="button" aria-pressed={selection.range === 'custom'} aria-expanded={open} onClick={() => {
                if (!open) {
                    setStart(localInput(selection.start || Date.now() - 7200000));
                    setStop(localInput(selection.stop || Date.now()));
                    setError('');
                }
                setOpen(!open);
            }}>CUSTOM</button>
            <span>{selection.range === 'custom' ? `${new Date(selection.start).toLocaleString()} - ${new Date(selection.stop).toLocaleString()}` : `Last ${ANALYTICS_RANGE_OPTIONS.find(([, value]) => value === selection.range)?.[0]}`}</span>
        </div>
        {open && <form onSubmit={apply} className="analytics-trend-custom">
            <label>Start<input type="datetime-local" required value={start} onChange={event => setStart(event.target.value)} /></label>
            <label>End<input type="datetime-local" required value={stop} onChange={event => setStop(event.target.value)} /></label>
            <button type="submit">APPLY</button><button type="button" onClick={() => setOpen(false)}>CANCEL</button>
            {error && <p role="alert">{error}</p>}
        </form>}
    </div>;
}

export function Panel({ title, action, className = '', children, trendRange = false }: { title?: any; action?: any; className?: string; children?: ReactNode; trendRange?: boolean }) {
    return <section className={`analytics-panel ${className}`}><header><h2>{title}</h2>{action}</header>{trendRange && <TrendRangeControls />}<div className="analytics-panel-body">{children}</div></section>;
}

export function MetricCard({ label, value, unit, color = analyticsColors.cyan, icon: Icon = BarChart3, noData = false, status }: { label?: any; value?: any; unit?: any; color?: any; icon?: any; noData?: boolean; status?: any }) {
    return (
        <article className="analytics-metric" style={{ '--metric-color': color }}>
            <Icon size={23} />
            <div><span>{label}</span><strong>{noData ? '--' : value}</strong>{unit && <em>{unit}</em>}{status && <small>{status}</small>}</div>
        </article>
    );
}

export function ScoreGauge({ value, label = 'Good performance', noData = false }: { value?: any; label?: string; noData?: boolean }) {
    const score = noData ? 0 : Math.max(0, Math.min(100, Number(value) || 0));
    return (
        <div className="analytics-gauge" style={{ '--score': `${score * 1.8}deg` }}>
            <svg className="an-score-dial" viewBox="0 0 210 185" role="img" aria-label={noData ? 'Score unavailable' : `Score ${score} of 100`}>
                <circle cx="105" cy="100" r="78" fill="none" stroke="#18384d" strokeWidth="16" strokeDasharray="368 491" transform="rotate(135 105 100)"/>
                {!noData && <circle cx="105" cy="100" r="78" fill="none" stroke="#20e58b" strokeWidth="16" strokeDasharray={`${score * 3.68} 491`} transform="rotate(135 105 100)"/>}
                <text x="105" y="112" fill="#f4f8fb" fontSize="37" fontWeight="700" textAnchor="middle">{noData ? '--' : score}</text>
                <text x="105" y="135" fill="#9fb4c4" fontSize="12" textAnchor="middle">/ 100</text>
            </svg>
            <p>{noData ? 'CONFIGURATION REQUIRED' : label}</p>
        </div>
    );
}

export function ScoreList({ items }: { items?: any }) {
    return <div className="analytics-score-list">{items.map((item) => <div key={item.label}><span><Check size={13} />{item.label}</span><strong style={{ color: item.value == null ? analyticsColors.unknown : analyticsColors.green }}>{item.value ?? '--'}</strong></div>)}</div>;
}

export function StatusBadge({ tone = 'info', children }: { tone?: string; children?: ReactNode }) {
    return <span className={`analytics-badge is-${tone}`}><i />{children}</span>;
}

export function EmptyAnalytics({ compact = false, label = 'HISTORICAL DATA REQUIRED' }: { compact?: boolean; label?: string }) {
    return <div className={`analytics-empty ${compact ? 'is-compact' : ''}`}><HelpCircle size={compact ? 15 : 20} /><span>{label}</span></div>;
}

export function AdvisoryPanel({ live }: { live?: any }) {
    return (
        <Panel title="AI ADVISORY" className="analytics-advisory" action={<Info size={16} />}>
            <div className="analytics-advisory-lead"><AlertTriangle size={20} /><strong>{live ? 'ANALYTICS CONFIGURATION REQUIRED' : 'LIVE DATA UNAVAILABLE'}</strong></div>
            <p>Recommendations will appear when validated limits and analytics models are configured.</p>
            <div className="analytics-advisory-note">Advisory only. No commands are sent to the PLC.</div>
        </Panel>
    );
}

export function KpiStrip({ items }: { items?: any }) {
    return <section className="analytics-kpi-strip">{items.map(({ label, value, unit, color }) => <div key={label}><span>{label}</span><strong style={{ color: color || analyticsColors.text }}>{value ?? '--'}</strong>{unit && <em>{unit}</em>}</div>)}</section>;
}
