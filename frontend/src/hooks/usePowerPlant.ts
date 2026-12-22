/**
 * Server-computed generator figures, shared by every page that shows them.
 *
 * Everything here is read from the edge server: state, how long each generator has spent in each
 * state, and energy. The browser does no accumulation of its own, so two pages open side by side
 * always agree, and closing a page loses nothing.
 */
import { useEffect, useRef, useState } from 'react';
import { getPowerPlantStatus } from '../api';

export function usePowerPlant(pollingInterval = 5000) {
    const [status, setStatus] = useState(null);
    const [reachable, setReachable] = useState(null);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        let timer = null;
        const tick = async () => {
            // A page the operator cannot see asks for nothing. A dashboard left open on another
            // tab or a locked screen should not keep the edge server working on its behalf.
            if (document.hidden) { timer = setTimeout(tick, pollingInterval); return; }
            const data = await getPowerPlantStatus();
            if (!mounted.current) return;
            if (data) { setStatus(data); setReachable(true); } else { setReachable(false); }
            timer = setTimeout(tick, pollingInterval);
        };
        tick();
        const onVisible = () => { if (!document.hidden && mounted.current) { if (timer) clearTimeout(timer); tick(); } };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            mounted.current = false;
            if (timer) clearTimeout(timer);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [pollingInterval]);

    return { status, reachable, generators: status?.generators || null, plant: status?.plant || null,
             settings: status?.settings || null };
}

/** Seconds as a short, readable duration. Returns null rather than a zero when nothing is known. */
export function duration(seconds) {
    const value = Number(seconds);
    if (!Number.isFinite(value) || value < 0) return null;
    if (value < 60) return `${Math.round(value)}s`;
    const hours = Math.floor(value / 3600);
    const minutes = Math.floor((value % 3600) / 60);
    if (hours === 0) return `${minutes}m`;
    if (hours < 24) return `${hours}h ${minutes.toString().padStart(2, '0')}m`;
    return `${Math.floor(hours / 24)}d ${(hours % 24).toString().padStart(2, '0')}h`;
}
