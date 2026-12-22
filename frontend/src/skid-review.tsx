import React from 'react';
import { createRoot } from 'react-dom/client';
import { GasSkidView } from './pages/EnerTwin';

createRoot(document.getElementById('root')).render(<main className="ent-root">
    <header className="et-heading"><h1>Dynamic Gas Blending System</h1><span>Isolated layout review · no historian connection</span></header>
    <GasSkidView result={{ panels: {}, period: { start: 0, stop: 3600000 } }} />
</main>);
