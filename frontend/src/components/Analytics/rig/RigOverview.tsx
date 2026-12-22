import React, { useEffect, useRef } from 'react';
import RigShell from './RigShell';
import { rangeParams, useApiGet, useEffective, useSelection } from './rigApi';
import { OvBody } from './overviewBody';

// Page 1 — Drilling Overview: single screen from /analytics/overview (same rig, well, time zone and period for every panel).
export default function RigOverview() {
    const { sel }: any = useEffective();
    const [, setSel]: any = useSelection();
    // jump to the 2 hours ending at the last recorded sample (custom range; times in ms like the range picker)
    const jump = t => setSel({ range: 'custom', start: (t - 2 * 3600) * 1000, stop: (t + 60) * 1000 });
    const params = rangeParams(sel);
    const q = useApiGet('/analytics/overview', params, [JSON.stringify(params)]);
    const reloadRef = useRef(q.reload);
    reloadRef.current = q.reload;
    useEffect(() => { if (sel.range === 'custom') return undefined; const id = window.setInterval(() => reloadRef.current(), 30000); return () => window.clearInterval(id); }, [sel.range]);
    return <RigShell title="Overview" data={q.data} loading={q.loading} error={q.error} refresh={q.reload} selection={sel} hideSummary>
        <OvBody data={q.data} error={q.error} onJump={jump} />
    </RigShell>;
}
