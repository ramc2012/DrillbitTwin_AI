import React from 'react';
import { Box, Checkbox, FormControl, ListItemText, ListSubheader, MenuItem, Paper, Select, Typography } from '@mui/material';
import { SlidersHorizontal } from 'lucide-react';
import edrCatalog from './catalog.json';
import { channelCategory, channelLabel, channelPrecision, channelUnit, fmtValue } from './channels';
import { MAX_READOUTS, normalizeSelectableIds } from './settings';

// ---------------------------------------------------------------------------
// Readouts config (multi-select from the catalog, grouped by category)
// ---------------------------------------------------------------------------
export function ReadoutsConfig({ value, onChange, channels, surface, border, text, subText, accent }: { value?: any; onChange?: (...args: any[]) => void; channels?: any; surface?: any; border?: any; text?: any; subText?: any; accent?: any }) {
    const isObjectList = Array.isArray(channels) && channels.length && typeof channels[0] === 'object';
    const allowed = channels && channels.length
        ? new Set(channels.map(item => (typeof item === 'string' ? item : item.id)))
        : null;
    const groups = edrCatalog.categories
        .map(cat => ({
            cat,
            fields: cat.fields.filter(f => !allowed || allowed.has(`${cat.id}.${f.id}`))
        }))
        .filter(g => g.fields.length);

    const handleChange = (e) => {
        const next = typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value;
        onChange(normalizeSelectableIds(next, channels, MAX_READOUTS));
    };
    const popupBg = '#4f5d74';
    const popupHeader = '#263247';
    const popupBorder: any = 'rgba(203, 213, 225, 0.22)';

    return (
        <FormControl size="small">
            <Select
                multiple
                displayEmpty
                value={value}
                onChange={handleChange}
                MenuProps={{
                    slotProps: { paper: {
                        sx: {
                            mt: 0.5,
                            maxHeight: 520,
                            width: 430,
                            bgcolor: '#49576d',
                            color: '#f8fafc',
                            border: `1px solid ${popupBorder}`,
                            borderRadius: 1,
                            boxShadow: '0 20px 40px rgba(0,0,0,0.5)',
                            '& .MuiList-root': { py: 0.5 }
                        }
                    }, list: { autoFocusItem: false, autoFocus: false, dense: true } },
                    disableAutoFocusItem: true,
                    disableAutoFocus: true
                }}
                IconComponent={() => null}
                renderValue={() => (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, color: subText }}>
                        <SlidersHorizontal size={15} />
                        <Box component="span" sx={{ fontSize: '0.7rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.4 }}>
                            Readouts
                        </Box>
                    </Box>
                )}
                sx={{
                    color: text,
                    bgcolor: surface,
                    '& .MuiSelect-select': { py: 0.55, pl: 1.1, pr: '10px !important' },
                    '& .MuiOutlinedInput-notchedOutline': { borderColor: border },
                    '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: accent }
                }}
            >
                <ListSubheader sx={{ bgcolor: popupHeader, color: '#d7deea', fontWeight: 800, fontSize: '0.66rem', lineHeight: '26px', letterSpacing: 0.45 }}>
                    PICK READOUTS ({value.length}/{MAX_READOUTS})
                </ListSubheader>
                {isObjectList ? (
                    [
                        <ListSubheader key="daq-header" sx={{ bgcolor: popupHeader, fontWeight: 800, lineHeight: '28px', fontSize: '0.7rem', letterSpacing: 0.45, color: '#d7deea' }}>
                            DAQ-10 MODBUS
                        </ListSubheader>,
                        ...channels.map(option => {
                            const id = option.id;
                            const checked = value.includes(id);
                            const atCap = !checked && value.length >= MAX_READOUTS;
                            return (
                                <MenuItem
                                    key={id}
                                    value={id}
                                    disabled={atCap}
                                    sx={{
                                    minHeight: 38,
                                    py: 0.25,
                                    px: 1.1,
                                    fontSize: '0.8rem',
                                    color: '#f8fafc',
                                    bgcolor: '#49576d',
                                    '&:hover': { bgcolor: '#57708d' },
                                    '&.Mui-selected': { bgcolor: '#547794' },
                                    '&.Mui-selected:hover': { bgcolor: '#6185a5' },
                                    '&.Mui-disabled': { bgcolor: '#49576d', color: 'rgba(248,250,252,0.42)' }
                                }}
                            >
                                    <Checkbox size="small" checked={checked} sx={{ p: 0.45, mr: 0.45, color: '#d7deea', '&.Mui-checked': { color: '#38bdf8' } }} />
                                    <ListItemText
                                        primary={`${option.label}${option.unit ? ` (${option.unit})` : ''}`}
                                        slotProps={{ primary: { sx: { fontSize: '0.8rem', color: 'inherit' } } }}
                                    />
                                </MenuItem>
                            );
                        })
                    ]
                ) : groups.flatMap(({ cat, fields }) => [
                    <ListSubheader key={`h-${cat.id}`} sx={{ bgcolor: popupHeader, fontWeight: 800, lineHeight: '28px', fontSize: '0.7rem', letterSpacing: 0.45, color: '#d7deea' }}>
                        {cat.label.toUpperCase()}
                    </ListSubheader>,
                    ...fields.map(f => {
                        const id = `${cat.id}.${f.id}`;
                        const checked = value.includes(id);
                        const atCap = !checked && value.length >= MAX_READOUTS;
                        return (
                            <MenuItem
                                key={id}
                                value={id}
                                disabled={atCap}
                                sx={{
                                    minHeight: 38,
                                    py: 0.25,
                                    px: 1.1,
                                    fontSize: '0.82rem',
                                    color: '#f8fafc',
                                    bgcolor: '#49576d',
                                    '&:hover': { bgcolor: '#57708d' },
                                    '&.Mui-selected': { bgcolor: '#547794' },
                                    '&.Mui-selected:hover': { bgcolor: '#6185a5' },
                                    '&.Mui-disabled': { bgcolor: '#49576d', color: 'rgba(248,250,252,0.42)' }
                                }}
                            >
                                <Checkbox size="small" checked={checked} sx={{ p: 0.5, mr: 0.5, color: '#d7deea', '&.Mui-checked': { color: '#38bdf8' } }} />
                                <ListItemText
                                    primary={`${f.label}${f.unit ? ` (${f.unit})` : ''}`}
                                    slotProps={{ primary: { sx: { fontSize: '0.82rem', color: 'inherit' } } }}
                                />
                            </MenuItem>
                        );
                    })
                ])}
            </Select>
        </FormControl>
    );
}

