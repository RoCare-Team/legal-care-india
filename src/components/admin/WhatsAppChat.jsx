'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, CheckCheck, Check, Clock, FileText, Image as ImageIcon, Loader2,
  MapPin, MessageCircle, Mic, RefreshCw, Send, Video, LayoutTemplate, X, User,
} from 'lucide-react';

/** How often an open chat checks for new messages. */
const POLL_MS = 10_000;
/** WhatsApp's free-text window after the customer's last message. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

const TYPE_ICON = { image: ImageIcon, audio: Mic, video: Video, document: FileText, location: MapPin };

/** '919876543210' → '+91 98765 43210'. */
export function displayPhone(phone) {
  const p = String(phone || '');
  return p.length === 12 && p.startsWith('91') ? `+91 ${p.slice(2, 7)} ${p.slice(7)}` : `+${p}`;
}

/** Any stored phone as WhatsApp's 91XXXXXXXXXX, or '' if it is not an Indian mobile. */
export function toWaPhone(phone) {
  const ten = String(phone || '').replace(/\D/g, '').slice(-10);
  return /^[6-9]\d{9}$/.test(ten) ? `91${ten}` : '';
}

/* ── Avatar ──────────────────────────────────────────────────────── */

const AVATAR_TONES = [
  'bg-emerald-100 text-emerald-700',
  'bg-sky-100 text-sky-700',
  'bg-violet-100 text-violet-700',
  'bg-amber-100 text-amber-800',
  'bg-rose-100 text-rose-700',
  'bg-teal-100 text-teal-700',
  'bg-indigo-100 text-indigo-700',
  'bg-orange-100 text-orange-700',
];

/**
 * Up to two initials from a name, skipping honorifics. Built from whole
 * characters, not UTF-16 halves — `charAt(0)` on a name that starts with an
 * emoji returns half a surrogate pair and renders as "�".
 */
function initialsOf(name) {
  const words = String(name || '')
    .replace(/^(adv|advocate|shri|smt|mr|mrs|ms|dr)\.?\s*/i, '')
    .split(/\s+/)
    .map((w) => Array.from(w).find((ch) => /\p{L}/u.test(ch)))
    .filter(Boolean);
  return words.slice(0, 2).join('').toUpperCase();
}

/** A round avatar whose colour is fixed per contact, so a chat is recognisable at a glance. */
export function ChatAvatar({ name, seed, size = 'md' }) {
  const key = String(seed || name || '');
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  const tone = AVATAR_TONES[hash % AVATAR_TONES.length];
  const initials = initialsOf(name);
  const dims = size === 'lg' ? 'h-11 w-11 text-[15px]' : 'h-10 w-10 text-sm';
  return (
    <span className={`grid shrink-0 place-items-center rounded-full font-bold ${dims} ${tone}`}>
      {initials || <User className="h-4 w-4" aria-hidden="true" />}
    </span>
  );
}

/* ── Helpers ─────────────────────────────────────────────────────── */

function timeOnly(value) {
  return value ? new Date(value).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '';
}

