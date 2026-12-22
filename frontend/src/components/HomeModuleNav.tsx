import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Home, Mail, MessageSquare } from 'lucide-react';
import api from '../api';
import { enerTwinDashboardTabs, homeModules, moduleForLocation, tabIsActive, tabsFor } from '../homeNavigation';
import './HomeModuleNav.css';

// Modules whose name is deliberately left out of the blue bar.
const HIDDEN_MODULE_NAMES = new Set(['drilling', 'energy']);

export default function HomeModuleNav({ role }: { role?: any }) {
    const { pathname, search } = useLocation();
    const module = moduleForLocation(pathname);
    const title = homeModules.find(item => item.id === module)?.title;
    const [catalog, setCatalog] = useState(null);
    const tabsRef = useRef(null);
    useEffect(() => {
        if (module !== 'energy' || !['admin', 'viewer'].includes(role)) return;
        const controller = new AbortController();
        api.get('/enertwin/dashboards', { signal: controller.signal })
            .then(response => setCatalog(response.data))
            .catch(() => { if (!controller.signal.aborted) setCatalog(null); });
        return () => controller.abort();
    }, [module, role]);
    const baseTabs = tabsFor(module, role);
    const dashboardTabs = module === 'energy' ? enerTwinDashboardTabs(catalog) : [];
    const tabs = dashboardTabs.length ? [...baseTabs.filter(tab => tab.path !== '/enertwin'), ...dashboardTabs] : baseTabs;
    useEffect(() => {
        tabsRef.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [pathname, search, catalog]);
    return <nav className="home-module-nav" aria-label="Module navigation">
        <Link className="home-module-return" to="/"><Home size={17} aria-hidden="true" /> Home</Link>
        {title && !HIDDEN_MODULE_NAMES.has(module) && <span className="home-module-name">{title}</span>}
        {!!tabs.length && <div className="home-module-tabs" ref={tabsRef} role="navigation" aria-label={`${title} pages`}>
            {tabs.map(tab => <Link key={tab.path} to={tab.path}
                className={`home-module-tab ${tabIsActive(tab, pathname, search) ? 'is-active' : ''}`}
                aria-current={tabIsActive(tab, pathname, search) ? 'page' : undefined}>{tab.label}</Link>)}
        </div>}
        <div className="home-module-actions">
            <button type="button" onClick={() => window.dispatchEvent(new Event('open_ask_panel'))} title="Ask DrillBit Twin (local, read-only)"><MessageSquare size={16} aria-hidden="true" /><span>Ask DrillBit Twin</span></button>
            <button type="button" onClick={() => window.dispatchEvent(new Event('open_central_messages'))} title="Open Central Message Centre"><Mail size={16} aria-hidden="true" /><span>Central Messages</span></button>
        </div>
    </nav>;
}
