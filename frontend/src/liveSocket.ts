// One /ws/realtime connection per browser tab, shared by every page and the header.
// Opened while at least one component is subscribed; closed 2 s after the last one leaves
// (so moving between pages does not drop and reopen it). Reconnects with back-off.
// The server-side collection, alarms and sync do not depend on this connection.
const subscribers = new Set();
let ws = null;
let reconnectTimer = null;
let closeTimer = null;
let pingTimer = null;
let attempts = 0;
let open = false;
let lastMessageAt = 0;
let watchdog = null;
const SILENT_MS = 15000;   // the server pushes live data every second; 15 s of silence = a stalled connection

function notifyStatus() {
    subscribers.forEach((s: any) => { try { s.onStatus?.(open); } catch { /* subscriber errors stay local */ } });
}

function wsUrl() {
    const token = localStorage.getItem('token');
    if (!token) return null;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws/realtime?token=${token}`;
}

function connect() {
    if (ws || !subscribers.size) return;
    const url = wsUrl();
    if (!url) { reconnectTimer = setTimeout(connect, 5000); return; }
    let socket;
    try { socket = new WebSocket(url); } catch { reconnectTimer = setTimeout(connect, 5000); return; }
    ws = socket;
    socket.onopen = () => {
        attempts = 0; open = true; notifyStatus();
        lastMessageAt = Date.now();
        clearInterval(watchdog);
        watchdog = setInterval(() => {
            // a connection that silently stopped delivering (network PC, Wi-Fi, switch) is closed and reopened
            if (socket.readyState === WebSocket.OPEN && Date.now() - lastMessageAt > SILENT_MS) { try { socket.close(); } catch { /* ignore */ } }
        }, 5000);
        clearInterval(pingTimer);
        pingTimer = setInterval(() => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping' })); }, 25000);
    };
    socket.onmessage = (event) => {
        lastMessageAt = Date.now();
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        subscribers.forEach((s: any) => { try { s.onMessage?.(message); } catch { /* subscriber errors stay local */ } });
    };
    socket.onerror = () => { try { socket.close(); } catch { /* already closed */ } };
    socket.onclose = () => {
        if (ws === socket) ws = null;
        clearInterval(pingTimer); pingTimer = null;
        clearInterval(watchdog); watchdog = null;
        if (open) { open = false; notifyStatus(); }
        if (subscribers.size) {
            const delay = Math.min(30000, 2000 * 2 ** Math.min(attempts, 4));
            attempts += 1;
            clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(connect, delay);
        }
    };
}

/** subscribeLive({ onMessage(message), onStatus(isOpen) }) -> unsubscribe function */
export function subscribeLive(subscriber) {
    subscribers.add(subscriber);
    clearTimeout(closeTimer); closeTimer = null;
    if (open) { try { subscriber.onStatus?.(true); } catch { /* ignore */ } }
    connect();
    return () => {
        subscribers.delete(subscriber);
        if (!subscribers.size && !closeTimer) {
            closeTimer = setTimeout(() => {
                closeTimer = null;
                if (subscribers.size) return;
                clearTimeout(reconnectTimer); reconnectTimer = null;
                const s = ws; ws = null;
                if (s) { s.onclose = null; try { s.close(); } catch { /* ignore */ } }
                clearInterval(pingTimer); pingTimer = null;
                clearInterval(watchdog); watchdog = null;
                open = false;
            }, 2000);
        }
    };
}

export const liveSocketOpen = () => open;