function dayLabel(value) {
  if (!value) return '';
  const d = new Date(value);
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === new Date().toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function Ticks({ status }) {
  if (status === 'read') return <CheckCheck className="h-3.5 w-3.5 text-sky-500" aria-label="Read" />;
  if (status === 'delivered') return <CheckCheck className="h-3.5 w-3.5" aria-label="Delivered" />;
  if (status === 'sent') return <Check className="h-3.5 w-3.5" aria-label="Sent" />;
  if (status === 'pending' || status === 'queued') return <Clock className="h-3 w-3" aria-label="Pending" />;
  return null;
}

/** WhatsApp's wallpaper, approximated: a warm beige with a faint dot grid. */
const WALLPAPER = {
  backgroundColor: '#efeae2',
  backgroundImage: 'radial-gradient(rgba(84, 72, 50, 0.07) 1px, transparent 1px)',
  backgroundSize: '18px 18px',
};

/**
 * WhatsAppChat — one WhatsApp conversation, header to reply box: the full
 * history, a reply composer, and — once the 24-hour window has closed — a
 * way to reopen it with the contact_followup template.
 *
 * Used by the inbox page and the popup on the Lawyers page, so both look and
 * behave the same. History comes from Limbu laid over what the webhook stored
 * here; see getThread in lib/whatsappInbox.
 *
 * @param {object} props
 * @param {string} props.phone          91XXXXXXXXXX
 * @param {string} [props.name]         the name to show; else what WhatsApp knows
 * @param {object} [props.owner]        { kind, legalCareId } when known up front
 * @param {string} [props.lawyerId]     enables the template fallback when known
 *   up front; otherwise it is taken from the thread when the number is a lawyer's
 * @param {()=>void} [props.onBack]     shows a back arrow (phone layout)
 * @param {()=>void} [props.onClose]    shows a close button (popup)
 * @param {()=>void} [props.onSent]
 */
export default function WhatsAppChat({ phone, name, owner, lawyerId, onBack, onClose, onSent }) {
  const [thread, setThread] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');

  const [reason, setReason] = useState('');
  const [templating, setTemplating] = useState(false);
  const [templateNote, setTemplateNote] = useState('');

  const scrollRef = useRef(null);
  const inputRef = useRef(null);

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!phone) return;
    if (!quiet) setRefreshing(true);
    try {
      const res = await fetch(`/api/admin/whatsapp/conversations/${phone}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load the chat.');
      setThread(data);
      setLoadError('');
    } catch (err) {
      if (!quiet) setLoadError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [phone]);

  // A new number is a new chat: start clean, load, then keep it fresh.
  useEffect(() => {
    setThread(null);
    setLoading(true);
    setLoadError('');
    setDraft('');
    setSendError('');
    setTemplateNote('');
    load({ quiet: true });
    const t = setInterval(() => {
      if (!document.hidden) load({ quiet: true });
    }, POLL_MS);
    return () => clearInterval(t);
  }, [phone, load]);

  // Keep the newest message in view when one arrives.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread?.messages?.length]);

  // The composer grows with what is typed, up to a few lines.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [draft]);

  const send = async (e) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setSendError('');
    try {
      const res = await fetch(`/api/admin/whatsapp/conversations/${phone}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.message) {
        setThread((t) => (t ? { ...t, messages: [...t.messages, data.message] } : t));
      }
      if (!res.ok) {
        setSendError(data.error || 'Could not send the message.');
        return;
      }
      setDraft('');
      onSent?.();
      // Limbu takes a moment to record the reply and its ticks.
      setTimeout(() => load({ quiet: true }), 2500);
    } catch {
      setSendError('Could not reach the server.');
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const who = thread?.owner || owner || null;
  const targetLawyer = lawyerId || (who?.kind === 'lawyer' ? who.id : '');

  const sendTemplate = async () => {
    const why = reason.trim();
    if (!why || !targetLawyer) return;
    setTemplating(true);
    setTemplateNote('');
    try {
      const res = await fetch('/api/admin/whatsapp-campaign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [targetLawyer], campaign: 'contact_followup', reason: why }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.sent) {
        setTemplateNote(data.error || data.skipped || 'The template was not sent.');
        return;
      }
      setReason('');
      setTemplateNote('Template sent. Once they reply you can chat normally.');
      onSent?.();
      setTimeout(() => load({ quiet: true }), 3000);
    } catch {
      setTemplateNote('Could not reach the server.');
    } finally {
      setTemplating(false);
    }
  };

  const messages = thread?.messages || [];
  const windowOpen = thread?.lastInboundAt
    ? Date.now() - new Date(thread.lastInboundAt).getTime() < WINDOW_MS
    : false;
  const title = name || who?.name || thread?.contactName || displayPhone(phone);
  const waName = thread?.contactName;

  let lastDay = '';
  let lastDirection = '';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ── Header ─────────────────────────────────────────────── */}
      <header className="flex items-center gap-3 border-b border-ink/8 bg-white px-3 py-2.5 sm:px-4">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink/60 hover:bg-ink/5 md:hidden"
            aria-label="Back to chats"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        )}
        <ChatAvatar name={title} seed={phone} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <p className="truncate text-[15px] font-semibold text-ink">{title}</p>
            {who && (
              <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                who.kind === 'lawyer' ? 'bg-primary/10 text-primary' : 'bg-violet-100 text-violet-700'
              }`}>
                {who.kind === 'lawyer' ? `Lawyer${who.legalCareId ? ` · ${who.legalCareId}` : ''}` : 'Client'}
              </span>
            )}
          </div>
          <p className="flex min-w-0 items-center gap-1.5 truncate text-[12.5px] text-ink/50">
            <span>{displayPhone(phone)}</span>
            {waName && waName.toLowerCase() !== String(title).toLowerCase() && (
              <span className="truncate">· ~{waName}</span>
            )}
          </p>
        </div>

        {thread && (
          <span
            className={`hidden shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-semibold sm:inline-flex ${
              windowOpen ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
            }`}
            title={windowOpen ? 'They wrote in the last 24 hours, so you can reply freely.' : 'Only a template can be sent until they reply.'}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${windowOpen ? 'bg-emerald-500' : 'bg-amber-500'}`} />
            {windowOpen ? 'Can reply' : 'Template only'}
          </span>
        )}
        <button
          type="button"
          onClick={() => load()}
          disabled={refreshing}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink/55 hover:bg-ink/5 disabled:opacity-50"
          aria-label="Refresh"
          title="Refresh"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink/55 hover:bg-ink/5"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </header>

      {/* ── Messages ───────────────────────────────────────────── */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-8" style={WALLPAPER}>
        {loading ? (
          <div className="grid h-full place-items-center text-ink/40">
            <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
          </div>
        ) : loadError ? (
          <p className="mx-auto mt-10 max-w-sm rounded-xl bg-white px-4 py-3 text-center text-sm text-rose-600 shadow-sm">
            {loadError}
          </p>
        ) : messages.length === 0 ? (
          <div className="grid h-full place-items-center">
            <div className="max-w-xs rounded-2xl bg-white/90 px-6 py-5 text-center shadow-sm">
              <MessageCircle className="mx-auto mb-2 h-8 w-8 text-emerald-500" aria-hidden="true" />
              <p className="text-sm font-semibold text-ink">No messages yet</p>
              <p className="mt-1 text-[12.5px] text-ink/55">
                Start with a template. WhatsApp allows free text only after they reply.
              </p>
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col">
            <p className="mx-auto mb-3 rounded-lg bg-[#fff5c4] px-3 py-1.5 text-center text-[11.5px] text-ink/60 shadow-sm">
              {messages.length} message{messages.length === 1 ? '' : 's'} with this number
            </p>
            {messages.map((m) => {
              const mine = m.direction === 'out';
              const Icon = m.type === 'template' ? LayoutTemplate : TYPE_ICON[m.type];
              const day = dayLabel(m.sentAt);
              const showDay = day !== lastDay;
              // A run of messages from one side sits close together, and only
              // the first carries the bubble's tail — as WhatsApp draws it.
              const startsRun = showDay || m.direction !== lastDirection;
              lastDay = day;
              lastDirection = m.direction;
              const failed = mine && m.status === 'failed';
              return (
                <div key={m.id}>
                  {showDay && (
                    <div className="my-3 flex justify-center">
                      <span className="rounded-lg bg-white px-3 py-1 text-[11.5px] font-medium text-ink/55 shadow-sm">
                        {day}
                      </span>
                    </div>
                  )}
                  <div className={`flex ${mine ? 'justify-end' : 'justify-start'} ${startsRun ? 'mt-2.5' : 'mt-0.5'}`}>
                    <div
                      className={`relative max-w-[85%] rounded-xl px-2.5 pb-1.5 pt-2 text-[14px] leading-snug text-[#111b21] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] sm:max-w-[65%] ${
                        failed ? 'bg-rose-50 ring-1 ring-rose-200' : mine ? 'bg-[#d9fdd3]' : 'bg-white'
                      } ${startsRun ? (mine ? 'rounded-tr-none' : 'rounded-tl-none') : ''}`}
                    >
                      {startsRun && (
                        <span
                          aria-hidden="true"
                          className={`absolute top-0 h-3 w-2 ${
                            mine
                              ? `-right-2 ${failed ? 'bg-rose-50' : 'bg-[#d9fdd3]'} [clip-path:polygon(0_0,100%_0,0_100%)]`
                              : '-left-2 bg-white [clip-path:polygon(0_0,100%_0,100%_100%)]'
                          }`}
                        />
                      )}
                      <div className="relative">
                      {Icon && (
                        <span className={`mb-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold ${
                          m.type === 'template' ? 'bg-emerald-600/10 text-emerald-800' : 'bg-ink/5 text-ink/60'
                        }`}>
                          <Icon className="h-3 w-3" aria-hidden="true" />
                          {m.type === 'template' ? m.templateName || 'template' : m.type}
                        </span>
                      )}
                      {m.mediaUrl && m.type === 'image' && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={m.mediaUrl} alt="" className="mb-1 max-h-72 rounded-lg" />
                      )}
                      {m.mediaUrl && m.type !== 'image' && (
                        <a
                          href={m.mediaUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mb-1 flex items-center gap-2 rounded-lg bg-black/5 px-2.5 py-2 text-[12.5px] font-semibold text-ink/75 hover:bg-black/10"
                        >
                          <FileText className="h-4 w-4" aria-hidden="true" />
                          Open {m.type === 'template' ? 'attachment' : m.type}
                        </a>
                      )}
                      {m.content ? (
                        <p className="whitespace-pre-wrap break-words pr-1">
                          {m.content}
                          {/* Room for the time so it never sits on the last word. */}
                          <span className="inline-block w-16" aria-hidden="true" />
                        </p>
                      ) : (
                        !m.mediaUrl && <p className="pr-16 italic text-ink/45">[{m.type} message]</p>
                      )}
                      <span className="absolute -bottom-0.5 right-0 flex items-center gap-0.5 text-[10.5px] text-ink/45">
                        {timeOnly(m.sentAt)}
                        {mine && !failed && <Ticks status={m.status} />}
                      </span>
                      </div>
                      {m.buttons?.length > 0 && (
                        <div className="-mx-2.5 mt-2 divide-y divide-ink/8 border-t border-ink/8">
                          {m.buttons.map((b) => (
                            <p key={b} className="py-1.5 text-center text-[13px] font-medium text-[#008069]">{b}</p>
                          ))}
                        </div>
                      )}
                      {failed && (
                        <p className="mt-1.5 flex items-start gap-1 border-t border-rose-200 pt-1.5 text-[11.5px] font-medium text-rose-600">
                          <AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden="true" />
                          Not delivered{m.error ? `: ${m.error}` : ''}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Template fallback ──────────────────────────────────── */}
      {thread && !windowOpen && (
        <div className="border-t border-amber-200 bg-gradient-to-r from-amber-50 to-orange-50 px-4 py-3">
          <p className="flex items-start gap-2 text-[12.5px] text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
            <span>
              <strong className="font-semibold">
                {thread.lastInboundAt ? 'Last reply was over 24 hours ago.' : 'They have not written to you yet.'}
              </strong>{' '}
              WhatsApp only allows a template now.
              {targetLawyer ? '' : ' Send one from the Lawyers page.'}
            </span>
          </p>
          {targetLawyer && (
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={200}
                placeholder="Regarding… e.g. your profile verification"
                className="min-w-0 flex-1 rounded-full border border-amber-200 bg-white px-4 py-2 text-sm text-ink outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-200"
              />
              <button
                type="button"
                onClick={sendTemplate}
                disabled={templating || !reason.trim()}
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
              >
                {templating ? <Loader2 className="h-4 w-4 animate-spin" /> : <LayoutTemplate className="h-4 w-4" />}
                Send follow-up template
              </button>
            </div>
          )}
          {templateNote && <p className="mt-1.5 text-[12.5px] font-medium text-amber-900">{templateNote}</p>}
        </div>
      )}

      {/* ── Composer ───────────────────────────────────────────── */}
      <form onSubmit={send} className="flex items-end gap-2 bg-[#f0f2f5] px-3 py-2.5">
        <textarea
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) send(e);
          }}
          rows={1}
          maxLength={4096}
          placeholder="Type a message"
          className="min-h-[42px] flex-1 resize-none rounded-3xl border-0 bg-white px-4 py-2.5 text-[14px] text-ink shadow-sm outline-none ring-1 ring-transparent placeholder:text-ink/40 focus:ring-emerald-300"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-[#00a884] text-white shadow-sm transition hover:bg-[#008f6f] disabled:bg-ink/15 disabled:text-white"
          aria-label="Send"
          title="Send (Enter)"
        >
          {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-[18px] w-[18px] -translate-x-px translate-y-px" />}
        </button>
      </form>
      {sendError && (
        <p className="flex items-center gap-1.5 bg-[#f0f2f5] px-4 pb-2.5 text-[12.5px] font-medium text-rose-600">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          {sendError}
        </p>
      )}
    </div>
  );
}
