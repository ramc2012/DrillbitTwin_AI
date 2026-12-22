import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControl, Grid, IconButton, Paper, TextField } from '@mui/material';
import { Plus, Trash2 } from 'lucide-react';
import { ALL_METRIC_IDS, METRIC_LOOKUP } from './channels';
import { ChannelSelect } from './ChannelSelect';
import { COLOR_RE, MAX_PENS, guessDaqRange, normalizePen, normalizeStrips } from './settings';

// ---------------------------------------------------------------------------
// Per-strip config dialog
// ---------------------------------------------------------------------------
export function StripConfigDialog({ open, onClose, strip, stripIndex, onSave, channels, surface, border, text, subText }: { open?: any; onClose?: (...args: any[]) => void; strip?: any; stripIndex?: any; onSave?: (...args: any[]) => void; channels?: any; surface?: any; border?: any; text?: any; subText?: any }) {
    const [draft, setDraft] = useState(strip);
    const [openSelectIndex, setOpenSelectIndex] = useState(null);
    const daqOptions = Array.isArray(channels) ? channels : [];
    const colorInputRefs = useRef([]);
    useEffect(() => { if (open) setDraft(JSON.parse(JSON.stringify(strip))); }, [open, strip]);
    useEffect(() => { if (!open) setOpenSelectIndex(null); }, [open]);

    const updatePen = (pi, patch) => {
        setDraft(prev => ({
            ...prev,
            pens: prev.pens.map((p, i) => (i === pi ? { ...p, ...patch } : p))
        }));
    };
    const onChannel = (pi, channelId) => {
        const meta = daqOptions.find(option => option.id === channelId) || METRIC_LOOKUP.get(channelId);
        const guessed = guessDaqRange(channelId, meta?.label || '');
        const nextMin = Number.isFinite(Number(meta?.defaultMin)) ? Number(meta.defaultMin) : guessed.min;
        const nextMaxRaw = Number.isFinite(Number(meta?.defaultMax)) ? Number(meta.defaultMax) : guessed.max;
        const nextMax = nextMaxRaw > nextMin ? nextMaxRaw : guessed.max;
        updatePen(pi, {
            channelId,
            min: nextMin,
            max: nextMax
        });
    };
    const addPen = () => {
        const firstChannelId = daqOptions[0]?.id || (typeof channels?.[0] === 'string' ? channels[0] : ALL_METRIC_IDS[0]);
        setDraft(prev => ({
            ...prev,
            pens: [...prev.pens, normalizePen({ channelId: firstChannelId }, prev.pens.length)]
        }));
    };
    const removePen = (pi) => {
        setDraft(prev => ({ ...prev, pens: prev.pens.filter((_, i) => i !== pi) }));
    };

    const dialogBg: any = '#58667a';
    const rowBg = '#5f6d83';
    const fieldBg = '#4e5c71';
    const strongBorder: any = 'rgba(214, 223, 236, 0.22)';
    const dialogText: any = '#f8fafc';
    const mutedText = '#d7deea';
    const labelBg = dialogBg;
    const fieldSx = {
        '& .MuiInputLabel-root': { color: mutedText, fontSize: 14, fontWeight: 500 },
        '& .MuiInputLabel-root.Mui-focused': { color: mutedText },
        '& .MuiInputBase-root': { color: dialogText, bgcolor: fieldBg, fontSize: 16, fontWeight: 500 },
        '& .MuiOutlinedInput-input': { py: 1.05 },
        '& .MuiOutlinedInput-notchedOutline': { borderColor: strongBorder },
        '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,255,255,0.42)' },
        '& .Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: '#d1d5db' }
    };

    return (
        <Dialog
            open={open}
            onClose={onClose}
            maxWidth="md"
            fullWidth
            sx={{
                '& .MuiDialog-paper': {
                    bgcolor: `${dialogBg} !important`,
                    color: `${dialogText} !important`,
                    border: `1px solid ${strongBorder}`,
                    borderRadius: 1,
                    boxShadow: '0 22px 60px rgba(0,0,0,0.68)',
                    width: 'min(900px, calc(100vw - 40px))',
                    maxWidth: 900
                }
            }}
            slotProps={{ paper: {
                sx: {
                    bgcolor: `${dialogBg} !important`,
                    color: `${dialogText} !important`,
                    border: `1px solid ${strongBorder}`,
                    borderRadius: 1,
                    boxShadow: '0 22px 60px rgba(0,0,0,0.68)',
                    width: 'min(900px, calc(100vw - 40px))',
                    maxWidth: 900
                }
            } }}
        >
            <DialogTitle sx={{ px: 3.25, py: 2.4, fontWeight: 900, borderBottom: `1px solid ${strongBorder}`, fontSize: 20, color: dialogText, bgcolor: `${dialogBg} !important` }}>
                Configure "{strip.title}"
            </DialogTitle>
            <DialogContent dividers sx={{ borderColor: strongBorder, px: 3.25, py: 2.25, bgcolor: `${dialogBg} !important`, color: dialogText }}>
                <TextField
                    label="Track title"
                    value={draft.title}
                    onChange={(e) => setDraft(prev => ({ ...prev, title: e.target.value }))}
                    size="medium"
                    fullWidth
                    sx={{ ...fieldSx, mb: 2.25 }}
                />
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.6 }}>
                    {draft.pens.map((pen, pi) => (
                        <Paper key={pi} elevation={0} sx={{ p: 1.5, bgcolor: rowBg, border: `1px solid ${strongBorder}`, borderRadius: 1, boxShadow: '0 4px 10px rgba(0,0,0,0.12)' }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.8, mb: 1.5 }}>
                                <IconButton
                                    size="small"
                                    onClick={() => updatePen(pi, { enabled: !pen.enabled })}
                                    sx={{ color: pen.enabled ? pen.color : mutedText }}
                                    title={pen.enabled ? 'Pen on' : 'Pen off'}
                                >
                                    <Box sx={{ width: 22, height: 22, borderRadius: 1, bgcolor: pen.enabled ? pen.color : 'transparent', border: `2px solid ${pen.color}` }} />
                                </IconButton>
                                <FormControl size="small" fullWidth>
                                    <ChannelSelect
                                        value={pen.channelId}
                                        onChange={(v) => onChannel(pi, v)}
                                        channels={channels}
                                        modbusOnly
                                        open={openSelectIndex === pi}
                                        onOpen={() => setOpenSelectIndex(pi)}
                                        onClose={() => setOpenSelectIndex(null)}
                                        sx={{
                                            color: dialogText,
                                            bgcolor: fieldBg,
                                            fontSize: 15,
                                            fontWeight: 500,
                                            borderRadius: 1,
                                            '& .MuiSelect-select': { py: 1.15, px: 1.5 },
                                            '& .MuiSvgIcon-root': { color: dialogText },
                                            '& .MuiOutlinedInput-notchedOutline': { borderColor: strongBorder },
                                            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,255,255,0.42)' }
                                        }}
                                    />
                                </FormControl>
                                <IconButton size="small" onClick={() => removePen(pi)} sx={{ color: mutedText, p: 1 }} title="Remove pen">
                                    <Trash2 size={22} />
                                </IconButton>
                            </Box>
                            <Grid container spacing={1.3}>
                                <Grid size={{ xs: 12, sm: 4 }} >
                                    <TextField
                                        label="Min" type="number" size="medium" fullWidth sx={fieldSx}
                                        value={pen.min}
                                        onChange={(e) => updatePen(pi, { min: Number(e.target.value) })}
                                    />
                                </Grid>
                                <Grid size={{ xs: 12, sm: 4 }} >
                                    <TextField
                                        label="Max" type="number" size="medium" fullWidth sx={fieldSx}
                                        value={pen.max}
                                        onChange={(e) => updatePen(pi, { max: Number(e.target.value) })}
                                    />
                                </Grid>
                                <Grid size={{ xs: 12, sm: 4 }} >
                                    <Box
                                        sx={{
                                            position: 'relative',
                                            minHeight: 55,
                                            border: `1px solid ${strongBorder}`,
                                            borderRadius: 1,
                                            bgcolor: fieldBg,
                                            px: 1,
                                            pt: 1.1,
                                            pb: 0.75
                                        }}
                                    >
                                        <Box
                                            sx={{
                                                position: 'absolute',
                                                top: -10,
                                                left: 12,
                                                px: 0.5,
                                                bgcolor: labelBg,
                                                color: mutedText,
                                                fontSize: 14,
                                                lineHeight: 1
                                            }}
                                        >
                                            Color
                                        </Box>
                                        <Box
                                            onClick={() => colorInputRefs.current[pi]?.click()}
                                            sx={{
                                                mt: 0.5,
                                                height: 28,
                                                borderRadius: 0.4,
                                                overflow: 'hidden',
                                                border: `1px solid ${strongBorder}`,
                                                bgcolor: '#334155',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                px: 0.7
                                            }}
                                        >
                                            <Box
                                                sx={{
                                                    width: '100%',
                                                    height: 18,
                                                    borderRadius: 0.2,
                                                    bgcolor: COLOR_RE.test(pen.color) ? pen.color : '#38bdf8'
                                                }}
                                            />
                                            <input
                                                ref={(el) => { colorInputRefs.current[pi] = el; }}
                                                type="color"
                                                value={COLOR_RE.test(pen.color) ? pen.color : '#38bdf8'}
                                                onChange={(e) => updatePen(pi, { color: e.target.value })}
                                                style={{ display: 'none' }}
                                            />
                                        </Box>
                                    </Box>
                                </Grid>
                            </Grid>
                        </Paper>
                    ))}
                </Box>
                <Button
                    startIcon={<Plus size={19} />}
                    onClick={addPen}
                    disabled={draft.pens.length >= MAX_PENS}
                    sx={{
                        mt: 2,
                        px: 1.6,
                        py: 0.9,
                        color: draft.pens.length >= MAX_PENS ? '#8b8b8b' : dialogText,
                        borderColor: strongBorder,
                        bgcolor: 'rgba(15, 23, 42, 0.18)',
                        fontSize: 14,
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        '&:hover': { borderColor: '#8b949e', bgcolor: 'rgba(15, 23, 42, 0.28)' },
                        '&.Mui-disabled': { color: '#8b8b8b', borderColor: '#6b7280', bgcolor: 'rgba(15, 23, 42, 0.16)' }
                    }}
                    variant="outlined"
                    size="medium"
                >
                    Add Pen ({draft.pens.length}/{MAX_PENS})
                </Button>
            </DialogContent>
            <DialogActions sx={{ borderTop: `1px solid ${strongBorder}`, px: 3, py: 2, gap: 1.5, bgcolor: `${dialogBg} !important` }}>
                <Button onClick={onClose} sx={{ color: mutedText, fontSize: 18, px: 2.2 }}>Cancel</Button>
                <Button
                    variant="contained"
                    sx={{ bgcolor: '#17d7ef', color: '#001014', fontSize: 18, px: 2.8, py: 1.05, borderRadius: 1, fontWeight: 800, '&:hover': { bgcolor: '#22e7ff' } }}
                    onClick={() => { onSave(stripIndex, normalizeStrips([draft])[0]); onClose(); }}
                >
                    Apply
                </Button>
            </DialogActions>
        </Dialog>
    );
}
