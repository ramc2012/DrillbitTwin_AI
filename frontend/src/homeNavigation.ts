import { normalizeRole } from './auth';

const tabs = [
    { module: 'specialized', label: 'Cementing', path: '/specialized/cementing', roles: ['admin', 'viewer', 'operator'] },
    { module: 'specialized', label: 'Wireline Logging', path: '/specialized/wireline', roles: ['admin', 'viewer', 'operator'] },
    { module: 'drilling', label: 'Rig Overview', path: '/twin', roles: ['admin', 'operator'] },
    { module: 'drilling', label: 'Drillbit Twin', path: '/viewer-twin', roles: ['admin'] },
    { module: 'drilling', label: 'Drilling Overview', path: '/drilling-overview', roles: ['admin', 'viewer'] },
    { module: 'drilling', label: 'EDR', path: '/edr', roles: ['admin', 'viewer'] },
    { module: 'drilling', label: 'Cameras', path: '/cameras', roles: ['admin', 'viewer'] },
    { module: 'energy', label: 'EnerTwin', path: '/enertwin', roles: ['admin', 'viewer'] },
    { module: 'equipment', label: 'Powerpack', path: '/enertwin/powerpack1', family: 'powerpack', roles: ['admin', 'viewer'] },
    { module: 'equipment', label: 'Mud Pump', path: '/mud-pump', roles: ['admin', 'viewer', 'operator'] },
    { module: 'equipment', label: 'Well Control', path: '/operation?tab=bop', roles: ['admin', 'viewer'] },
    { module: 'equipment', label: 'Fishing', path: '/operation?tab=fishing', roles: ['admin', 'viewer'] },
    { module: 'settings', label: 'Edge Sync', path: '/sync', roles: ['admin', 'viewer'] },
    { module: 'settings', label: 'Well', path: '/well', roles: ['admin', 'viewer'] },
    { module: 'settings', label: 'User Management', path: '/users', roles: ['admin'] },
];

export const homeModules = [
    { id: 'drilling', title: 'Drilling Dashboard', subtitle: 'Live drilling parameters and trends', image: 'drilling' },
    { id: 'energy', title: 'Energy Dashboard', subtitle: 'Power generation and consumption', image: 'energy' },
    { id: 'analytics', title: 'Rig Analytics', subtitle: 'Performance and drilling insights', image: 'analytics', path: '/analytics', roles: ['admin', 'viewer'] },
    { id: 'equipment', title: 'Equipment', subtitle: 'Rig equipment and asset details', image: 'equipment' },
    { id: 'specialized', title: 'Specialized Services', subtitle: 'Cementing and logging operations', image: 'specialized' },
    { id: 'reports', title: 'Reports', subtitle: 'Well reports and data exports', image: 'reports', path: '/reports', roles: ['admin', 'viewer'] },
    { id: 'settings', title: 'Settings', subtitle: 'Application configuration', image: 'settings' },
];

export function tabsFor(module, role) {
    const name = normalizeRole(role);
    return tabs.filter(tab => tab.module === module && tab.roles.includes(name));
}

export function enerTwinDashboardTabs(catalog) {
    const hiddenUids = new Set(['Running-Hours', 'Active-Power-Consumption']);
    const hiddenTitles = new Set(['etd monitoring', 'mp monitoring', 'dw monitoring', 'drilling home',
        'powerpack 1', 'powerpack 2', 'powerpack 3', 'powerpack 4']);
    return (catalog || [])
        .filter(dashboard => dashboard.folder !== 'Home' && dashboard.uid && dashboard.title
            && !hiddenUids.has(dashboard.uid)
            && !hiddenTitles.has(dashboard.title.trim().toLowerCase()))
        .map(dashboard => ({ module: 'energy', label: dashboard.title,
            path: `/enertwin/${encodeURIComponent(dashboard.uid)}`,
            roles: ['admin', 'viewer'] }));
}

export function cardsFor(role) {
    const name = normalizeRole(role);
    return homeModules.flatMap(module => {
        const path = module.path || tabsFor(module.id, role)[0]?.path;
        return path && (!module.roles || module.roles.includes(name)) ? [{ ...module, path }] : [];
    });
}

export function moduleForLocation(pathname) {
    if (pathname.startsWith('/specialized/')) return 'specialized';
    if (/^\/enertwin\/powerpack[1-4]$/i.test(pathname)) return 'equipment';
    if (pathname === '/analytics' || pathname.startsWith('/analytics/')) return 'analytics';
    if (pathname === '/reports') return 'reports';
    if (pathname === '/mud-pump' || pathname.startsWith('/mud-pump/') || pathname === '/genset'
        || pathname === '/operation' || pathname === '/bop' || pathname.startsWith('/engine/')) return 'equipment';
    if (pathname === '/energy' || pathname === '/enertwin' || pathname.startsWith('/enertwin/')) return 'energy';
    if (pathname === '/sync' || pathname === '/well' || pathname === '/users') return 'settings';
    if (pathname === '/twin' || pathname === '/viewer-twin' || pathname === '/drilling-overview'
        || pathname === '/edr' || pathname === '/cameras') return 'drilling';
    return null;
}

export function tabIsActive(tab, pathname, search) {
    const [path, query] = tab.path.split('?');
    if (tab.family === 'powerpack') return /^\/enertwin\/powerpack[1-4]$/i.test(pathname);
    if (path === '/mud-pump') return pathname === path || pathname.startsWith('/mud-pump/');
    if (path === '/enertwin') return pathname === path || pathname.startsWith('/enertwin/');
    if (pathname !== path) return false;
    return !query || new URLSearchParams(search).get('tab') === new URLSearchParams(query).get('tab');
}
