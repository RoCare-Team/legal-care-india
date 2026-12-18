'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, MessageCircle, Search, CheckCheck, SquarePen, X, Lock } from 'lucide-react';
import WhatsAppChat, { ChatAvatar, displayPhone, toWaPhone } from './WhatsAppChat';

/** How often the conversation list checks for new messages. */
const POLL_MS = 10_000;

/** The tabs over the list, and which conversations each keeps. */
const FILTERS = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'unread', label: 'Unread', test: (c) => c.unread > 0 },
  { id: 'replied', label: 'Replied', test: (c) => Boolean(c.lastInboundAt) },
  { id: 'lawyer', label: 'Lawyers', test: (c) => c.owner?.kind === 'lawyer' },
  { id: 'user', label: 'Clients', test: (c) => c.owner?.kind === 'user' },
];

function timeLabel(value) {
  if (!value) return '';
  const d = new Date(value);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  }
  if (d.toDateString() === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday';
  if (now - d < 6 * 86_400_000) return d.toLocaleDateString('en-IN', { weekday: 'short' });
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function titleOf(c) {
  return c?.owner?.name || c?.contactName || displayPhone(c?.phone);
}

/**
 * WhatsAppInbox — WhatsApp-Web-style two panes: every chat on the left, the
 * open one on the right (WhatsAppChat, shared with the popup on the Lawyers
 * page). On a phone it is one pane at a time.
 *
 * The list is everyone in the Limbu workspace — every number a campaign has
 * reached or that has written in — merged with what the webhook stored here,
 * newest activity first. It polls rather than holding a socket, which is
 * plenty for an admin inbox.
 */
export default function WhatsAppInbox() {
  const [conversations, setConversations] = useState([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState('');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(''); // phone
  const [filter, setFilter] = useState('all');

  const [composing, setComposing] = useState(false);
  const [newNumber, setNewNumber] = useState('');
  const [newError, setNewError] = useState('');
  const newRef = useRef(null);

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

  useEffect(() => {
    loadList();
    const t = setInterval(() => {
      if (!document.hidden) loadList();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [loadList]);

  useEffect(() => {
    if (composing) newRef.current?.focus();
  }, [composing]);

  const open = (phone) => {
    setActive(phone);
    // Opening reads it, so clear its badge straight away rather than at the next poll.
    setConversations((list) => list.map((c) => (c.phone === phone ? { ...c, unread: 0 } : c)));
  };

  const startChat = (e) => {
    e.preventDefault();
    const phone = toWaPhone(newNumber);
    if (!phone) {
      setNewError('Enter a 10-digit Indian mobile number.');
      return;
    }
    setNewError('');
    setNewNumber('');
    setComposing(false);
    open(phone);
  };

  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((f) => [f.id, conversations.filter(f.test).length])),
    [conversations]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const keep = FILTERS.find((f) => f.id === filter)?.test || (() => true);
    return conversations.filter(
      (c) =>
        keep(c) &&
        (!q ||
          [c.phone, c.contactName, c.owner?.name, c.owner?.legalCareId, c.lastContent].some((v) =>
            String(v || '').toLowerCase().includes(q)
          ))
    );
  }, [conversations, query, filter]);

  const activeConv = conversations.find((c) => c.phone === active);

  return (
    <div className="flex h-[calc(100vh-10rem)] min-h-[520px] overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.08),0_8px_24px_-12px_rgba(0,0,0,0.15)] ring-1 ring-black/5">
      {/* ── Chat list ─────────────────────────────────────────────── */}
      <aside className={`${active ? 'hidden md:flex' : 'flex'} w-full flex-col border-r border-ink/8 md:w-[340px] lg:w-[380px]`}>
        <div className="space-y-3 border-b border-ink/8 px-4 pb-3 pt-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-lg font-bold text-ink">Chats</h3>
              <p className="text-[12px] text-ink/45">
                {loadingList ? 'Loading…' : `${conversations.length} contacts · ${counts.replied} replied`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => { setComposing((v) => !v); setNewError(''); }}
              className={`grid h-9 w-9 place-items-center rounded-full transition-colors ${
                composing ? 'bg-ink/8 text-ink' : 'text-ink/60 hover:bg-ink/5'
              }`}
              aria-label={composing ? 'Cancel new chat' : 'New chat'}
              title="New chat"
            >
              {composing ? <X className="h-[18px] w-[18px]" /> : <SquarePen className="h-[18px] w-[18px]" />}
            </button>
          </div>

          {composing && (
            <form onSubmit={startChat} className="rounded-xl bg-emerald-50 p-2.5 ring-1 ring-emerald-100">
              <p className="mb-1.5 text-[12px] font-semibold text-emerald-800">Start a new chat</p>
              <div className="flex gap-1.5">
                <input
                  ref={newRef}
                  value={newNumber}
                  onChange={(e) => setNewNumber(e.target.value)}
                  inputMode="tel"
                  placeholder="10-digit mobile number"
                  className="min-w-0 flex-1 rounded-lg border-0 bg-white px-3 py-2 text-sm shadow-sm outline-none ring-1 ring-emerald-100 focus:ring-emerald-400"
                />
                <button type="submit" className="rounded-lg bg-[#00a884] px-3.5 text-sm font-semibold text-white hover:bg-[#008f6f]">
                  Open
                </button>
              </div>
              {newError && <p className="mt-1 text-[12px] text-rose-600">{newError}</p>}
            </form>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/35" aria-hidden="true" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, number, JUSLD ID…"
              className="w-full rounded-lg border-0 bg-[#f0f2f5] py-2 pl-10 pr-3 text-sm outline-none ring-1 ring-transparent placeholder:text-ink/40 focus:bg-white focus:ring-emerald-300"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => {
              const on = filter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors ${
                    on ? 'bg-[#d9fdd3] text-[#008069]' : 'bg-[#f0f2f5] text-ink/60 hover:bg-ink/10'
                  }`}
                >
                  {f.label}
                  {counts[f.id] > 0 && (
                    <span className={`text-[11px] ${on ? 'text-[#008069]/70' : 'text-ink/40'}`}>{counts[f.id]}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loadingList ? (
            <ul aria-hidden="true">
              {Array.from({ length: 8 }).map((_, i) => (
                <li key={i} className="flex animate-pulse items-center gap-3 px-4 py-3">
                  <span className="h-10 w-10 rounded-full bg-ink/8" />
                  <span className="flex-1 space-y-2">
                    <span className="block h-3 w-1/2 rounded bg-ink/8" />
                    <span className="block h-2.5 w-3/4 rounded bg-ink/5" />
                  </span>
                </li>
              ))}
            </ul>
          ) : listError ? (
            <p className="m-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-600">{listError}</p>
          ) : filtered.length === 0 ? (
            <div className="px-6 py-16 text-center text-sm text-ink/45">
              <Search className="mx-auto mb-2 h-7 w-7 text-ink/20" aria-hidden="true" />
              {conversations.length === 0 ? 'No WhatsApp conversations yet.' : 'No chats match this search or filter.'}
            </div>
          ) : (
            <ul>
              {filtered.map((c) => {
                const on = c.phone === active;
                const unread = c.unread > 0;
                return (
                  <li key={c.phone} className="group">
                    <button
                      type="button"
                      onClick={() => open(c.phone)}
                      className={`flex w-full items-center gap-3 px-4 text-left transition-colors ${
                        on ? 'bg-[#f0f2f5]' : 'hover:bg-[#f5f6f6]'
                      }`}
                    >
                      <ChatAvatar name={titleOf(c)} seed={c.phone} />
                      <span className="min-w-0 flex-1 border-b border-ink/6 py-3 group-last:border-0">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className={`truncate text-[15px] ${unread ? 'font-bold text-ink' : 'font-medium text-ink'}`}>
                            {titleOf(c)}
                          </span>
                          <span className={`shrink-0 text-[11.5px] ${unread ? 'font-semibold text-[#00a884]' : 'text-ink/45'}`}>
                            {timeLabel(c.lastAt)}
                          </span>
                        </span>
                        <span className="mt-0.5 flex items-center gap-1.5">
                          {c.owner && (
                            <span className={`shrink-0 rounded px-1 py-px text-[9.5px] font-bold uppercase tracking-wide ${
                              c.owner.kind === 'lawyer' ? 'bg-primary/10 text-primary' : 'bg-violet-100 text-violet-700'
                            }`}>
                              {c.owner.kind === 'lawyer' ? 'Lawyer' : 'Client'}
                            </span>
                          )}
                          <span className={`flex min-w-0 flex-1 items-center gap-1 text-[13px] ${unread ? 'font-medium text-ink/80' : 'text-ink/55'}`}>
                            {c.lastDirection === 'out' && (
                              c.lastStatus === 'failed'
                                ? <span className="shrink-0 rounded bg-rose-50 px-1 text-[11px] font-semibold text-rose-600">Failed</span>
                                : <CheckCheck className={`h-4 w-4 shrink-0 ${c.lastStatus === 'read' ? 'text-sky-500' : 'text-ink/35'}`} aria-hidden="true" />
                            )}
                            <span className="truncate">{c.lastContent}</span>
                          </span>
                          {unread && (
                            <span className="ml-1 grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-[#25d366] px-1.5 text-[11px] font-bold text-white">
                              {c.unread}
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* ── Open chat ─────────────────────────────────────────────── */}
      <section className={`${active ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
        {!active ? (
          <div className="grid flex-1 place-items-center border-b-[6px] border-[#25d366] bg-[#f7f8fa] p-8 text-center">
            <div className="max-w-sm">
              <span className="mx-auto mb-5 grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-[#25d366] to-[#00a884] text-white shadow-lg shadow-emerald-500/25">
                <MessageCircle className="h-10 w-10" aria-hidden="true" />
              </span>
              <h3 className="text-xl font-semibold text-ink">Justiceland WhatsApp</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink/55">
                Pick a chat to read the full history and reply. Use{' '}
                <SquarePen className="inline h-3.5 w-3.5 align-[-2px]" aria-label="new chat" /> to message a
                number that is not in the list.
              </p>
              <p className="mt-6 flex items-center justify-center gap-1.5 text-[12px] text-ink/40">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Sent through your Limbu WhatsApp Business account
              </p>
            </div>
          </div>
        ) : (
          <WhatsAppChat
            key={active}
            phone={active}
            name={activeConv ? titleOf(activeConv) : undefined}
            owner={activeConv?.owner}
            onBack={() => setActive('')}
            onSent={loadList}
          />
        )}
      </section>
    </div>
  );
}
