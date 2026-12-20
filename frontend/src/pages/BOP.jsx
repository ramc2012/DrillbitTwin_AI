import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ShieldAlert, Save, FileText, Calculator } from 'lucide-react';
import { getRigData } from '../api';
import { formatPressure, readBarrierStatus, readLiveNumber } from '../bopStatus';

function parseInput(value) {
    if (value === '' || value === null || value === undefined) return null;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
}

function formatCalc(value, digits = 0) {
    return value == null || !Number.isFinite(value) ? '--' : value.toFixed(digits);
}

export default function BOP() {
    const [rigData, setRigData] = useState({});

    // Fetch live data every 2 seconds
    useEffect(() => {
        const fetchData = async () => {
            const live = await getRigData();
            setRigData(live || {});
        };

        fetchData();
        const liveInterval = setInterval(fetchData, 2000);
        return () => clearInterval(liveInterval);
    }, []);

    // Extract telemetry pressures and statuses
    const annularPressure = readLiveNumber(rigData, ['AnnularPressure', 'ANNULAR PRESSURE']);
    const accumulatorPressure = readLiveNumber(rigData, ['AccumulatorPressure', 'AccumulatorPress', 'AccumPressure', 'ACCUM PRESS']);
    const manifoldPressure = readLiveNumber(rigData, ['ManifoldPressure', 'ManifoldPress', 'MANIFOLD PRESS']);

    const annularStatus = readBarrierStatus(rigData, ['AnnularStatus', 'ANNULAR_STATUS']);
    const upperRamStatus = readBarrierStatus(rigData, ['PipeRamStatus', 'PipeRamUpperStatus', 'PIPE_RAM_UPPER_STATUS', 'PIPE_UPPER_STATUS']);
    const lowerRamStatus = readBarrierStatus(rigData, ['PipeRamLowerStatus', 'PIPE_RAM_LOWER_STATUS', 'PIPE_LOWER_STATUS']);
    const blindRamStatus = readBarrierStatus(rigData, ['BlindRamStatus', 'BLIND_RAM_STATUS', 'BLIND_STATUS']);

    // Kill-sheet inputs stay empty until the crew enters well values.
    const [sidpp, setSidpp] = useState('');
    const [sicp, setSicp] = useState('');
    const [originalMw, setOriginalMw] = useState('');
    const [tvd, setTvd] = useState('');
    const [scr, setScr] = useState('');
    const [casingShoeTvd, setCasingShoeTvd] = useState('');
    const [maxLot, setMaxLot] = useState('');

    // Save calculation notification banner
    const [showSaveNotification, setShowSaveNotification] = useState(false);

    // Calculations based on Oilfield API RP 59 math formulas
    const sidppN = parseInput(sidpp);
    const originalMwN = parseInput(originalMw);
    const tvdN = parseInput(tvd);
    const scrN = parseInput(scr);
    const casingShoeTvdN = parseInput(casingShoeTvd);
    const maxLotN = parseInput(maxLot);

    const kmw = useMemo(() => {
        if (sidppN == null || originalMwN == null || tvdN == null || tvdN === 0) return null;
        return originalMwN + (sidppN / (0.052 * tvdN));
    }, [originalMwN, sidppN, tvdN]);

    const increaseReq = useMemo(() => {
        if (kmw == null || originalMwN == null) return null;
        return Math.max(0, kmw - originalMwN);
    }, [kmw, originalMwN]);

    const icp = useMemo(() => {
        if (scrN == null || sidppN == null) return null;
        return scrN + sidppN;
    }, [scrN, sidppN]);

    const fcp = useMemo(() => {
        if (scrN == null || kmw == null || originalMwN == null || originalMwN === 0) return null;
        return scrN * (kmw / originalMwN);
    }, [scrN, kmw, originalMwN]);

    const maasp = useMemo(() => {
        if (maxLotN == null || originalMwN == null || casingShoeTvdN == null) return null;
        return (maxLotN - originalMwN) * 0.052 * casingShoeTvdN;
    }, [maxLotN, originalMwN, casingShoeTvdN]);

    // Handle saving calculations snapshot to local storage
    const handleSave = () => {
        const calcData = {
            timestamp: new Date().toISOString(),
            inputs: { sidpp, sicp, originalMw, tvd, scr, casingShoeTvd, maxLot },
            calculations: { kmw, increaseReq, icp, fcp, maasp }
        };
        const saved = JSON.parse(localStorage.getItem('well_kill_calculations') || '[]');
        saved.unshift(calcData);
        localStorage.setItem('well_kill_calculations', JSON.stringify(saved.slice(0, 20)));

        setShowSaveNotification(true);
        setTimeout(() => {
            setShowSaveNotification(false);
        }, 3000);
    };

    // Handle exporting print preview sheet in new window
    const handlePrint = () => {
        const printWindow = window.open('', '_blank');
        printWindow.document.write(`
            <html>
                <head>
                    <title>Well Control Kill Sheet (API RP 59)</title>
                    <style>
                        body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 40px; color: #1e293b; background: #f8fafc; }
                        .container { max-width: 800px; margin: 0 auto; background: #ffffff; padding: 30px; border-radius: 12px; box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1); }
                        h1 { color: #1e3a8a; font-size: 24px; font-weight: 800; border-bottom: 3px solid #3b82f6; padding-bottom: 12px; margin-bottom: 20px; text-transform: uppercase; }
                        .info-grid { display: grid; grid-template-cols: 1fr 1fr; gap: 20px; margin-bottom: 30px; }
                        .card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; background: #f8fafc; }
                        .card h3 { font-size: 14px; text-transform: uppercase; color: #64748b; margin-top: 0; margin-bottom: 12px; letter-spacing: 0.05em; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
                        table { width: 100%; border-collapse: collapse; }
                        td { padding: 8px 0; font-size: 14px; }
                        td.val { text-align: right; font-weight: bold; color: #0f172a; }
                        .calc-val { font-size: 20px; font-weight: 800; color: #2563eb; }
                        .kmw-val { color: #dc2626; }
                        .footer { margin-top: 40px; border-top: 1px solid #e2e8f0; padding-top: 15px; font-size: 11px; color: #94a3b8; text-align: center; }
                    </style>
                </head>
                <body>
                    <div class="container">
                        <h1>Well Control Kill Sheet</h1>
                        <div style="font-size: 13px; color: #64748b; margin-bottom: 25px;">
                            <strong>Reference Standard:</strong> API RP 59<br/>
                            <strong>Generated Date/Time:</strong> ${new Date().toLocaleString()}
                        </div>
                        
                        <div class="info-grid">
                            <div class="card">
                                <h3>Input Parameters</h3>
                                <table>
                                    <tr><td>Shut-In Drill Pipe Pressure (SIDPP)</td><td class="val">${sidpp} psi</td></tr>
                                    <tr><td>Shut-In Casing Pressure (SICP)</td><td class="val">${sicp} psi</td></tr>
                                    <tr><td>Original Mud Weight</td><td class="val">${originalMw} ppg</td></tr>
                                    <tr><td>True Vertical Depth (TVD)</td><td class="val">${tvd} ft</td></tr>
                                    <tr><td>Pump Pressure @ SCR</td><td class="val">${scr} psi</td></tr>
                                    <tr><td>Casing Shoe TVD</td><td class="val">${casingShoeTvd} ft</td></tr>
                                    <tr><td>Max Allowable Leak-off (Max LOT)</td><td class="val">${maxLot} ppg</td></tr>
                                </table>
                            </div>

                            <div class="card">
                                <h3>Calculated Outputs</h3>
                                <table>
                                    <tr>
                                        <td>Kill Mud Weight (KMW)</td>
                                        <td class="val calc-val kmw-val">${formatCalc(kmw, 2)} ppg</td>
                                    </tr>
                                    <tr>
                                        <td>Increase Requirement</td>
                                        <td class="val" style="font-weight: bold; color: #16a34a;">${increaseReq == null ? '--' : `+${increaseReq.toFixed(2)}`} ppg</td>
                                    </tr>
                                    <tr>
                                        <td>Initial Circulating Pressure (ICP)</td>
                                        <td class="val calc-val">${formatCalc(icp, 0)} psi</td>
                                    </tr>
                                    <tr>
                                        <td>Final Circulating Pressure (FCP)</td>
                                        <td class="val calc-val">${formatCalc(fcp, 0)} psi</td>
                                    </tr>
                                    <tr>
                                        <td>Max Allowable Surface Pressure (MAASP)</td>
                                        <td class="val" style="font-weight: bold; color: #d97706; font-size: 16px;">${formatCalc(maasp, 0)} psi</td>
                                    </tr>
                                </table>
                            </div>
                        </div>

                        <div class="footer">
                            Drillbit Twin Well Control Dashboard HMI • Technical Reference Record
                        </div>
                    </div>
                    <script>
                        window.onload = function() {
                            window.print();
                            window.close();
                        }
                    </script>
                </body>
            </html>
        `);
        printWindow.document.close();
    };

    // Map Ram variables
    const isAnnularClosed = annularStatus === 'CLOSED';
    const isPipeClosed = upperRamStatus === 'CLOSED';
    const isBlindClosed = blindRamStatus === 'CLOSED';
    const isShearClosed = lowerRamStatus === 'CLOSED'; // Using lowerRamStatus for simulated Shear Ram status

    // Colors for schematic representation
    const annularColor = isAnnularClosed ? '#ef4444' : '#475569';
    const pipeColor = isPipeClosed ? '#ef4444' : '#475569';
    const blindColor = isBlindClosed ? '#ef4444' : '#475569';
    const shearColor = isShearClosed ? '#ef4444' : '#475569';

    const annularFill = isAnnularClosed ? 'rgba(239, 68, 68, 0.15)' : '#1e293b';
    const pipeFill = isPipeClosed ? 'rgba(239, 68, 68, 0.15)' : '#1e293b';
    const blindFill = isBlindClosed ? 'rgba(239, 68, 68, 0.15)' : '#1e293b';
    const shearFill = isShearClosed ? 'rgba(239, 68, 68, 0.15)' : '#1e293b';

    const annularTextColor = isAnnularClosed ? '#f87171' : '#94a3b8';
    const pipeTextColor = isPipeClosed ? '#f87171' : '#94a3b8';
    const blindTextColor = isBlindClosed ? '#f87171' : '#94a3b8';
    const shearTextColor = isShearClosed ? '#f87171' : '#94a3b8';

    // Helper to render outlined input fields with overlapping labels
    const renderInputField = (label, value, onChange, placeholder = '') => {
        return (
            <div className="relative mt-4 border border-slate-700/60 rounded-lg px-3 py-2 bg-slate-900/40 focus-within:border-[#38bdf8] transition-colors">
                <label className="absolute -top-2 left-2 bg-[#121c30] px-1.5 text-[9px] text-slate-400 font-extrabold uppercase tracking-widest">
                    {label}
                </label>
                <input
                    type="number"
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    placeholder={placeholder}
                    className="w-full bg-transparent text-white font-black text-sm outline-none border-none p-0 focus:ring-0"
                />
            </div>
        );
    };

    return (
        <div className="w-full h-full flex flex-col bg-[#0B1120] p-6 text-white overflow-y-auto custom-scrollbar">
            {/* Save Notification Toast */}
            {showSaveNotification && (
                <div className="fixed top-6 right-6 z-50 bg-emerald-500 text-white font-bold px-4 py-3 rounded-lg shadow-2xl flex items-center gap-2 animate-in fade-in slide-in-from-top-4 duration-300">
                    <ShieldAlert size={16} />
                    <span>Calculation snapshot saved successfully!</span>
                </div>
            )}

            {/* Dashboard Header Title */}
            <div className="shrink-0 flex items-center justify-between mb-6">
                <h1 className="text-3xl font-extrabold tracking-tight text-white uppercase">
                    Well Control & BOP
                </h1>
            </div>

            {/* Main Content Layout Grid */}
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                
                {/* Column 1: Stack Schematic & Status (30% width on large screens) */}
                <div className="lg:col-span-1">
                    <div className="bg-[#121c30] border border-slate-800 rounded-[20px] p-6 shadow-2xl">
                        <div className="flex items-start justify-between">
                            
                            {/* Left Side: SVG Schematic */}
                            <div className="w-[45%] flex justify-center">
                                <svg viewBox="0 0 160 390" className="w-full max-w-[150px] h-auto">
                                    {/* Drill String */}
                                    <rect x="76" y="0" width="8" height="380" fill="#475569" opacity="0.6" />
                                    
                                    {/* 1. ANNULAR */}
                                    <polygon points="40,20 120,20 110,65 50,65" fill={annularFill} stroke={annularColor} strokeWidth="2.5" />
                                    <text x="80" y="47" textAnchor="middle" fill={annularTextColor} fontSize="9" fontWeight="900">ANNULAR</text>
                                    
                                    {/* Connector */}
                                    <line x1="80" y1="65" x2="80" y2="95" stroke="#475569" strokeWidth="4" />
                                    
                                    {/* 2. PIPE RAM */}
                                    <rect x="30" y="95" width="100" height="55" rx="6" fill={pipeFill} stroke={pipeColor} strokeWidth="2.5" />
                                    <text x="80" y="128" textAnchor="middle" fill={pipeTextColor} fontSize="9" fontWeight="900">PIPE RAM</text>
                                    
                                    {/* Connector */}
                                    <line x1="80" y1="150" x2="80" y2="180" stroke="#475569" strokeWidth="4" />
                                    
                                    {/* 3. BLIND RAM */}
                                    <rect x="30" y="180" width="100" height="55" rx="6" fill={blindFill} stroke={blindColor} strokeWidth="2.5" />
                                    <text x="80" y="213" textAnchor="middle" fill={blindTextColor} fontSize="9" fontWeight="900">BLIND RAM</text>
                                    
                                    {/* Connector */}
                                    <line x1="80" y1="235" x2="80" y2="265" stroke="#475569" strokeWidth="4" />
                                    
                                    {/* 4. SHEAR RAM */}
                                    <rect x="30" y="265" width="100" height="55" rx="6" fill={shearFill} stroke={shearColor} strokeWidth="2.5" />
                                    <text x="80" y="298" textAnchor="middle" fill={shearTextColor} fontSize="9" fontWeight="900">SHEAR RAM</text>
                                    
                                    {/* Connector */}
                                    <line x1="80" y1="320" x2="80" y2="340" stroke="#475569" strokeWidth="4" />
                                    
                                    {/* Base flange */}
                                    <polygon points="50,340 110,340 120,380 40,380" fill="#1e293b" stroke="#475569" strokeWidth="2.5" />
                                </svg>
                            </div>

                            {/* Right Side: RAM Status & System Pressure readout */}
                            <div className="w-[50%] flex flex-col justify-between h-[390px] pl-4 border-l border-slate-800/40">
                                <div>
                                    <h3 className="text-xs font-extrabold text-slate-400 tracking-wider uppercase mb-1">RAM STATUS</h3>
                                    <div className="w-full h-[1px] bg-slate-800 mb-4" />
                                    
                                    <div className="space-y-4">
                                        {[
                                            { label: 'ANNULAR PREVENTER', status: annularStatus, isClosed: isAnnularClosed },
                                            { label: 'PIPE RAMS', status: upperRamStatus, isClosed: isPipeClosed },
                                            { label: 'BLIND RAMS', status: blindRamStatus, isClosed: isBlindClosed },
                                            { label: 'SHEAR RAMS', status: lowerRamStatus, isClosed: isShearClosed },
                                        ].map((ram, i) => (
                                            <div key={i} className="flex items-center justify-between gap-2">
                                                <div className="flex items-center">
                                                <div className={`w-3.5 h-3.5 rounded-full border-2 mr-3 flex items-center justify-center transition-colors duration-300 ${ram.isClosed ? 'border-red-500 bg-red-500/10' : 'border-slate-600'}`}>
                                                    {ram.isClosed && <div className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />}
                                                </div>
                                                <span className={`text-[9px] font-black uppercase tracking-wider transition-colors duration-300 ${ram.isClosed ? 'text-red-400' : 'text-slate-400'}`}>
                                                    {ram.label}
                                                </span>
                                                </div>
                                                <span className={`text-[9px] font-black uppercase ${ram.status === 'CLOSED' ? 'text-red-400' : ram.status === 'OPEN' ? 'text-emerald-400' : 'text-amber-300'}`}>{ram.status}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                {/* SYSTEM PRESSURE Box */}
                                <div className="bg-[#0f172a]/60 border border-slate-800/60 rounded-xl p-4 flex flex-col items-start justify-center">
                                    <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">SYSTEM PRESSURE</span>
                                    <span className="text-3xl font-black text-cyan-400 font-sans tracking-tight">{ formatPressure(accumulatorPressure, 0) }</span>
                                    <span className="text-xs text-cyan-400 font-bold uppercase tracking-wider mt-1">psi</span>
                                </div>
                            </div>

                        </div>
                    </div>
                </div>

                {/* Column 2 & 3: Pressure Stats & Kill Sheet (70% width on large screens) */}
                <div className="lg:col-span-2 space-y-6">
                    
                    {/* Stat Cards Row */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                        
                        {/* 1. ANNULAR Stat Card */}
                        <div className="bg-[#121c30] border border-slate-800 rounded-[20px] p-6 shadow-lg border-l-4 border-l-[#00b4d8]">
                            <span className="block text-[10px] font-extrabold text-slate-400 uppercase tracking-widest mb-2">
                                ANNULAR PRESSURE
                            </span>
                            <div className="flex items-baseline gap-2">
                                <span className="text-4xl font-black text-white font-sans tracking-tight">
                                    {formatPressure(annularPressure, 0)}
                                </span>
                                <span className="text-xs font-bold text-[#00b4d8] uppercase tracking-wider">
                                    psi
                                </span>
                            </div>
                        </div>

                        {/* 2. MANIFOLD Stat Card */}
                        <div className="bg-[#121c30] border border-slate-800 rounded-[20px] p-6 shadow-lg border-l-4 border-l-[#8338ec]">
                            <span className="block text-[10px] font-extrabold text-slate-400 uppercase tracking-widest mb-2">
                                MANIFOLD PRESSURE
                            </span>
                            <div className="flex items-baseline gap-2">
                                <span className="text-4xl font-black text-white font-sans tracking-tight">
                                    {formatPressure(manifoldPressure, 0)}
                                </span>
                                <span className="text-xs font-bold text-[#8338ec] uppercase tracking-wider">
                                    psi
                                </span>
                            </div>
                        </div>

                        {/* 3. ACCUMULATOR Stat Card */}
                        <div className="bg-[#121c30] border border-slate-800 rounded-[20px] p-6 shadow-lg border-l-4 border-l-[#ff006e]">
                            <span className="block text-[10px] font-extrabold text-slate-400 uppercase tracking-widest mb-2">
                                ACCUMULATOR PRESSURE
                            </span>
                            <div className="flex items-baseline gap-2">
                                <span className="text-4xl font-black text-white font-sans tracking-tight">
                                    {formatPressure(accumulatorPressure, 0)}
                                </span>
                                <span className="text-xs font-bold text-[#ff006e] uppercase tracking-wider">
                                    psi
                                </span>
                            </div>
                        </div>

                    </div>

                    {/* API RP 59 Well Control Kill Sheet */}
                    <div className="bg-[#121c30] border border-slate-800 rounded-[20px] p-6 shadow-2xl">
                        
                        {/* Kill Sheet Header */}
                        <div className="flex items-center gap-2.5 mb-6 border-b border-slate-800/40 pb-4">
                            <Calculator className="text-amber-500 shrink-0" size={20} />
                            <h2 className="text-base font-extrabold tracking-wide uppercase text-white">
                                Well Control Kill Sheet (API RP 59)
                            </h2>
                        </div>

                        {/* Kill Sheet Grid */}
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
                            
                            {/* Left Side: Inputs */}
                            <div className="md:col-span-6">
                                <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-2">
                                    INPUT DATA
                                </h3>
                                <div className="grid grid-cols-2 gap-x-4">
                                    <div className="col-span-1">
                                        {renderInputField('SIDPP (psi)', sidpp, setSidpp)}
                                        {renderInputField('Original Mud Weight (ppg)', originalMw, setOriginalMw)}
                                        {renderInputField('Pump Pressure @ SCR (psi)', scr, setScr)}
                                        {renderInputField('Max LOT (ppg)', maxLot, setMaxLot)}
                                    </div>
                                    <div className="col-span-1">
                                        {renderInputField('SICP (psi)', sicp, setSicp)}
                                        {renderInputField('True Vertical Depth (ft)', tvd, setTvd)}
                                        {renderInputField('Casing Shoe TVD (ft)', casingShoeTvd, setCasingShoeTvd)}
                                    </div>
                                </div>
                            </div>

                            {/* Right Side: Outputs */}
                            <div className="md:col-span-6 flex flex-col justify-between">
                                <div>
                                    <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-4">
                                        CALCULATED DATA
                                    </h3>
                                    
                                    <div className="space-y-4">
                                        
                                        {/* Kill Mud Weight (KMW) */}
                                        <div className="border-l-[4px] border-red-500 bg-[#0f172a]/60 rounded-r-xl border border-y border-r border-slate-800/40 p-4 flex items-center justify-between">
                                            <div>
                                                <span className="block text-[8px] font-black text-slate-500 uppercase tracking-widest mb-1">
                                                    KILL MUD WEIGHT (KMW)
                                                </span>
                                                <span className="text-2xl font-black text-red-500 font-sans tracking-tight">
                                                    {formatCalc(kmw, 2)} <span className="text-xs font-bold text-red-500/80">ppg</span>
                                                </span>
                                            </div>
                                            <div className="text-right">
                                                <span className="block text-[8px] font-black text-slate-500 uppercase tracking-widest mb-1">
                                                    Increase Requirement
                                                </span>
                                                <span className="text-xs font-black text-slate-300">
                                                    {increaseReq == null ? '--' : `+${increaseReq.toFixed(2)} ppg`}
                                                </span>
                                            </div>
                                        </div>

                                        {/* ICP & FCP row */}
                                        <div className="grid grid-cols-2 gap-4">
                                            {/* ICP */}
                                            <div className="border-l-[4px] border-cyan-500 bg-[#0f172a]/60 rounded-r-xl border border-y border-r border-slate-800/40 p-3.5">
                                                <span className="block text-[8px] font-black text-slate-500 uppercase tracking-widest mb-1">
                                                    ICP (Initial Circ. Press)
                                                </span>
                                                <span className="text-xl font-black text-cyan-400 font-sans tracking-tight">
                                                    {formatCalc(icp, 0)} <span className="text-[10px] font-bold text-cyan-400/80">psi</span>
                                                </span>
                                            </div>

                                            {/* FCP */}
                                            <div className="border-l-[4px] border-cyan-500 bg-[#0f172a]/60 rounded-r-xl border border-y border-r border-slate-800/40 p-3.5">
                                                <span className="block text-[8px] font-black text-slate-500 uppercase tracking-widest mb-1">
                                                    FCP (Final Circ. Press)
                                                </span>
                                                <span className="text-xl font-black text-cyan-400 font-sans tracking-tight">
                                                    {formatCalc(fcp, 0)} <span className="text-[10px] font-bold text-cyan-400/80">psi</span>
                                                </span>
                                            </div>
                                        </div>

                                        {/* MAASP */}
                                        <div className="border-l-[4px] border-yellow-500 bg-[#0f172a]/60 rounded-r-xl border border-y border-r border-slate-800/40 p-3.5">
                                            <span className="block text-[8px] font-black text-slate-500 uppercase tracking-widest mb-1">
                                                MAASP (Max Allowable Annular Surface Pressure)
                                            </span>
                                            <span className="text-xl font-black text-yellow-500 font-sans tracking-tight">
                                                {formatCalc(maasp, 0)} <span className="text-[10px] font-bold text-yellow-500/80">psi</span>
                                            </span>
                                            <span className="block text-[7.5px] font-extrabold text-slate-400 uppercase tracking-wider mt-1">
                                                DO NOT EXCEED during kill operation
                                            </span>
                                        </div>

                                    </div>
                                </div>

                                {/* Action Buttons */}
                                <div className="flex justify-end gap-3 mt-6">
                                    <button
                                        onClick={handlePrint}
                                        className="border border-slate-700/80 text-slate-300 hover:bg-[#1f2d48] hover:text-white px-5 py-2.5 rounded-lg text-[10px] font-black tracking-widest uppercase transition-all flex items-center gap-2"
                                    >
                                        <FileText size={14} />
                                        PRINT / EXPORT
                                    </button>
                                    <button
                                        onClick={handleSave}
                                        className="bg-blue-600 text-white hover:bg-blue-500 px-5 py-2.5 rounded-lg text-[10px] font-black tracking-widest uppercase transition-all flex items-center gap-2"
                                    >
                                        <Save size={14} />
                                        SAVE CALCULATION
                                    </button>
                                </div>

                            </div>

                        </div>
                    </div>

                </div>

            </div>
        </div>
    );
}
