'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { UserPlus, X, Loader2, Search, Circle, BadgeCheck, CircleAlert, RefreshCw, CheckCircle2, Ban } from 'lucide-react';
import { LEGAL_SERVICE_NAMES, getSubServices } from '@/data/categories';
import { formatDateTime } from '@/utils/formatters';
import { STATES, STATES_CITIES, citiesForState } from '@/data/indiaLocations';

// Every known city once, for the city box when no state is chosen.
const ALL_CITIES = [...new Set(Object.values(STATES_CITIES).flat())].sort((a, b) => a.localeCompare(b));

/** The state a known city belongs to ('' if unknown or ambiguous). */
function stateOfCity(city) {
  const c = String(city || '').trim().toLowerCase();
  if (!c) return '';
  const hits = STATES.filter((s) => STATES_CITIES[s].some((n) => n.toLowerCase() === c));
  return hits.length === 1 ? hits[0] : '';
}

/**
 * [assign-lawyer] TRIAL FEATURE — branch `feature/admin-assign-lawyer`.
 * See docs/ASSIGN_LAWYER_FEATURE.md for the whole feature and how to remove it.
 *
 * AssignLawyer — "Assign" button on the admin Users table and its dialog.
 *
 * In the dialog the admin:
 *   1. sees the client's current matters (who has them) and can Reassign,
 *      Close (done) or Cancel (withdrawn) each one;
 *   2. starts a new matter: picks what the client needs (category →
 *      sub-category, the same lists lawyers choose their practice from),
 *      adds a note for the lawyer, and picks a lawyer from the suggestions
 *      (matched by category, sub-category and city) or searches any lawyer.
 *
 * It is a referral: the lawyer sees the client's name, phone and note in
 * their dashboard under "Assigned Clients" and gets a push on the app.
 *
 * @param {object} props
 * @param {{id:string,name:string,city?:string,phone?:string}} props.user
 */
export default function AssignLawyer({ user }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={`Assign a lawyer to ${user.name || 'this client'}`}
        className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/[0.08] px-2.5 py-1.5 text-xs font-semibold text-sky-700 transition-colors hover:border-sky-500 hover:bg-sky-500 hover:text-white"
      >
        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
        Assign
      </button>
      {mounted && open && (
        <AssignDialog
          user={user}
          onClose={() => {
            setOpen(false);
            router.refresh(); // update the "Lawyer" column
          }}
        />
      )}
    </>
  );
}

async function post(body) {
  const res = await fetch('/api/admin/assignments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not update the assignment.');
  return data.assignment;
}

const STATUS_PILL = {
  assigned: 'bg-sky-500/10 text-sky-700',
  closed: 'bg-emerald-500/10 text-emerald-700',
  cancelled: 'bg-ink/5 text-ink/50',
};

