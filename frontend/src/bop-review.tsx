import React from 'react';
import { createRoot } from 'react-dom/client';
import { BopMonitoringView } from './pages/BopMonitoring';

const sample = Array.from({ length: 121 }, (_, i) => {
    const minute = i / 5;
    const pressure = minute <= 4 ? minute / 4 * 2465 : minute <= 20 ? 2465 - (minute - 4) * 3
        : Math.max(0, (24 - minute) / 4 * 2417);
    return { minute, pressure: Math.round(pressure) };
});
createRoot(document.getElementById('root')).render(<>
    <h1 style={{font:'700 20px Segoe UI'}}>ONGC Drillbit Twin · Isolated Well Control Review · DEMO DATA</h1>
    <BopMonitoringView section="testing" data={null} preview={sample}/>
</>);
