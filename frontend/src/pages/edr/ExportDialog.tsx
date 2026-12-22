import React, { useEffect, useMemo, useState } from 'react';
import { Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, TextField, Typography } from '@mui/material';
import { Download } from 'lucide-react';
import { METRIC_LOOKUP, TELEMETRY_STALE_MS, channelLabel } from './channels';
import { PEN_COLORS } from './settings';

const EXPORT_RANGES = [
    { key: '15m', label: 'Last 15 Min', ms: 15 * 60 * 1000 },
    { key: '1h', label: 'Last 1 Hour', ms: 60 * 60 * 1000 },
    { key: '6h', label: 'Last 6 Hours', ms: 6 * 60 * 60 * 1000 },
    { key: '12h', label: 'Last 12 Hours', ms: 12 * 60 * 60 * 1000 },
    { key: '24h', label: 'Last 24 Hours', ms: 24 * 60 * 60 * 1000 },
    { key: '3d', label: 'Last 3 Days', ms: 3 * 24 * 60 * 60 * 1000 },
    { key: '7d', label: 'Last 7 Days', ms: 7 * 24 * 60 * 60 * 1000 },
    { key: '30d', label: 'Last 30 Days', ms: 30 * 24 * 60 * 60 * 1000 }
];

export function EdrExportDialog({ open, onClose, rows, channels, latestTimestamp }: { open?: any; onClose?: (...args: any[]) => void; rows?: any; channels?: any; latestTimestamp?: any }) {
    const [format, setFormat] = useState('xlsx');
    const [selected, setSelected] = useState([]);
    const [rangeKey, setRangeKey] = useState('1h');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');

    useEffect(() => {
        if (open) setSelected(channels.slice(0, Math.min(5, channels.length)));
    }, [channels, open]);

    const exportRows = useMemo(() => {
        if (!rows.length) return [];
        const end = to ? new Date(to).getTime() : (latestTimestamp || Date.now());
        const pickedRange = EXPORT_RANGES.find(item => item.key === rangeKey);
        const start = from ? new Date(from).getTime() : end - (pickedRange?.ms || 60 * 60 * 1000);
        return rows.filter(row => Number.isFinite(row.timestamp) && row.timestamp >= start && row.timestamp <= end);
    }, [from, latestTimestamp, rangeKey, rows, to]);

    const toggleParam = (id) => {
        setSelected(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
    };
    const setAll = () => setSelected(channels);
    const clearAll = () => setSelected([]);

    const escapeCell = (value) => {
        if (value == null || Number.isNaN(value)) return '';
        const textValue = String(value);
        return /[",\n]/.test(textValue) ? `"${textValue.replace(/"/g, '""')}"` : textValue;
    };

    const tableRows = () => {
        const headers = ['timestamp', 'depth', ...selected];
        return {
            headers,
            rows: exportRows.map(row => headers.map(header => {
                if (header === 'timestamp') return row.timestamp ? new Date(row.timestamp).toISOString() : '';
                if (header === 'depth') return Number.isFinite(row.depth) ? row.depth : '';
                return row.values?.[header];
            }))
        };
    };

    const downloadBlob = (blob, filename) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
    };

    const downloadPng = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 1400;
        canvas.height = 820;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#050505';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 34px sans-serif';
        ctx.fillText('Electronic Drilling Recorder Export', 40, 58);
        ctx.strokeStyle = '#26313d';
        ctx.lineWidth = 1;
        for (let x = 80; x <= 1320; x += 155) {
            ctx.beginPath(); ctx.moveTo(x, 100); ctx.lineTo(x, 750); ctx.stroke();
        }
        for (let y = 120; y <= 740; y += 80) {
            ctx.beginPath(); ctx.moveTo(80, y); ctx.lineTo(1320, y); ctx.stroke();
        }
        const drawRows = exportRows.slice(-300);
        selected.slice(0, 6).forEach((id, seriesIndex) => {
            const color = PEN_COLORS[seriesIndex % PEN_COLORS.length];
            const meta = METRIC_LOOKUP.get(id);
            const min = meta?.defaultMin ?? 0;
            const max = meta?.defaultMax ?? 1;
            const range = max - min || 1;
            ctx.strokeStyle = color;
            ctx.lineWidth = 3;
            ctx.beginPath();
            let started = false;
            let prevTimestamp = null;
            drawRows.forEach((row, index) => {
                const raw = Number(row.values?.[id]);
                if (!Number.isFinite(raw)) {
                    started = false;
                    return;
                }
                const x = 80 + (index / Math.max(drawRows.length - 1, 1)) * 1240;
                const normalized = Math.max(0, Math.min(1, (raw - min) / range));
                const y = 740 - normalized * 620;
                const timestamp = Number(row.timestamp);
                const shouldBreak =
                    Number.isFinite(timestamp)
                    && Number.isFinite(prevTimestamp)
                    && (timestamp - prevTimestamp) > TELEMETRY_STALE_MS;
                if (!started || shouldBreak) {
                    ctx.moveTo(x, y);
                    started = true;
                } else {
                    ctx.lineTo(x, y);
                }
                prevTimestamp = Number.isFinite(timestamp) ? timestamp : prevTimestamp;
            });
            ctx.stroke();
            ctx.fillStyle = color;
            ctx.font = 'bold 22px sans-serif';
            ctx.fillText(channelLabel(id), 90 + (seriesIndex % 3) * 390, 790 + Math.floor(seriesIndex / 3) * 24);
        });
        canvas.toBlob(blob => {
            if (blob) downloadBlob(blob, `edr-graph-${Date.now()}.png`);
        }, 'image/png');
    };

    const handleDownload = () => {
        const data = tableRows();
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        if (format === 'png') {
            downloadPng();
            onClose();
            return;
        }
        if (format === 'csv') {
            const csv = [data.headers.join(','), ...data.rows.map(row => row.map(escapeCell).join(','))].join('\n');
            downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `edr-export-${stamp}.csv`);
        } else {
            const html = `<table><thead><tr>${data.headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${data.rows.map(row => `<tr>${row.map(cell => `<td>${cell ?? ''}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
            downloadBlob(new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8;' }), `edr-export-${stamp}.xls`);
        }
        onClose();
    };

    const exportBg: any = '#050505';
    const exportPanel = '#0d0d0d';
    const exportField = '#111827';
    const exportBorder = '#2b313a';
    const exportMuted = '#a7b0bd';

    const formatButtonSx = (active, color = '#22c55e') => ({
        flex: 1,
        minHeight: 68,
        borderRadius: 1,
        fontSize: 22,
        fontWeight: 900,
        color: active ? '#00140a' : exportMuted,
        bgcolor: active ? color : 'transparent',
        border: `1px solid ${active ? color : exportBorder}`,
        '&:hover': { bgcolor: active ? color : 'rgba(34,211,238,0.08)', borderColor: active ? color : '#22d3ee' }
    });

    return (
        <Dialog
            open={open}
            onClose={onClose}
            maxWidth="md"
            fullWidth
            sx={{
                '& .MuiDialog-paper': {
                    bgcolor: `${exportBg} !important`,
                    color: '#f8fafc',
                    borderRadius: 1,
                    border: `1px solid ${exportBorder}`,
                    boxShadow: '0 22px 70px rgba(0,0,0,0.82)',
                    maxWidth: 980
                }
            }}
            slotProps={{ paper: { sx: { bgcolor: `${exportBg} !important`, color: '#f8fafc', borderRadius: 1, maxWidth: 980 } } }}
        >
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 3.2, py: 2.2, borderBottom: `1px solid ${exportBorder}`, bgcolor: `${exportPanel} !important` }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.2, fontSize: 38, fontWeight: 900 }}>
                    <Download color="#fbbf24" size={32} /> Export Data
                </Box>
                <IconButton onClick={onClose} sx={{ color: exportMuted, fontSize: 32 }}>x</IconButton>
            </DialogTitle>
            <DialogContent sx={{ px: 3.2, py: 3, bgcolor: `${exportBg} !important` }}>
                <Typography sx={{ color: exportMuted, fontSize: 20, fontWeight: 900, textTransform: 'uppercase', letterSpacing: 3, mb: 1.8 }}>Export Format</Typography>
                <Box sx={{ display: 'flex', gap: 2.5, mb: 4 }}>
                    <Button onClick={() => setFormat('xlsx')} sx={formatButtonSx(format === 'xlsx', '#22c55e')}>Excel (.XLS)</Button>
                    <Button onClick={() => setFormat('csv')} sx={formatButtonSx(format === 'csv', '#22d3ee')}>CSV (.CSV)</Button>
                    <Button onClick={() => setFormat('png')} sx={formatButtonSx(format === 'png', '#fbbf24')}>Graph (.PNG)</Button>
                </Box>

                <Typography sx={{ color: exportMuted, fontSize: 20, fontWeight: 900, textTransform: 'uppercase', letterSpacing: 3, mb: 1.6 }}>Select Parameters To Export</Typography>
                <Box sx={{ display: 'flex', gap: 1.2, mb: 1.5 }}>
                    <Button onClick={setAll} sx={{ color: '#e5e7eb', bgcolor: '#161b22', border: `1px solid ${exportBorder}`, fontWeight: 800 }}>Select All</Button>
                    <Button onClick={clearAll} sx={{ color: '#e5e7eb', bgcolor: '#161b22', border: `1px solid ${exportBorder}`, fontWeight: 800 }}>Deselect All</Button>
                </Box>
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 0.7, bgcolor: exportPanel, border: `1px solid ${exportBorder}`, borderRadius: 1, p: 1.4, mb: 4 }}>
                    {channels.map(id => {
                        const active = selected.includes(id);
                        return (
                            <Button key={id} onClick={() => toggleParam(id)} sx={{ justifyContent: 'flex-start', gap: 1, color: active ? '#fbbf24' : exportMuted, border: active ? '1px solid rgba(251,191,36,0.55)' : '1px solid transparent', bgcolor: active ? 'rgba(251,191,36,0.12)' : 'transparent', fontSize: 17, fontWeight: 900, textTransform: 'uppercase' }}>
                                <Checkbox checked={active} sx={{ p: 0, color: '#7b8794', '&.Mui-checked': { color: '#fbbf24' } }} />
                                {channelLabel(id)}
                            </Button>
                        );
                    })}
                </Box>

                <Typography sx={{ color: exportMuted, fontSize: 20, fontWeight: 900, textTransform: 'uppercase', letterSpacing: 3, mb: 1.6 }}>Quick Select</Typography>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.2, mb: 4 }}>
                    {EXPORT_RANGES.map(item => (
                        <Button key={item.key} onClick={() => { setRangeKey(item.key); setFrom(''); setTo(''); }} sx={{ px: 2.5, py: 1.3, minWidth: 178, color: rangeKey === item.key && !from && !to ? '#000' : '#e5e7eb', bgcolor: rangeKey === item.key && !from && !to ? '#fbbf24' : 'transparent', border: `1px solid ${exportBorder}`, fontSize: 20, fontWeight: 800, '&:hover': { bgcolor: rangeKey === item.key ? '#fbbf24' : 'rgba(34,211,238,0.08)', borderColor: '#22d3ee' } }}>
                            {item.label}
                        </Button>
                    ))}
                </Box>

                <Typography sx={{ color: exportMuted, fontSize: 20, fontWeight: 900, textTransform: 'uppercase', letterSpacing: 3, mb: 1.6 }}>Custom Date Range</Typography>
                <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2.5, mb: 4 }}>
                    <TextField label="From" type="datetime-local" value={from} onChange={e => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} sx={{ '& .MuiInputLabel-root': { color: exportMuted }, '& .MuiInputBase-root': { color: '#f8fafc', bgcolor: exportField, fontSize: 20 }, '& .MuiOutlinedInput-notchedOutline': { borderColor: exportBorder }, '& input::-webkit-calendar-picker-indicator': { filter: 'invert(1)' } }} />
                    <TextField label="To" type="datetime-local" value={to} onChange={e => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} sx={{ '& .MuiInputLabel-root': { color: exportMuted }, '& .MuiInputBase-root': { color: '#f8fafc', bgcolor: exportField, fontSize: 20 }, '& .MuiOutlinedInput-notchedOutline': { borderColor: exportBorder }, '& input::-webkit-calendar-picker-indicator': { filter: 'invert(1)' } }} />
                </Box>

                <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, bgcolor: exportPanel, border: `1px solid ${exportBorder}`, borderRadius: 1, px: 3, py: 2.2, color: '#d1d5db', fontSize: 20 }}>
                    <Download size={24} color="#9ca3af" />
                    Will export <Box component="span" sx={{ color: '#fbbf24', fontWeight: 900 }}>{EXPORT_RANGES.find(item => item.key === rangeKey)?.label.toLowerCase() || 'selected range'}</Box>
                    of data for <Box component="span" sx={{ color: '#ffffff', fontWeight: 900 }}>{selected.length} selected parameters</Box>.
                </Box>
            </DialogContent>
            <DialogActions sx={{ px: 3.2, py: 2.8, gap: 2, bgcolor: `${exportBg} !important`, borderTop: `1px solid ${exportBorder}` }}>
                <Button onClick={onClose} sx={{ color: '#cbd5e1', fontSize: 20, fontWeight: 800 }}>Cancel</Button>
                <Button onClick={handleDownload} disabled={!selected.length} sx={{ bgcolor: '#22c55e', color: '#00140a', px: 4, py: 1.3, fontSize: 20, fontWeight: 900, '&:hover': { bgcolor: '#2ee66b' }, '&.Mui-disabled': { bgcolor: '#475569', color: '#94a3b8' } }}>
                    Download {format === 'xlsx' ? '.XLS' : format === 'csv' ? '.CSV' : '.PNG'}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
