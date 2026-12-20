import React from 'react';
import { Link } from 'react-router-dom';
import { Cpu, MapPin, Settings, Users } from 'lucide-react';

const SETUP_LINKS = [
    {
        to: '/users',
        icon: Users,
        title: 'Users',
        detail: 'Add accounts and assign operator, viewer, or admin roles.',
    },
    {
        to: '/users?tab=modbus',
        icon: Cpu,
        title: 'Modbus and PLC tags',
        detail: 'Commission DAQ, BOP, pump, and engine devices and their registers.',
    },
    {
        to: '/well',
        icon: MapPin,
        title: 'Well setup',
        detail: 'Create the active well, then keep reports and exports on that well.',
    },
    {
        to: '/analytics/configuration',
        icon: Settings,
        title: 'Analytics configuration',
        detail: 'Enter the well programme, records, thresholds, and data-source mode.',
    },
];

export default function Setup() {
    return (
        <div className="mx-auto max-w-5xl">
            <header className="mb-6">
                <h1 className="text-3xl font-bold">Setup</h1>
                <p className="mt-1 text-gray-400">One place for users, PLC tags, well setup, and analytics configuration.</p>
            </header>
            <div className="grid gap-4 md:grid-cols-2">
                {SETUP_LINKS.map((item) => {
                    const Icon = item.icon;
                    return (
                        <Link
                            key={item.to}
                            to={item.to}
                            className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 transition hover:border-sky-400/40 hover:bg-white/[0.06]"
                        >
                            <div className="mb-3 flex items-center gap-3">
                                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-300">
                                    <Icon size={18} />
                                </span>
                                <h2 className="text-lg font-bold text-white">{item.title}</h2>
                            </div>
                            <p className="text-sm leading-relaxed text-slate-300">{item.detail}</p>
                        </Link>
                    );
                })}
            </div>
        </div>
    );
}
