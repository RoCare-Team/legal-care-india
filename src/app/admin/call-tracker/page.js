import Link from 'next/link';
import { PhoneCall, PhoneIncoming, PhoneOutgoing, PhoneMissed, Search, RotateCcw } from 'lucide-react';
import { AdminPageHeader } from '@/components/admin/DataTable';
import Pagination from '@/components/admin/Pagination';
import { adminStaffCallReport, readCallFilters } from '@/lib/staffCalls';
import { formatIst } from '@/lib/staffApp';
import { STAFF_ROLES, staffRoleLabel } from '@/constants/staffRoles';
import RecorderBadge from '@/components/admin/RecorderBadge';

export const metadata = { title: 'Call Tracker Report', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const PER_PAGE = 50;

/** 1h 29m 46s / 4m 05s / 45s */
function talk(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h) return `${h}h ${m}m ${r}s`;
  if (m) return `${m}m ${String(r).padStart(2, '0')}s`;
  return `${r}s`;
}

const DIRECTION = {
  incoming: { label: 'Incoming', icon: PhoneIncoming, tone: 'bg-sky-50 text-sky-700 ring-sky-200' },
  outgoing: { label: 'Outgoing', icon: PhoneOutgoing, tone: 'bg-violet-50 text-violet-700 ring-violet-200' },
  missed: { label: 'Missed', icon: PhoneMissed, tone: 'bg-rose-50 text-rose-700 ring-rose-200' },
  rejected: { label: 'Rejected', icon: PhoneMissed, tone: 'bg-rose-50 text-rose-700 ring-rose-200' },
  other: { label: 'Other', icon: PhoneCall, tone: 'bg-slate-50 text-slate-600 ring-slate-200' },
};
const STATUS = {
  connected: { label: 'Connected', tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  not_connected: { label: 'Not connected', tone: 'bg-amber-50 text-amber-700 ring-amber-200' },
  busy: { label: 'Busy', tone: 'bg-amber-50 text-amber-700 ring-amber-200' },
  no_answer: { label: 'No answer', tone: 'bg-amber-50 text-amber-700 ring-amber-200' },
  other: { label: 'Other', tone: 'bg-slate-50 text-slate-600 ring-slate-200' },
};

function Field({ label, children }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[11.5px] font-semibold text-ink/55">{label}</span>
      {children}
    </label>
  );
}
const input = 'h-10 w-full rounded-lg border border-ink/12 bg-white px-3 text-sm text-ink outline-none focus:border-primary';

/**
 * Admin → Call Tracker. Every call the staff call-tracker app has reported,
 * filtered, totalled, with each recording playable in its row.
 */