// ---------------------------------------------------------------------------
// Big numeric readout tile (top row + left depth band share this look)
// ---------------------------------------------------------------------------
export function ReadoutTile({ id, value, surface, border, text, subText, accent, valueColor, valueSize = '1.45rem', minWidth = 118, showCategory = true }: { id?: any; value?: any; surface?: any; border?: any; text?: any; subText?: any; accent?: any; valueColor?: any; valueSize?: string; minWidth?: number; showCategory?: boolean }) {
    // The category line is blank for raw DAQ channels - don't reserve a row for nothing.
    const category = showCategory ? channelCategory(id) : '';
    return (
        <Paper
            elevation={0}
            sx={{
                flex: '1 1 0',
                minWidth,
                bgcolor: surface,
                border: `1px solid ${border}`,
                borderRadius: 1,
                px: 1.1,
                py: 0.55,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: 0.1,
                position: 'relative',
                overflow: 'hidden'
            }}
        >
            <Box sx={{ position: 'absolute', left: 0, top: 6, bottom: 6, width: 3, borderRadius: 2, bgcolor: accent, opacity: 0.85 }} />
            <Typography sx={{ color: text, fontSize: '0.7rem', fontWeight: 900, textTransform: 'uppercase', letterSpacing: 0.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {channelLabel(id)}
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.5 }}>
                <Typography sx={{ color: valueColor || text, fontSize: valueSize, fontWeight: 900, lineHeight: 1.05, fontVariantNumeric: 'tabular-nums' }}>
                    {fmtValue(value, channelPrecision(id))}
                </Typography>
                <Typography sx={{ color: subText, fontSize: '0.72rem', fontWeight: 700 }}>{channelUnit(id)}</Typography>
            </Box>
            {category && (
                <Typography sx={{ color: subText, fontSize: '0.62rem', opacity: 0.8, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {category}
                </Typography>
            )}
        </Paper>
    );
}
