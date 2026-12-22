import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import FishingDashboard from './pages/FishingDashboard';

const initial = Date.UTC(2026, 0, 1, 14, 0);
const history = Array.from({ length: 31 }, (_, i) => ({
    time: new Date(initial + i * 60000).toISOString(),
    WOH: i === 13 ? null : 221 + i * 0.11 + Math.sin(i * 2) * 2,
    BitDepth: 510 + i * 0.1,
}));
function Preview() {
    const [settings, setSettings] = useState({ stringWeight: '210', fishTop: '515' });
    const [range, setRange] = useState('-30m');
    return <><p style={{ color: '#ffda89', font: 'bold 14px Segoe UI' }}>ISOLATED FISHING PREVIEW · SYNTHETIC TEST DATA · NOT CONNECTED TO EQUIPMENT</p>
        <FishingDashboard live={{ WOH: 225, BitDepth: 512.8, STP_PRS: 1420, FLOW_RT: 487, RPM: 32 }}
            history={history.slice(-Number(range.slice(1, -1)) - 1)} ranges={[5, 15, 30].map(n => ({ id: `-${n}m`, label: `${n}m` }))}
            range={range} onRangeChange={setRange} onRefresh={() => setRange('-30m')} settings={settings} setSettings={setSettings} connectionStatus="connected"/>
    </>;
}
createRoot(document.getElementById('root')).render(<Preview />);
