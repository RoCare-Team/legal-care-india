'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Phone, Mail, MapPin, BadgeCheck, ExternalLink, ChevronRight, Check, EyeOff, Loader2, Trash2, ShieldCheck, ShieldOff, ShieldAlert, X, MessageCircle, Crown } from 'lucide-react';
import DataTable, { AdminAvatar } from '@/components/admin/DataTable';
import ImpersonateButton from '@/components/admin/ImpersonateButton';
import WhatsAppCampaignModal from '@/components/admin/WhatsAppCampaignModal';
import WhatsAppChatModal from '@/components/admin/WhatsAppChatModal';
import UserRemarks from '@/components/admin/UserRemarks';
import { toWaPhone } from '@/components/admin/WhatsAppChat';
import { VERIFICATION_REMINDER, MEMBERSHIP_PLANS_CAMPAIGN } from '@/constants/whatsappCampaigns';
import { SearchBox, FilterSelect } from '@/components/admin/TableControls';
import ClientPager, { useClientPages } from '@/components/admin/ClientPager';
import { formatDate, formatDateTime } from '@/utils/formatters';
import { advocateProfilePath } from '@/utils/advocateUrl';

/** Approve / unpublish control for a single lawyer row. */
function StatusAction({ advocate }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const run = async (action) => {
    setBusy(true);
    try {
      const res = await fetch('/api/admin/advocates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: advocate.id, action }),
      });
      if (res.ok) router.refresh();
    } finally {
      setBusy(false);
    }
  };

  if (busy) {
    return <Loader2 className="h-4 w-4 animate-spin text-ink/40" aria-hidden="true" />;
  }

  return advocate.status === 'pending' ? (
    <button
      type="button"
      onClick={() => run('approve')}
      className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-600 transition-colors hover:bg-emerald-500/20"
    >
      <Check className="h-3.5 w-3.5" aria-hidden="true" />
      Approve
    </button>
  ) : (
    <button
      type="button"
      onClick={() => run('unpublish')}
      title="Take offline"
      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink/45 transition-colors hover:bg-rose-500/10 hover:text-rose-600"
    >
      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
      Unpublish
    </button>
  );
}

/**
 * Mark verified / remove badge control for a single lawyer row — the same
 * two actions the bulk bar offers, reachable without ticking a row first.
 *
 * Kept apart from StatusAction on purpose (see BulkBar's docblock): publishing
 * and verifying are different claims, so this is its own button rather than a
 * side effect of Approve — an admin who only meant to publish a profile
 * should not find every lawyer quietly wearing a badge nobody checked for.
 */
function VerifyAction({ advocate }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const run = async (action) => {
    setBusy(true);
    try {
      const res = await fetch('/api/admin/advocates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: advocate.id, action }),
      });
      if (res.ok) router.refresh();
    } finally {
      setBusy(false);
    }
  };

  if (busy) {
    return <Loader2 className="h-4 w-4 animate-spin text-ink/40" aria-hidden="true" />;
  }

  return advocate.verified ? (
    <button
      type="button"
      onClick={() => run('unverify')}
      title="Remove the verified badge"
      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink/45 transition-colors hover:bg-rose-500/10 hover:text-rose-600"
    >
      <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
      Remove badge
    </button>
  ) : (
    <button
      type="button"
      onClick={() => run('verify')}
      title="Mark this lawyer's Bar Council enrolment as checked"
      className="inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
    >
      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
      Mark verified
    </button>
  );
}

/**
 * How many times this lawyer has had the WhatsApp verification reminder, and
 * when last — so a second send is a decision, not an accident.
 */
function ReminderHistory({ advocate }) {
  if (advocate.verified) return null;
  const r = advocate.whatsappSends?.[VERIFICATION_REMINDER];
  if (!r?.count) {
    return <p className="mt-1 text-[11px] text-ink/35">Never reminded</p>;
  }
  return (
    <p
      className="mt-1 inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800"
      title={`Verification reminder sent ${r.count} time${r.count === 1 ? '' : 's'}, last on ${formatDateTime(r.lastAt)}`}
    >
      <ShieldAlert className="h-3 w-3" aria-hidden="true" />
      Reminded {r.count}× · {formatDateTime(r.lastAt)}
    </p>
  );
}

