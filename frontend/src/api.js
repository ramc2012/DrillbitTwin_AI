import axios from 'axios';
import { noteServerTime } from './clock';
import { availableTelemetry } from './telemetry';

const api = axios.create({
    baseURL: '/api', // Vite proxy handles redirection to http://localhost:8000
});

// Request interceptor to add Token
api.interceptors.request.use((config) => {
    const token = localStorage.getItem('token');
    if (token) {
        config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
});

// Response interceptor to handle Auth errors
api.interceptors.response.use(
    (response) => {
        const date = response?.headers?.date;
        if (date) noteServerTime(Date.parse(date) + 500);
        return response;
    },
    (error) => {
        if (error.response?.status === 401) {
            localStorage.removeItem('token');
            localStorage.removeItem('user_role');
            if (window.location.pathname !== '/login') {
                window.location.href = '/login';
            }
        }
        return Promise.reject(error);
    }
);

// In-flight request counter (this app's axios instance and the default axios used by EDR).
// Background code preloading waits until no data request is running, so it never competes with page data.
let inflightRequests = 0;
const trackRequests = (instance) => {
    instance.interceptors.request.use((config) => { inflightRequests += 1; return config; });
    instance.interceptors.response.use(
        (response) => { inflightRequests = Math.max(0, inflightRequests - 1); return response; },
        (error) => { inflightRequests = Math.max(0, inflightRequests - 1); return Promise.reject(error); });
};
trackRequests(api);
trackRequests(axios);
export function whenNetworkQuiet() {
    return new Promise((resolve) => {
        let quietChecks = 0;
        const check = () => {
            quietChecks = inflightRequests === 0 ? quietChecks + 1 : 0;
            if (quietChecks >= 3) resolve(); else setTimeout(check, 300);
        };
        check();
    });
}

export const loginUser = async (username, password) => {
    const formData = new FormData();
    formData.append('username', username);
    formData.append('password', password);
    const response = await api.post('/auth/login', formData);
    return response.data;
}

export const registerUser = async (username, email, password) => {
    const response = await api.post('/auth/register', { username, email, password });
    return response.data;
}

export const createUser = async (username, email, password, role = 'viewer') => {
    const response = await api.post('/auth/users', { username, email, password, role });
    return response.data;
}

export const deleteUser = async (username) => {
    await api.delete(`/auth/users/${encodeURIComponent(username)}`);
}

export const createWell = async (wellData) => {
    const response = await api.post('/wells/', wellData);
    return response.data;
}

export const endWell = async (wellId) => {
    const response = await api.put(`/wells/${wellId}/end`);
    return response.data;
}

export const getActiveWell = async () => {
    try {
        const response = await api.get('/wells/active');
        return response.data;
    } catch {
        return null;
    }
}

export const getWells = async () => {
    try {
        const response = await api.get('/wells/');
        return Array.isArray(response.data) ? response.data : [];
    } catch {
        return [];
    }
}

// Latest rig snapshot shared by every page: concurrent requests are merged into one, and a page that opens
// can show the last values immediately (read-only cache in this browser tab; refreshed by the normal polling).
let rigInflight = null;
let rigLast = { data: null, at: 0 };
export const peekRigData = (maxAgeMs = 15000) => (rigLast.data && Date.now() - rigLast.at < maxAgeMs ? rigLast.data : null);
// One live request per ~second per browser tab: the header, DrillBit Twin, Rig Overview and EDR all poll /rig/latest;
// a result younger than RIG_SHARE_MS is shared instead of asking the server again (values are at most 0.9 s old).
const RIG_SHARE_MS = 900;
export const getRigData = async () => {
    if (rigLast.data && Date.now() - rigLast.at < RIG_SHARE_MS) return rigLast.data;
    if (rigInflight) return rigInflight;
    rigInflight = (async () => {
        try {
            // 5 s limit: a request stalled on the network is abandoned and the next poll (2 s later) asks again,
            // instead of every page waiting on it while the values age out.
            const response = await api.get('/rig/latest', { timeout: 5000 });
            if (response.data && !response.data.error) {
                noteServerTime(Date.parse(response.data._server_time || ''), Date.now(), true);
                const view = availableTelemetry(response.data) || response.data;
                rigLast = { data: view, at: Date.now() }; return view;
            }
            return null;
        } catch {
            return null;
        } finally {
            setTimeout(() => { rigInflight = null; }, 0);
        }
    })();
    return rigInflight;
};

export const getRigHistory = async (range = '-5m', metrics = []) => {
    try {
        const params = new URLSearchParams({ range });
        if (Array.isArray(metrics) && metrics.length) {
            params.set('metrics', metrics.join(','));
        }
        const response = await api.get(`/rig/history?${params.toString()}`, { timeout: 60000 });
        return response.data || [];
    } catch {
        return [];
    }
};

/** Like getRigHistory, but returns null when the request fails (so a page can keep the trend it already shows). */
// points: the most samples the caller can actually draw. The server averages down to it, so the browser receives
// display-ready data instead of thinning it afterwards. 0 / omitted = unchanged (full resolution for that window).
export const getRigHistoryOrNull = async (range = '-5m', metrics = [], points = 0) => {
    try {
        const params = new URLSearchParams({ range });
        if (Array.isArray(metrics) && metrics.length) params.set('metrics', metrics.join(','));
        if (points > 0) params.set('points', String(Math.round(points)));
        const response = await api.get(`/rig/history?${params.toString()}`, { timeout: 60000 });
        return Array.isArray(response.data) ? response.data : [];
    } catch {
        return null;
    }
};

export const getRigSensors = async () => {
    try {
        const response = await api.get('/rig/sensors');
        return response.data || {};
    } catch {
        return {};
    }
};

export const getUsers = async () => {
    try {
        const response = await api.get('/auth/users');
        return response.data;
    } catch (error) {
        throw error;
    }
}

export const getEquipmentStatus = async () => {
    // Placeholder for equipment endpoint
    return null;
}

// ── Central Messages ───────────────────────────────────────
export const getRigMessages = async (limit = 50) => {
    try {
        const response = await api.get(`/messages?limit=${limit}`);
        return Array.isArray(response.data) ? response.data : [];
    } catch {
        return [];
    }
}

export const sendRigMessage = async (payload) => {
    const response = await api.post('/messages', payload);
    return response.data;
}

export const acknowledgeRigMessage = async (messageId) => {
    const response = await api.post(`/messages/${messageId}/ack`);
    return response.data;
}

export const replyRigMessage = async (messageId, replyText) => {
    const response = await api.post(`/messages/${messageId}/reply`, { reply_text: replyText });
    return response.data;
}

// ── Modbus Config ──────────────────────────────────────────
export const getModbusDevices = async () => {
    const response = await api.get('/modbus-config/');
    return response.data;
}

export const getModbusStatus = async () => {
    try {
        const response = await api.get('/modbus-config/status');
        return response.data;
    } catch {
        return {};
    }
}

export const createModbusDevice = async (data) => {
    const response = await api.post('/modbus-config/', data);
    return response.data;
}

export const updateModbusDevice = async (id, data) => {
    const response = await api.put(`/modbus-config/${id}`, data);
    return response.data;
}

export const deleteModbusDevice = async (id) => {
    const response = await api.delete(`/modbus-config/${id}`);
    return response.data;
}

export const toggleModbusDevice = async (id) => {
    const response = await api.put(`/modbus-config/${id}/toggle`);
    return response.data;
}

export const bulkUpdateRegisters = async (deviceId, registers) => {
    const response = await api.put(`/modbus-config/${deviceId}/registers/bulk`, registers);
    return response.data;
}

// ── Modbus Control ──────────────────────────────────────────
export const writeModbusCoil = async (deviceId, address, value, pin = null) => {
    const headers = pin ? { 'X-Safety-PIN': pin } : {};
    const response = await api.post('/modbus/write-coil', 
        { device_id: deviceId, address, value },
        { headers }
    );
    return response.data;
}

export const writeModbusRegister = async (deviceId, address, value, pin = null) => {
    const headers = pin ? { 'X-Safety-PIN': pin } : {};
    const response = await api.post('/modbus/write-register', 
        { device_id: deviceId, address, value },
        { headers }
    );
    return response.data;
}

export const writeModbusFloat = async (deviceId, address, value, pin = null) => {
    const headers = pin ? { 'X-Safety-PIN': pin } : {};
    const response = await api.post('/modbus/write-float', 
        { device_id: deviceId, address, value },
        { headers }
    );
    return response.data;
}

// ── Live Trend / History ─────────────────────────────────────
export const getRigHistoryRange = async (start, stop, metrics = []) => {
    try {
        const params = new URLSearchParams({ start, stop });
        if (Array.isArray(metrics) && metrics.length) params.set('metrics', metrics.join(','));
        const response = await api.get(`/rig/history-range?${params.toString()}`);
        return response.data || [];
    } catch {
        return [];
    }
};

export const exportExcel = async (startDate, endDate, fields = null) => {
    try {
        let url = `/export/excel?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`;
        if (fields && fields.length > 0) {
            url += `&fields=${encodeURIComponent(fields.join(','))}`;
        }
        const token = localStorage.getItem('token');
        const response = await fetch(`/api${url}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!response.ok) throw new Error('Export failed');
        const blob = await response.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = `trend_export_${new Date().toISOString().slice(0, 10)}.xlsx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(blobUrl);
        return true;
    } catch (err) {
        console.error('Excel export error:', err);
        return false;
    }
};

export const exportCsv = async (startDate, endDate, fields = null) => {
    try {
        let url = `/export/csv?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`;
        if (fields && fields.length > 0) {
            url += `&fields=${encodeURIComponent(fields.join(','))}`;
        }
        const token = localStorage.getItem('token');
        const response = await fetch(`/api${url}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!response.ok) throw new Error('CSV Export failed');
        const blob = await response.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = `trend_export_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(blobUrl);
        return true;
    } catch (err) {
        console.error('CSV export error:', err);
        return false;
    }
};

export const exportWellData = async (wellId) => {
    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`/api/wells/${wellId}/export`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!response.ok) {
            throw new Error('Export failed or no data found');
        }
        const blob = await response.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        
        let filename = `well_export_${wellId}_${new Date().toISOString().slice(0, 10)}.xlsx`;
        const contentDisposition = response.headers.get('Content-Disposition');
        if (contentDisposition && contentDisposition.includes('filename=')) {
            const match = contentDisposition.match(/filename=([^;]+)/);
            if (match && match[1]) filename = match[1];
        }
        
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(blobUrl);
        return true;
    } catch (err) {
        console.error('Well Data export error:', err);
        return false;
    }
};

// ── System Preferences ───────────────────────────────────────
export const getPreference = async (key) => {
    try {
        const response = await api.get(`/preferences/${key}`);
        return response.data.value;
    } catch {
        return null;
    }
};

export const setPreference = async (key, value) => {
    try {
        const response = await api.post(`/preferences/${key}`, value);
        return response.data;
    } catch (error) {
        console.error(`Failed to set preference ${key}:`, error);
        throw error;
    }
};

// ── Mud Pump Analytics ─────────────────────────────────────
export const getMudPumpLive = async (pumpId) => {
    const response = await api.get(`/mud-pumps/${encodeURIComponent(pumpId)}/live`);
    return response.data;
};

export const getMudPumpHistory = async (pumpId, range = '-1h') => {
    const response = await api.get(`/mud-pumps/${encodeURIComponent(pumpId)}/history`, { params: { range } });
    return Array.isArray(response.data) ? response.data : [];
};

export const getMudPumpConfiguration = async (pumpId) => {
    const response = await api.get(`/mud-pumps/${encodeURIComponent(pumpId)}/configuration`);
    return response.data;
};

export const saveMudPumpConfiguration = async (pumpId, configuration) => {
    const response = await api.put(`/mud-pumps/${encodeURIComponent(pumpId)}/configuration`, configuration);
    return response.data;
};

// ── Power plant (CAT EMCP 4.4 generator controllers) ──────────────────────────
// One shared request per browser tab: the Gen Set page, the Energy Dashboard and the Drilling
// Overview single-line view all want the same server-computed figures, and the server recomputes
// them every 5 s, so asking more often than that only adds load.
let plantInflight = null;
let plantLast = { data: null, at: 0 };
const PLANT_SHARE_MS = 4000;
export const getPowerPlantStatus = async () => {
    if (plantLast.data && Date.now() - plantLast.at < PLANT_SHARE_MS) return plantLast.data;
    if (plantInflight) return plantInflight;
    plantInflight = (async () => {
        try {
            const response = await api.get('/power-plant/status', { timeout: 5000 });
            if (response.data && !response.data.error) {
                plantLast = { data: response.data, at: Date.now() };
                return response.data;
            }
            return null;
        } catch {
            return null;
        } finally {
            setTimeout(() => { plantInflight = null; }, 0);
        }
    })();
    return plantInflight;
};

/** Recorded history for one generator only, kept apart from the other three by device. */
export const getPowerPlantSeries = async (slot, range = '-1h') => {
    try {
        const response = await api.get(`/power-plant/series/${encodeURIComponent(slot)}`, { params: { range } });
        return response.data?.rows || [];
    } catch {
        return [];
    }
};

/** Per-generator analytics, all worked out on the edge server. */
export const getPowerPlantProfile = async (slot, hours = 24) => {
    try {
        const response = await api.get(`/power-plant/profile/${encodeURIComponent(slot)}`, { params: { hours } });
        return response.data;
    } catch {
        return null;
    }
};

export const getPowerPlantTimeline = async (slot, hours = 24) => {
    try {
        const response = await api.get(`/power-plant/timeline/${encodeURIComponent(slot)}`, { params: { hours } });
        return response.data;
    } catch {
        return null;
    }
};

export const getPowerPlantHistory = async (slot, hours = 24) => {
    try {
        const response = await api.get(`/power-plant/history/${encodeURIComponent(slot)}`, { params: { hours } });
        return response.data;
    } catch {
        return null;
    }
};

export default api;