function AssignDialog({ user, onClose }) {
  const [list, setList] = useState(null); // this client's assignments
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState('');

  // New matter form.
  const [category, setCategory] = useState('');
  const [sub, setSub] = useState('');
  const [note, setNote] = useState('');
  const [city, setCity] = useState(user.city || '');
  const [state, setState] = useState(() => stateOfCity(user.city));
  // When set, the picker reassigns this live assignment instead of creating one.
  const [reassigning, setReassigning] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/assignments?userId=${encodeURIComponent(user.id)}`);
      const data = await res.json();
      setList(data.assignments || []);
    } catch {
      setList([]);
    }
  }, [user.id]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !busy && onClose();
    document.addEventListener('keydown', onKey);
    const { body } = document;
    const prev = body.style.overflow;
    body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      body.style.overflow = prev;
    };
  }, [onClose, busy]);

  const run = async (body, message) => {
    setBusy(true);
    setError('');
    setFlash('');
    try {
      await post(body);
      setFlash(message);
      setReassigning(null);
      if (body.action === 'assign' && !body.id) {
        setCategory('');
        setSub('');
        setNote('');
      }
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const pick = (lawyer) => {
    if (reassigning) {
      run({ action: 'assign', id: reassigning.id, advocate: lawyer.id }, `Reassigned to ${lawyer.name}.`);
    } else {
      run(
        { action: 'assign', userId: user.id, category, subCategory: sub, note, advocate: lawyer.id },
        `Assigned to ${lawyer.name}. They have been notified.`
      );
    }
  };

  const finish = (a, action) => {
    const word = action === 'close' ? 'close (matter done)' : 'cancel (withdraw from the lawyer)';
    if (!window.confirm(`${word[0].toUpperCase()}${word.slice(1)}: ${a.category} with ${a.advocateName}?`)) return;
    run({ action, id: a.id }, action === 'close' ? 'Marked as closed.' : 'Assignment cancelled.');
  };

  // What the picker matches against: the matter being reassigned, or the form.
  const matchCategory = reassigning ? reassigning.category : category;
  const matchSub = reassigning ? reassigning.subCategory : sub;

  const field = 'h-10 w-full rounded-lg border border-ink/12 bg-surface px-3 text-[13px] text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/15';
  const label = 'block text-[11.5px] font-bold uppercase tracking-wide text-ink/45';

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={`Assign lawyer to ${user.name || 'client'}`}>
      <div className="absolute inset-0 bg-ink/60" onClick={() => !busy && onClose()} aria-hidden="true" />

      <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-ink/8 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11.5px] font-bold uppercase tracking-wide text-ink/45">Assign lawyer</p>
            <h2 className="mt-0.5 truncate font-display text-[17px] font-bold text-ink">{user.name || 'Client'}</h2>
            <p className="text-[12px] text-ink/50">{[user.phone, user.city].filter(Boolean).join(' · ')}</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink/50 hover:bg-ink/5 disabled:opacity-40">
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {flash && (
            <p className="mb-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> {flash}
            </p>
          )}
          {error && (
            <p className="mb-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
            </p>
          )}

          {/* 1. Existing matters */}
          <p className={label}>Current matters</p>
          {list === null ? (
            <Loader2 className="mx-auto my-3 h-4 w-4 animate-spin text-ink/40" />
          ) : list.length === 0 ? (
            <p className="mt-1.5 text-[13px] text-ink/50">No lawyer assigned to this client yet.</p>
          ) : (
            <ul className="mt-1.5 space-y-1.5">
              {list.map((a) => (
                <li key={a.id} className={`rounded-lg border px-3 py-2 ${reassigning?.id === a.id ? 'border-sky-400 bg-sky-50' : 'border-ink/8 bg-white'}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-ink">
                      {a.category}{a.subCategory ? ` › ${a.subCategory}` : ''}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold uppercase ${STATUS_PILL[a.status]}`}>{a.status}</span>
                    {a.status === 'assigned' && (
                      <span className="ml-auto flex gap-1">
                        <button type="button" disabled={busy} onClick={() => setReassigning(reassigning?.id === a.id ? null : a)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-semibold text-sky-700 hover:bg-sky-500/10">
                          <RefreshCw className="h-3 w-3" /> {reassigning?.id === a.id ? 'Stop' : 'Reassign'}
                        </button>
                        <button type="button" disabled={busy} onClick={() => finish(a, 'close')} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-semibold text-emerald-700 hover:bg-emerald-500/10">
                          <CheckCircle2 className="h-3 w-3" /> Close
                        </button>
                        <button type="button" disabled={busy} onClick={() => finish(a, 'cancel')} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-semibold text-rose-600 hover:bg-rose-500/10">
                          <Ban className="h-3 w-3" /> Cancel
                        </button>
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[12px] text-ink/60">
                    {a.advocateName} <span className="font-mono text-[11px] text-ink/40">{a.advocateLegalCareId}</span> · {formatDateTime(a.assignedAt)}
                  </p>
                  {a.note && <p className="mt-0.5 text-[12px] italic text-ink/50">“{a.note}”</p>}
                  {a.history.length > 1 && (
                    <p className="mt-0.5 text-[11px] text-ink/40">
                      {a.history.map((h) => `${h.action}${h.advocateName ? ` → ${h.advocateName}` : ''} (${formatDateTime(h.at)})`).join(' · ')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}

          {/* 2. New matter, or the picker for a reassign */}
          <div className="mt-5 border-t border-ink/8 pt-4">
            {reassigning ? (
              <p className="text-[13px] text-ink/70">
                Pick a new lawyer for <b>{reassigning.category}{reassigning.subCategory ? ` › ${reassigning.subCategory}` : ''}</b> (now with {reassigning.advocateName}).
              </p>
            ) : (
              <>
                <p className={label}>New matter</p>
                <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                  <select value={category} onChange={(e) => { setCategory(e.target.value); setSub(''); }} className={field} aria-label="Category">
                    <option value="">What does the client need?</option>
                    {LEGAL_SERVICE_NAMES.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                  <select value={sub} onChange={(e) => setSub(e.target.value)} disabled={!category} className={`${field} disabled:opacity-50`} aria-label="Sub-category">
                    <option value="">Any (optional)</option>
                    {getSubServices(category).map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                  maxLength={2000}
                  placeholder="Note for the lawyer (optional) — e.g. Wants mutual divorce, married 2019, prefers Hindi"
                  className={`${field} mt-2 h-auto py-2`}
                />
              </>
            )}

            {matchCategory || reassigning ? (
              <LawyerPicker
                category={matchCategory}
                sub={matchSub}
                city={city}
                setCity={setCity}
                state={state}
                setState={setState}
                busy={busy}
                currentId={reassigning?.advocateId}
                onPick={pick}
              />
            ) : (
              <p className="mt-3 text-[12.5px] text-ink/45">Choose a category to see matching lawyers.</p>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Suggested lawyers for the matter (best match first), or a search across all
 * lawyers by name / Justiceland ID / city / phone.
 */
function LawyerPicker({ category, sub, city, setCity, state, setState, busy, currentId, onPick }) {
  const [q, setQ] = useState('');
  const [pending, setPending] = useState(false);
  const [list, setList] = useState(null);

  // City box suggestions: the chosen state's cities, or every city.
  const cityOptions = state ? citiesForState(state) : ALL_CITIES;

  const changeState = (s) => {
    setState(s);
    // Drop a city that is not in the newly chosen state.
    if (s && city && !citiesForState(s).some((n) => n.toLowerCase() === city.trim().toLowerCase())) setCity('');
  };

  const changeCity = (c) => {
    setCity(c);
    // Picking a known city with no state chosen fills the state in.
    if (!state) {
      const s = stateOfCity(c);
      if (s) setState(s);
    }
  };

  useEffect(() => {
    let live = true;
    setList(null);
    const t = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({ category, sub: sub || '', city: city || '', state: state || '', q, pending: pending ? '1' : '' });
        const res = await fetch(`/api/admin/assignments/lawyers?${qs}`);
        const data = await res.json();
        if (live) setList(data.lawyers || []);
      } catch {
        if (live) setList([]);
      }
    }, q || city ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [category, sub, city, state, q, pending]);

  return (
    <div className="mt-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/35" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Or search any lawyer: name, ID, city, phone"
          className="h-10 w-full rounded-lg border border-ink/12 bg-white pl-9 pr-3 text-[13px] outline-none focus:border-primary"
        />
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <select
          value={state}
          onChange={(e) => changeState(e.target.value)}
          aria-label="Client state"
          title="Lawyers in this state are ranked higher"
          className="h-10 w-full rounded-lg border border-ink/12 bg-white px-3 text-[13px] outline-none focus:border-primary"
        >
          <option value="">Client state (any)</option>
          {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <div className="relative">
          <input
            value={city}
            onChange={(e) => changeCity(e.target.value)}
            list="assign-lawyer-cities"
            placeholder={state ? `Client city in ${state} — type or pick` : 'Client city — type or pick'}
            aria-label="Client city"
            title="Lawyers in this city are ranked higher"
            className="h-10 w-full rounded-lg border border-ink/12 bg-white px-3 pr-8 text-[13px] outline-none focus:border-primary"
          />
          {city && (
            <button type="button" onClick={() => setCity('')} aria-label="Clear city" className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-ink/40 hover:bg-ink/5">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <datalist id="assign-lawyer-cities">
            {cityOptions.map((c) => <option key={c} value={c} />)}
          </datalist>
        </div>
      </div>
      <label className="mt-2 inline-flex items-center gap-2 text-[12px] text-ink/60">
        <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} />
        Also show lawyers not yet approved (pending)
      </label>

      <p className="mt-2 text-[12px] font-semibold text-ink/55">
        {q ? 'Search results' : `Suggested for ${category}${sub ? ` › ${sub}` : ''}`}
      </p>
      <ul className="mt-1.5 max-h-80 space-y-1.5 overflow-y-auto">
        {list === null ? (
          <li className="py-4 text-center"><Loader2 className="mx-auto h-4 w-4 animate-spin text-ink/40" /></li>
        ) : list.length === 0 ? (
          <li className="py-4 text-center text-[12.5px] text-ink/45">
            No lawyer found.{!pending && ' Try ticking “Also show lawyers not yet approved”.'}
          </li>
        ) : list.map((l) => (
          <li key={l.id} className="flex items-center gap-3 rounded-lg border border-ink/8 bg-white px-3 py-2">
            <Circle className={`h-2.5 w-2.5 shrink-0 ${l.available ? 'fill-emerald-500 text-emerald-500' : 'fill-ink/20 text-ink/20'}`} aria-label={l.available ? 'Online' : 'Offline'} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 truncate text-[13px] font-semibold text-ink">
                {l.name}
                {l.verified && <BadgeCheck className="h-3.5 w-3.5 text-sky-600" aria-label="Verified" />}
                <span className="font-mono text-[11px] font-normal text-ink/40">{l.legalCareId}</span>
                {!l.published && <span className="rounded bg-amber-500/10 px-1 text-[10px] font-bold text-amber-700">PENDING</span>}
              </span>
              <span className="block truncate text-[11.5px] text-ink/50">
                {[l.city, l.experience ? `${l.experience} yrs` : '', l.specializations.join(', ')].filter(Boolean).join(' · ')}
              </span>
              {l.reasons.length > 0 && (
                <span className="mt-0.5 flex flex-wrap gap-1">
                  {l.reasons.map((r) => (
                    <span key={r} className="rounded bg-emerald-500/10 px-1.5 text-[10.5px] font-semibold text-emerald-700">✓ {r}</span>
                  ))}
                </span>
              )}
            </span>
            <button
              type="button"
              disabled={busy || l.id === currentId}
              onClick={() => onPick(l)}
              className="h-8 shrink-0 rounded-lg bg-primary px-3 text-[12px] font-semibold text-white hover:bg-primary-dark disabled:opacity-40"
            >
              {l.id === currentId ? 'Current' : 'Assign'}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
