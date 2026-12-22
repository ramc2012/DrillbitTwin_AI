// Synthetic, in-memory dashboard preview. Never sent to or read from the historian.
const hash = text => Array.from(text).reduce((n: any, c: any) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);

function seriesName(panel, target, index) {
    const overrides = panel.fieldConfig?.overrides || [];
    const direct = overrides.find(o => o.matcher?.id === 'byFrameRefID' && o.matcher.options === target.refId);
    const named = direct?.properties?.find(p => p.id === 'displayName')?.value;
    const field = overrides.filter(o => o.matcher?.id === 'byName')[index]?.matcher?.options;
    return named || field || `${panel.title || 'Sample'} ${target.refId}`;
}

function sample(name, seed, position) {
    const label = name.toLowerCase();
    if (/online|running|on.off|status/.test(label)) return (seed + Math.floor(position / 5)) % 3 ? 1 : 0;
    const base = /percent|efficien|\b%/.test(label) ? 72
        : /voltage/.test(label) ? 415 : /current/.test(label) ? 160
            : /power/.test(label) ? 340 : /hour/.test(label) ? 870
                : /temper/.test(label) ? 78 : /flow/.test(label) ? 42 : 56;
    const swing = Math.sin(position * 0.58 + seed % 13) * (base * 0.12);
    return Math.round((base + swing + seed % 11) * 10) / 10;
}

export function makeEnerTwinDemo(doc, start, stop) {
    const panels = {};
    for (const panel of doc.panels) {
        const frames = (panel.targets || []).filter(target => !target.hide).map((target, index) => {
            const name = seriesName(panel, target, index);
            const seed = hash(`${doc.uid}:${panel.id}:${target.refId}`);
            const rows = Array.from({ length: 24 }, (_, i) => ({
                _time: new Date(start + (stop - start) * i / 23).toISOString(),
                _field: name,
                _value: i === 8 || i === 17 ? null : sample(name, seed, i),
            }));
            const value = rows.at(-1)._value;
            return { name, ref: target.refId, labels: {}, rows, sampled: false,
                summaries: { [name]: { last: value, lastNotNull: value } } };
        });
        panels[panel.id] = { frames, targets: {}, table: null, synthetic: true };
    }
    return { status: 'demo', panels, period: { start, stop }, synthetic: true };
}
