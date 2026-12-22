import { useEffect, useState } from 'react';

export const RIG_ANALYTICS_CONFIG_KEY = 'drillbit.rigAnalytics.engineering.v1';
export const RIG_TARGET_FIELDS = [
    { key: 'target_wob_min', label: 'Minimum WOB', unit: 't', group: 'Drilling targets' },
    { key: 'target_wob_max', label: 'Maximum WOB', unit: 't', group: 'Drilling targets' },
    { key: 'target_rpm_min', label: 'Minimum rotary speed', unit: 'rpm', group: 'Drilling targets' },
    { key: 'target_rpm_max', label: 'Maximum rotary speed', unit: 'rpm', group: 'Drilling targets' },
    { key: 'target_flow_min', label: 'Minimum flow rate', unit: 'L/min', group: 'Hydraulics limits' },
    { key: 'target_flow_max', label: 'Maximum flow rate', unit: 'L/min', group: 'Hydraulics limits' },
    { key: 'target_spp_min', label: 'Minimum standpipe pressure', unit: 'bar', group: 'Hydraulics limits' },
    { key: 'target_spp_max', label: 'Maximum standpipe pressure', unit: 'bar', group: 'Hydraulics limits' },
    { key: 'target_rop', label: 'Target rate of penetration', unit: 'm/hr', group: 'Performance target' },
    { key: 'torque_limit', label: 'Maximum torque', unit: 'kN·m', group: 'Performance target' },
    { key: 'max_trip_speed', label: 'Maximum trip speed', unit: 'm/min', group: 'Performance target' },
];

export function readRigAnalyticsConfig() {
    try {
        const saved = JSON.parse(window.localStorage.getItem(RIG_ANALYTICS_CONFIG_KEY) || '{}');
        return saved && typeof saved === 'object' ? saved : {};
    } catch {
        return {};
    }
}

export function saveRigAnalyticsConfig(config) {
    window.localStorage.setItem(RIG_ANALYTICS_CONFIG_KEY, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent('rig_analytics_config_changed', { detail: config }));
}

export function useRigAnalyticsConfig() {
    const [config, setConfig] = useState(readRigAnalyticsConfig);
    useEffect(() => {
        const update = event => setConfig(event.detail || readRigAnalyticsConfig());
        window.addEventListener('rig_analytics_config_changed', update);
        window.addEventListener('storage', update);
        return () => {
            window.removeEventListener('rig_analytics_config_changed', update);
            window.removeEventListener('storage', update);
        };
    }, []);
    return config;
}
