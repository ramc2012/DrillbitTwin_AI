import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Save, Settings2 } from 'lucide-react';
import { AnalyticsLayout, Panel, StatusBadge } from './AnalyticsLayout';
import useAnalyticsData from './useAnalyticsData';
import { RIG_TARGET_FIELDS, saveRigAnalyticsConfig, useRigAnalyticsConfig } from './rigAnalyticsConfig';

const telemetryRequirements = [
    ['wellDepth', 'Well depth', 'm'], ['bitDepth', 'Bit depth', 'm'],
    ['rop', 'Rate of penetration', 'm/hr'], ['wob', 'Weight on bit', 't'],
    ['rpm', 'Rotary speed', 'rpm'], ['torque', 'Rotary torque', 'kN·m'],
    ['spp', 'Standpipe pressure', 'psi'], ['flowIn', 'Flow in', 'gpm'],
];

function ParameterField({ field, value, onChange }: { field?: any; value?: any; onChange?: (...args: any[]) => void }) {
    return <label className="rac-field">
        <span>{field.label}<small>{field.unit}</small></span>
        <input type="number" min="0" step="any" value={value ?? ''} onChange={event => onChange(field.key, event.target.value)} placeholder="Enter engineering value" />
    </label>;
}

export default function RigAnalyticsConfiguration() {
    const navigate = useNavigate();
    const analytics = useAnalyticsData();
    const savedConfig = useRigAnalyticsConfig();
    const [draft, setDraft] = useState(savedConfig);
    const [notice, setNotice] = useState('');
    const update = (key, raw) => setDraft(current => ({ ...current, [key]: raw === '' ? null : Number(raw) }));
    const validation = [
        ['WOB', 'target_wob_min', 'target_wob_max'],
        ['Rotary speed', 'target_rpm_min', 'target_rpm_max'],
        ['Flow rate', 'target_flow_min', 'target_flow_max'],
        ['Standpipe pressure', 'target_spp_min', 'target_spp_max'],
    ].filter(([, minKey, maxKey]) => draft[minKey] != null && draft[maxKey] != null && Number(draft[minKey]) >= Number(draft[maxKey]));
    const save = event => {
        event.preventDefault();
        if (validation.length) {
            setNotice(`${validation[0][0]} minimum must be lower than its maximum.`);
            return;
        }
        const clean = Object.fromEntries(RIG_TARGET_FIELDS.map(({ key }) => [key, draft[key] === '' || draft[key] == null ? null : Number(draft[key])]));
        saveRigAnalyticsConfig(clean);
        setDraft(clean);
        setNotice('Engineering targets saved on this PC.');
    };
    const reset = () => {
        const cleared = Object.fromEntries(RIG_TARGET_FIELDS.map(({ key }) => [key, null]));
        setDraft(cleared);
        saveRigAnalyticsConfig(cleared);
        setNotice('Rig-wide fallback targets cleared.');
    };
    const groups = ['Drilling targets', 'Hydraulics limits', 'Performance target'];
    const gtoHasTargets = Object.values((analytics.gto as any)?.targetParameters || {}).some(value => value != null && value !== '' && Number.isFinite(Number(value)));
    const configuredCount = RIG_TARGET_FIELDS.filter(({ key }) => draft[key] != null && draft[key] !== '' && Number.isFinite(Number(draft[key]))).length;

    return <AnalyticsLayout title="Rig Analytics Configuration" subtitle="Set engineering reference targets used by Rig Analytics when no depth-matched well GTO target is available." live={analytics.live} lastSourceData={analytics.lastSourceData} gto={analytics.gto}>
        <div className="rac-toolbar">
            <div><Settings2 size={19} /><div><b>Rig-wide fallback profile</b><span>Saved locally in this application on this PC</span></div></div>
            <button type="button" onClick={() => navigate('/analytics')}><ArrowLeft size={15} /> Back to overview</button>
        </div>

        <div className="rac-notice" role="note">
            <AlertCircle size={18} />
            <p><b>Priority:</b> active, depth-matched GTO targets are authoritative and override this fallback profile. This page does not modify Modbus addresses, PLC values, or the well plan. Configure sensor/tag mappings in User Management → Modbus Configuration.</p>
        </div>

        <form onSubmit={save} className="rac-layout">
            {groups.map(group => <Panel key={group} title={group} className="rac-panel">
                <div className="rac-fields">{RIG_TARGET_FIELDS.filter(field => field.group === group).map(field => <ParameterField key={field.key} field={field} value={draft[field.key]} onChange={update} />)}</div>
            </Panel>)}

            <Panel title="Analytics data readiness" className="rac-panel rac-readiness">
                <p className="rac-help">Live DAQ/PLC fields consumed by core drilling performance views. Missing readings stay unavailable; configuring a target does not create telemetry.</p>
                <div className="rac-readiness-grid">{telemetryRequirements.map(([key, label, unit]) => {
                    const present = analytics.values[key] != null && Number.isFinite(Number(analytics.values[key]));
                    return <div key={key}><span>{label}<small>{unit}</small></span><StatusBadge tone={present ? 'good' : 'info'}>{present ? 'AVAILABLE' : 'TAG / DATA REQUIRED'}</StatusBadge></div>;
                })}</div>
            </Panel>

            <div className="rac-actions">
                <span>{notice || `${configuredCount} of ${RIG_TARGET_FIELDS.length} fallback targets configured${gtoHasTargets ? ' · active GTO targets currently take priority' : ''}`}</span>
                <button type="button" className="rac-reset" onClick={reset}>Clear fallback</button>
                <button type="submit" className="rac-save"><Save size={16} /> Save configuration</button>
            </div>
        </form>
    </AnalyticsLayout>;
}
