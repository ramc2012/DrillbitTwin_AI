import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { loginUser } from '../api';
import { Lock, User } from 'lucide-react';
import { storeAuthSession } from '../auth';
import ongcLogo from '../assets/ongc_logo.png';
import twinIcon from '../assets/DrillbitTwin.ico';

export default function Login({ setAuth, setRole }: { setAuth?: any; setRole?: any }) {
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [domain, setDomain] = useState('');
    const [signInMode, setSignInMode] = useState('local');
    const [error, setError] = useState('');
    const navigate = useNavigate();

    const handleLogin = async (event) => {
        event.preventDefault();
        setError('');
        if (signInMode === 'domain') {
            setError('Windows Domain sign-in is not configured on this server yet. Use Local account or contact your administrator to connect Active Directory.');
            return;
        }
        try {
            const data = await loginUser(username, password);
            storeAuthSession(data);
            setAuth(true);
            setRole(data.role);
            navigate('/');
        } catch {
            setError('Unable to sign in. Check your user ID and password.');
        }
    };

    return (
        <main className="min-h-screen bg-[#0b1220] text-white md:grid md:grid-cols-[55%_45%]">
            <section aria-label="Drilling rig and application branding" className="relative flex min-h-[38vh] flex-col justify-between gap-8 overflow-hidden border-b border-white/10 px-6 py-6 md:min-h-screen md:border-b-0 md:border-r md:px-8 md:py-8">
                <img src="/rig3d.png" alt="Drilling rig" className="absolute inset-0 h-full w-full object-cover object-center" />
                <div className="absolute inset-0 bg-gradient-to-b from-slate-950/55 via-slate-950/20 to-slate-950/75" />
                <div className="absolute inset-0 bg-gradient-to-r from-slate-950/10 via-transparent to-[#0b1220]/65" />
                <div className="relative flex items-center gap-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-sky-300/30 bg-slate-950/45 p-1.5 shadow-lg backdrop-blur-sm">
                        <img src={twinIcon} alt="" className="h-full w-full object-contain" />
                    </div>
                    <div>
                        <h1 className="text-lg font-extrabold tracking-wide sm:text-xl">DrillBit_Twin</h1>
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-sky-200">Drilling Operations</p>
                    </div>
                </div>
                <div className="relative hidden max-w-md md:block">
                    <p className="text-xl font-semibold leading-relaxed text-slate-100 drop-shadow-lg">
                        Rig status, alarms, and operational performance.
                    </p>
                    <div className="mt-4 h-[3px] w-20 rounded-full bg-gradient-to-r from-sky-400 to-amber-400" />
                </div>
                <div className="relative w-fit rounded-xl border border-white/50 bg-white/95 p-2.5 shadow-2xl shadow-black/40">
                    <img src={ongcLogo} alt="ONGC Energy: Now and Next" className="h-auto w-40 sm:w-48" />
                </div>
            </section>

            <section className="flex min-h-[62vh] items-center justify-center bg-[#0b1220] px-5 py-8 md:min-h-screen md:px-8 lg:px-10">
                <div className="relative w-full max-w-[430px] overflow-hidden rounded-2xl border border-slate-400/20 bg-slate-900/80 px-6 py-7 shadow-2xl shadow-black/40 backdrop-blur-xl sm:px-8 sm:py-8">
                    <div className="absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-cyan-300/80 to-transparent" />
                    <div className="mb-6">
                        <h2 className="text-2xl font-extrabold tracking-tight text-white sm:text-[27px]">DrillBit_Twin sign in</h2>
                        <p className="mt-1 text-sm text-slate-400">Sign in to your account</p>
                    </div>

                    <div className="mb-6 grid grid-cols-2 overflow-hidden rounded-lg border border-white/15 bg-slate-950/20" role="tablist" aria-label="Sign-in method">
                        <button type="button" role="tab" aria-selected={signInMode === 'local'} onClick={() => { setSignInMode('local'); setError(''); }} className={`p-3 text-sm font-semibold transition ${signInMode === 'local' ? 'bg-sky-500/25 text-white ring-1 ring-inset ring-sky-400' : 'text-slate-300 hover:bg-white/5'}`}>
                            Local account
                        </button>
                        <button type="button" role="tab" aria-selected={signInMode === 'domain'} onClick={() => { setSignInMode('domain'); setError(''); }} className={`border-l border-white/10 p-3 text-sm font-semibold transition ${signInMode === 'domain' ? 'bg-sky-500/25 text-white ring-1 ring-inset ring-sky-400' : 'text-slate-300 hover:bg-white/5'}`}>
                            Windows Domain
                        </button>
                    </div>

                    {signInMode === 'domain' && <div className="mb-5 rounded-lg border border-amber-300/25 bg-amber-400/10 p-3 text-xs leading-relaxed text-amber-100">
                        Domain credentials are not sent until Active Directory is configured on the application server.
                    </div>}

                    {error && <div role="alert" className="mb-5 rounded-lg border border-rose-300/30 bg-rose-500/15 p-3 text-sm text-rose-100">{error}</div>}

                    <form onSubmit={handleLogin} className="space-y-4">
                        {signInMode === 'domain' && <label className="block">
                            <span className="mb-2 block pl-2 text-sm font-medium text-slate-300">Windows Domain <span className="text-cyan-200">*</span></span>
                            <span className="flex h-[58px] items-center rounded-md border border-slate-400/20 bg-slate-950/20 focus-within:ring-2 focus-within:ring-sky-300">
                                <input type="text" required autoComplete="organization" aria-label="Windows Domain" placeholder="e.g. COMPANY.LOCAL" className="h-full min-w-0 flex-1 rounded-md bg-transparent px-4 text-base text-white outline-none placeholder:text-slate-400" value={domain} onChange={event => setDomain(event.target.value)} />
                            </span>
                        </label>}

                        <label className="block">
                            <span className="mb-2 block pl-2 text-sm font-medium text-slate-300">{signInMode === 'domain' ? 'Domain User ID' : 'User ID'} <span className="text-sky-300">*</span></span>
                            <span className="flex h-[60px] items-center rounded-md border border-slate-400/20 bg-[#286d9b] focus-within:ring-2 focus-within:ring-sky-300 sm:h-16">
                                <span className="flex h-full w-14 shrink-0 items-center justify-center border-r border-white/10 text-slate-200/80"><User size={21} /></span>
                                <input
                                    type="text"
                                    required
                                    autoComplete="username"
                                    aria-label={signInMode === 'domain' ? 'Domain User ID' : 'User ID'}
                                    className="h-full min-w-0 flex-1 rounded-r-md bg-transparent px-4 text-lg text-white outline-none placeholder:text-slate-200/60"
                                    value={username}
                                    onChange={event => setUsername(event.target.value)}
                                />
                            </span>
                        </label>

                        <label className="block">
                            <span className="mb-2 block pl-2 text-sm font-medium text-slate-300">Password <span className="text-sky-300">*</span></span>
                            <span className="flex h-[60px] items-center rounded-md border border-slate-400/20 bg-[#286d9b] focus-within:ring-2 focus-within:ring-sky-300 sm:h-16">
                                <span className="flex h-full w-14 shrink-0 items-center justify-center border-r border-white/10 text-slate-200/80"><Lock size={21} /></span>
                                <input
                                    type="password"
                                    required
                                    autoComplete="current-password"
                                    aria-label="Password"
                                    className="h-full min-w-0 flex-1 rounded-r-md bg-transparent px-4 text-lg text-white outline-none placeholder:text-slate-200/60"
                                    value={password}
                                    onChange={event => setPassword(event.target.value)}
                                />
                            </span>
                        </label>

                        <button type="submit" className="mt-2 h-14 w-full rounded-md bg-sky-400 text-base font-extrabold text-slate-950 shadow-lg shadow-sky-950/20 transition hover:bg-sky-300 focus:outline-none focus:ring-2 focus:ring-white/80 active:scale-[0.99]">
                            {signInMode === 'domain' ? 'DOMAIN SIGN IN' : 'DRILLBIT_TWIN SIGN IN'}
                        </button>
                        <p className="pt-1 text-center text-xs text-slate-500">© ONGC · Oil and Natural Gas Corporation</p>
                    </form>
                </div>
            </section>
        </main>
    );
}
