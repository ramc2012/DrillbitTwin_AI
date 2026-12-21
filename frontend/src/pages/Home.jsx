import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, BarChart3, FileText, Gauge, LogOut, Settings, Settings2, Truck, Wrench, Zap } from 'lucide-react';
import api, { getPreference } from '../api';
import { useRealtimeData } from '../hooks/useRealtimeData';
import { formatReading } from '../telemetry';
import { operationState } from './drillingOverviewModel';
import { cardsFor } from '../homeNavigation';
import ongcLogo from '../assets/ongc_logo.png';
import './Home.css';

const icons = { drilling: Gauge, energy: Zap, analytics: BarChart3, equipment: Wrench, specialized: Truck, reports: FileText, settings: Settings2 };
const homeArtwork = { drilling: 'drilling-top-drive-reference', energy: 'energy-generator-room',
    analytics: 'analytics-monitors-reference', specialized: 'specialized-trucks-hd' };
const equipmentArtwork = [
    ['BOP', 'bop'],
    ['Power Packs', 'powerpacks'],
    ['Mud Pumps', 'mud-pumps'],
];
const connectionLabels = { connected: 'Connected', partial: 'Partial data', stale: 'Stale data', missing: 'No readings',
    error: 'Disconnected', disconnected: 'Not available' };

function lastReading(data) {
    const stamps = Object.values(data?._quality || {}).map(field => Date.parse(field?.timestamp || '')).filter(Number.isFinite);
    const packet = Date.parse(data?._time || '');
    if (Number.isFinite(packet)) stamps.push(packet);
    return stamps.length ? new Date(Math.max(...stamps)).toLocaleString() : '—';
}

export default function Home({ role, onLogout }) {
    const [rigName, setRigName] = useState(null);
    const [well, setWell] = useState(null);
    const [activity, setActivity] = useState(null);
    const { data, connectionStatus } = useRealtimeData();

    useEffect(() => {
        let active = true;
        getPreference('rig_name').then(pref => { if (active) setRigName(pref?.value?.trim() || null); }).catch(() => {});
        const loadWell = () => api.get('/wells/active').then(reply => { if (active) setWell(reply.data || null); })
            .catch(() => { if (active) setWell(null); });
        const loadActivity = () => api.get('/analytics/current', { params: { range: '-15m' }, timeout: 30000 })
            .catch(error => error?.response?.status === 404
                ? api.get('/analytics/drilling', { params: { range: '-15m' }, timeout: 30000 }) : Promise.reject(error))
            .then(reply => { if (active) setActivity(reply.data?.current || null); })
            .catch(() => { if (active) setActivity(null); });
        loadWell();
        loadActivity();
        const wellTimer = setInterval(() => { if (!document.hidden) loadWell(); }, 15000);
        const activityTimer = setInterval(() => { if (!document.hidden) loadActivity(); }, 30000);
        return () => { active = false; clearInterval(wellTimer); clearInterval(activityTimer); };
    }, []);

    const identity = well?.rig?.trim() || rigName || 'Rig not configured';
    const cards = cardsFor(role);
    const lastReceived = lastReading(data);
    const dataConnection = lastReceived === '—' && ['stale', 'missing'].includes(connectionStatus)
        ? 'No readings' : connectionLabels[connectionStatus] || 'Not available';
    return <div className="home-portal">
        <div className="home-content">
            <div className="home-layout">
                <section className="home-rig" aria-label="Rig information">
                    <div className="home-rig-brand"><span className="home-ongc"><img src={ongcLogo} alt="ONGC" /></span>
                        <span className="home-brand-copy"><strong>Drillbit Twin</strong><small>Rig Operations Portal</small></span></div>
                    <img className="home-rig-photo" src="/home/rig.png" alt="Drilling rig at dusk" onError={(event) => { event.currentTarget.style.display = 'none'; }} />
                    <div className="home-rig-title">{identity}</div>
                    <dl className="home-rig-status">
                        <div><dt>Current well</dt><dd>{well?.name || '—'}</dd></div>
                        <div><dt>Activity</dt><dd>{operationState(activity).label || 'Unknown'}</dd></div>
                        <div><dt>Data connection</dt><dd><i className={`home-status-dot home-${connectionStatus}`} />{dataConnection}</dd></div>
                        <div><dt>Last received</dt><dd>{lastReceived}</dd></div>
                    </dl>
                    <div className="home-last-readings" aria-label="Last recorded rig readings">
                        <div className="home-last-readings-title">{connectionStatus === 'connected' ? 'Live readings' : 'Last recorded readings'}</div>
                        <dl>
                            {[
                                ['Hole depth', data?.Depth ?? data?.DEPTH, 'm', 2],
                                ['Bit depth', data?.BitDepth ?? data?.BITDEPTH, 'm', 2],
                                ['WOB', data?.WeightOnBit ?? data?.WOB, 't', 1],
                                ['ROP', data?.ROP, 'm/hr', 2],
                                ['SPP', data?.StandpipePressure ?? data?.STP_PRS, 'psi', 0],
                                ['Hookload', data?.HookLoad ?? data?.WOH, 't', 1],
                            ].map(([label, value, unit, digits]) => (
                                <div key={label}><dt>{label}</dt><dd>{formatReading(value, digits)}<small>{unit}</small></dd></div>
                            ))}
                        </dl>
                    </div>
                    <div className="home-rig-actions"><Link to="/login" className="home-logout" onClick={onLogout}><LogOut size={18} aria-hidden="true" /> Log out</Link></div>
                </section>
                <nav className={`home-cards ${cards.length === 7 ? 'home-cards-seven' : ''}`} aria-label="Application modules">
                    {cards.map(card => {
                        const Icon = icons[card.id];
                        return <Link key={card.id} className={`home-card home-card-${card.image}`} to={card.path}
                            aria-label={`${card.title}: ${card.id === 'specialized' ? 'Cementing Services and Wireline Logging' : card.subtitle}`}>
                            <div className="home-card-art" aria-hidden="true">
                                {card.id === 'settings'
                                    ? <Settings className="home-settings-art" strokeWidth={1.5} />
                                    : card.id === 'equipment' ? <div className="home-equipment-pictures">
                                        {equipmentArtwork.map(([label, asset]) => <div key={asset}>
                                            <img src={`/home/equipment-${asset}-reference.png`} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.display = 'none'; }} />
                                            <span>{label}</span>
                                        </div>)}
                                    </div> : <img src={`/home/${homeArtwork[card.id] || card.image}.png`} alt="" loading={card.id === 'drilling' || card.id === 'energy' ? 'eager' : 'lazy'} onError={(event) => { event.currentTarget.style.display = 'none'; }} />}
                            </div>
                            {card.id === 'specialized' && <div className="home-specialized-labels" aria-hidden="true">
                                <span>Cementing Services</span><span>Wireline Logging</span>
                            </div>}
                            <div className="home-card-caption"><span className="home-card-icon"><Icon size={28} aria-hidden="true" /></span>
                                <span className="home-card-copy"><strong>{card.title}</strong><small>{card.subtitle}</small></span>
                                <ArrowUpRight className="home-card-arrow" size={25} aria-hidden="true" /></div>
                        </Link>;
                    })}
                </nav>
            </div>
        </div>
    </div>;
}
