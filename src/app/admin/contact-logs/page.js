import Link from 'next/link';
import { Search, RotateCcw, ChevronRight, Scale } from 'lucide-react';
import DataTable, { AdminPageHeader, AdminAvatar } from '@/components/admin/DataTable';
import Pagination from '@/components/admin/Pagination';
import { getContactLogs, LOG_TYPES, LOG_RANGES } from '@/lib/contactLogs';
import { formatDateTime } from '@/utils/formatters';

export const metadata = { title: 'Contact logs', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const PER_PAGE = 50;
const OBJECT_ID = /^[a-f\d]{24}$/i;

const TYPE_TONE = {
  chat: 'bg-indigo-500/10 text-indigo-700',
  audio: 'bg-violet-500/10 text-violet-700',
  video: 'bg-fuchsia-500/10 text-fuchsia-700',
  phone: 'bg-sky-500/10 text-sky-700',
  whatsapp: 'bg-emerald-500/10 text-emerald-700',
  email: 'bg-slate-500/10 text-slate-700',
  enquiry: 'bg-amber-500/10 text-amber-700',
  query: 'bg-orange-500/10 text-orange-700',
  review: 'bg-teal-500/10 text-teal-700',
  assignment: 'bg-blue-500/10 text-blue-700',
};
const TYPE_LABEL = Object.fromEntries(LOG_TYPES.map((t) => [t.value, t.label]));

/**
 * Admin → Contact Logs. Who has been in touch with which lawyer, through any
 * channel on Justiceland, in one timeline. See lib/contactLogs for the sources.
 */
export default async function ContactLogsPage({ searchParams }) {
  const sp = (await searchParams) || {};
  const type = TYPE_LABEL[sp.type] ? sp.type : '';
  const days = LOG_RANGES.some((r) => r.value === sp.days) ? sp.days : '30';
  const q = String(sp.q || '').trim();

  const logs = await getContactLogs({ type, q, days });

  const totalPages = Math.max(1, Math.ceil(logs.length / PER_PAGE));
  const requested = Number.parseInt(sp.page, 10);
  const page = Math.min(Math.max(Number.isNaN(requested) ? 1 : requested, 1), totalPages);
  const rows = logs.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  // How many of each kind in the current results (date + search applied).
  const counts = logs.reduce((acc, r) => ({ ...acc, [r.type]: (acc[r.type] || 0) + 1 }), {});
  const clients = new Set(logs.map((r) => r.userId || r.userPhone).filter(Boolean)).size;
  const lawyers = new Set(logs.map((r) => r.advocateId).filter(Boolean)).size;

  const qs = (over) => {
    const p = new URLSearchParams({ ...(q && { q }), ...(type && { type }), days, ...over });
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    return `/admin/contact-logs?${p}`;
  };

  const columns = [
    {
      key: 'at',
      label: 'When',
      render: (r) => <span className="whitespace-nowrap text-[12.5px] text-ink/65">{formatDateTime(r.at)}</span>,
    },
    {
      key: 'type',
      label: 'Type',
      render: (r) => (
        <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ${TYPE_TONE[r.type] || 'bg-ink/5 text-ink/60'}`}>
          {TYPE_LABEL[r.type] || r.type}
        </span>
      ),
    },
    {
      key: 'user',
      label: 'Client',
      render: (r) => {
        const inner = (
          <span className="flex items-center gap-2.5">
            <AdminAvatar name={r.userName || '?'} tone="bg-blue-500/10 text-blue-600" />
            <span>
              <span className="block whitespace-nowrap font-semibold text-ink">{r.userName || 'Unknown'}</span>
              {r.userPhone && <span className="block text-xs text-ink/45">{r.userPhone}</span>}
            </span>
          </span>
        );
        return OBJECT_ID.test(r.userId) ? (
          <Link href={`/admin/users/${r.userId}`} className="hover:text-primary">{inner}</Link>
        ) : inner;
      },
    },
    {
      key: 'lawyer',
      label: 'Lawyer',
      render: (r) => (
        <span className="flex items-center gap-1.5 whitespace-nowrap font-medium text-ink/80">
          <Scale className="h-3.5 w-3.5 text-ink/35" aria-hidden="true" />
          {OBJECT_ID.test(r.advocateId) ? (
            <Link href={`/admin/advocates/${r.advocateId}`} className="hover:text-primary hover:underline">{r.advocateName || 'Lawyer'}</Link>
          ) : (
            r.advocateName || 'Lawyer'
          )}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => <span className="whitespace-nowrap text-[12px] capitalize text-ink/60">{r.status || '—'}</span>,
    },
    {
      key: 'detail',
      label: 'Details',
      render: (r) => (
        <span className="line-clamp-2 block max-w-[320px] text-[12.5px] text-ink/60" title={r.detail}>
          {r.detail || <span className="text-ink/30">—</span>}
        </span>
      ),
    },
    {
      key: 'open',
      label: '',
      render: (r) =>
        r.href ? (
          <Link href={r.href} className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-primary/70 hover:text-primary">
            Open <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        ) : null,
    },
  ];

  const field = 'h-10 rounded-xl border border-ink/12 bg-surface px-3 text-[13px] text-ink outline-none focus:border-primary';

  return (
    <div>
      <AdminPageHeader
        title="Contact Logs"
        subtitle="Who got in touch with which lawyer, through every channel: chats, calls, WhatsApp and email taps, enquiries, queries, reviews and admin assignments."
        count={logs.length}
      />

      <form method="get" action="/admin/contact-logs" className="mb-4 flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[240px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/35" aria-hidden="true" />
          <input name="q" defaultValue={q} placeholder="Client name, phone, or lawyer name" className={`${field} w-full pl-9`} />
        </div>
        <select name="type" defaultValue={type} className={field} aria-label="Type">
          <option value="">All types</option>
          {LOG_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <select name="days" defaultValue={days} className={field} aria-label="Date range">
          {LOG_RANGES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <button type="submit" className="h-10 rounded-xl bg-primary px-4 text-[13px] font-semibold text-white hover:bg-primary-dark">
          Filter
        </button>
        {(q || type || days !== '30') && (
          <Link href="/admin/contact-logs" className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold text-ink/55 hover:bg-ink/5">
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reset
          </Link>
        )}
      </form>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="mr-1 text-[12.5px] text-ink/55">
          <b className="text-ink">{logs.length}</b> contacts · <b className="text-ink">{clients}</b> clients · <b className="text-ink">{lawyers}</b> lawyers
        </span>
        {LOG_TYPES.filter((t) => counts[t.value]).map((t) => (
          <Link
            key={t.value}
            href={qs({ type: type === t.value ? '' : t.value, page: '' })}
            className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold ring-1 ring-inset ${
              type === t.value ? 'ring-primary' : 'ring-transparent'
            } ${TYPE_TONE[t.value]}`}
          >
            {t.label} {counts[t.value]}
          </Link>
        ))}
      </div>

      <DataTable columns={columns} rows={rows} empty="No contacts in this period." maxHeight="40rem" />

      <Pagination
        page={page}
        totalPages={totalPages}
        basePath="/admin/contact-logs"
        total={logs.length}
        perPage={PER_PAGE}
        extra={{ ...(q && { q }), ...(type && { type }), days }}
      />
    </div>
  );
}
