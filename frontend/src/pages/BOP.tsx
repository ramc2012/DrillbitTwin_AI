import React, { useMemo, useState } from 'react';
import { AlertTriangle, ShieldAlert, Save, FileText, Calculator } from 'lucide-react';
import BopMonitoring from './BopMonitoring';

export default function BOP() {
    const [section, setSection] = useState('monitoring');

    // Form inputs for Well Control Kill Sheet
    const [sidpp, setSidpp] = useState(500);
    const [sicp, setSicp] = useState(750);
    const [originalMw, setOriginalMw] = useState(10);
    const [tvd, setTvd] = useState(10000);
    const [scr, setScr] = useState(600);
    const [casingShoeTvd, setCasingShoeTvd] = useState(4000);
    const [maxLot, setMaxLot] = useState(13.5);

    // Save calculation notification banner
    const [showSaveNotification, setShowSaveNotification] = useState(false);

    // Calculations based on Oilfield API RP 59 math formulas
    const kmw = useMemo(() => {
        const denom = 0.052 * tvd;
        if (denom === 0) return 0;
        return originalMw + (sidpp / denom);
    }, [originalMw, sidpp, tvd]);

    const increaseReq = useMemo(() => {
        return Math.max(0, kmw - originalMw);
    }, [kmw, originalMw]);

    const icp = useMemo(() => {
        return scr + sidpp;
    }, [scr, sidpp]);

    const fcp = useMemo(() => {
        if (originalMw === 0) return 0;
        return scr * (kmw / originalMw);
    }, [scr, kmw, originalMw]);

    const maasp = useMemo(() => {
        return (maxLot - originalMw) * 0.052 * casingShoeTvd;
    }, [maxLot, originalMw, casingShoeTvd]);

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
                                        <td class="val calc-val kmw-val">${kmw.toFixed(2)} ppg</td>
                                    </tr>
                                    <tr>
                                        <td>Increase Requirement</td>
                                        <td class="val" style="font-weight: bold; color: #16a34a;">+${increaseReq.toFixed(2)} ppg</td>
                                    </tr>
                                    <tr>
                                        <td>Initial Circulating Pressure (ICP)</td>
                                        <td class="val calc-val">${icp.toFixed(0)} psi</td>
                                    </tr>
                                    <tr>
                                        <td>Final Circulating Pressure (FCP)</td>
                                        <td class="val calc-val">${fcp.toFixed(0)} psi</td>
                                    </tr>
                                    <tr>
                                        <td>Max Allowable Surface Pressure (MAASP)</td>
                                        <td class="val" style="font-weight: bold; color: #d97706; font-size: 16px;">${maasp.toFixed(0)} psi</td>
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
                    onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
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

            <nav className="bop-sections" aria-label="Well Control sections">
                {[['monitoring', 'BOP Monitoring'], ['testing', 'BOP Pressure Testing'], ['kill', 'Kill Sheet']].map(([id, label]) =>
                    <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)}>{label}</button>)}
            </nav>
            {section !== 'kill' && <BopMonitoring section={section} />}
            {section === 'kill' && <div>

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
                                                    {kmw.toFixed(2)} <span className="text-xs font-bold text-red-500/80">ppg</span>
                                                </span>
                                            </div>
                                            <div className="text-right">
                                                <span className="block text-[8px] font-black text-slate-500 uppercase tracking-widest mb-1">
                                                    Increase Requirement
                                                </span>
                                                <span className="text-xs font-black text-slate-300">
                                                    +{increaseReq.toFixed(2)} ppg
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
                                                    {icp.toFixed(0)} <span className="text-[10px] font-bold text-cyan-400/80">psi</span>
                                                </span>
                                            </div>

                                            {/* FCP */}
                                            <div className="border-l-[4px] border-cyan-500 bg-[#0f172a]/60 rounded-r-xl border border-y border-r border-slate-800/40 p-3.5">
                                                <span className="block text-[8px] font-black text-slate-500 uppercase tracking-widest mb-1">
                                                    FCP (Final Circ. Press)
                                                </span>
                                                <span className="text-xl font-black text-cyan-400 font-sans tracking-tight">
                                                    {fcp.toFixed(0)} <span className="text-[10px] font-bold text-cyan-400/80">psi</span>
                                                </span>
                                            </div>
                                        </div>

                                        {/* MAASP */}
                                        <div className="border-l-[4px] border-yellow-500 bg-[#0f172a]/60 rounded-r-xl border border-y border-r border-slate-800/40 p-3.5">
                                            <span className="block text-[8px] font-black text-slate-500 uppercase tracking-widest mb-1">
                                                MAASP (Max Allowable Annular Surface Pressure)
                                            </span>
                                            <span className="text-xl font-black text-yellow-500 font-sans tracking-tight">
                                                {maasp.toFixed(0)} <span className="text-[10px] font-bold text-yellow-500/80">psi</span>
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

            </div>}
        </div>
    );
}
