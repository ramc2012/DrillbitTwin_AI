/**
 * How often the live-data HTTP poll should run.
 *
 * The server pushes a telemetry message every second over the WebSocket. While those pushes arrive, the HTTP poll of
 * /rig/latest is only a fallback, so it runs rarely instead of asking for the full snapshot every 2 s on every open
 * device. Nothing displayed changes: values still come from the socket at 1 Hz, and the moment the socket stops
 * delivering, the poll returns to the rate the pages asked for.
 */
export const WS_FRESH_MS = 10000;        // a socket message this recent counts as "delivering"
export const WS_IDLE_POLL_MS = 15000;    // fallback poll rate while it is

export function pollDelay(wantedMs: number, lastSocketAt: number, now = Date.now()) {
    const wanted = Number(wantedMs) > 0 ? Number(wantedMs) : 2000;
    const socketFresh = Number.isFinite(lastSocketAt) && lastSocketAt > 0 && now - lastSocketAt < WS_FRESH_MS;
    return socketFresh ? Math.max(wanted, WS_IDLE_POLL_MS) : wanted;
}
