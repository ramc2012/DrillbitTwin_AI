// In-memory visual preview only. No sample is sent to the historian or PLC.
export function makeEnergyPreview(hours) {
    const slots = ['gs1', 'gs2', 'gs3', 'gs4'];
    const now = Date.now();
    const steps = 48;
    const intervalMs = hours * 3600000 / steps;
    const ratings = [720, 760, 680, 800];
    const bases = [310, 270, 0, 350];
    const periods = [
        { from: 0, to: 25, on: true },
        { from: 25, to: 35, on: false },
        { from: 35, to: 65, on: true },
        { from: 65, to: 75, on: false },
        { from: 75, to: 100, on: true },
    ];
    const startedAt = now - hours * 3600000;
    const history: any = { profile: {}, series: {}, timeline: {}, loading: false,
        from: new Date(startedAt).toISOString(), to: new Date(now).toISOString(),
        aggregateBands: periods.map(({ from, to, on }) => ({
            state: on ? 'running_loaded' : 'stopped', label: on ? 'ON' : 'OFF',
            offset_pct: from, width_pct: to - from,
        })) };
    const generators = {};
    for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const series = Array.from({ length: steps + 1 }, (_, j) => {
            const wave = 1 + 0.13 * Math.sin(j * 0.31 + i * 1.4);
            const on = periods.find(({ from, to }) => j / steps * 100 >= from && j / steps * 100 < to)?.on ?? true;
            const power = i === 2 || !on ? 0 : Math.round(bases[i] * wave * 10) / 10;
            return { time: new Date(now - (steps - j) * intervalMs).toISOString(), active_power_in_use: power,
                _interval_ms: intervalMs };
        });
        const energy = series.slice(1).reduce((sum, row) => sum + row.active_power_in_use * intervalMs / 3600000, 0);
        history.series[slot] = series;
        history.profile[slot] = { configured: true, window: { observed_s: hours * 3600,
            durations_s: { unknown: 0 }, energy_kwh: energy } };
        history.timeline[slot] = { bands: i === 2 ? [{ state: 'stopped', label: 'Stopped',
            from: series[0].time, to: series.at(-1).time, offset_pct: 0, width_pct: 100 }]
            : history.aggregateBands.map((band) => ({ ...band,
                from: new Date(startedAt + band.offset_pct / 100 * hours * 3600000).toISOString(),
                to: new Date(startedAt + (band.offset_pct + band.width_pct) / 100 * hours * 3600000).toISOString() })) };
        generators[slot] = { configured: true, connected: true, state: i === 2 ? 'stopped' : 'running_loaded',
            state_label: i === 2 ? 'Stopped' : 'Running', sampled_at: series.at(-1).time,
            data: { active_power_in_use: series.at(-1).active_power_in_use } };
    }
    return { generators, settings: { slots: Object.fromEntries(slots.map((slot, i) => [slot, { rated_power_kw: ratings[i] }])) },
        history, fuelLiters: Object.values<any>(history.profile).reduce((sum: number, entry) => sum + entry.window.energy_kwh, 0) / 4.1 };
}
