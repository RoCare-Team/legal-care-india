'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Loader2, CircleAlert } from 'lucide-react';
import { getSubServices } from '@/data/categories';

/**
 * FitToPlanDialog — lets a lawyer who has listed more than a plan allows pick
 * what to keep, right from the plan page, so they can then buy that plan.
 *
 * Shows their practice areas (each with its matters beneath it) and their
 * extra cities, with a live "used / limit" counter for each. Saving sends the
 * trimmed lists to PUT /api/dashboard/profile — which always allows a list to
 * shrink — and then, if asked, goes straight on to checkout.
 *
 * @param {object} props
 * @param {object} props.plan        the plan to fit into (from membershipPlans)
 * @param {string[]} props.areas     current specializations
 * @param {string[]} props.matters   current subSpecializations
 * @param {string[]} props.cities    current practiceCities (may include base city)
 * @param {string} [props.baseCity]  the lawyer's own city — never counted
 * @param {string} props.priceLabel  e.g. "₹2,818", for the pay button
 * @param {(lists: {areas: string[], matters: string[], cities: string[]}, pay: boolean) => void} props.onSaved
 * @param {() => void} props.onClose
 */
export default function FitToPlanDialog({ plan, areas, matters, cities, baseCity = '', priceLabel, onSaved, onClose }) {
  const lc = (s) => String(s || '').trim().toLowerCase();
  const isBase = (c) => Boolean(baseCity) && lc(c) === lc(baseCity);
  const extraCities = cities.filter((c) => !isBase(c));

  const [keepAreas, setKeepAreas] = useState(() => new Set(areas));
  const [keepMatters, setKeepMatters] = useState(() => new Set(matters));
  const [keepCities, setKeepCities] = useState(() => new Set(extraCities));
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  // Each matter shown under the first of the lawyer's areas it belongs to;
  // matters that fit none of them are listed separately.
  const { byArea, orphans } = useMemo(() => {
    const map = Object.fromEntries(areas.map((a) => [a, []]));
    const rest = [];
    for (const m of matters) {
      const parent = areas.find((a) => getSubServices(a).includes(m));
      if (parent) map[parent].push(m);
      else rest.push(m);
    }
    return { byArea: map, orphans: rest };
  }, [areas, matters]);
  const parentOf = (m) => areas.find((a) => byArea[a]?.includes(m)) || null;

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

  const toggle = (set, setter, value) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setter(next);
    return next;
  };

  const toggleArea = (a) => {
    const next = toggle(keepAreas, setKeepAreas, a);
    // Dropping an area drops the matters listed under it.
    if (!next.has(a)) {
      const m = new Set(keepMatters);
      (byArea[a] || []).forEach((x) => m.delete(x));
      setKeepMatters(m);
    }
  };

  const toggleMatter = (m) => {
    const next = toggle(keepMatters, setKeepMatters, m);
    // Keeping a matter keeps the area it belongs to.
    const parent = parentOf(m);
    if (next.has(m) && parent && !keepAreas.has(parent)) setKeepAreas(new Set([...keepAreas, parent]));
  };

  const over = (limit, n) => limit !== null && n > limit;
  const areasOver = over(plan.areas, keepAreas.size);
  const mattersOver = over(plan.matters, keepMatters.size);
  const citiesOver = over(plan.cities, keepCities.size);
  const fits = !areasOver && !mattersOver && !citiesOver;
  const changed = keepAreas.size !== areas.length || keepMatters.size !== matters.length || keepCities.size !== extraCities.length;

  const save = async (pay) => {
    setBusy(pay ? 'pay' : 'save');
    setError('');
    // Keep the original order; the base city stays whatever happens.
    const lists = {
      areas: areas.filter((a) => keepAreas.has(a)),
      matters: matters.filter((m) => keepMatters.has(m)),
      cities: cities.filter((c) => isBase(c) || keepCities.has(c)),
    };
    try {
      const res = await fetch('/api/dashboard/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ services: lists.areas, subServices: lists.matters, practiceCities: lists.cities }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.message || 'Could not save. Please try again.');
      onSaved(lists, pay);
    } catch (e) {
      setError(e.message);
      setBusy('');
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={`Fit your listing into ${plan.name}`}>
      <div className="absolute inset-0 bg-ink/60" onClick={() => !busy && onClose()} aria-hidden="true" />

      <div className="relative flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-ink/8 px-5 py-4">
          <div>
            <h2 className="font-display text-[17px] font-bold text-ink">Choose what to keep for {plan.name}</h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-ink/55">
              {plan.name} covers {plan.areas} practice areas, {plan.matters} matters and {plan.cities} other cities.
              Untick what you want to remove until every count is green.
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={Boolean(busy)} aria-label="Close" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink/50 hover:bg-ink/5 disabled:opacity-40">
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink/60">
            <span className="flex items-center gap-1.5">Practice areas <Counter n={keepAreas.size} limit={plan.areas} bad={areasOver} /></span>
            <span className="flex items-center gap-1.5">Matters <Counter n={keepMatters.size} limit={plan.matters} bad={mattersOver} /></span>
            {extraCities.length > 0 && (
              <span className="flex items-center gap-1.5">Other cities <Counter n={keepCities.size} limit={plan.cities} bad={citiesOver} /></span>
            )}
          </div>

          <div className="space-y-2">
            {areas.map((a) => (
              <div key={a} className="rounded-xl border border-ink/8 bg-white p-1.5">
                <Box checked={keepAreas.has(a)} onChange={() => toggleArea(a)}>{a}</Box>
                {byArea[a].length > 0 && (
                  <div className="ml-6 grid gap-x-2 sm:grid-cols-2">
                    {byArea[a].map((m) => (
                      <Box key={m} sub checked={keepMatters.has(m)} onChange={() => toggleMatter(m)}>{m}</Box>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {orphans.length > 0 && (
              <div className="rounded-xl border border-ink/8 bg-white p-1.5">
                <p className="px-2 py-1.5 text-[12px] font-bold uppercase tracking-wide text-ink/45">Other matters</p>
                <div className="ml-6 grid gap-x-2 sm:grid-cols-2">
                  {orphans.map((m) => (
                    <Box key={m} sub checked={keepMatters.has(m)} onChange={() => toggleMatter(m)}>{m}</Box>
                  ))}
                </div>
              </div>
            )}
          </div>

          {extraCities.length > 0 && (
            <div className="mt-4">
              <p className="text-[12px] font-bold uppercase tracking-wide text-ink/45">
                Other cities you work in{baseCity ? ` (${baseCity}, your base city, always stays)` : ''}
              </p>
              <div className="mt-1.5 grid gap-x-2 rounded-xl border border-ink/8 bg-white p-1.5 sm:grid-cols-2">
                {extraCities.map((c) => (
                  <Box key={c} sub checked={keepCities.has(c)} onChange={() => toggle(keepCities, setKeepCities, c)}>{c}</Box>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-ink/8 px-5 py-3.5">
          {error && (
            <p className="mb-2.5 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
            </p>
          )}
          <p className="mb-2.5 text-[11.5px] leading-relaxed text-ink/45">
            {fits
              ? 'What you untick comes off your public profile as soon as you save. You can add things back later within your plan.'
              : `Untick a few more to fit ${plan.name}.`}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => save(false)}
              disabled={!fits || !changed || Boolean(busy)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-ink/12 px-4 text-[13px] font-semibold text-ink/75 hover:bg-ink/5 disabled:opacity-40"
            >
              {busy === 'save' && <Loader2 className="h-4 w-4 animate-spin" />}
              Save only
            </button>
            <button
              type="button"
              onClick={() => save(true)}
              disabled={!fits || Boolean(busy)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-primary px-4 text-[13px] font-semibold text-white hover:bg-primary-dark disabled:opacity-40"
            >
              {busy === 'pay' && <Loader2 className="h-4 w-4 animate-spin" />}
              Save &amp; get {plan.name}{priceLabel ? ` — ${priceLabel}` : ''}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** "used / limit" pill, red while over. */
function Counter({ n, limit, bad }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-bold ${bad ? 'bg-rose-500/10 text-rose-700' : 'bg-emerald-500/10 text-emerald-700'}`}>
      {n}{limit === null ? '' : ` / ${limit}`}
    </span>
  );
}

/** One keep/remove checkbox; an unticked item is struck through. */
function Box({ checked, onChange, children, sub = false }) {
  return (
    <label className={`flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-ink/[0.03] ${sub ? 'text-[12.5px] text-ink/70' : 'text-[13.5px] font-semibold text-ink'}`}>
      <input type="checkbox" checked={checked} onChange={onChange} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" />
      <span className={checked ? '' : 'text-ink/40 line-through'}>{children}</span>
    </label>
  );
}
