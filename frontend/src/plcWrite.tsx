// The one way a screen can send a value to the PLC. The server decides (services/plc_write_policy.py); this file only
// asks for the manager PIN and tells the user the truth: sending is normally switched off, and then nothing is offered.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldOff } from 'lucide-react';
import api from './api';
import SafetyGate from './components/SafetyGate';

const PIN_MEMORY_MS = 60_000;      // one task (set hole depth, then bit depth) needs the PIN once
const UNKNOWN = { enabled: false, hooter: false, reason: 'Checking whether values can be sent to the PLC…' };

let askForPin = null;              // set by <PlcPinHost/>
let remembered = { pin: null, until: 0 };

export class PlcWriteCancelled extends Error {
    constructor() { super('Cancelled. Nothing was sent.'); this.name = 'PlcWriteCancelled'; }
}

export const plcErrorText = (error) => error?.response?.data?.detail || error?.message || 'The value could not be sent.';

export async function getPlcWriteStatus() {
    const { data } = await api.get('/modbus/write-status');
    return data;
}

async function currentPin() {
    if (remembered.pin && Date.now() < remembered.until) return remembered.pin;
    if (!askForPin) throw new Error('The PIN prompt is not available. Nothing was sent.');
    const pin = await askForPin();
    remembered = { pin, until: Date.now() + PIN_MEMORY_MS };
    return pin;
}

async function send(path, body) {
    const status = await getPlcWriteStatus();
    if (!status.enabled) throw new Error(status.reason);
    const pin = await currentPin();
    try {
        const { data } = await api.post(path, body, { headers: { 'X-Safety-PIN': pin } });
        return data;
    } catch (error) {
        if ([403, 429].includes(error?.response?.status)) remembered = { pin: null, until: 0 };
        throw error;
    }
}

function requireNumber(value) {
    // A missing reading must never become a 0 sent to the rig.
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) {
        throw new Error('There is no valid value to send. Nothing was sent.');
    }
    return Number(value);
}

export const writePlcFloat = async (deviceId, address, value) =>
    send('/modbus/write-float', { device_id: deviceId, address, value: requireNumber(value) });
export const writePlcRegister = async (deviceId, address, value) =>
    send('/modbus/write-register', { device_id: deviceId, address, value: requireNumber(value) });

/** Mounted once, in App. Shows the PIN pad when a write needs it. */
export function PlcPinHost() {
    const [request, setRequest] = useState(null);
    useEffect(() => {
        askForPin = () => new Promise((resolve, reject) => setRequest({ resolve, reject }));
        return () => { askForPin = null; };
    }, []);
    return <SafetyGate isOpen={!!request} title="Send value to PLC"
        onSuccess={(pin) => { request.resolve(pin); setRequest(null); }}
        onClose={() => { request.reject(new PlcWriteCancelled()); setRequest(null); }} />;
}

export function usePlcWriteStatus(active = true) {
    const [status, setStatus] = useState(UNKNOWN);
    useEffect(() => {
        if (!active) return undefined;
        let live = true;
        getPlcWriteStatus()
            .then(data => { if (live) setStatus(data); })
            .catch(() => { if (live) setStatus({ enabled: false, hooter: false, reason: 'The server did not confirm that values may be sent, so sending is blocked.' }); });
        return () => { live = false; };
    }, [active]);
    return status;
}

export function PlcWriteNotice({ status }: { status?: any }) {
    if (status.enabled) return null;
    return <div role="status" className="flex items-start gap-2 rounded-lg border border-slate-500/40 bg-slate-500/10 px-3 py-2 text-left text-xs leading-snug text-slate-200">
        <ShieldOff size={15} className="mt-px shrink-0" aria-hidden="true" /><span>{status.reason}</span>
    </div>;
}

/** Follows the on-screen alarm with the rig hooter. Returns a message when the hooter could not be driven, else null. */
export function useRigHooter(alarmActive) {
    const status = usePlcWriteStatus();
    const sent = useRef(false);
    const [problem, setProblem] = useState(null);
    const sync = useCallback(async (active) => {
        try {
            const { data } = await api.post('/modbus/twinstop/hooter-sync', { active });
            if (data.status !== 'ok') throw new Error(data.message);
            sent.current = active;
            setProblem(null);
        } catch (error) {
            setProblem(`Rig hooter did not respond: ${plcErrorText(error)}`);
        }
    }, []);
    useEffect(() => {
        if (!status.enabled || !status.hooter || alarmActive === sent.current) return undefined;
        sync(alarmActive);
        // Keep trying: an alarm that did not reach the hooter must not stay silent on the rig floor.
        const retry = setInterval(() => { if (sent.current !== alarmActive) sync(alarmActive); }, 5000);
        return () => clearInterval(retry);
    }, [alarmActive, status.enabled, status.hooter, sync]);
    return problem;
}
