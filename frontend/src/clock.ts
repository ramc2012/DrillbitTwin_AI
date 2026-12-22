// Rig server clock. Freshness ("value older than 10 s") and trend windows are judged against the rig PC's time, so a
// browser on another PC whose clock is a few seconds or minutes off shows the same values as the rig PC itself.
// The offset is learned from the server's own timestamps on normal responses; nothing is sent anywhere.
let offsetMs = 0;
let precise = false;

export function noteServerTime(serverMs: number, receivedAtMs = Date.now(), isPrecise = false) {
    if (!Number.isFinite(serverMs)) return;
    if (!isPrecise && precise) return;               // the HTTP Date header has 1 s resolution: only used until a precise stamp arrives
    const sample = serverMs - receivedAtMs;
    offsetMs = isPrecise && precise && Math.abs(sample - offsetMs) < 2000 ? offsetMs * 0.7 + sample * 0.3 : sample;
    if (isPrecise) precise = true;
}

export const serverNow = () => Date.now() + offsetMs;
export const serverClockOffsetMs = () => offsetMs;
