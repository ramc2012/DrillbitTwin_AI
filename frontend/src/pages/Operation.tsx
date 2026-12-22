import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getRigHistory } from '../api';
import { useRealtimeData } from '../hooks/useRealtimeData';
import BOP from './BOP';
import FishingDashboard, { historyFields } from './FishingDashboard';

const STORAGE_KEY = 'operation_fishing_review_v1';

const RANGE_OPTIONS = [
    { id: '-1m', label: '1m' },
    { id: '-5m', label: '5m' },
    { id: '-10m', label: '10m' },
    { id: '-15m', label: '15m' },
    { id: '-30m', label: '30m' },
    { id: '-1h', label: '1h' },
    { id: '-6h', label: '6h' },
    { id: '-12h', label: '12h' },
];


export default function Operation() {
    const { data, connectionStatus } = useRealtimeData({ pollingInterval: 2000 });
    const [searchParams] = useSearchParams();
    const [history, setHistory] = useState([]);
    const [pageState, setPageState] = useState(() => {
        let savedState = null;
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) savedState = JSON.parse(raw);
        } catch {
            // ignore parse errors
        }

        const urlTab = searchParams.get('tab');
        const defaultState = {
            activeTab: 'bop',
            range: '-12h',
            fishingSettings: {
                stringWeight: '',
                tensileLimit: '',
                fishTop: '',
            },
        };

        const finalState = savedState ? { ...defaultState, ...savedState } : defaultState;
        if (urlTab === 'bop' || urlTab === 'fishing') {
            finalState.activeTab = urlTab;
        }
        return finalState;
    });

    useEffect(() => {
        const tab = searchParams.get('tab');
        if (tab === 'bop' || tab === 'fishing') {
            setPageState((prev) => (prev.activeTab === tab ? prev : { ...prev, activeTab: tab }));
        }
    }, [searchParams]);

  useEffect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(pageState)); }, [pageState]);

    const fetchHistory = async (selectedRange = pageState.range) => {
        const rows = await getRigHistory(selectedRange, historyFields);
        setHistory(rows || []);
    };

    useEffect(() => {
        if (pageState.activeTab === 'fishing') {
            fetchHistory(pageState.range);
        }
    }, [pageState.activeTab, pageState.range]);

    const setRange = (range) => setPageState((prev) => ({ ...prev, range }));
    const setFishingSettings = (updater) =>
        setPageState((prev) => ({
            ...prev,
            fishingSettings: typeof updater === 'function' ? updater(prev.fishingSettings || {}) : updater,
        }));

    return (
        <div className="min-h-full bg-[#141c31] px-3 py-4 text-white">
            <div className="mx-auto max-w-[1880px]">
                {pageState.activeTab === 'bop' && <BOP />}
                {pageState.activeTab === 'fishing' && (
                    <FishingDashboard
                        ranges={RANGE_OPTIONS}
                        live={data || {}}
                        history={history}
                        range={pageState.range}
                        onRangeChange={setRange}
                        onRefresh={() => fetchHistory(pageState.range)}
                        settings={pageState.fishingSettings}
                        setSettings={setFishingSettings}
                        connectionStatus={connectionStatus}
                    />
                )}
            </div>
        </div>
    );
}
