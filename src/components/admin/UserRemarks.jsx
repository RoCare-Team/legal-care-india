'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { MessageSquareText, X, Loader2, Trash2, CircleAlert, Plus } from 'lucide-react';
import { formatDateTime } from '@/utils/formatters';

/**
 * UserRemarks — the admin Users table's "Remarks" cell and its modal.
 *
 * The cell shows the newest remark (or "Add remark"); clicking it opens a
 * modal with every remark, newest first, a box to add one, and delete.
 * Remarks are internal notes about the client — never shown to them.
 *
 * Used for lawyers too: pass `endpoint` and `idParam` for the lawyers' route.
 *
 * @param {object} props
 * @param {{id:string,name:string,phone?:string,remarksCount?:number,lastRemark?:{text:string,by:string,createdAt:string}|null}} props.user
 * @param {string} [props.endpoint]  the remarks API, default the clients' one
 * @param {string} [props.idParam]   the field naming the record for that API
 */
export default function UserRemarks({ user, endpoint = '/api/admin/users/remarks', idParam = 'userId' }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const count = user.remarksCount || 0;
  const last = user.lastRemark;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={last ? `${last.text}\n— ${last.by}, ${formatDateTime(last.createdAt)}` : `Add a remark about ${user.name || 'this client'}`}
        className="group flex max-w-[220px] items-start gap-1.5 rounded-lg px-1.5 py-1 text-left hover:bg-amber-500/10"
      >
        <MessageSquareText className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${count ? 'text-amber-600' : 'text-ink/30 group-hover:text-amber-600'}`} aria-hidden="true" />
        {last ? (
          <span className="min-w-0">
            <span className="line-clamp-2 text-[12.5px] text-ink/75">{last.text}</span>
            <span className="block text-[11px] text-ink/40">
              {formatDateTime(last.createdAt)}{count > 1 ? ` · ${count} remarks` : ''}
            </span>
          </span>
        ) : (
          <span className="whitespace-nowrap text-[12.5px] font-semibold text-ink/40 group-hover:text-amber-700">Add remark</span>
        )}
      </button>
      {mounted && open && (
        <RemarksDialog
          user={user}
          endpoint={endpoint}
          idParam={idParam}
          onClose={(changed) => {
            setOpen(false);
            if (changed) router.refresh(); // update the table cell
          }}
        />
      )}
    </>
  );
}

/**
 * One-tap call outcomes. `note: true` (the dot) marks outcomes worth a line
 * of detail too — who, what, when — though the note stays optional.
 */
const QUICK_REMARKS = [
  { label: 'Call not picked' },
  { label: 'Not interested', note: true },
  { label: 'Interested', note: true },
  { label: 'Call back later', note: true },
  { label: 'Wrong number' },
  { label: 'Switched off' },
  { label: 'Details shared', note: true },
  { label: 'Meeting scheduled', note: true },
];

/** A typed-only remark must be at least this long; picking a chip waives it. */
const MIN_NOTE = 20;

function RemarksDialog({ user, endpoint, idParam, onClose }) {
  const [list, setList] = useState(null);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [changed, setChanged] = useState(false);

  const close = useCallback(() => !busy && onClose(changed), [busy, onClose, changed]);

  useEffect(() => {
    let live = true;
    fetch(`${endpoint}?${idParam}=${encodeURIComponent(user.id)}`)
      .then((r) => r.json())
      .then((d) => live && (d.error ? (setError(d.error), setList([])) : setList(d.remarks || [])))
      .catch(() => live && (setError('Could not load remarks.'), setList([])));
    return () => { live = false; };
  }, [user.id, endpoint, idParam]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    const { body } = document;
    const prev = body.style.overflow;
    body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      body.style.overflow = prev;
    };
  }, [close]);

  const send = async (url, init) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(url, init);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save. Please try again.');
      setList(data.remarks || []);
      setChanged(true);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const note = text.trim();
  const short = picked.length === 0 && note.length < MIN_NOTE;
  const canSave = !busy && !short;

  const toggle = (label) =>
    setPicked((p) => (p.includes(label) ? p.filter((l) => l !== label) : [...p, label]));

  const add = async (e) => {
    e.preventDefault();
    if (!canSave) return;
    // Keep the chips in the order they are listed, then the free-text note.
    const tags = QUICK_REMARKS.map((q) => q.label).filter((l) => picked.includes(l)).join(', ');
    const full = tags && note ? `${tags} — ${note}` : tags || note;
    const ok = await send(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [idParam]: user.id, text: full }),
    });
    if (ok) {
      setText('');
      setPicked([]);
    }
  };

  const remove = (r) => {
    if (!window.confirm('Delete this remark?')) return;
    send(`${endpoint}?${idParam}=${encodeURIComponent(user.id)}&id=${encodeURIComponent(r.id)}`, { method: 'DELETE' });
  };

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={`Remarks for ${user.name || 'client'}`}>
      <div className="absolute inset-0 bg-ink/60" onClick={close} aria-hidden="true" />

      <div className="relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-ink/8 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11.5px] font-bold uppercase tracking-wide text-ink/45">Remarks</p>
            <h2 className="mt-0.5 truncate font-display text-[17px] font-bold text-ink">{user.name || 'Client'}</h2>
            {user.phone && <p className="text-[12px] text-ink/50">{user.phone}</p>}
          </div>
          <button type="button" onClick={close} disabled={busy} aria-label="Close" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink/50 hover:bg-ink/5 disabled:opacity-40">
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <form onSubmit={add} className="border-b border-ink/8 px-5 py-4">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <p className="text-[11.5px] font-bold uppercase tracking-wide text-ink/45">Quick remarks</p>
            <p className="text-[11px] text-ink/40">Tap to pick one or more</p>
          </div>
          <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Quick remarks">
            {QUICK_REMARKS.map((q) => {
              const on = picked.includes(q.label);
              return (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => toggle(q.label)}
                  aria-pressed={on}
                  title={q.note ? 'Worth adding a short note below too' : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] font-semibold transition-colors ${
                    on
                      ? 'border-primary bg-primary text-white'
                      : 'border-ink/12 bg-white text-ink/75 hover:border-primary/40 hover:bg-primary/5'
                  }`}
                >
                  {q.label}
                  {q.note && (
                    <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-white/80' : 'bg-amber-500'}`} aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) add(e);
            }}
            rows={3}
            maxLength={1800}
            autoFocus
            placeholder={
              picked.length
                ? 'Add details (optional), e.g. wants a divorce lawyer in Lucknow, call back after 5 pm'
                : 'What actually happened on the call... (optional if you picked one above)'
            }
            className="w-full rounded-lg border border-ink/12 bg-white px-3 py-2 text-[13px] text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
          />
          {short && (
            <p className="mt-1 text-[11.5px] font-medium text-ink/55">
              {note.length === 0
                ? `Pick an option above, or write at least ${MIN_NOTE} characters.`
                : `${MIN_NOTE - note.length} more character${MIN_NOTE - note.length === 1 ? '' : 's'} needed — ${MIN_NOTE} is the minimum, or pick one of the options above instead.`}
            </p>
          )}
          <div className="mt-2 flex items-center gap-3">
            <span className="text-[11px] text-ink/40">Only admins see remarks. Ctrl+Enter to save.</span>
            <button
              type="submit"
              disabled={!canSave}
              className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-[12.5px] font-semibold text-white hover:bg-primary-dark disabled:opacity-40"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Add remark
            </button>
          </div>
          {error && (
            <p className="mt-2 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
            </p>
          )}
        </form>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {list === null ? (
            <Loader2 className="mx-auto my-4 h-4 w-4 animate-spin text-ink/40" />
          ) : list.length === 0 ? (
            <p className="py-4 text-center text-[13px] text-ink/45">No remarks yet.</p>
          ) : (
            <ul className="space-y-2">
              {list.map((r) => (
                <li key={r.id} className="group rounded-lg border border-ink/8 bg-white px-3 py-2">
                  <p className="whitespace-pre-wrap break-words text-[13px] text-ink/85">{r.text}</p>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="text-[11px] text-ink/40">
                      {formatDateTime(r.createdAt)}{r.by ? ` · ${r.by}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => remove(r)}
                      disabled={busy}
                      aria-label="Delete remark"
                      title="Delete remark"
                      className="ml-auto grid h-6 w-6 place-items-center rounded text-ink/30 hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
