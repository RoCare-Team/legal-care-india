'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Check, FileText, Image as ImageIcon, Loader2, MapPin,
  MessageCircle, Mic, Search, Send, Video,
} from 'lucide-react';
import { AdminAvatar } from './DataTable';

/** How often the open screen checks for new messages. */
const POLL_MS = 10_000;
/** WhatsApp's free-text window after the customer's last message. */
const WINDOW_MS = 24 * 60 * 60 * 1000;

const TYPE_ICON = { image: ImageIcon, audio: Mic, video: Video, document: FileText, location: MapPin };

function timeLabel(value) {
  if (!value) return '';
  const d = new Date(value);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay
    ? d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function displayPhone(phone) {
  const p = String(phone || '');
  return p.length === 12 && p.startsWith('91') ? `+91 ${p.slice(2, 7)} ${p.slice(7)}` : `+${p}`;
}

function titleOf(c) {
  return c?.owner?.name || c?.contactName || displayPhone(c?.phone);
}

/**
 * WhatsAppInbox — two panes: conversations on the left, the open chat on the
 * right with a reply box. On a phone it is one pane at a time.
 *
 * Messages arrive by webhook into the database; this screen polls rather than
 * holding a socket, which is plenty for an admin inbox and needs nothing extra
 * running on the server.
 */
export default function WhatsAppInbox() {
  const [conversations, setConversations] = useState([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState('');
  const [query, setQuery] = useState('');

  const [active, setActive] = useState(''); // phone
  const [thread, setThread] = useState(null);
  const [loadingThread, setLoadingThread] = useState(false);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const bottomRef = useRef(null);

  const loadList = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/whatsapp/conversations', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load conversations.');
      setConversations(data.conversations || []);
      setListError('');
    } catch (err) {
      setListError(err.message);
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadThread = useCallback(async (phone, { quiet = false } = {}) => {
    if (!phone) return;
    if (!quiet) setLoadingThread(true);
    try {
      const res = await fetch(`/api/admin/whatsapp/conversations/${phone}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setThread(data);
    } finally {
      if (!quiet) setLoadingThread(false);
    }
  }, []);

  // First load, then poll the list and the open chat together.
  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.hidden) return;
      loadList();
      if (active) loadThread(active, { quiet: true });
    }, POLL_MS);
    return () => clearInterval(t);
  }, [active, loadList, loadThread]);

  const open = (phone) => {
    setActive(phone);
    setThread(null);
    setDraft('');
    setSendError('');
    loadThread(phone);
    // Opening reads it, so clear its badge straight away rather than at the next poll.
    setConversations((list) => list.map((c) => (c.phone === phone ? { ...c, unread: 0 } : c)));
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [thread?.messages?.length]);

  const send = async (e) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !active) return;
    setSending(true);
    setSendError('');
    try {
      const res = await fetch(`/api/admin/whatsapp/conversations/${active}`, {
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
      loadList();
    } catch {
      setSendError('Could not reach the server.');
    } finally {
      setSending(false);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) =>
      [c.phone, c.contactName, c.owner?.name, c.lastContent].some((v) =>
        String(v || '').toLowerCase().includes(q)
      )
    );
  }, [conversations, query]);

  const activeConv = conversations.find((c) => c.phone === active);
  const lastIn = thread?.lastInboundAt || activeConv?.lastInboundAt;
  const windowOpen = lastIn ? Date.now() - new Date(lastIn).getTime() < WINDOW_MS : false;

  return (
    <div className="flex h-[calc(100vh-11rem)] min-h-[480px] overflow-hidden rounded-2xl border border-ink/10 bg-surface shadow-sm">
      {/* ── Conversation list ─────────────────────────────────────── */}
      <aside className={`${active ? 'hidden md:flex' : 'flex'} w-full flex-col border-r border-ink/8 md:w-80 lg:w-96`}>
        <div className="border-b border-ink/8 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/35" aria-hidden="true" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, number, message…"
              className="w-full rounded-xl border border-ink/15 py-2 pl-9 pr-3 text-sm outline-none focus:border-primary"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loadingList ? (
            <div className="grid place-items-center py-16 text-ink/40">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            </div>
          ) : listError ? (
            <p className="p-4 text-sm text-rose-600">{listError}</p>
          ) : filtered.length === 0 ? (
            <div className="px-6 py-16 text-center text-sm text-ink/45">
              <MessageCircle className="mx-auto mb-2 h-8 w-8 text-ink/20" aria-hidden="true" />
              {conversations.length === 0
                ? 'No WhatsApp messages yet. They appear here as soon as someone writes to your business number.'
                : 'Nothing matches your search.'}
            </div>
          ) : (
            <ul>
              {filtered.map((c) => (
                <li key={c.phone}>
                  <button
                    type="button"
                    onClick={() => open(c.phone)}
                    className={`flex w-full items-start gap-3 border-b border-ink/5 px-3 py-3 text-left transition-colors hover:bg-muted/60 ${
                      c.phone === active ? 'bg-emerald-50' : ''
                    }`}
                  >
                    <AdminAvatar name={titleOf(c)} tone="bg-emerald-500/15 text-emerald-700" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className={`truncate text-sm ${c.unread ? 'font-bold text-ink' : 'font-semibold text-ink/85'}`}>
                          {titleOf(c)}
                        </span>
                        <span className={`shrink-0 text-[11px] ${c.unread ? 'font-semibold text-emerald-600' : 'text-ink/40'}`}>
                          {timeLabel(c.lastAt)}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5">
                        {c.owner && (
                          <span className={`shrink-0 rounded px-1.5 py-px text-[10px] font-bold uppercase ${
                            c.owner.kind === 'lawyer' ? 'bg-primary/10 text-primary' : 'bg-ink/8 text-ink/55'
                          }`}>
                            {c.owner.kind}
                          </span>
                        )}
                        <span className="truncate text-[12.5px] text-ink/55">
                          {c.lastDirection === 'out' && 'You: '}
                          {c.lastContent}
                        </span>
                        {c.unread > 0 && (
                          <span className="ml-auto shrink-0 rounded-full bg-emerald-500 px-1.5 py-px text-[11px] font-bold text-white">
                            {c.unread}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* ── Open chat ─────────────────────────────────────────────── */}
      <section className={`${active ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
        {!active ? (
          <div className="grid flex-1 place-items-center p-8 text-center text-sm text-ink/45">
            <div>
              <MessageCircle className="mx-auto mb-2 h-10 w-10 text-ink/15" aria-hidden="true" />
              Pick a conversation to read and reply.
            </div>
          </div>
        ) : (
          <>
            <header className="flex items-center gap-3 border-b border-ink/8 px-4 py-3">
              <button
                type="button"
                onClick={() => setActive('')}
                className="grid h-8 w-8 place-items-center rounded-lg text-ink/55 hover:bg-ink/5 md:hidden"
                aria-label="Back to conversations"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <AdminAvatar name={titleOf(thread || activeConv)} tone="bg-emerald-500/15 text-emerald-700" />
              <div className="min-w-0">
                <p className="truncate font-semibold text-ink">{titleOf(thread || activeConv)}</p>
                <p className="truncate text-xs text-ink/50">
                  {displayPhone(active)}
                  {(thread?.owner || activeConv?.owner) && (
                    <>
                      {' · '}
                      {(thread?.owner || activeConv?.owner).kind === 'lawyer' ? 'Lawyer' : 'Client'}
                      {(thread?.owner || activeConv?.owner).legalCareId
                        ? ` ${(thread?.owner || activeConv?.owner).legalCareId}`
                        : ''}
                    </>
                  )}
                  {(thread?.contactName || activeConv?.contactName) &&
                    (thread?.owner || activeConv?.owner) &&
                    ` · WhatsApp name: ${thread?.contactName || activeConv?.contactName}`}
                </p>
              </div>
            </header>

            <div className="flex-1 space-y-2 overflow-y-auto bg-[#efeae2] px-3 py-4 sm:px-6">
              {loadingThread && !thread ? (
                <div className="grid place-items-center py-16 text-ink/40">
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                </div>
              ) : (
                (thread?.messages || []).map((m) => {
                  const mine = m.direction === 'out';
                  const Icon = TYPE_ICON[m.type];
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[80%] rounded-xl px-3 py-2 text-sm shadow-sm ${
                          mine
                            ? m.status === 'failed'
                              ? 'bg-rose-50 text-ink ring-1 ring-rose-200'
                              : 'bg-[#d9fdd3] text-ink'
                            : 'bg-white text-ink'
                        }`}
                      >
                        {Icon && (
                          <span className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-ink/55">
                            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                            {m.type}
                          </span>
                        )}
                        {m.mediaUrl && m.type === 'image' && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={m.mediaUrl} alt="" className="mb-1 max-h-64 rounded-lg" />
                        )}
                        {m.mediaUrl && m.type !== 'image' && (
                          <a href={m.mediaUrl} target="_blank" rel="noreferrer" className="mb-1 block text-xs font-semibold text-primary underline">
                            Open {m.type}
                          </a>
                        )}
                        {m.content && <p className="whitespace-pre-wrap break-words">{m.content}</p>}
                        {!m.content && !m.mediaUrl && (
                          <p className="italic text-ink/45">[{m.type} message]</p>
                        )}
                        <span className="mt-1 flex items-center justify-end gap-1 text-[10.5px] text-ink/45">
                          {timeLabel(m.sentAt)}
                          {mine && m.status === 'sent' && <Check className="h-3 w-3" aria-hidden="true" />}
                          {mine && m.status === 'failed' && (
                            <span className="font-semibold text-rose-600">Not sent</span>
                          )}
                        </span>
                        {mine && m.status === 'failed' && m.error && (
                          <p className="mt-1 text-[11.5px] text-rose-600">{m.error}</p>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {!windowOpen && thread && (
              <div className="flex items-start gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2.5 text-[12.5px] text-amber-900">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Their last message was over 24 hours ago, so WhatsApp will likely refuse a
                  normal reply. Send a template from the Lawyers page (e.g. contact_followup)
                  to reopen the chat.
                </span>
              </div>
            )}

            <form onSubmit={send} className="flex items-end gap-2 border-t border-ink/8 p-3">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) send(e);
                }}
                rows={1}
                maxLength={4096}
                placeholder="Type a reply… (Enter to send, Shift+Enter for a new line)"
                className="max-h-40 min-h-[42px] flex-1 resize-y rounded-xl border border-ink/15 px-3 py-2.5 text-sm outline-none focus:border-primary"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                aria-label="Send"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </button>
            </form>
            {sendError && <p className="px-4 pb-3 text-sm text-rose-600">{sendError}</p>}
          </>
        )}
      </section>
    </div>
  );
}
