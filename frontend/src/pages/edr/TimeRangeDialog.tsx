import React, { useEffect, useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Grid, TextField, Typography } from '@mui/material';
import { toDateTimeLocal } from './settings';

export function CustomTimeRangeDialog({ open, onClose, value, onApply, surface, border, text, subText, accent }: { open?: any; onClose?: (...args: any[]) => void; value?: any; onApply?: (...args: any[]) => void; surface?: any; border?: any; text?: any; subText?: any; accent?: any }) {
    const now = Date.now();
    const [draft, setDraft] = useState(() => ({
        start: toDateTimeLocal(value?.start || now - 60 * 60 * 1000),
        stop: toDateTimeLocal(value?.stop || now)
    }));
    useEffect(() => {
        if (!open) return;
        const freshNow = Date.now();
        setDraft({
            start: toDateTimeLocal(value?.start || freshNow - 60 * 60 * 1000),
            stop: toDateTimeLocal(value?.stop || freshNow)
        });
    }, [open, value]);
    const valid = new Date(draft.stop).getTime() > new Date(draft.start).getTime();
    const dialogBg: any = '#4b5567';
    const dialogBorder: any = 'rgba(203, 213, 225, 0.22)';
    const fieldBg = '#586377';
    const fieldText: any = '#f8fafc';
    const fieldMuted = '#d7deea';
    return (
        <Dialog
            open={open}
            onClose={onClose}
            maxWidth="xs"
            fullWidth
            slotProps={{ paper: { sx: { bgcolor: dialogBg, color: fieldText, border: `1px solid ${dialogBorder}`, borderRadius: 1 } } }}
        >
            <DialogTitle sx={{ fontWeight: 900, borderBottom: `1px solid ${dialogBorder}`, bgcolor: dialogBg, color: fieldText }}>
                Custom Time Range
            </DialogTitle>
            <DialogContent sx={{ pt: 2.5, bgcolor: dialogBg }}>
                <Grid container spacing={2}>
                    <Grid size={{ xs: 12 }} >
                        <TextField
                            fullWidth
                            size="small"
                            type="datetime-local"
                            label="From"
                            value={draft.start}
                            onChange={(e) => setDraft(prev => ({ ...prev, start: e.target.value }))}
                            slotProps={{ inputLabel: { shrink: true } }}
                            sx={{
                                '& .MuiInputBase-root': { color: fieldText, bgcolor: fieldBg },
                                '& .MuiInputLabel-root': { color: fieldMuted },
                                '& .MuiOutlinedInput-notchedOutline': { borderColor: dialogBorder },
                                '& input::-webkit-calendar-picker-indicator': { filter: 'invert(1)' }
                            }}
                        />
                    </Grid>
                    <Grid size={{ xs: 12 }} >
                        <TextField
                            fullWidth
                            size="small"
                            type="datetime-local"
                            label="To"
                            value={draft.stop}
                            onChange={(e) => setDraft(prev => ({ ...prev, stop: e.target.value }))}
                            slotProps={{ inputLabel: { shrink: true } }}
                            sx={{
                                '& .MuiInputBase-root': { color: fieldText, bgcolor: fieldBg },
                                '& .MuiInputLabel-root': { color: fieldMuted },
                                '& .MuiOutlinedInput-notchedOutline': { borderColor: dialogBorder },
                                '& input::-webkit-calendar-picker-indicator': { filter: 'invert(1)' }
                            }}
                        />
                    </Grid>
                </Grid>
                {!valid && (
                    <Typography sx={{ color: '#fb7185', fontSize: '0.78rem', mt: 1.5, fontWeight: 700 }}>
                        To time must be after From time.
                    </Typography>
                )}
            </DialogContent>
            <DialogActions sx={{ borderTop: `1px solid ${dialogBorder}`, p: 1.5, bgcolor: dialogBg }}>
                <Button onClick={onClose} sx={{ color: fieldMuted }}>Cancel</Button>
                <Button
                    variant="contained"
                    disabled={!valid}
                    onClick={() => {
                        onApply({
                            startText: draft.start,
                            endText: draft.stop,
                            range: {
                                start: new Date(draft.start).getTime(),
                                stop: new Date(draft.stop).getTime()
                            }
                        });
                        onClose();
                    }}
                    sx={{ bgcolor: accent, color: '#001014', fontWeight: 900 }}
                >
                    Apply
                </Button>
            </DialogActions>
        </Dialog>
    );
}
