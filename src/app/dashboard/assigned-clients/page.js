import { redirect } from 'next/navigation';
import { Phone, Mail, MapPin, MessageCircle, UserCheck } from 'lucide-react';
import { getSessionAdvocateId } from '@/lib/auth';
import { assignmentsForAdvocate } from '@/lib/lawyerAssignments';
import { formatDateTime } from '@/utils/formatters';

/*
 * [assign-lawyer] TRIAL FEATURE — branch `feature/admin-assign-lawyer`.
 * See docs/ASSIGN_LAWYER_FEATURE.md.
 *
 * The lawyer's list of clients the Justiceland team has given them. Read-only
 * for now: the lawyer calls / WhatsApps the client; the admin closes the
 * matter from the admin Users page.
 */

export const metadata = {
  title: 'Assigned Clients | Lawyer Portal',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const PILL = {
  assigned: { label: 'Contact client', cls: 'bg-sky-500/10 text-sky-700' },
  closed: { label: 'Closed', cls: 'bg-emerald-500/10 text-emerald-700' },
  cancelled: { label: 'Withdrawn', cls: 'bg-ink/5 text-ink/50' },
};

/** Indian mobile → wa.me number (adds 91 to a bare 10-digit number). */
function waNumber(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  return d.length === 10 ? `91${d}` : d;
}

export default async function DashboardAssignedClientsPage() {
  const id = await getSessionAdvocateId();
  if (!id) redirect('/login');

  const rows = await assignmentsForAdvocate(id);

  return (
    <div className="space-y-5 sm:space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-ink">Assigned Clients</h1>
        <p className="mt-1 text-sm text-ink/55">
          Clients the Justiceland team has assigned to you. Please contact each new client as soon as you can.
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-ink/8 bg-surface p-8 text-center">
          <UserCheck className="mx-auto h-8 w-8 text-ink/30" aria-hidden="true" />
          <p className="mt-3 font-semibold text-ink">No clients assigned to you yet</p>
          <p className="mt-1 text-sm text-ink/55">When the Justiceland team assigns a client to you, they appear here.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((a) => {
            const pill = PILL[a.status] || PILL.assigned;
            const live = a.status === 'assigned';
            return (
              <li key={a.id} className="rounded-2xl border border-ink/8 bg-surface p-4 sm:p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-ink">{a.userName || 'Client'}</p>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${pill.cls}`}>{pill.label}</span>
                  <span className="ml-auto text-xs text-ink/45">Assigned {formatDateTime(a.assignedAt)}</span>
                </div>
                <p className="mt-1 text-sm text-ink/70">
                  {a.category}{a.subCategory ? ` › ${a.subCategory}` : ''}
                </p>
                {a.note && <p className="mt-2 rounded-lg bg-muted/60 px-3 py-2 text-sm text-ink/70">{a.note}</p>}

                {/* Contact details only while the matter is live. */}
                {live && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                    {a.userPhone && (
                      <>
                        <a href={`tel:${a.userPhone}`} className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline">
                          <Phone className="h-4 w-4" aria-hidden="true" /> {a.userPhone}
                        </a>
                        <a href={`https://wa.me/${waNumber(a.userPhone)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline">
                          <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
                        </a>
                      </>
                    )}
                    {a.userEmail && (
                      <a href={`mailto:${a.userEmail}`} className="inline-flex items-center gap-1.5 text-ink/70 hover:underline">
                        <Mail className="h-4 w-4" aria-hidden="true" /> {a.userEmail}
                      </a>
                    )}
                    {a.userCity && (
                      <span className="inline-flex items-center gap-1.5 text-ink/55">
                        <MapPin className="h-4 w-4" aria-hidden="true" /> {a.userCity}
                      </span>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