/** Destructive delete, kept apart from the approval controls in its own column. */
function DeleteAction({ advocate }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!window.confirm(`Delete ${advocate.name}? This permanently removes their account and listing from the website.`)) {
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/advocates?id=${advocate.id}`, { method: 'DELETE' });
      if (res.ok) router.refresh();
    } finally {
      setBusy(false);
    }
  };

  if (busy) {
    return <Loader2 className="h-4 w-4 animate-spin text-rose-500" aria-hidden="true" />;
  }

  return (
    <button
      type="button"
      onClick={remove}
      title="Delete lawyer"
      aria-label={`Delete ${advocate.name}`}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-rose-500 transition-colors hover:bg-rose-500/10 hover:text-rose-600"
    >
      <Trash2 className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

/**
 * The bar that appears once rows are ticked.
 *
 * Approving and verifying are deliberately two buttons, not one. Approving puts
 * a lawyer in the public directory; verifying is a claim that somebody checked
 * their Bar Council enrolment. They are usually done together and they are
 * still not the same statement, so the panel makes an admin say which one they
 * mean.
 *
 * @param {object} props
 * @param {string[]} props.ids            the ticked lawyers
 * @param {() => void} props.onClear
 * @param {() => void} props.onDone       refresh once the write lands
 */
function BulkBar({ ids, total, history, onSelectAll, onClear, onDone }) {
  // false, or which campaign the WhatsApp dialog opens on.
  const [whatsapp, setWhatsapp] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  // The approval can succeed while its email does not. That is not an error —
  // nothing needs retrying — but it is not a clean green tick either.
  const [warn, setWarn] = useState(false);

  const run = async (action, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(action);
    setError('');
    setDone('');
    setWarn(false);
    try {
      const res = await fetch('/api/admin/advocates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not update those lawyers.');
        return;
      }

      // Say what actually moved, not how many were selected. Ticking fifteen
      // and being told "15 published" when fourteen already were reads as work
      // that did not happen.
      const changed = Number(data.changed ?? 0);
      const verb = {
        approve: 'published',
        unpublish: 'unpublished',
        verify: 'marked verified',
        unverify: 'had the badge removed',
      }[action];

      let message =
        changed === 0
          ? `Nothing to do — all ${ids.length} were already ${verb === 'published' ? 'live' : verb}.`
          : `${changed} lawyer${changed === 1 ? '' : 's'} ${verb}.`;

      // The "profile is live" notices, reported apart from the approval
      // itself and apart from each other: the lawyers are published either
      // way, and an admin told only "15 published" would never learn that one
      // of the two channels silently did not go.
      const notices = [];
      for (const [channel, result] of [
        ['email', data.email],
        ['WhatsApp', data.whatsapp],
      ]) {
        if (!result) continue;
        if (result.sent > 0) {
          notices.push(`${result.sent} by ${channel}`);
        } else {
          notices.push(`no ${channel} (${result.error || 'unknown reason'})`);
          setWarn(true);
        }
      }
      if (notices.length) message += ` Notified: ${notices.join(', ')}.`;
      setDone(message);
      onDone();
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusy('');
    }
  };

  const Action = ({ action, icon: Icon, children, confirm, tone = 'text-ink/70 hover:bg-ink/5' }) => (
    <button
      type="button"
      disabled={Boolean(busy)}
      onClick={() => run(action, confirm)}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${tone}`}
    >
      {busy === action ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : (
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {children}
    </button>
  );

  return (
    <div className="mb-3 rounded-xl border border-primary/25 bg-primary/[0.04] px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-primary">
          {ids.length} selected
        </span>
        {ids.length < total && (
          <button
            type="button"
            onClick={onSelectAll}
            className="text-xs font-semibold text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary"
          >
            Select all {total}
          </button>
        )}
        <span className="h-4 w-px bg-primary/20" aria-hidden="true" />

        <Action
          action="approve"
          icon={Check}
          tone="bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20"
        >
          Publish
        </Action>
        <Action
          action="verify"
          icon={ShieldCheck}
          tone="bg-primary/10 text-primary hover:bg-primary/20"
        >
          Mark verified
        </Action>
        <Action
          action="unverify"
          icon={ShieldOff}
          confirm={`Remove the verified badge from ${ids.length} lawyer(s)?`}
        >
          Remove badge
        </Action>
        <Action
          action="unpublish"
          icon={EyeOff}
          confirm={`Take ${ids.length} lawyer(s) out of the public directory?`}
          tone="text-ink/60 hover:bg-rose-500/10 hover:text-rose-600"
        >
          Unpublish
        </Action>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => setWhatsapp(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#25D366]/15 px-3 py-1.5 text-xs font-semibold text-[#128C7E] transition-colors hover:bg-[#25D366]/25 disabled:opacity-50"
        >
          <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
          WhatsApp
        </button>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => setWhatsapp(VERIFICATION_REMINDER)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-500/25 disabled:opacity-50"
        >
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
          Verification reminder
        </button>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => setWhatsapp(MEMBERSHIP_PLANS_CAMPAIGN)}
          title={`Send the Silver / Gold plan details on WhatsApp to the ${ids.length} selected lawyer(s)`}
          className="inline-flex items-center gap-1.5 rounded-lg bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-800 transition-colors hover:bg-violet-500/25 disabled:opacity-50"
        >
          <Crown className="h-3.5 w-3.5" aria-hidden="true" />
          Send plans
        </button>

        <button
          type="button"
          onClick={onClear}
          className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-ink/45 hover:text-ink"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          Clear
        </button>
      </div>
      {error && <p className="mt-2 text-xs font-medium text-rose-600">{error}</p>}
      {done && !error && (
        <p
          className={`mt-2 text-xs font-medium ${
            warn ? 'text-amber-700' : 'text-emerald-700'
          }`}
        >
          {done}
        </p>
      )}
      {whatsapp && (
        <WhatsAppCampaignModal
          ids={ids}
          initialCampaign={typeof whatsapp === 'string' ? whatsapp : undefined}
          history={history}
          onSent={onDone}
          onClose={() => setWhatsapp(false)}
        />
      )}
    </div>
  );
}

