import type { ReactNode } from 'react';
import React, { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import api, { getPreference } from '../api';
import './SpecializedServices.css';

const cement = [['pressure_psi','Pump Discharge Pressure','psi'],['rate_lpm','Pump Rate','L/min'],['density_g_cm3','Slurry Density','g/cm³'],['volume_m3','Pumped Volume','m³']];
const wire = [['depth_m','Wireline Depth','m'],['speed_m_min','Line Speed','m/min'],['surface_kn','Surface Line Tension','kN'],['downhole_kn','Downhole Cable Head Tension','kN']];
const curves = [['gamma_api','Gamma Ray','API'],['resistivity_ohm_m','Resistivity','Ω·m'],['density_g_cm3','Bulk Density','g/cm³'],
    ['porosity_pct','Neutron Porosity','%'],['caliper_in','Caliper','in'],['sp_mv','SP','mV'],['sonic_us_ft','Sonic','µs/ft'],['ccl','CCL','source unit'],['cbl','CBL','source unit'],['temperature_c','Temperature','°C'],['pressure_psi','Pressure','psi']];
const extra = [['water_lpm','Mixing Water Rate','L/min'],['additive_lpm','Liquid Additive Rate','L/min'],['additive_l','Additive Volume','L'],
    ['strokes','Pump Strokes','count'],['rpm','Pump RPM','rpm'],['temperature_c','Slurry Temperature','°C']];
const stages = ['Pre-flush','Spacer','Lead slurry','Tail slurry','Displacement','Plug bump','Job completion'];
const tones = ['#29d5eb','#81df57','#f8c247','#c88cf4','#44a5ec'];
const fmt = n => Number.isFinite(n) ? new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(n) : 'No Data';
const time = t => t ? new Date(t).toLocaleString() : 'Not recorded';
const metric = (value, unit) => Number.isFinite(value) ? fmt(value) + ' ' + unit : 'No Data';
const initial = { rig:'', well:'', wellbore:'', provider:'', device:'', name:'', pass_number:1, direction:'Not recorded' };

function Panel({title,children,wide=false}: { title?: any; children?: ReactNode; wide?: boolean }) {
    return <section className={wide?'svc-panel svc-wide':'svc-panel'}><h2>{title}</h2>{children}</section>;
}

function Trend({rows, field, color, notes = []}: { rows?: any; field?: any; color?: any; notes?: any }) {
    const [key, label, unit] = field;
    if (!rows.some(r=>Number.isFinite(r[key]))) return <p className="svc-empty">{label}: No Data</p>;
    const plotted = rows.map(row => ({...row, epoch: Date.parse(row.time)}));
    const first = plotted[0].epoch, last = plotted.at(-1).epoch;
    const events = notes.filter(n=>n.stage);
    return <div className="svc-chart"><ResponsiveContainer><LineChart data={plotted}>
        <CartesianGrid stroke="#304357"/><XAxis type="number" dataKey="epoch" domain={[first,last]} tickFormatter={t=>new Date(t).toLocaleTimeString()} minTickGap={22} stroke="#acbccd"/>
        <YAxis width={58} stroke="#acbccd"/><Tooltip labelFormatter={time} formatter={v=>[metric(v,unit),label]}/>
        {events.map((n,i)=>{
            const start = Math.max(first,Date.parse(n.time));
            const end = i+1<events.length?Math.min(last,Date.parse(events[i+1].time)):last;
            return end>start && <ReferenceArea key={i} x1={start} x2={end} fill={tones[stages.indexOf(n.stage)%5]} fillOpacity={.12}/>;
        })}
        <Line dataKey={key} stroke={color} dot={false} connectNulls={false} isAnimationActive={false}/>
    </LineChart></ResponsiveContainer></div>;
}

function Tracks({rows}: { rows?: any }) {
    const [optional, setOptional] = useState([]);
    const [depthWindow, setWindow] = useState(null);
    const [cursor,setCursor] = useState(null);
    const depths = rows.map(r=>r.depth_m).filter(Number.isFinite);
    if (depths.length < 2) return <p className="svc-empty">No depth-indexed readings for this pass</p>;
    const min = Math.min(...depths), max = Math.max(...depths);
    const lo = depthWindow?.[0] ?? min, hi = depthWindow?.[1] ?? max;
    return <><div className="svc-controls">
        <label>From depth <input type="number" value={lo} onChange={e=>setWindow([Number(e.target.value),hi])}/></label>
        <label>To depth <input type="number" min={lo} value={hi} onChange={e=>setWindow([lo,Number(e.target.value)])}/></label>
        <button type="button" onClick={()=>setWindow(null)}>Reset zoom</button>
        <span>{cursor == null ? '' : `Depth cursor: ${metric(cursor,'m')}`}</span></div>
        {lo >= hi ? <p>Choose a depth interval with different endpoints.</p> : <div className="svc-tracks">
        {curves.filter((f,i)=>i<5 || optional.includes(f[0])).map(([key,label,unit],i)=>{
            const dots = rows.filter(r=>r.depth_m>=lo && r.depth_m<=hi && Number.isFinite(r[key]) && (key!=='resistivity_ohm_m'||r[key]>0));
            return <div key={key}><h3>{label} ({unit})</h3>{dots.length ? <div className="svc-track"><ResponsiveContainer><ScatterChart>
                <CartesianGrid stroke="#344656"/><XAxis type="number" dataKey={key} domain={['dataMin','dataMax']} scale={key==='resistivity_ohm_m'?'log':'linear'} orientation="top" tick={{fontSize:10}}/>
                <YAxis type="number" dataKey="depth_m" domain={[lo,hi]} reversed tick={{fontSize:10}} width={45}/>
                <Tooltip formatter={fmt}/><Scatter data={dots} line fill={tones[i%5]} isAnimationActive={false} onMouseEnter={d=>setCursor(d.depth_m ?? d.payload?.depth_m)}/>
            </ScatterChart></ResponsiveContainer></div>:<p className="svc-empty">No Data</p>}</div>;
        })}</div>}
        <div className="svc-controls">{curves.slice(5).map(([key,label])=><label key={key}><input type="checkbox" checked={optional.includes(key)}
            onChange={e=>setOptional(e.target.checked?[...optional,key]:optional.filter(k=>k!==key))}/> {label}</label>)}</div>
    </>;
}

export default function SpecializedServices({role}: { role?: any }) {
    const {kind} = useParams();
    return ['cementing','wireline'].includes(kind) ? <Dashboard key={kind} kind={kind} canEdit={['admin','operator'].includes(role)}/>
        : <Navigate replace to="/specialized/cementing"/>;
}

function Dashboard({kind,canEdit}: { kind?: any; canEdit?: any }) {
    const isCement = kind==='cementing';
    const [form,setForm] = useState(initial);
    const [jobs,setJobs] = useState([]);
    const [id,setId] = useState('');
    const [detail,setDetail] = useState(null);
    const [revision,refresh] = useState(0);
    const [message,setMessage] = useState('');
    const [busy,setBusy] = useState(false);
    const [stage,setStage] = useState('');
    const [note,setNote] = useState('');
    const [noteTime,setNoteTime] = useState('');
    useEffect(()=>{
        const controller = new AbortController();
        Promise.allSettled([api.get('/wells/active',{signal:controller.signal}),getPreference('rig_name')]).then(([w,r]: any)=>{
            if (controller.signal.aborted) return;
            const well = w.value?.data;
            setForm(old=>({...old,rig:old.rig||well?.rig||r.value?.value||'',well:old.well||well?.name||well?.well_name||''}));
        });
        return ()=>controller.abort();
    },[]);
    useEffect(()=>{
        const c=new AbortController();
        api.get('/specialized/jobs',{params:{kind,well:form.well},signal:c.signal}).then(r=>setJobs(r.data))
            .catch(e=>{if(!c.signal.aborted)setMessage(e.response?.data?.detail||'Job history unavailable');});
        return ()=>c.abort();
    },[kind,form.well,revision]);
    useEffect(()=>{
        setDetail(null);
        if (!id) return;
        const c=new AbortController();
        api.get(`/specialized/jobs/${id}`,{signal:c.signal}).then(r=>setDetail(r.data))
            .catch(e=>{if(!c.signal.aborted)setMessage(e.response?.data?.detail||'Job data unavailable');});
        return ()=>c.abort();
    },[id,revision]);
    const run=async action=>{
        setBusy(true); setMessage('');
        try { await action(); refresh(n=>n+1); } catch(e) {
            const error=e.response?.data?.detail; setMessage(typeof error==='string'?error:'Could not complete the request. Check the required fields and try again.');
        } finally {setBusy(false);}
    };
    const download=()=>run(async()=>{
        const {data}=await api.get(`/specialized/exports/${id}.csv`,{responseType:'blob'});
        const url=URL.createObjectURL(data); const a=document.createElement('a'); a.href=url; a.download=`${id}.csv`; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
    const job=detail?.job, rows=detail?.samples||[], latest=detail?.latest||{}, notes=detail?.notes||[], summary=detail?.summary||{};
    const primary=(isCement?cement:wire).map(([key,label,unit])=>[label,metric(latest[key],unit)]);
    primary.push(isCement?['Recorded Stage',notes.filter(n=>n.stage).at(-1)?.stage||'Not recorded']:
        ['Logged Interval',metric(detail?.logged_interval,'m')]);
    primary.push([isCement?'Recorded Span':'Run Duration',metric(detail?.duration,'s')]);
    const optional=extra.filter(([key])=>Number.isFinite(latest[key]));
    return <main className="svc">
        <header><div><h1>{isCement?'Cementing Unit':'Wireline Logging Unit'}</h1><p>{job?.rig||form.rig||'Rig not set'} · {job?.well||form.well||'Well not set'}</p></div><strong>FILE IMPORT · NO LIVE CONNECTION</strong></header>
        {message && <p role="status">{message}</p>}
        <div className="svc-stats">{primary.map(([label,value],i)=><div key={label} className={['No Data','Not recorded'].includes(value)?'is-empty':undefined} style={{'--svc-tone':tones[i%5]}}><span>{label}</span><strong>{value}</strong></div>)}</div>
        <div className="svc-grid">
            <Panel wide title={isCement?'Cementing Job Trends':'Connected Tool Curves'}>
                {isCement ? cement.slice(0,3).map((field,i)=><Trend key={field[0]} rows={rows} field={field} color={tones[i]} notes={notes}/>) :
                    <Tracks key={id} rows={rows}/>}
            </Panel>
            <Panel title={isCement?'Additional Unit Channels':'Wireline Time Trends'}>
                {isCement ? optional.length ? optional.map(([key,label,unit])=><p key={key}>{label}: {metric(latest[key],unit)}</p>) :
                    <p className="svc-empty">No additional channels supplied</p> : [wire[0],wire[2],wire[1]].map((field,i)=><Trend key={field[0]} rows={rows} field={field} color={tones[i]}/>)}
            </Panel>
            <Panel wide title={isCement?'Pumped Volume and Recorded Stages':'Logging Run'}>
                {isCement && <Trend rows={rows} field={cement[3]} color={tones[1]}/>}
                {job ? <p>{job.name} · {job.provider} · {job.device} · {job.wellbore}{!isCement&&` · Pass ${job.pass_number} · ${job.direction}`} · {job.state} · {detail.count} samples</p>:<p>No job selected</p>}
                <p>Latest good imported sample: {time(latest.time)}</p>
                {isCement && summary.pressure_psi && <p>Average pressure {metric(summary.pressure_psi.average,'psi')} · Peak {metric(summary.pressure_psi.max,'psi')}</p>}
                {notes.length>0 && <ul>{notes.map((n,i)=><li key={i}>{time(n.time)} · {n.stage} {n.note}</li>)}</ul>}
            </Panel>
            <Panel title={isCement?'Job History':'Run / Session History'}>
                <label>Filter by well <input value={form.well} onChange={e=>setForm({...form,well:e.target.value})}/></label>
                <ul>{jobs.map(j=><li key={j.id}><button type="button" aria-pressed={id===j.id} onClick={()=>setId(j.id)}>{j.name}</button> · {j.well} · {j.state}</li>)}</ul>
                {!jobs.length && <p>No jobs found</p>}{job&&<button type="button" onClick={download} disabled={busy}>Export CSV</button>}
            </Panel>
        </div>
        {canEdit && <Panel title="Job and Import Controls">
            <form className="svc-controls" onSubmit={e=>{e.preventDefault();run(async()=>{const r=await api.post('/specialized/jobs',{...form,kind});setId(r.data.id);});}}>
                {[['rig','Rig'],['well','Well'],['wellbore','Wellbore'],['provider','Service provider'],['device','Unit or device'],['name',isCement?'Job name':'Run name']].map(([key,label])=><label key={key}>{label}<input required value={form[key]} maxLength={100} onChange={e=>setForm({...form,[key]:e.target.value})}/></label>)}
                {!isCement&&<><label>Pass <input type="number" min="1" max="1000" value={form.pass_number} onChange={e=>setForm({...form,pass_number:Number(e.target.value)})}/></label>
                <label>Direction <select value={form.direction} onChange={e=>setForm({...form,direction:e.target.value})}><option>Not recorded</option><option>Up</option><option>Down</option></select></label></>}
                <button disabled={busy}>Create {isCement?'job':'run'}</button>
            </form>
            {job?.state==='draft'&&<button type="button" disabled={busy} onClick={()=>run(()=>api.post(`/specialized/jobs/${id}/start`))}>Open recording for import</button>}
            {job?.state==='recording'&&<>
                <label>Import CSV <input type="file" disabled={busy} accept=".csv,text/csv" onChange={e=>{
                    const file=e.target.files[0]; e.target.value=''; if(!file)return;
                    if(file.size>2000000){setMessage('CSV must be at most 2 MB');return;}
                    run(async()=>{const r=await api.post(`/specialized/imports/${id}`,{csv_text:await file.text()});setMessage(`Imported ${r.data.added} new samples`);});
                }}/></label>
                <form className="svc-controls" onSubmit={e=>{e.preventDefault();run(()=>api.post(`/specialized/annotations/${id}`,{time:new Date(noteTime).toISOString(),stage,note}));}}>
                    <label>Annotation time <input required type="datetime-local" value={noteTime} onChange={e=>setNoteTime(e.target.value)}/></label>
                    {isCement&&<label>Stage <select value={stage} onChange={e=>setStage(e.target.value)}><option value="">Remark only</option>{stages.map(s=><option key={s}>{s}</option>)}</select></label>}
                    <label>Remark <input value={note} maxLength={1000} onChange={e=>setNote(e.target.value)}/></label><button disabled={busy}>Save annotation</button>
                </form>
                <button type="button" disabled={busy} onClick={()=>run(()=>api.post(`/specialized/jobs/${id}/complete`))}>Close recording</button>
            </>}
            <p>CSV: <code>time,quality</code> plus one or more channels. Use timezone-qualified ISO timestamps. Only rows explicitly marked <code>good</code> are graphed.</p>
            <code>{(isCement?[...cement,...extra]:[...wire,...curves]).map(f=>f[0]).join(', ')}</code>
        </Panel>}
        <footer>Monitoring and recording only. No equipment commands or simulated live readings.</footer>
    </main>;
}
