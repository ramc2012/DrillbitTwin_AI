import React from 'react';
import { ListSubheader, MenuItem, Select } from '@mui/material';
import edrCatalog from './catalog.json';

// ---------------------------------------------------------------------------
// Channel select (grouped by category)
// ---------------------------------------------------------------------------
export function ChannelSelect({ value, onChange, channels, sx, modbusOnly = false, open, onOpen, onClose }: { value?: any; onChange?: (...args: any[]) => void; channels?: any; sx?: any; modbusOnly?: boolean; open?: any; onOpen?: (...args: any[]) => void; onClose?: (...args: any[]) => void }) {
    const menuPaperSx: any = {
        mt: 0.5,
        maxHeight: 388,
        minWidth: 360,
        bgcolor: '#49576d',
        color: '#f8fafc',
        border: '1px solid rgba(203, 213, 225, 0.22)',
        borderRadius: 1,
        boxShadow: '0 20px 40px rgba(0,0,0,0.45)',
        '& .MuiList-root': { py: 0.5 }
    };
    const menuListProps: any = { autoFocusItem: false, autoFocus: false, dense: true };
    const headerSx = {
        bgcolor: '#263247',
        color: '#d7deea',
        fontWeight: 800,
        lineHeight: '28px',
        fontSize: '0.7rem',
        letterSpacing: 0.45
    };
    const itemSx = {
        minHeight: 38,
        py: 0.25,
        px: 1.25,
        fontSize: '0.82rem',
        color: '#f8fafc',
        bgcolor: '#49576d',
        '&:hover': { bgcolor: '#57708d' },
        '&.Mui-selected': { bgcolor: '#547794' },
        '&.Mui-selected:hover': { bgcolor: '#6185a5' }
    };
    if (modbusOnly || (channels?.length && typeof channels[0] === 'object')) {
        const options = Array.isArray(channels) ? channels : [];
        const selectedValue = options.some(option => option.id === value) ? value : '';
        return (
            <Select
                value={selectedValue}
                onChange={(e) => onChange(e.target.value)}
                open={open}
                onOpen={onOpen}
                onClose={onClose}
                size="small"
                MenuProps={{
                    slotProps: { paper: { sx: menuPaperSx }, list: menuListProps },
                    disableAutoFocusItem: true,
                    disableAutoFocus: true
                }}
                SelectDisplayProps={{
                    onMouseDown: (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpen?.(e);
                    }
                }}
                sx={sx}
            >
                <ListSubheader sx={headerSx}>
                    DAQ-10 MODBUS
                </ListSubheader>
                {!options.length && (
                    <MenuItem value="" disabled sx={itemSx}>
                        Loading DAQ-10 Modbus registers...
                    </MenuItem>
                )}
                {options.map(option => (
                    <MenuItem key={option.id} value={option.id} sx={itemSx}>
                        {option.label}{option.unit ? ` (${option.unit})` : ''}
                    </MenuItem>
                ))}
            </Select>
        );
    }
    const allowed = channels && channels.length
        ? new Set(channels)
        : null;
    const groups = edrCatalog.categories
        .map(cat => ({
            cat,
            fields: cat.fields.filter(f => !allowed || allowed.has(`${cat.id}.${f.id}`))
        }))
        .filter(g => g.fields.length);
    return (
        <Select
            value={value}
            onChange={(e) => onChange(e.target.value)}
            open={open}
            onOpen={onOpen}
            onClose={onClose}
            size="small"
            MenuProps={{
                slotProps: { paper: { sx: menuPaperSx }, list: menuListProps },
                disableAutoFocusItem: true,
                disableAutoFocus: true
            }}
            SelectDisplayProps={{
                onMouseDown: (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpen?.(e);
                }
            }}
            sx={sx}
        >
            {groups.flatMap(({ cat, fields }) => [
                <ListSubheader key={`h-${cat.id}`} sx={headerSx}>
                    {cat.label.toUpperCase()}
                </ListSubheader>,
                ...fields.map(f => (
                    <MenuItem key={`${cat.id}.${f.id}`} value={`${cat.id}.${f.id}`} sx={itemSx}>
                        {f.label}{f.unit ? ` (${f.unit})` : ''}
                    </MenuItem>
                ))
            ])}
        </Select>
    );
}
