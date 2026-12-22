import React, { useState, useEffect } from 'react';
import { X, CheckCircle, StopCircle, LayoutPanelTop, Download, CalendarDays, ChevronDown } from 'lucide-react';
import { getActiveWell, createWell, endWell, exportWellData } from '../api';

const modalInputClass = "w-full h-[60px] rounded-md border border-slate-600/40 bg-[#11192b] px-5 text-[17px] text-slate-100 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none focus:ring-0";
const modalTextAreaClass = "w-full rounded-md border border-slate-600/40 bg-[#11192b] px-5 py-4 text-[17px] text-slate-100 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none focus:ring-0 resize-none";
const floatingLabelClass = "absolute -top-3 left-4 z-10 inline-flex bg-[#2b3548] px-2 text-[13px] font-medium text-sky-400";
const selectWrapClass = "relative";
const serviceTypes = [
    'Drilling',
    'Workover',
    'Completion',
    'Fishing',
    'Well Control',
    'Cementing',
    'Logging',
    'Testing',
];

export default function WellManagementModal({ isOpen, onClose, onWellChanged }: { isOpen?: any; onClose?: (...args: any[]) => void; onWellChanged?: (...args: any[]) => void }) {
    const [activeWell, setActiveWell] = useState(null);
    const [loading, setLoading] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [form, setForm] = useState({
        name: '',
        api_number: '',
        field: '',
        operator: 'NOV',
        rig: '',
        location: '',
        country: '',
        serviceType: '',
        jobNo: '',
        plannedTdM: '',
        companyMan: '',
        toolpusher: '',
        spudDate: '',
        objective: '',
        description: '',
    });

    const fetchWell = async () => {
        setLoading(true);
        try {
            const well = await getActiveWell();
            setActiveWell(well);
            if (!well) {
                const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
                const randName = Math.floor(100 + Math.random() * 900);
                const randApi1 = Math.floor(100 + Math.random() * 900);
                const randApi2 = Math.floor(10000 + Math.random() * 90000);
                setForm({
                    name: `WELL-${today}-${randName}`,
                    api_number: `42-${randApi1}-${randApi2}`,
                    field: '',
                    operator: 'NOV',
                    rig: '',
                    location: '',
                    country: '',
                    serviceType: '',
                    jobNo: '',
                    plannedTdM: '',
                    companyMan: '',
                    toolpusher: '',
                    spudDate: '',
                    objective: '',
                    description: 'Auto-generated drilling operation'
                });
            }
        } catch (err) {
            console.error('Failed to fetch active well:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (isOpen) {
            fetchWell();
        }
    }, [isOpen]);

    const handleCreate = async (e) => {
        e.preventDefault();
        try {
            await createWell(form);
            setForm({
                name: '',
                api_number: '',
                field: '',
                operator: 'NOV',
                rig: '',
                location: '',
                country: '',
                serviceType: '',
                jobNo: '',
                plannedTdM: '',
                companyMan: '',
                toolpusher: '',
                spudDate: '',
                objective: '',
                description: '',
            });
            await fetchWell();
            if (onWellChanged) onWellChanged();
            alert("New well created and activated successfully.");
        } catch (err) {
            const msg = err.response?.data?.detail || "Failed to start well. Ensure no other well is active.";
            alert(msg);
        }
    };

    const handleExport = async () => {
        if (!activeWell) return;
        setExporting(true);
        try {
            const success = await exportWellData(activeWell.id);
            if (success) {
                alert("Well data exported successfully.");
            } else {
                alert("Failed to export well data. There might be no data for this well.");
            }
        } catch (err) {
            console.error("Export error:", err);
            alert("An error occurred during export.");
        } finally {
            setExporting(false);
        }
    };

    const [autoExport, setAutoExport] = useState(true);

    const handleEnd = async () => {
        if (!activeWell) return;
        
        let confirmMsg = `Are you sure you want to end the current active well '${activeWell.name}'?\n\nAll telemetry data for this well will be PERMANENTLY DELETED.`;
        if (autoExport) {
            confirmMsg += `\n\nThe data will be exported as an Excel file before deletion.`;
        }
        
        if (confirm(confirmMsg)) {
            try {
                if (autoExport) {
                    setExporting(true);
                    const success = await exportWellData(activeWell.id);
                    setExporting(false);
                    if (!success) {
                        if (!confirm("Data export failed or no data was found. Continue with ending the well and deleting data anyway?")) {
                            return;
                        }
                    }
                }

                await endWell(activeWell.id);
                await fetchWell();
                if (onWellChanged) onWellChanged();
                alert("Well ended and data purged successfully.");
            } catch (err) {
                setExporting(false);
                alert("Failed to end the well.");
            }
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-md px-4">
            <div className="relative w-[min(1320px,calc(100vw-40px))] max-h-[92vh] overflow-hidden rounded-2xl border border-slate-500/20 bg-[#2b3548] shadow-2xl animate-in fade-in zoom-in duration-200">
                {/* Header */}
                <div className="bg-white/5 px-6 py-4 border-b border-nov-border flex items-center justify-between">
                    <h2 className="text-lg font-black text-white flex items-center gap-2 tracking-tight">
                        <LayoutPanelTop className="text-nov-accent" size={20} />
                        WELL MANAGEMENT
                    </h2>
                    <button 
                        onClick={onClose}
                        className="p-2 hover:bg-white/10 rounded-full text-gray-400 hover:text-white transition-colors"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Content */}
                <div className="max-h-[calc(92vh-72px)] overflow-y-auto px-9 pb-5 pt-7 [scrollbar-color:rgba(226,232,240,0.38)_transparent] [scrollbar-width:thin]">
                    {loading ? (
                        <div className="py-12 text-center text-gray-500 animate-pulse font-bold tracking-widest text-xs">
                            LOADING WELL DATA...
                        </div>
                    ) : activeWell ? (
                        <div className="flex flex-col items-center">
                            <div className="w-16 h-16 bg-green-500/20 rounded-full flex items-center justify-center mb-4 border border-green-500/30">
                                <CheckCircle size={32} className="text-green-500" />
                            </div>
                            <h3 className="text-xl font-black text-white mb-1">{activeWell.name}</h3>
                            <p className="text-xs text-gray-400 font-bold uppercase tracking-widest mb-8">
                                API: {activeWell.api_number}
                            </p>
                            
                            <div className="w-full bg-blue-500/5 border border-blue-500/10 rounded-xl p-6 mb-8 text-center">
                                <p className="text-sm text-blue-300 font-medium leading-relaxed">
                                    A drilling operation is currently active. <br/>
                                    <strong>Ending this well will permanently delete all telemetry logs.</strong><br/>
                                    Please export the data before ending the well.
                                </p>
                            </div>

                            <div className="w-full flex flex-col gap-3">
                                <button 
                                    onClick={handleExport}
                                    disabled={exporting}
                                    className={`w-full flex items-center justify-center gap-3 py-4 rounded-xl font-black text-sm transition-all shadow-xl uppercase tracking-widest ${
                                        exporting 
                                        ? 'bg-green-600/50 text-white/70 cursor-not-allowed' 
                                        : 'bg-green-600 hover:bg-green-500 text-white shadow-green-600/20 active:scale-95'
                                    }`}
                                >
                                    <Download size={20} /> {exporting ? 'EXPORTING...' : 'EXPORT WELL DATA (XLSX)'}
                                </button>
                                
                                <div className="flex items-center gap-3 px-2 py-1 mt-2">
                                    <input 
                                        type="checkbox" 
                                        id="autoExport" 
                                        checked={autoExport} 
                                        onChange={(e) => setAutoExport(e.target.checked)}
                                        className="w-5 h-5 rounded border-gray-600 bg-gray-900 text-nov-accent focus:ring-nov-accent focus:ring-offset-gray-900 cursor-pointer"
                                    />
                                    <label htmlFor="autoExport" className="text-xs text-gray-300 font-bold uppercase tracking-widest cursor-pointer select-none">
                                        Auto-export data before ending
                                    </label>
                                </div>

                                <button 
                                    onClick={handleEnd}
                                    className="w-full flex items-center justify-center gap-3 bg-red-600 hover:bg-red-500 text-white py-4 rounded-xl font-black text-sm transition-all shadow-xl shadow-red-600/20 active:scale-95 uppercase tracking-widest"
                                >
                                    <StopCircle size={20} /> End Active Well & Delete Data
                                </button>
                            </div>
                        </div>
                    ) : (
                        <form onSubmit={handleCreate}>
                            <h3 className="mb-7 text-[31px] font-bold text-sky-400">New Well</h3>

                            <div className="grid grid-cols-1 gap-x-6 gap-y-6 md:grid-cols-2">
                                <div className="relative">
                                    <label className={floatingLabelClass}>Well name *</label>
                                    <input
                                        required
                                        className={modalInputClass}
                                        value={form.name}
                                        onChange={e => setForm({ ...form, name: e.target.value })}
                                    />
                                </div>
                                <input
                                    placeholder="UWI / API"
                                    required
                                    className={modalInputClass}
                                    value={form.api_number}
                                    onChange={e => setForm({ ...form, api_number: e.target.value })}
                                />

                                <input
                                    placeholder="Field"
                                    className={modalInputClass}
                                    value={form.field}
                                    onChange={e => setForm({ ...form, field: e.target.value })}
                                />
                                <input
                                    placeholder="Operator"
                                    className={modalInputClass}
                                    value={form.operator}
                                    onChange={e => setForm({ ...form, operator: e.target.value })}
                                />

                                <input
                                    placeholder="Rig"
                                    className={modalInputClass}
                                    value={form.rig}
                                    onChange={e => setForm({ ...form, rig: e.target.value })}
                                />
                                <input
                                    placeholder="Location (block / lat-long)"
                                    className={modalInputClass}
                                    value={form.location}
                                    onChange={e => setForm({ ...form, location: e.target.value })}
                                />

                                <input
                                    placeholder="Country"
                                    className={modalInputClass}
                                    value={form.country}
                                    onChange={e => setForm({ ...form, country: e.target.value })}
                                />
                                <div className={selectWrapClass}>
                                    <select
                                        className={`${modalInputClass} appearance-none`}
                                        value={form.serviceType}
                                        onChange={e => setForm({ ...form, serviceType: e.target.value })}
                                    >
                                        <option value="">Service Type</option>
                                        {serviceTypes.map((type) => (
                                            <option key={type} value={type}>{type}</option>
                                        ))}
                                    </select>
                                    <ChevronDown size={22} className="pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 text-slate-400" />
                                </div>

                                <input
                                    placeholder="Job / AFE No"
                                    className={modalInputClass}
                                    value={form.jobNo}
                                    onChange={e => setForm({ ...form, jobNo: e.target.value })}
                                />
                                <input
                                    placeholder="Planned TD (m)"
                                    className={modalInputClass}
                                    value={form.plannedTdM}
                                    onChange={e => setForm({ ...form, plannedTdM: e.target.value })}
                                />

                                <input
                                    placeholder="Company Man"
                                    className={modalInputClass}
                                    value={form.companyMan}
                                    onChange={e => setForm({ ...form, companyMan: e.target.value })}
                                />
                                <input
                                    placeholder="Toolpusher"
                                    className={modalInputClass}
                                    value={form.toolpusher}
                                    onChange={e => setForm({ ...form, toolpusher: e.target.value })}
                                />

                                <div className="relative">
                                    <label className={floatingLabelClass}>Spud Date</label>
                                    <input
                                        type="date"
                                        className={`${modalInputClass} pr-14 [&::-webkit-calendar-picker-indicator]:opacity-0`}
                                        value={form.spudDate}
                                        onChange={e => setForm({ ...form, spudDate: e.target.value })}
                                    />
                                    <CalendarDays size={24} className="pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 text-white" />
                                </div>
                                <div className="md:col-span-2">
                                    <textarea
                                        placeholder="Objective"
                                        className={modalTextAreaClass}
                                        rows={4}
                                        value={form.objective}
                                        onChange={e => setForm({ ...form, objective: e.target.value, description: e.target.value })}
                                    />
                                </div>
                            </div>

                            <div className="mt-4 flex items-center justify-end gap-3">
                                <button
                                    type="button"
                                    onClick={onClose}
                                    className="min-w-[120px] rounded-md px-6 py-3 text-[18px] font-medium text-slate-300 transition-colors hover:bg-white/5"
                                >
                                    CANCEL
                                </button>
                                <button
                                    type="submit"
                                    className="min-w-[196px] rounded-md bg-sky-400 px-8 py-3 text-[18px] font-semibold text-slate-950 transition-colors hover:bg-sky-300"
                                >
                                    CREATE WELL
                                </button>
                            </div>
                        </form>
                    )}
                </div>
            </div>
        </div>
    );
}
