import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AnalyticsLayout, Panel } from './AnalyticsLayout';
import { ACTIVITY_COLORS, AnalyticsTabs, DataTable, Distribution, Metrics, Note, Trend, show } from './AnalyticsWidgets';
import useAnalyticsData, { rangeBounds } from './useAnalyticsData';
import { summarizeTrend, trendActivityEntries } from './analyticsData';

function Timeline({ entries, bounds }: { entries?: any; bounds?: any }) {
    const { start, windowMs } = bounds;
    const labels = [...new Set(entries.map(entry => entry.label))];
    const visibleLabels = labels.length ? labels : ['Unknown / data gap'];
    return <Panel title="Rig-State Timeline (Selected Range)">
        <div className="an-timeline">
            {visibleLabels.map((label: any) => <div className="an-timeline-row" key={label}><span>{label}</span><div>{entries.filter(entry => entry.label === label).map((entry, index) => {
                const left = Math.max(0, (Date.parse(entry.start) - start) / windowMs * 100);
                const width = Math.min(100 - left, (entry.durationSec || 0) * 1000 / windowMs * 100);
                return <i key={`${entry.start}-${index}`} title={`${label}: ${show(entry.durationSec / 60)} min`} style={{ left: `${left}%`, width: `${Math.max(0, width)}%`, background: ACTIVITY_COLORS[entry.code] || '#718398' }} />;
            })}</div></div>)}
            <div className="an-timeline-axis"><span />{[0, 1, 2, 3, 4].map(index => <span key={index}>{new Date(start + windowMs * index / 4).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>)}</div>
        </div>
    </Panel>;
}

export default function OperationsTime() {
    const { search } = useLocation();
    const initialTab = new URLSearchParams(search).get('tab');
    const [tab, setTab] = useState(initialTab === 'connections' ? 'Connections' : 'Overview');
    const { live, payload, trend, lastSourceData, gto, historyRange } = useAnalyticsData();
    const bounds = rangeBounds(historyRange);
    const summary = summarizeTrend(trend);
    const entries = trendActivityEntries(trend);
    const current = entries[entries.length - 1];
    const unknownSeconds = summary.distribution.filter(item => item.code === 'UNKNOWN').reduce((total, item) => total + item.durationSec, 0);
    const coverage = summary.totalSec ? Math.min(100, summary.totalSec * 1000 / bounds.windowMs * 100) : null;
    const activity = payload._activity;
    const stateLabel = activity?.label || current?.label || 'UNKNOWN / UNVERIFIED CODE';
    const currentState = <Panel title="Current Operation"><Metrics columns={4} items={[
        { label: 'Detected State', value: stateLabel },
        { label: 'State Source', value: activity?.label ? 'DAQ-10 activity tag' : 'Historian activity tag' },
        { label: 'State Duration', value: current ? `${show(current.durationSec / 60)} min` : null },
        { label: 'Last Transition', value: current?.start ? new Date(current.start).toLocaleTimeString() : null },
    ]}/><Note>{activity?.rawCode != null ? `Raw activity code: ${activity.rawCode}. ACTIVITY CODEBOOK CONFIRMATION REQUIRED.` : 'ACTIVITY CODEBOOK CONFIRMATION REQUIRED'}</Note></Panel>;
    const npt = <Panel title="NPT / ILT Status"><DataTable columns={['Measure', 'Status']} rows={[
        ['NPT', 'CLASSIFIED EVENT DATA REQUIRED'], ['ILT', 'APPROVED TARGET/BASELINE REQUIRED'],
    ]}/><Note>Idle is not classified as NPT. No zero-minute claim is made.</Note></Panel>;
    return <AnalyticsLayout title="Operations & Time" subtitle="What is the rig doing and where is time being spent?" live={live} lastSourceData={lastSourceData} gto={gto}>
        <AnalyticsTabs items={['Overview', 'Connections', 'Tripping', 'Time Distribution']} value={tab} onChange={setTab}/>
        {tab === 'Overview' && <div className="an-grid" role="tabpanel" aria-label={tab}>
            <div className="an-span8">{currentState}</div>
            <div className="an-span4"><Panel title="Data Coverage"><Metrics columns={2} items={[{ label: 'Selected Period', value: 'Selected Range' }, { label: 'Observed Coverage', value: coverage == null ? null : `${show(coverage)} %` }, { label: 'Unknown Time', value: unknownSeconds ? `${show(unknownSeconds / 60)} min` : null }, { label: 'Live Source', value: live ? 'LIVE' : 'OFFLINE' }]}/></Panel></div>
            <div className="an-span12"><Timeline entries={entries} bounds={bounds}/></div>
            <div className="an-span6"><Trend title="Depth and Block Movement" data={trend} series={['wellDepth', 'bitDepth', 'blockPosition', 'blockSpeed']}/></div>
            <div className="an-span6">{npt}</div>
        </div>}
        {tab === 'Connections' && <div className="an-grid" role="tabpanel" aria-label={tab}>
            <div className="an-span12"><Panel title="Connections"><Note>ENGINEERING CONFIRMATION REQUIRED</Note><DataTable columns={['Metric', 'Status']} rows={[
                ['SLIPS_STAT encoding', 'SLIPS ENCODING CONFIRMATION REQUIRED'], ['Activity code mapping', 'ACTIVITY CODEBOOK CONFIRMATION REQUIRED'],
                ['Connection boundaries', 'VALIDATED EVENT BOUNDARIES REQUIRED'], ['Connection count / timing', 'NOT ENABLED'],
            ]}/></Panel></div>
            <div className="an-span6"><Trend title="Hook Load and Block Position" data={trend} series={['hookLoad', 'blockPosition']}/></div>
            <div className="an-span6"><Trend title="Rotary Torque and RPM" data={trend} series={['torque', 'rpm']}/></div>
        </div>}
        {tab === 'Tripping' && <div className="an-grid" role="tabpanel" aria-label={tab}>
            <div className="an-span8"><Trend title="Tripping Inputs" data={trend} series={['bitDepth', 'blockPosition', 'hookLoad', 'blockSpeed']}/></div>
            <div className="an-span4"><Panel title="Trip Analysis"><Note>Trip direction and state are shown only when directly observed.</Note><DataTable columns={['Measure', 'Status']} rows={[['Stand count', 'NOT FABRICATED'], ['Trip In / Out duration', 'VALIDATED STATE REQUIRED'], ['Average movement speed', 'HISTORICAL DATA REQUIRED']]}/></Panel></div>
        </div>}
        {tab === 'Time Distribution' && <div className="an-grid" role="tabpanel" aria-label={tab}>
            <div className="an-span6"><Distribution items={summary.distribution} title="Observed Time Distribution"/></div>
            <div className="an-span6"><Panel title="Period and Coverage"><Metrics columns={2} items={[{ label: 'Selected Period', value: 'Selected Range' }, { label: 'Observed Time', value: summary.totalSec ? `${show(summary.totalSec / 60)} min` : null }, { label: 'Unknown Time', value: unknownSeconds ? `${show(unknownSeconds / 60)} min` : null }, { label: 'Productive Time', value: null, note: 'Validated state classification required' }]}/><Note>Communication gaps remain UNKNOWN.</Note></Panel></div>
        </div>}
    </AnalyticsLayout>;
}
