import { useEffect, useState } from 'react';
import api from '../api';

export function useBopOpcUa(active = true) {
    const [status, setStatus] = useState(null);
    useEffect(() => {
        if (!active) { setStatus(null); return; }
        const controller = new AbortController();
        let timer;
        async function poll() {
            if (!document.hidden) {
                try {
                    const reply = await api.get('/bop-opcua/status', { signal: controller.signal, timeout: 7000 });
                    if (!controller.signal.aborted) setStatus(reply.data);
                } catch {
                    if (!controller.signal.aborted) setStatus({ status: 'Unavailable' });
                }
            } else setStatus(null);
            if (!controller.signal.aborted) timer = setTimeout(poll, 2000);
        }
        poll();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [active]);
    return status;
}