/** A row's tick box, and the one in the header that takes the whole page. */
function Tick({ checked, indeterminate = false, onChange, label }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      ref={(el) => {
        // `indeterminate` is a DOM property, not an attribute — React cannot
        // set it from JSX, so the half-ticked "some of these" state has to be
        // written onto the node itself.
        if (el) el.indeterminate = indeterminate && !checked;
      }}
      onChange={(e) => onChange(e.target.checked)}
      className="h-4 w-4 cursor-pointer rounded border-ink/25 text-primary accent-[color:rgb(30_58_95)]"
    />
  );
}

/** The plan a lawyer is on now; a lapsed paid plan is called out in red. */
function PlanBadge({ plan }) {
  if (!plan) return <span className="text-ink/30">—</span>;
  const tone =
    plan.id === 'premium'
      ? 'bg-amber-500/12 text-amber-700 ring-amber-500/20'
      : plan.id === 'professional'
        ? 'bg-primary/10 text-primary ring-primary/20'
        : plan.lapsed
          ? 'bg-rose-500/10 text-rose-600 ring-rose-500/20'
          : 'bg-ink/6 text-ink/50 ring-ink/10';
  return (
    <span className="flex flex-col items-start gap-0.5">
      <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${tone}`}>
        {plan.lapsed ? `${plan.lapsedName} expired` : plan.name}
      </span>
      {plan.id !== 'free' && plan.expiresAt && (
        <span className="whitespace-nowrap text-[11px] text-ink/45">till {formatDate(plan.expiresAt)}</span>
      )}
    </span>
  );
}

function StatusBadge({ status }) {
  const map = {
    published: 'bg-emerald-500/12 text-emerald-700 ring-emerald-500/20',
    pending: 'bg-amber-500/12 text-amber-700 ring-amber-500/20',
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize ring-1 ${map[status] || 'bg-ink/8 text-ink/55 ring-ink/10'}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />
      {status}
    </span>
  );
}

/**
 * AdvocatesTable — client-side searchable/filterable lawyers table.
 *
 * @param {object} props
 * @param {Array} props.advocates
 */
/**
 * How much of a lawyer's profile is filled in.
 *
 * Put beside Status on purpose: the question an admin is answering on this row
 * is whether to approve the profile, and a half-filled one is the commonest
 * reason not to. The bar makes the outliers findable at a glance in a list of
 * four hundred, which a bare number in a column does not.
 *
 * It is the same figure the lawyer sees on their own dashboard — one scorer,
 * in lib/profileCompletion — so an admin telling a lawyer "your profile is at
 * 40%" is quoting what the lawyer is looking at.
 */
function CompletionCell({ completion }) {
  if (!completion) return <span className="text-ink/30">—</span>;
  const { percent, done, total } = completion;

  const tone =
    percent === 100
      ? { bar: 'bg-emerald-500', text: 'text-emerald-700' }
      : percent >= 60
        ? { bar: 'bg-primary', text: 'text-ink/70' }
        : percent >= 30
          ? { bar: 'bg-amber-400', text: 'text-amber-700' }
          : { bar: 'bg-rose-400', text: 'text-rose-700' };

  return (
    <div className="min-w-[5.5rem]" title={`${done} of ${total} details filled in`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className={`text-[12.5px] font-semibold tabular-nums ${tone.text}`}>
          {percent}%
        </span>
        <span className="text-[11px] tabular-nums text-ink/35">
          {done}/{total}
        </span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-ink/10">
        <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export default function AdvocatesTable({ advocates }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  // Separate from `status` on purpose: being listed and being verified are two
  // different facts, and filtering to "not verified yet" is exactly how an
  // admin finds the rows a bulk verify should cover.
  const [verification, setVerification] = useState('all');
  const [state, setState] = useState('all');
  const [field, setField] = useState('all');
  const [plan, setPlan] = useState('all');

  // Ticked lawyers, by id. Held as a Set of ids rather than of rows so that a
  // refresh — which hands us new objects for the same lawyers — does not lose
  // the selection.
  const [selected, setSelected] = useState(() => new Set());
  // The lawyer whose WhatsApp chat is open, or null.
  const [chatWith, setChatWith] = useState(null);
  // Whether the "remind every unverified lawyer" dialog is open.
  const [remindAll, setRemindAll] = useState(false);
  // Who the "Send plans" dialog is sending to (lawyer ids), or null when shut.
  const [plansTo, setPlansTo] = useState(null);

  // Every lawyer without the verified badge who has a number WhatsApp can
  // reach — across all pages and regardless of the filters on screen, since
  // "remind everyone unverified" should not depend on what happens to be shown.
  const unverifiedIds = useMemo(
    () => advocates.filter((a) => !a.verified && toWaPhone(a.phone)).map((a) => a.id),
    [advocates]
  );

  // Each lawyer's WhatsApp campaign history, for the send dialogs' warnings.
  const sendHistory = useMemo(
    () => Object.fromEntries(advocates.map((a) => [a.id, a.whatsappSends || {}])),
    [advocates]
  );

  const states = useMemo(
    () => [...new Set(advocates.map((a) => a.state).filter(Boolean))].sort(),
    [advocates]
  );

  // Every unique practice area (specialization) across all lawyers.
  const fields = useMemo(
    () => [...new Set(advocates.flatMap((a) => a.specializations || []).filter(Boolean))].sort(),
    [advocates]
  );

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return advocates.filter((a) => {
      if (status !== 'all' && a.status !== status) return false;
      if (verification === 'verified' && !a.verified) return false;
      if (verification !== 'all' && verification !== 'verified') {
        if (a.verified) return false;
        const reminded = a.whatsappSends?.[VERIFICATION_REMINDER]?.count > 0;
        if (verification === 'never_reminded' && reminded) return false;
        if (verification === 'reminded' && !reminded) return false;
      }
      if (state !== 'all' && a.state !== state) return false;
      if (field !== 'all' && !(a.specializations || []).includes(field)) return false;
      if (plan === 'expired' ? !a.plan?.lapsed : plan !== 'all' && a.plan?.id !== plan) return false;
      if (term) {
        const hay = [a.name, a.email, a.phone, a.legalCareId, a.city, a.state, ...(a.specializations || [])]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [advocates, q, status, verification, state, field, plan]);

  const active =
    q || status !== 'all' || verification !== 'all' || state !== 'all' || field !== 'all' || plan !== 'all';

  // Fifty to a page; a new search or filter starts again at page one.
  const { page, totalPages, pageRows, goToPage, topRef } = useClientPages(filtered, [
    q, status, verification, state, field, plan,
  ]);

  // Selection is scoped to what the filters are showing. "Select all" on a
  // page filtered to Pending has to mean those pending lawyers and nothing
  // else — a tick box that quietly also published the rows you had filtered
  // out would be the worst kind of bulk action.
  //
  // The header tick covers the page on screen, since that is what "all" can be
  // seen to mean. Ticks survive a page change, so an admin can tick through
  // several pages and act on all of them at once — the bulk bar counts every
  // ticked lawyer the filters still show, on any page.
  const visibleIds = useMemo(() => pageRows.map((a) => a.id), [pageRows]);
  const filteredIds = useMemo(() => filtered.map((a) => a.id), [filtered]);
  const selectedVisible = useMemo(
    () => filteredIds.filter((id) => selected.has(id)),
    [filteredIds, selected]
  );
  // "Send plans" at the top goes to the ticked lawyers when any are ticked,
  // otherwise to every lawyer the filters show — only those WhatsApp can reach.
  const waReachable = useMemo(
    () => new Set(advocates.filter((a) => toWaPhone(a.phone)).map((a) => a.id)),
    [advocates]
  );
  const plansTargets = (selectedVisible.length ? selectedVisible : filteredIds).filter((id) => waReachable.has(id));

  const tickedOnPage = visibleIds.filter((id) => selected.has(id)).length;
  const allVisibleTicked = visibleIds.length > 0 && tickedOnPage === visibleIds.length;

  const toggleOne = (id, on) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const toggleAllVisible = (on) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of visibleIds) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const columns = [
    {
      key: 'select',
      label: (
        <Tick
          checked={allVisibleTicked}
          indeterminate={tickedOnPage > 0}
          onChange={toggleAllVisible}
          label={allVisibleTicked ? 'Clear this page' : 'Select all on this page'}
        />
      ),
      className: 'w-10',
      render: (a) => (
        <Tick
          checked={selected.has(a.id)}
          onChange={(on) => toggleOne(a.id, on)}
          label={`Select ${a.name}`}
        />
      ),
    },
    {
      key: 'name',
      label: 'Lawyer',
      render: (a) => (
        <div className="flex items-center gap-3">
          <AdminAvatar name={a.name} />
          <div className="min-w-0">
            <Link
              href={`/admin/advocates/${a.id}`}
              className="flex items-center gap-1 font-semibold text-ink hover:text-primary"
            >
              {a.name}
              {a.verified && <BadgeCheck className="h-4 w-4 text-primary" aria-hidden="true" />}
            </Link>
            <p className="font-mono text-[11px] text-ink/40">{a.legalCareId}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'contact',
      label: 'Contact',
      render: (a) => (
        <div className="space-y-1 text-xs">
          <p className="flex items-center gap-1.5 text-ink/75">
            <Mail className="h-3.5 w-3.5 text-ink/35" aria-hidden="true" />
            {a.email}
          </p>
          <p className="flex items-center gap-1.5 text-ink/55">
            <Phone className="h-3.5 w-3.5 text-ink/35" aria-hidden="true" />
            {a.phone || '—'}
          </p>
          {toWaPhone(a.phone) && (
            <button
              type="button"
              onClick={() => setChatWith(a)}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11.5px] font-semibold text-emerald-700 hover:bg-emerald-100"
            >
              <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
              WhatsApp chat
            </button>
          )}
          {toWaPhone(a.phone) && (
            <button
              type="button"
              onClick={() => setPlansTo([a.id])}
              title={`Send the Silver / Gold plan details to ${a.name} on WhatsApp`}
              className="flex w-fit items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11.5px] font-semibold text-violet-700 hover:bg-violet-100"
            >
              <Crown className="h-3.5 w-3.5" aria-hidden="true" />
              Send plans
            </button>
          )}
        </div>
      ),
    },
    {
      key: 'location',
      label: 'Location',
      render: (a) => {
        const loc = [a.city, a.state].filter(Boolean).join(', ');
        return loc ? (
          <span className="flex items-center gap-1.5 text-ink/70">
            <MapPin className="h-3.5 w-3.5 text-ink/35" aria-hidden="true" />
            {loc}
          </span>
        ) : (
          <span className="text-ink/30">—</span>
        );
      },
    },
    {
      key: 'specializations',
      label: 'Practice',
      render: (a) =>
        a.specializations.length ? (
          <div className="flex flex-wrap gap-1">
            {a.specializations.slice(0, 2).map((s) => (
              <span key={s} className="rounded-md bg-primary/8 px-2 py-0.5 text-[11px] font-medium text-primary/90">
                {s}
              </span>
            ))}
            {a.specializations.length > 2 && (
              <span className="rounded-md bg-ink/5 px-2 py-0.5 text-[11px] font-medium text-ink/50">
                +{a.specializations.length - 2}
              </span>
            )}
          </div>
        ) : (
          <span className="text-ink/30">—</span>
        ),
    },
    {
      key: 'consultationFee',
      label: 'Fee',
      render: (a) =>
        a.consultationFee ? <span className="font-semibold text-ink">₹{a.consultationFee}</span> : <span className="text-ink/30">—</span>,
    },
    {
      key: 'completion',
      label: 'Profile',
      render: (a) => <CompletionCell completion={a.completion} />,
    },
    { key: 'plan', label: 'Plan', render: (a) => <PlanBadge plan={a.plan} /> },
    { key: 'status', label: 'Status', render: (a) => <StatusBadge status={a.status} /> },
    { key: 'action', label: 'Approval', render: (a) => <StatusAction advocate={a} /> },
    {
      key: 'verify',
      label: 'Verified',
      render: (a) => (
        <div>
          <VerifyAction advocate={a} />
          <ReminderHistory advocate={a} />
        </div>
      ),
    },
    {
      key: 'remarks',
      label: 'Remarks',
      render: (a) => <UserRemarks user={a} endpoint="/api/admin/advocates/remarks" idParam="advocateId" />,
    },
    { key: 'createdAt', label: 'Joined', render: (a) => <span className="whitespace-nowrap text-ink/60">{formatDateTime(a.createdAt)}</span> },
    { key: 'access', label: 'Access', render: (a) => <ImpersonateButton id={a.id} name={a.name} role="advocate" /> },
    {
      key: 'view',
      label: '',
      render: (a) => (
        <div className="flex items-center gap-2.5 whitespace-nowrap">
          <Link href={`/admin/advocates/${a.id}`} className="inline-flex items-center gap-1 text-xs font-semibold text-primary/70 hover:text-primary">
            View <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
          <Link
            // An unapproved profile 404s publicly, so send the admin to the
            // preview instead of a dead link.
            href={a.status === 'published' ? `/lawyers/${advocateProfilePath(a)}` : `/admin/advocates/${a.id}/preview`}
            target="_blank"
            title={a.status === 'published' ? 'Open public profile' : 'Preview (awaiting approval)'}
            className="text-ink/35 hover:text-primary"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      ),
    },
    {
      key: 'delete',
      label: '',
      className: 'text-right',
      render: (a) => (
        <div className="flex justify-end">
          <DeleteAction advocate={a} />
        </div>
      ),
    },
  ];

  return (
    <div ref={topRef} className="scroll-mt-4">
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <SearchBox value={q} onChange={setQ} placeholder="Search name, email, phone, ID…" />
        <FilterSelect
          value={status}
          onChange={setStatus}
          label="Status"
          options={[
            { value: 'all', label: 'All statuses' },
            { value: 'published', label: 'Published' },
            { value: 'pending', label: 'Pending' },
          ]}
        />
        <FilterSelect
          value={verification}
          onChange={setVerification}
          label="Verification"
          options={[
            { value: 'all', label: 'Verified + not verified' },
            { value: 'verified', label: 'Verified only' },
            { value: 'unverified', label: 'Not verified' },
            { value: 'never_reminded', label: 'Not verified · never reminded' },
            { value: 'reminded', label: 'Not verified · reminded' },
          ]}
        />
        <FilterSelect
          value={plan}
          onChange={setPlan}
          label="Plan"
          options={[
            { value: 'all', label: 'All plans' },
            { value: 'premium', label: 'Premium' },
            { value: 'professional', label: 'Professional' },
            { value: 'free', label: 'Starter (free)' },
            { value: 'expired', label: 'Plan expired' },
          ]}
        />
        <FilterSelect
          value={state}
          onChange={setState}
          label="State"
          options={[{ value: 'all', label: 'All states' }, ...states.map((s) => ({ value: s, label: s }))]}
        />
        <FilterSelect
          value={field}
          onChange={setField}
          label="Practice area"
          options={[{ value: 'all', label: 'All fields' }, ...fields.map((f) => ({ value: f, label: f }))]}
        />
        <span className="ml-auto text-sm text-ink/50">
          {filtered.length} of {advocates.length}
        </span>
        {unverifiedIds.length > 0 && (
          <button
            type="button"
            onClick={() => setRemindAll(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-amber-600"
            title="Send the WhatsApp verification reminder to every lawyer who is not verified"
          >
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            Remind all unverified ({unverifiedIds.length})
          </button>
        )}
        {plansTargets.length > 0 && (
          <button
            type="button"
            onClick={() => setPlansTo(plansTargets)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-violet-700"
            title={
              selectedVisible.length
                ? 'Send the Silver / Gold plan details to the ticked lawyers'
                : 'Send the Silver / Gold plan details to every lawyer shown — tick lawyers first to send to just them'
            }
          >
            <Crown className="h-4 w-4" aria-hidden="true" />
            Send plans ({plansTargets.length}{selectedVisible.length ? ' selected' : ''})
          </button>
        )}
      </div>

      {selectedVisible.length > 0 && (
        <BulkBar
          ids={selectedVisible}
          total={filteredIds.length}
          history={sendHistory}
          // Every lawyer the filters show, on every page — not just this one.
          onSelectAll={() => setSelected(new Set(filteredIds))}
          onClear={() => setSelected(new Set())}
          onDone={() => router.refresh()}
        />
      )}

      <DataTable
        columns={columns}
        rows={pageRows}
        empty={active ? 'No lawyers match your search or filters.' : 'No lawyers registered yet.'}
      />

      <ClientPager
        page={page}
        totalPages={totalPages}
        total={filtered.length}
        onPage={goToPage}
        label="Lawyers pages"
      />

      {remindAll && (
        <WhatsAppCampaignModal
          ids={unverifiedIds}
          initialCampaign={VERIFICATION_REMINDER}
          title={`Remind ${unverifiedIds.length} unverified lawyer${unverifiedIds.length === 1 ? '' : 's'}`}
          history={sendHistory}
          onSent={() => router.refresh()}
          onClose={() => setRemindAll(false)}
        />
      )}

      {plansTo && (
        <WhatsAppCampaignModal
          ids={plansTo}
          initialCampaign={MEMBERSHIP_PLANS_CAMPAIGN}
          title={`Send plans to ${plansTo.length} lawyer${plansTo.length === 1 ? '' : 's'}`}
          history={sendHistory}
          onSent={() => router.refresh()}
          onClose={() => setPlansTo(null)}
        />
      )}

      {chatWith && (
        <WhatsAppChatModal
          phone={toWaPhone(chatWith.phone)}
          name={chatWith.name}
          lawyerId={chatWith.id}
          onClose={() => setChatWith(null)}
        />
      )}
    </div>
  );
}
