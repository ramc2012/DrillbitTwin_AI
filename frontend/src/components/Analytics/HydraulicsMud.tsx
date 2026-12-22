import React, { useState } from 'react';
import { AnalyticsLayout, Panel } from './AnalyticsLayout';
import { AnalyticsTabs, ColumnChart, DataTable, Metrics, Note, Trend, show } from './AnalyticsWidgets';
import useAnalyticsData from './useAnalyticsData';
import { downsampleTrend } from './analyticsData';

export default function HydraulicsMud() {
    const [tab, setTab] = useState('Overview');
    const { values, trend, live, lastSourceData, gto }: any = useAnalyticsData();
    const chartTrend = downsampleTrend(trend);
    const current = <Panel title="Circulation Context"><Metrics columns={4} values={values} items={['spp', 'pump1', 'pump2', 'spm', 'flowIn', 'returnFlow', 'tankVolume', { label: 'Trip Tank', value: values.tank4, unit: 'm3' }]}/><Note>FLOW_IN is gpm. RETURN FLOW is a percent indicator; they are not subtracted.</Note></Panel>;
    const tanks = [1, 2, 3].map(index => ({ name: `Tank ${index}`, value: values[`tank${index}`] })).concat([{ name: 'Trip Tank', value: values.tank4 }]);
    return <AnalyticsLayout title="Hydraulics & Mud" subtitle="What is changing in circulation, pressure and surface mud volumes?" live={live} lastSourceData={lastSourceData} gto={gto}>
        <AnalyticsTabs items={['Overview', 'Circulation', 'Mud Volume'] } value={tab} onChange={setTab}/>
        {tab === 'Overview' && <div className="an-grid" role="tabpanel" aria-label={tab}>
            <div className="an-span12">{current}</div>
            <div className="an-span8"><Trend title="Circulation Trend (Selected Range)" data={chartTrend} series={['spp', 'spm', 'flowIn', 'returnFlow']}/></div>
            <div className="an-span4"><Panel title="Volume Status"><Metrics columns={2} values={values} items={['tankVolume', 'tank1', 'tank2', 'tank3', { label: 'Trip Tank', value: values.tank4, unit: 'm3' }]}/><Note>Trip Tank is displayed separately and is not included in active volume.</Note></Panel></div>
            <div className="an-span6"><Trend title="SPP vs SPM" data={chartTrend.filter(row => row.spp != null && row.spm != null)} xKey="spp" series={[{ key: 'spm', label: 'SPM', unit: 'spm' }]}/></div>
            <div className="an-span6"><Trend title="SPP vs Flow In" data={chartTrend.filter(row => row.spp != null && row.flowIn != null)} xKey="spp" series={[{ key: 'flowIn', label: 'Flow In', unit: 'gpm' }]}/></div>
        </div>}
        {tab === 'Circulation' && <div className="an-grid" role="tabpanel" aria-label={tab}>
            <div className="an-span12"><Trend title="SPP, Pump Speed, Flow In and Return Indicator" data={chartTrend} series={['spp', 'spm', 'flowIn', 'returnFlow']}/></div>
            <div className="an-span6"><Trend title="SPP vs SPM" data={chartTrend.filter(row => row.spp != null && row.spm != null)} xKey="spp" series={[{ key: 'spm', label: 'SPM', unit: 'spm' }]}/></div>
            <div className="an-span6"><Trend title="SPP vs Flow In" data={chartTrend.filter(row => row.spp != null && row.flowIn != null)} xKey="spp" series={[{ key: 'flowIn', label: 'Flow In', unit: 'gpm' }]}/></div>
            <div className="an-span12"><Note>Flow In & Return Indicator are presented with separate units. No volumetric imbalance, kick or loss calculation is enabled.</Note></div>
        </div>}
        {tab === 'Mud Volume' && <div className="an-grid" role="tabpanel" aria-label={tab}>
            <div className="an-span4"><ColumnChart title="Current Surface Volumes" unit="m3" data={tanks}/></div>
            <div className="an-span8"><Trend title="Tank and Trip Tank Trends" data={chartTrend} series={['tank1', 'tank2', 'tank3', 'tank4', 'tankVolume']}/></div>
            <div className="an-span12"><Panel title="Volume Calculations"><DataTable columns={['Calculation', 'Status']} rows={[
                ['Measured TOTAL_VOL', values.tankVolume == null ? 'SOURCE TAG REQUIRED' : `${show(values.tankVolume)} m3`],
                ['Active volume deviation', 'CONFIGURATION REQUIRED'], ['Gain / Loss', 'UNIT/CALIBRATION CONFIRMATION REQUIRED'], ['Trip Tank membership', 'CONFIGURATION REQUIRED'],
            ]}/></Panel></div>
        </div>}
    </AnalyticsLayout>;
}
