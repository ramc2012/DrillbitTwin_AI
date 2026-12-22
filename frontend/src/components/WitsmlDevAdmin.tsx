import React, { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, FormControlLabel, Paper, TextField, Typography } from '@mui/material';
import api from '../api';

// Only mounted after an administrator explicitly opens this development section.
export default function WitsmlDevAdmin() {
    const [rigs, setRigs] = useState([]);
    const [clients, setClients] = useState([]);
    const [audit, setAudit] = useState([]);
    const [accessAudit, setAccessAudit] = useState([]);
    const [rig, setRig] = useState({ id: '', name: '', rig_type: '' });
    const [client, setClient] = useState({ username: '', password: '', rig_ids: '' });
    const [message, setMessage] = useState('');
    const [runtime, setRuntime] = useState(null);
    const [freshness, setFreshness] = useState(null);
    const [activity, setActivity] = useState(null);
    const [activityTimeout, setActivityTimeout] = useState('300');
    const activityTimeoutEditing = useRef(false);
    const [etpCore, setEtpCore] = useState(null);
    const [retention, setRetention] = useState('90');
    const [closeAssignment, setCloseAssignment] = useState({ id: '', ends_at: '' });
    const [changeover, setChangeover] = useState({ id: '', next_well_id: '', next_wellbore_uid: '', boundary: '' });
    const [publication, setPublication] = useState<any>({ wells: [], wellbores: [], logs: [], curves: [], channel_references: [] });
    const [assignments, setAssignments] = useState([]);
    const [mapping, setMapping] = useState({ well_id: '', rig_id: '', timezone: '', bore: '', bore_name: '', log: '', log_name: '', device: '', starts_at: '', ends_at: '', mnemonic: '', source: '', source_unit: '', acquisition_conversion: '', historian_unit: '', output_unit: '', evidence: '', enabled: false, verified: false });
    const [channelRefs, setChannelRefs] = useState({ global_mnemonic: '', property_uuid: '', property_type: '', property_title: '', company_uuid: '', company_type: '', company_title: '', evidence: '', verified: false });

    useEffect(() => {
        let active = true;
        const poll = async () => {
            const [response, samples, requests, clientActivity] = await Promise.allSettled([
                    api.get('/witsml-dev-admin/runtime'),
                    api.get('/witsml-dev-admin/publication-freshness'),
                    api.get('/witsml-dev-admin/access-audit'),
                    api.get('/witsml-dev-admin/client-activity'),
                ]);
            if (active) {
                setRuntime(response.status === 'fulfilled' ? response.value.data.versions : null);
                setEtpCore(response.status === 'fulfilled' ? response.value.data.etp_core_experiment : null);
                setFreshness(samples.status === 'fulfilled' ? samples.value.data : null);
                if (requests.status === 'fulfilled') setAccessAudit(requests.value.data);
                setActivity(clientActivity.status === 'fulfilled' ? clientActivity.value.data : null);
                if (clientActivity.status === 'fulfilled' && !activityTimeoutEditing.current) setActivityTimeout(String(clientActivity.value.data.timeout_seconds));
            }
        };
        poll();
        const timer = setInterval(poll, 10000);
        return () => { active = false; clearInterval(timer); };
    }, []);
    const controlRuntime = async (action) => {
        try {
            await api.post(`/witsml-dev-admin/runtime/${action}`);
            const response = await api.get('/witsml-dev-admin/runtime'); setRuntime(response.data.versions);
        } catch (e) { setMessage(e.response?.data?.detail || 'Managed service control unavailable.'); }
    };
    const controlEtpCore = async (action) => {
        try {
            await api.post(`/witsml-dev-admin/runtime/etp-core/${action}`);
            const response = await api.get('/witsml-dev-admin/runtime'); setEtpCore(response.data.etp_core_experiment);
        } catch (e) { setMessage(e.response?.data?.detail || 'ETP Core experiment unavailable.'); }
    };

    const refresh = async () => {
        try {
            const [r, c, a, access, pub, intervals, retentionResult, clientActivity] = await Promise.all([
                api.get('/witsml-dev-admin/rigs'), api.get('/witsml-dev-admin/clients'), api.get('/witsml-dev-admin/audit'),
                api.get('/witsml-dev-admin/access-audit'),
                api.get('/witsml-dev-admin/publication'), api.get('/witsml-server/assignments'),
                api.get('/witsml-dev-admin/audit-retention'),
                api.get('/witsml-dev-admin/client-activity'),
            ]);
            setRigs(r.data); setClients(c.data); setAudit(a.data); setAccessAudit(access.data); setPublication(pub.data); setAssignments(intervals.data); setRetention(String(retentionResult.data.retention_days)); setActivity(clientActivity.data); setActivityTimeout(String(clientActivity.data.timeout_seconds)); setMessage('');
        } catch {
            setMessage('Development management is unavailable. No WITSML service has been enabled.');
        }
    };
    const saveRetention = async () => {
        try { await api.put('/witsml-dev-admin/audit-retention', { retention_days: Number(retention) }); await refresh(); }
        catch { setMessage('Retention must be between 1 and 3650 days.'); }
    };
    const saveActivityTimeout = async () => {
        try { await api.put('/witsml-dev-admin/client-activity/timeout', { timeout_seconds: Number(activityTimeout) }); activityTimeoutEditing.current = false; await refresh(); }
        catch (e) { setMessage(e.response?.data?.detail || 'Activity timeout must be between 5 and 86400 seconds.'); }
    };
    const closeInterval = async () => {
        try {
            await api.post(`/witsml-server/assignments/${encodeURIComponent(closeAssignment.id)}/close`, { ends_at: closeAssignment.ends_at });
            setCloseAssignment({ id: '', ends_at: '' }); await refresh();
        } catch (e) { setMessage(e.response?.data?.detail || 'Could not close assignment.'); }
    };
    const changeWell = async () => {
        try {
            await api.post(`/witsml-server/assignments/${encodeURIComponent(changeover.id)}/changeover`, { next_well_id: Number(changeover.next_well_id), next_wellbore_uid: changeover.next_wellbore_uid, boundary: changeover.boundary });
            setChangeover({ id: '', next_well_id: '', next_wellbore_uid: '', boundary: '' }); await refresh();
        } catch (e) { setMessage(e.response?.data?.detail || 'Could not change assignment.'); }
    };
    const savePublication = async (kind) => {
        const esc = encodeURIComponent;
        const well = esc(mapping.well_id), bore = esc(mapping.bore), log = esc(mapping.log);
        const root = `/witsml-dev-admin/publication/wells/${well}`;
        try {
            if (kind === 'well') await api.put(root, { rig_id: mapping.rig_id, timezone: mapping.timezone });
            if (kind === 'bore') await api.put(`${root}/wellbores/${bore}`, { name: mapping.bore_name });
            if (kind === 'log') await api.put(`${root}/wellbores/${bore}/logs/${log}`, { name: mapping.log_name });
            if (kind === 'curve') await api.put(`${root}/wellbores/${bore}/logs/${log}/curves/${esc(mapping.mnemonic)}`, Object.fromEntries(['source', 'source_unit', 'acquisition_conversion', 'historian_unit', 'output_unit', 'evidence', 'enabled', 'verified'].map(k => [k, mapping[k]])));
            if (kind === 'assignment') await api.post('/witsml-server/assignments', { well_id: Number(mapping.well_id), wellbore_uid: mapping.bore, device_name: mapping.device, starts_at: mapping.starts_at, ends_at: mapping.ends_at || null });
            await refresh();
        } catch (e) { setMessage(e.response?.data?.detail || 'Could not save publication configuration.'); }
    };
    const saveRig = async () => {
        try {
            await api.put(`/witsml-dev-admin/rigs/${encodeURIComponent(rig.id)}`, { name: rig.name, rig_type: rig.rig_type });
            setRig({ id: '', name: '', rig_type: '' }); await refresh();
        } catch { setMessage('Could not save rig. Check the values and administrator access.'); }
    };
    const saveChannelRefs = async () => {
        const esc = encodeURIComponent;
        try {
            await api.put(`/witsml-dev-admin/publication/wells/${esc(mapping.well_id)}/wellbores/${esc(mapping.bore)}/logs/${esc(mapping.log)}/curves/${esc(mapping.mnemonic)}/channel-references`, channelRefs);
            await refresh();
        } catch (e) {
            const detail = e.response?.data?.detail;
            setMessage(typeof detail === 'string' ? detail : 'Could not save Channel references. Check UUIDs and required fields.');
        }
    };
    const clientAction = async (action) => {
        try {
            const username = encodeURIComponent(client.username);
            const body = action === 'create'
                ? { password: client.password, rig_ids: client.rig_ids.split(',').map(x => x.trim()).filter(Boolean) }
                : action === 'rotate' ? { password: client.password } : {};
            const url = `/witsml-dev-admin/clients/${username}${action === 'create' ? '' : `/${action}`}`;
            if (action === 'grants') {
                await api.put(url, { rig_ids: client.rig_ids.split(',').map(x => x.trim()).filter(Boolean) });
            } else {
                await api.post(url, body);
            }
            setClient({ username: '', password: '', rig_ids: '' }); await refresh();
        } catch { setClient(c => ({ ...c, password: '' })); setMessage('Client operation failed. Check the values and administrator access.'); }
    };

    return <Paper sx={{ p: 2, border: '1px solid', borderColor: 'divider' }}>
        <Typography variant="h6">WITSML Server: Development Administration</Typography>
        <Alert severity="warning" sx={{ my: 2 }}>Experimental, isolated development only. WITSML 1.4.1.1 is not production-ready; 2.0 and 2.1 are unavailable. Controls apply only to the locally managed test process.</Alert>
        <Typography variant="body2">PLC connection and data freshness are separate from WITSML service health; see Edge Data Quality below.</Typography>
        <Typography sx={{ mt: 1, fontWeight: 'bold' }}>Managed service status</Typography>
        {runtime ? runtime.map(v => <Typography key={v.version} variant="body2">WITSML {v.version}: {v.state} | {v.detail}{v.endpoint ? ` | ${v.endpoint}` : ''}</Typography>) : <Typography variant="body2">Service status unknown: development monitor unavailable.</Typography>}
        <Typography variant="body2">Latest published mapped sample: {freshness?.latest_sample_at || 'none verified/assigned'} | Data freshness: {freshness?.data_freshness || 'unknown'} | PLC connection: {freshness?.plc_connection || 'unknown'}</Typography>
        {(freshness?.logs || []).map(log => <Typography key={`${log.well_id}/${log.wellbore_uid}/${log.log_uid}`} variant="body2">Well {log.well_id}/{log.wellbore_uid}/{log.log_uid}: {log.latest_sample_at || 'no mapped sample'}</Typography>)}
        <Typography sx={{ mt: 2, fontWeight: 'bold' }}>Client activity (SOAP requests, not a permanent connection)</Typography>
        <Typography variant="body2">{activity ? activity.status : 'Activity status unavailable'} | Last successful request: {activity?.last_success_at || 'none'}</Typography>
        <Typography variant="body2">Recent authentication failures: {activity?.recent_auth_failures ?? 'unknown'} | Last failure: {activity?.last_auth_failure_at || 'none'}</Typography>
        <TextField size="small" type="number" label="Activity timeout (seconds)" value={activityTimeout} onChange={e => { activityTimeoutEditing.current = true; setActivityTimeout(e.target.value); }} slotProps={{ htmlInput: { min: 5, max: 86400 } }} sx={{ my: 1, mr: 1 }} />
        <Button onClick={saveActivityTimeout}>Save activity timeout</Button>
        {(activity?.clients || []).map(c => <Typography key={c.username} variant="body2">{c.username}: {c.status}; last operation {c.last_operation || 'none'}; result {c.last_result || 'none'}; last success {c.last_success_at || 'none'}; last log-data response {c.last_log_data_at || 'none'}; returned samples {c.last_log_sample_count ?? 0}</Typography>)}
        <Button onClick={() => controlRuntime('start')}>Start 1.4.1.1 test service</Button><Button onClick={() => controlRuntime('stop')}>Stop 1.4.1.1 test service</Button>
        <Typography variant="body2">ETP 1.2 Core-only experiment: {etpCore ? `${etpCore.state} | ${etpCore.detail}${etpCore.endpoint ? ` | ${etpCore.endpoint}` : ''}` : 'status unknown'}. This is not a data server.</Typography>
        <Button onClick={() => controlEtpCore('start')}>Start ETP Core test</Button><Button onClick={() => controlEtpCore('stop')}>Stop ETP Core test</Button>
        {message && <Alert severity="error" sx={{ my: 1 }}>{message}</Alert>}
        <Button onClick={refresh}>Load development configuration</Button>
        <Typography sx={{ mt: 2, fontWeight: 'bold' }}>Rig profile</Typography>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', my: 1 }}>
            {['id', 'name', 'rig_type'].map(key => <TextField key={key} size="small" label={key} value={rig[key]} onChange={e => setRig({ ...rig, [key]: e.target.value })} />)}
            <Button variant="outlined" onClick={saveRig}>Save rig</Button>
        </Box>
        {rigs.map(r => <Typography key={r.id} variant="body2">{r.id}: {r.name} ({r.rig_type})</Typography>)}
        <Typography sx={{ mt: 2, fontWeight: 'bold' }}>Publication configuration</Typography>
        <Alert severity="info">Choose an existing well ID and enter its time-zone offset, for example +05:30. Assignments use timestamps with an explicit Z or offset and cover [start, end). Only verified, enabled curves with matching historian and output units can be published.</Alert>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', my: 1 }}>
            {['well_id', 'rig_id', 'timezone', 'bore', 'bore_name', 'log', 'log_name', 'device', 'starts_at', 'ends_at'].map(key => <TextField key={key} size="small" label={key} value={mapping[key]} onChange={e => setMapping({ ...mapping, [key]: e.target.value })} />)}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <Button onClick={() => savePublication('well')}>Bind well</Button><Button onClick={() => savePublication('bore')}>Save wellbore</Button><Button onClick={() => savePublication('log')}>Save log</Button><Button onClick={() => savePublication('assignment')}>Add assignment</Button>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', my: 1 }}>
            {['mnemonic', 'source', 'source_unit', 'acquisition_conversion', 'historian_unit', 'output_unit', 'evidence'].map(key => <TextField key={key} size="small" label={key} value={mapping[key]} onChange={e => setMapping({ ...mapping, [key]: e.target.value })} />)}
            {['verified', 'enabled'].map(key => <FormControlLabel key={key} label={key} control={<Checkbox checked={mapping[key]} onChange={e => setMapping({ ...mapping, [key]: e.target.checked })} />} />)}
            <Button onClick={() => savePublication('curve')}>Save curve</Button>
        </Box>
        {publication.wells.map(w => <Typography key={w.id} variant="body2">Well {w.id}: {w.name}; rig {w.rig_id || 'unassigned'}; timezone {w.timezone || 'unset'}</Typography>)}
        {publication.wellbores.map(b => <Typography key={`${b.well_id}/${b.uid}`} variant="body2">Wellbore {b.well_id}/{b.uid}: {b.name}</Typography>)}
        {publication.logs.map(l => <Typography key={`${l.well_id}/${l.wellbore_uid}/${l.uid}`} variant="body2">Log {l.well_id}/{l.wellbore_uid}/{l.uid}: {l.name}</Typography>)}
        {publication.curves.map(c => <Typography key={`${c.well_id}/${c.wellbore_uid}/${c.log_uid}/${c.mnemonic}`} variant="body2">Curve {c.mnemonic}: {c.source} ({c.historian_unit} to {c.output_unit}); {c.verified ? 'verified' : 'unverified'}, {c.enabled ? 'enabled' : 'disabled'}; evidence: {c.evidence || 'none'}</Typography>)}
        <Typography sx={{ mt: 1, fontWeight: 'bold' }}>WITSML 2.1 Channel references</Typography>
        <Alert severity="warning">Development configuration only. Save the curve first and use the well, wellbore, log and mnemonic fields above. Verification here does not publish a Channel or validate the referenced objects.</Alert>
        {publication.channel_reference_migration_required && <Alert severity="error">The isolated Channel reference migration has not been applied.</Alert>}
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', my: 1 }}>
            {['global_mnemonic', 'property_uuid', 'property_type', 'property_title', 'company_uuid', 'company_type', 'company_title', 'evidence'].map(key => <TextField key={key} size="small" label={key} value={channelRefs[key]} onChange={e => setChannelRefs({ ...channelRefs, [key]: e.target.value })} />)}
            <FormControlLabel label="References reviewed" control={<Checkbox checked={channelRefs.verified} onChange={e => setChannelRefs({ ...channelRefs, verified: e.target.checked })} />} />
            <Button onClick={saveChannelRefs}>Save Channel references</Button>
        </Box>
        {(publication.channel_references || []).map(c => <Typography key={`${c.well_id}/${c.wellbore_uid}/${c.log_uid}/${c.mnemonic}`} variant="body2">{c.mnemonic}: property {c.property_title} ({c.property_uuid}); company {c.company_title} ({c.company_uuid}); {c.verified ? 'reviewed' : 'unverified'}; not published</Typography>)}
        {assignments.map(a => <Typography key={a.id} variant="body2">Assignment {a.id}: {a.device_name}, well {a.well_id}/{a.wellbore_uid}, {a.starts_at} to {a.ends_at || 'open'}</Typography>)}
        <Typography sx={{ mt: 1, fontWeight: 'bold' }}>Atomic well changeover</Typography>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', my: 1 }}>
            {['id', 'next_well_id', 'next_wellbore_uid', 'boundary'].map(key => <TextField key={key} size="small" label={key === 'id' ? 'Current assignment ID' : key} value={changeover[key]} onChange={e => setChangeover({ ...changeover, [key]: e.target.value })} />)}
            <Button onClick={changeWell}>Change over atomically</Button>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', my: 1 }}>
            <TextField size="small" label="Assignment ID to close" value={closeAssignment.id} onChange={e => setCloseAssignment({ ...closeAssignment, id: e.target.value })} />
            <TextField size="small" label="Closure timestamp with offset" value={closeAssignment.ends_at} onChange={e => setCloseAssignment({ ...closeAssignment, ends_at: e.target.value })} />
            <Button onClick={closeInterval}>Close assignment</Button>
        </Box>
        <Typography sx={{ mt: 2, fontWeight: 'bold' }}>Read-only client</Typography>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', my: 1 }}>
            <TextField size="small" label="Client username" value={client.username} onChange={e => setClient({ ...client, username: e.target.value })} />
            <TextField size="small" type="password" label="New password" autoComplete="new-password" value={client.password} onChange={e => setClient({ ...client, password: e.target.value })} />
            <TextField size="small" label="Rig IDs (comma separated)" value={client.rig_ids} onChange={e => setClient({ ...client, rig_ids: e.target.value })} />
            <Button onClick={() => clientAction('create')}>Create</Button><Button onClick={() => clientAction('rotate')}>Rotate</Button><Button onClick={() => clientAction('grants')}>Update grants</Button><Button onClick={() => clientAction('revoke')}>Revoke</Button>
        </Box>
        {clients.map(c => <Typography key={c.username} variant="body2">{c.username}: {c.active ? 'active' : 'revoked'}; rigs: {c.rig_ids.join(', ') || 'none'}</Typography>)}
        <Typography sx={{ mt: 2, fontWeight: 'bold' }}>Recent management audit</Typography>
        <TextField size="small" type="number" label="Audit retention days" value={retention} onChange={e => setRetention(e.target.value)} />
        <Button onClick={saveRetention}>Save retention</Button>
        <Typography variant="body2">Retention is applied only by an explicit administrator cleanup; no background cleanup is scheduled.</Typography>
        {audit.slice(0, 10).map(a => <Typography key={a.id} variant="body2">{a.occurred_at}: {a.actor} {a.action} {a.target}</Typography>)}
        <Typography sx={{ mt: 2, fontWeight: 'bold' }}>Recent client requests</Typography>
        {accessAudit.slice(0, 10).map(a => <Typography key={a.id} variant="body2">{a.occurred_at}: {a.client_id || 'unauthenticated'} {a.operation || a.method} {a.wml_type || ''} | WITSML result {a.result_code || 'not recorded'} | HTTP {a.http_status} | samples {a.sample_count ?? 0}</Typography>)}
    </Paper>;
}
