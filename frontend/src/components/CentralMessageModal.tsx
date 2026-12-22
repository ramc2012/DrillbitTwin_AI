import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Reply, SendHorizontal } from 'lucide-react';
import { acknowledgeRigMessage, getRigMessages, replyRigMessage } from '../api';

const TYPE_OPTIONS = [
    { value: 'general', label: 'General' },
    { value: 'instruction', label: 'Instruction' },
    { value: 'warning', label: 'Warning' },
    { value: 'safety', label: 'Safety' },
    { value: 'maintenance', label: 'Maintenance' },
    { value: 'network', label: 'Network' },
    { value: 'etp', label: 'ETP' },
];

function formatWhen(value) {
    if (!value) return '--';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '--';
    return date.toLocaleString('en-GB', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    });
}

function titleFromMessage(message) {
    const typeLabel = TYPE_OPTIONS.find((item) => item.value === message.messageType)?.label || 'General';
    return `${typeLabel} · Central Control Room`;
}

export default function CentralMessageModal({ isOpen, onClose, role }: { isOpen?: any; onClose?: (...args: any[]) => void; role?: any }) {
    const [messages, setMessages] = useState([]);
    const [loading, setLoading] = useState(false);
    const [replyDrafts, setReplyDrafts] = useState({});
    const canSend = role === 'admin' || role === 'operator';

    const loadMessages = async () => {
        setLoading(true);
        try {
            const data = await getRigMessages(100);
            setMessages(data);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (!isOpen) return;
        loadMessages();
        const timer = setInterval(loadMessages, 10000);
        return () => clearInterval(timer);
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) return;
        const handleIncomingMessage = () => {
            loadMessages();
        };
        window.addEventListener('central_message_received', handleIncomingMessage);
        return () => window.removeEventListener('central_message_received', handleIncomingMessage);
    }, [isOpen]);

    const hasOpenMessages = useMemo(
        () => messages.some((message) => message.status === 'sent'),
        [messages]
    );

    const handleReply = async (messageId) => {
        const replyText = (replyDrafts[messageId] || '').trim();
        if (!replyText) return;
        await replyRigMessage(messageId, replyText);
        await acknowledgeRigMessage(messageId);
        setReplyDrafts((prev) => ({ ...prev, [messageId]: '' }));
        await loadMessages();
    };

    const handleAck = async (messageId) => {
        await acknowledgeRigMessage(messageId);
        await loadMessages();
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 px-3 py-4">
            <div className="flex h-[92vh] w-full max-w-[1360px] flex-col overflow-hidden rounded-[10px] border border-white/10 bg-[#4a566b] shadow-2xl shadow-black/50">
                <div className="flex items-center justify-between px-8 pb-5 pt-7">
                    <div>
                        <h2 className="text-[28px] font-black tracking-tight text-cyan-400">Central Message History</h2>
                        <p className="mt-1 text-sm text-slate-200/80">
                            AHWR-style history view with inline replies and acknowledgement tracking.
                        </p>
                    </div>
                    <button
                        onClick={loadMessages}
                        className="inline-flex items-center gap-2 rounded-xl border border-cyan-400/25 bg-[#1b2538] px-4 py-2 text-sm font-bold text-cyan-300 transition hover:bg-[#23304a]"
                    >
                        <RefreshCw size={16} />
                        {loading ? 'Refreshing...' : 'Refresh'}
                    </button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-6">
                    <div className="space-y-4">
                        {messages.length === 0 ? (
                            <div className="rounded-[8px] border border-white/10 bg-[#111a2c] px-5 py-8 text-center text-lg text-slate-300">
                                No central messages available.
                            </div>
                        ) : (
                            messages.map((message) => (
                                <div key={message.id} className="rounded-[6px] border border-white/10 bg-[#111a2c] px-4 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.02)]">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="text-[24px] font-black leading-tight text-cyan-400">
                                                {message.subject?.trim() || titleFromMessage(message)}
                                            </div>
                                        </div>
                                        <div className="shrink-0 text-right text-[18px] font-medium text-slate-400">
                                            {formatWhen(message.createdAt)}
                                        </div>
                                    </div>

                                    <div className="mt-4 text-[18px] text-white">
                                        {message.body}
                                    </div>

                                    <div className="mt-6 text-[16px] text-slate-400">
                                        From Asset Administrator · Rig E-1400-17
                                        {message.acknowledgedBy ? ` · ACK by ${message.acknowledgedBy}` : ''}
                                    </div>

                                    {message.replyText ? (
                                        <div className="mt-4 border-l-[4px] border-emerald-400 pl-4">
                                            <div className="text-[16px] font-black text-emerald-100">
                                                Reply by {message.repliedBy || '--'} · {formatWhen(message.repliedAt)}
                                            </div>
                                            <div className="mt-1 text-[16px] text-emerald-50">
                                                {message.replyText}
                                            </div>
                                        </div>
                                    ) : null}

                                    {canSend ? (
                                        <div className="mt-4 flex items-center gap-3">
                                            <input
                                                value={replyDrafts[message.id] || ''}
                                                onChange={(event) => setReplyDrafts((prev) => ({ ...prev, [message.id]: event.target.value }))}
                                                placeholder="Type reply to Central Message Centre"
                                                className="min-w-0 flex-1 rounded-[6px] border border-cyan-500/30 bg-[#020716] px-4 py-3 text-[18px] text-white outline-none placeholder:text-slate-500 focus:border-cyan-400"
                                            />
                                            <button
                                                onClick={() => handleReply(message.id)}
                                                disabled={!(replyDrafts[message.id] || '').trim()}
                                                className="inline-flex items-center gap-2 rounded-[6px] bg-cyan-500 px-5 py-3 text-[18px] font-black text-[#041726] transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
                                            >
                                                <SendHorizontal size={18} />
                                                REPLY
                                            </button>
                                            {!message.acknowledgedBy ? (
                                                <button
                                                    onClick={() => handleAck(message.id)}
                                                    className="inline-flex items-center gap-2 rounded-[6px] border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-[16px] font-black text-emerald-200 transition hover:bg-emerald-500/20"
                                                >
                                                    <Reply size={16} />
                                                    ACK
                                                </button>
                                            ) : null}
                                        </div>
                                    ) : null}
                                </div>
                            ))
                        )}
                    </div>
                </div>

                <div className="flex items-center justify-between border-t border-white/10 bg-[#4a566b] px-8 py-5">
                    <div className="text-sm text-slate-200/80">
                        {hasOpenMessages ? 'Open central messages are pending reply or acknowledgement.' : 'All central messages are currently handled.'}
                    </div>
                    <button
                        onClick={onClose}
                        className="text-[18px] font-medium uppercase tracking-wide text-cyan-400 transition hover:text-cyan-300"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
}