export default async function CallTrackerPage({ searchParams }) {
  const sp = (await searchParams) || {};
  const filters = readCallFilters(sp);
  const requested = Number.parseInt(sp.page, 10);
  const page = Number.isNaN(requested) ? 1 : Math.max(requested, 1);
  const data = await adminStaffCallReport(filters, { page, perPage: PER_PAGE });
  const extra = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));

  const STATS = [
    { label: 'Total Calls', value: data.totals.calls },
    { label: 'Connected', value: data.totals.connected },
    { label: 'Missed', value: data.totals.missed },
    { label: 'Talk Time', value: talk(data.totals.talkSec) },
    { label: 'Recordings', value: data.totals.recordings },
    { label: 'Follow-ups', value: data.totals.followUps },
  ];

  return (
    <div>
      <AdminPageHeader
        title="Call Tracker Report"
        subtitle="Calls and recordings sent by the staff call-tracker app. Add or block staff under Staff."
        count={data.total}
      />

      {/* ── Filters ─────────────────────────────────────────────────── */}
      <form method="get" className="rounded-2xl border border-ink/8 bg-surface p-4 shadow-card">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Field label="From date"><input type="date" name="from" defaultValue={filters.from} className={input} /></Field>
          <Field label="To date"><input type="date" name="to" defaultValue={filters.to} className={input} /></Field>
          <Field label="Staff">
            <select name="staff" defaultValue={filters.staff} className={input}>
              <option value="">All</option>
              {data.staff.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.mobile})</option>)}
            </select>
          </Field>
          <Field label="Role">
            <select name="role" defaultValue={filters.role} className={input}>
              <option value="">All roles</option>
              {STAFF_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
          </Field>
          <Field label="Customer mobile"><input name="customer" defaultValue={filters.customer} placeholder="Full or last digits" className={input} /></Field>
          <Field label="Direction">
            <select name="direction" defaultValue={filters.direction} className={input}>
              <option value="">All</option>
              {Object.entries(DIRECTION).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </Field>
          <Field label="Call status">
            <select name="status" defaultValue={filters.status} className={input}>
              <option value="">All</option>
              {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </Field>
          <Field label="Outcome"><input name="outcome" defaultValue={filters.outcome} placeholder="e.g. interested" className={input} /></Field>
          <Field label="Recording">
            <select name="recording" defaultValue={filters.recording} className={input}>
              <option value="">All</option>
              <option value="yes">With recording</option>
              <option value="no">Without recording</option>
            </select>
          </Field>
          <Field label="Follow-up">
            <select name="followup" defaultValue={filters.followup} className={input}>
              <option value="">All</option>
              <option value="yes">Has follow-up</option>
              <option value="no">No follow-up</option>
            </select>
          </Field>
          <div className="flex items-end gap-2">
            <button type="submit" className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark">
              <Search className="h-4 w-4" aria-hidden="true" /> Search
            </button>
            <Link href="/admin/call-tracker" className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-ink/12 bg-white px-3 text-sm font-semibold text-ink/70 hover:border-primary hover:text-primary">
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> Reset
            </Link>
          </div>
        </div>
      </form>

      {/* ── Totals ──────────────────────────────────────────────────── */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {STATS.map((s) => (
          <div key={s.label} className="rounded-2xl border border-ink/8 bg-surface px-4 py-3 shadow-card">
            <p className="text-[11.5px] font-semibold text-ink/50">{s.label}</p>
            <p className="mt-0.5 font-display text-2xl font-bold text-ink">{s.value}</p>
          </div>
        ))}
      </div>

      {/* ── Calls ───────────────────────────────────────────────────── */}
      <div className="mt-4 overflow-x-auto rounded-2xl border border-ink/8 bg-surface shadow-card">
        <table className="w-full min-w-[1150px] text-left text-[13px]">
          <thead className="border-b border-ink/8 bg-muted/50 text-[11.5px] uppercase tracking-wide text-ink/50">
            <tr>
              {['#', 'Date / Time', 'Staff', 'Customer', 'Direction', 'Status', 'Duration', 'Outcome', 'Note', 'Follow-up', 'Recording'].map((h) => (
                <th key={h} className="px-3 py-2.5 font-semibold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/6">
            {data.rows.length === 0 && (
              <tr><td colSpan={11} className="px-3 py-12 text-center text-ink/45">No calls for these filters.</td></tr>
            )}
            {data.rows.map((r, i) => {
              const dir = DIRECTION[r.direction] || DIRECTION.other;
              const st = STATUS[r.status] || STATUS.other;
              const DirIcon = dir.icon;
              return (
                <tr key={r.id} className="align-top">
                  <td className="px-3 py-3 text-ink/45">{(page - 1) * PER_PAGE + i + 1}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink/75">{formatIst(r.startTime)}</td>
                  <td className="px-3 py-3"><p className="font-semibold text-ink">{r.staffName}</p><p className="text-[12px] text-ink/50">{r.staffMobile}</p>{r.staffRole && <p className="mt-0.5 inline-flex rounded-md bg-primary/[0.07] px-1.5 py-0.5 text-[11px] font-semibold text-primary">{staffRoleLabel(r.staffRole)}</p>}<div className="mt-1"><RecorderBadge device={r.staffDevice} /></div></td>
                  <td className="px-3 py-3"><p className="font-semibold text-ink">{r.customerMobile}</p>{r.customerName && <p className="text-[12px] text-ink/50">{r.customerName}</p>}</td>
                  <td className="px-3 py-3"><span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold ring-1 ring-inset ${dir.tone}`}><DirIcon className="h-3 w-3" aria-hidden="true" />{dir.label}</span></td>
                  <td className="px-3 py-3"><span className={`inline-flex rounded-full px-2 py-0.5 text-[11.5px] font-semibold ring-1 ring-inset ${st.tone}`}>{st.label}</span></td>
                  <td className="whitespace-nowrap px-3 py-3 font-medium text-ink/75">{talk(r.durationSec)}</td>
                  <td className="max-w-[140px] px-3 py-3 text-ink/70">{r.outcome || '—'}</td>
                  <td className="max-w-[200px] px-3 py-3 text-ink/60">{r.note || '—'}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink/70">{r.followUpAt ? formatIst(r.followUpAt).slice(0, 16) : '—'}</td>
                  <td className="px-3 py-3">
                    {r.hasRecording ? (
                      <audio controls preload="none" src={`/api/admin/staff-calls/${r.id}/recording`} className="h-9 w-[230px]" />
                    ) : (
                      <span className="text-[12px] text-ink/40">
                        {r.recordingStatus === 'found' ? 'Not uploaded yet' : r.recordingStatus === 'missing' ? 'Missing on phone' : '—'}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4">
        <Pagination
          page={page}
          totalPages={Math.max(1, Math.ceil(data.total / PER_PAGE))}
          basePath="/admin/call-tracker"
          total={data.total}
          perPage={PER_PAGE}
          extra={extra}
        />
      </div>
    </div>
  );
}
