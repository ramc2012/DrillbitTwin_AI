import React, { useEffect, useState } from 'react';
import api from '../api';

const fields = {
    AnnularPressure: 'Annular control pressure (psi)',
    ManifoldPressure: 'Manifold control pressure (psi)',
    AccumulatorPressure: 'Accumulator pressure (psi)',
    BopTestPressure: 'Dedicated BOP test pressure (psi)',
    annular_open: 'Annular open', annular_close: 'Annular closed',
    pipe_open: 'Pipe ram open', pipe_close: 'Pipe ram closed',
    blind_open: 'Blind ram open', blind_close: 'Blind ram closed',
    shear_open: 'Shear ram open', shear_close: 'Shear ram closed',
};

export default function BopOpcUaConfig() {
    const [config, setConfig] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        api.get('/bop-opcua/config', { signal: controller.signal }).then(r => setConfig(r.data))
            .catch(() => { if (!controller.signal.aborted) setError('Unable to load BOP OPC UA configuration.'); });
        return () => controller.abort();
    }, []);
    const save = async event => {
        event.preventDefault();
        setBusy(true);
        try {
            const { data } = await api.put('/bop-opcua/config', config);
            setConfig(data);
            setError('Configuration saved.');
        } catch (err) {
            const detail = err.response?.data?.detail;
            setError(typeof detail === 'string' ? detail : 'Unable to save configuration.');
        } finally { setBusy(false); }
    };
    const inputClass = 'rounded border border-slate-600 bg-slate-900 px-2 py-1';
    return <section className="max-w-4xl rounded-xl border border-slate-700 bg-slate-800 p-4">
        <h2 className="text-xl font-bold">BOP OPC UA</h2>
        <p className="my-2 text-sm text-slate-300">Read-only monitoring. {config?.pressure_units ? 'Select each pressure node’s source unit.' : 'This server requires pressure nodes in psi.'} Live reads require server commissioning and certificates.</p>
        {!!error && <p className="my-2" role="status">{error}</p>}
        {config && <form onSubmit={save} className="space-y-3">
            <label className="grid gap-1">Endpoint <input className={inputClass} value={config.endpoint}
                placeholder="opc.tcp://hostname:port" onChange={e => setConfig({...config, endpoint:e.target.value})}/></label>
            <div className="grid gap-2 sm:grid-cols-2">{Object.entries(fields).map(([key, label]) => <label key={key} className="grid gap-1">
                {label}<input className={inputClass} maxLength={250} value={config.nodes[key] || ''} placeholder="ns=2;s=Tag"
                    onChange={e => setConfig({...config, nodes:{...config.nodes, [key]:e.target.value}})}/>
                {config.pressure_units && key.endsWith('Pressure') && <select aria-label={`${label} source unit`} className={inputClass}
                    value={config.pressure_units?.[key] || 'psi'} onChange={e => setConfig({...config,
                        pressure_units:{...config.pressure_units, [key]:e.target.value}})}>
                    <option value="psi">Source: psi</option><option value="bar">Source: bar</option>
                </select>}
            </label>)}</div>
            <label className="flex gap-2"><input type="checkbox" checked={config.enabled}
                onChange={e => setConfig({...config, enabled:e.target.checked})}/> Enable read-only monitoring after commissioning</label>
            <button type="submit" disabled={busy} className="rounded bg-sky-700 px-4 py-2 font-bold">Save BOP OPC UA</button>
        </form>}
    </section>;
}
