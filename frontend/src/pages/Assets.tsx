import React, { useState, useEffect } from 'react';
import { EquipmentCard } from '../components/EquipmentCard';
import { getRigSensors } from '../api';
import { getStoredRole } from '../auth';

export default function Assets() {
    const role = getStoredRole();
    const isScrollable = role === 'admin' || role === 'viewer';
    const [sensors, setSensors] = useState<any>({});

    useEffect(() => {
        const fetchSensors = async () => {
            const data = await getRigSensors();
            if (data && Object.keys(data).length > 0) setSensors(data);
        };
        fetchSensors();
        const interval = setInterval(fetchSensors, 2000);
        return () => clearInterval(interval);
    }, []);

    const pumps = [1, 2].map(i => {
        const data = sensors[`MudPump_${i}`] || {};
        const spm = typeof data.SPM === 'number' && !sensors._stale ? data.SPM : null;
        return { name: `Mud Pump #${i}`, type: 'Triplex Pump', health: null,
            runningHours: null, status: spm == null ? 'unknown' : spm > 0 ? 'running' : 'stopped',
            alerts: ['Condition sensors and maintenance configuration required'],
            metrics: [{ label: 'SPM', value: spm == null ? '--' : spm.toFixed(0), unit: 'spm' },
                ...['Discharge', 'Vibration', 'Lube Oil Press', 'Lube Oil Temp', 'Motor Current'].map(label => ({ label, value: '--', unit: '' }))] };
    });

    const hasData = !sensors._stale && Object.keys(sensors).some(key => key.startsWith('MudPump'));

    return (
        <div className={`w-full flex flex-col ${isScrollable ? 'overflow-y-auto custom-scrollbar min-h-fit' : 'h-full overflow-hidden'} bg-[#0a0f19] px-4 py-3 text-white`}>
            {/* Compact Header */}
            <header className="shrink-0 mb-3 flex items-center justify-between">
                <div>
                    <h1 className="text-2xl font-bold">Equipment Assets</h1>
                    <p className="text-xs text-gray-400">
                        Digital Twin Condition Monitoring
                        {hasData ? (
                            <span className="ml-3 text-green-400 text-xs font-bold">● LIVE</span>
                        ) : (
                            <span className="ml-3 text-gray-500 text-xs">● CONNECTING...</span>
                        )}
                    </p>
                </div>
            </header>

            {/* 2x2 Grid: All equipment cards */}
            <div className={`grid grid-cols-1 md:grid-cols-2 gap-3 ${isScrollable ? 'pb-4' : 'flex-1 min-h-0 grid-rows-2'}`}>
                {pumps.map(p => (
                    <div key={p.name} className={isScrollable ? 'min-h-[200px]' : 'min-h-0 overflow-hidden'}>
                        <EquipmentCard {...p} />
                    </div>
                ))}
                <div className={isScrollable ? 'min-h-[200px]' : 'min-h-0 overflow-hidden'}>
                    <EquipmentCard
                        name="Main Drawworks"
                        type="Gear Driven"
                        health={null}
                        runningHours={null}
                        status="unknown"
                        metrics={[
                            { label: 'Hook Load', value: '--', unit: 'kdaN' },
                            { label: 'Block Vel', value: '--', unit: 'm/s' },
                            { label: 'Motor Current', value: '--', unit: 'A' }
                        ]}
                    />
                </div>
                <div className={isScrollable ? 'min-h-[200px]' : 'min-h-0 overflow-hidden'}>
                    <EquipmentCard
                        name="Air Compressor"
                        type="Screw Compressor"
                        health={null}
                        runningHours={null}
                        status="unknown"
                        metrics={[
                            { label: 'Discharge P', value: '--', unit: 'psi' },
                            { label: 'Air Flow', value: '--', unit: 'cfm' },
                            { label: 'Oil Temp', value: '--', unit: '°F' },
                            { label: 'Motor Current', value: '--', unit: 'A' },
                        ]}
                    />
                </div>
            </div>
        </div>
    );
}
