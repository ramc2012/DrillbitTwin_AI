import React from 'react';
import { Box } from '@mui/material';
import { EdrView } from './edr/EdrView';

// ---------------------------------------------------------------------------
// One-file standalone EDR page
// ---------------------------------------------------------------------------
const DEFAULT_STRIPS = [
    {
        title: 'Hookload / WOB',
        pens: [
            { channelId: 'drilling.wob', color: '#38bdf8', min: 0, max: 15, enabled: true },
            { channelId: 'drawworks.hook_load', color: '#fbbf24', min: 0, max: 100, enabled: true },
            { channelId: 'drawworks.block_position', color: '#4ade80', min: 0, max: 50, enabled: true }
        ]
    },
    {
        title: 'HTD',
        pens: [
            { channelId: 'htd.rpm', color: '#a78bfa', min: 0, max: 250, enabled: true },
            { channelId: 'htd.torque', color: '#f472b6', min: 0, max: 2000, enabled: true },
            { channelId: 'htd.vertical_speed', color: '#22d3ee', min: -5, max: 5, enabled: true }
        ]
    },
    {
        title: 'CAT ENG',
        pens: [
            { channelId: 'cat_engine.rpm', color: '#fb7185', min: 0, max: 2000, enabled: true },
            { channelId: 'cat_engine.load', color: '#38bdf8', min: 0, max: 100, enabled: true },
            { channelId: 'cat_engine.fuel_temp', color: '#f97316', min: 0, max: 120, enabled: true }
        ]
    },
    {
        title: 'DRILLING',
        pens: [
            { channelId: 'mudpump.flow_out_percentage', color: '#4ade80', min: 0, max: 100, enabled: true },
            { channelId: 'drilling.bit_depth', color: '#fbbf24', min: 0, max: 3000, enabled: true },
            { channelId: 'mudpump.flow_in', color: '#a78bfa', min: 0, max: 1200, enabled: true }
        ]
    }
];

const TOP_READOUTS = [
    'drawworks.hook_load',
    'drilling.wob',
    'mudpump.pressure',
    'mudpump.spm'
];

export default function EdrStandalonePage() {
    return (
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', bgcolor: '#141d31', color: '#ffffff', px: 0.5, py: 0.25, pb: '6px' }}>
            <Box sx={{ flex: '1 1 auto', minHeight: 0 }}>
                <EdrView
                    mode="full"
                    storageKey="edr-main"
                    defaultStrips={DEFAULT_STRIPS}
                    rightReadouts={TOP_READOUTS}
                    forceDarkTheme
                />
            </Box>
        </Box>
    );
}
