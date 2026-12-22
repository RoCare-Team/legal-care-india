import { connectDB } from '@/lib/db';
import Consultation from '@/models/Consultation';
import Activity from '@/models/Activity';
import Enquiry from '@/models/Enquiry';
import LegalQuery from '@/models/LegalQuery';
import DocumentReview from '@/models/DocumentReview';
import LawyerAssignment from '@/models/LawyerAssignment';
import User from '@/models/User';

/**
 * Contact logs — one timeline of every way a client and a lawyer were put in
 * touch through Justiceland, for Admin → Contact Logs.
 *
 * Nothing new is recorded for this; it reads the records each feature already
 * keeps and lines them up:
 *
 *   chat / audio / video  Consultation       (paid in-app sessions)
 *   phone                 Activity 'call'    (dialler call placed)
 *   whatsapp / email      Activity           (tapped on a lawyer's profile)
 *   enquiry               Enquiry            (booking request sent to a lawyer)
 *   query                 LegalQuery         (public question a lawyer claimed)
 *   review                DocumentReview     (expert review given to a lawyer)
 *   assignment            LawyerAssignment   (admin referred client to lawyer)
 *
 * Each source is capped at its newest PER_SOURCE rows so the page stays fast;
 * the date filter narrows that further in the database.
 */

const PER_SOURCE = 1000;

/** Filter options for the page, in display order. */
export const LOG_TYPES = [
  { value: 'chat', label: 'Chat' },
  { value: 'audio', label: 'Audio call' },
  { value: 'video', label: 'Video call' },
  { value: 'phone', label: 'Phone call' },
  { value: 'whatsapp', label: 'WhatsApp tap' },
  { value: 'email', label: 'Email tap' },
  { value: 'enquiry', label: 'Booking enquiry' },
  { value: 'query', label: 'Client query' },
  { value: 'review', label: 'Document review' },
  { value: 'assignment', label: 'Admin assignment' },
];

export const LOG_RANGES = [
  { value: '1', label: 'Last 24 hours' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'all', label: 'All time' },
];

const iso = (d) => (d ? new Date(d).toISOString() : null);
const OBJECT_ID = /^[a-f\d]{24}$/i;
const str = (v) => (v ? String(v) : '');

/** Minutes and seconds, e.g. "4m 05s". */
function duration(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  return m ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

/**
 * @param {{type?: string, q?: string, days?: string}} filters
 * @returns {Promise<Array<{id:string,type:string,at:string,userId:string,userName:string,userPhone:string,
 *   advocateId:string,advocateName:string,status:string,detail:string,href:string}>>} newest first
 */
export async function getContactLogs({ type = '', q = '', days = 'all' } = {}) {
  await connectDB();

  const n = Number(days);
  const since = Number.isFinite(n) && n > 0 ? new Date(Date.now() - n * 864e5) : null;
  const after = (field) => (since ? { [field]: { $gte: since } } : {});
  const want = (t) => !type || type === t;
  const wantAny = (...ts) => !type || ts.includes(type);

  const jobs = [];

  // Paid in-app sessions. Messages counted in the database — the transcript
  // itself can be long and is not needed here.
  if (wantAny('chat', 'audio', 'video')) {
    const match = { ...after('createdAt') };
    if (type) match.type = type;
    jobs.push(
      Consultation.aggregate([
        { $match: match },
        { $sort: { createdAt: -1 } },
        { $limit: PER_SOURCE },
        {
          $project: {
            userId: 1, userName: 1, advocateId: 1, advocateName: 1, type: 1, status: 1,
            minutes: 1, price: 1, createdAt: 1,
            connectedAt: '$call.connectedAt', callEndedAt: '$call.endedAt',
            messagesCount: { $size: { $ifNull: ['$messages', []] } },
          },
        },
      ]).then((rows) =>
        rows.map((r) => {
          const callSec = r.connectedAt && r.callEndedAt ? (new Date(r.callEndedAt) - new Date(r.connectedAt)) / 1000 : 0;
          const bits = [
            r.minutes ? `${r.minutes} min booked` : '',
            r.price ? `₹${r.price}` : '',
            r.messagesCount ? `${r.messagesCount} messages` : '',
            callSec ? `talked ${duration(callSec)}` : '',
          ];
          return {
            id: `c-${r._id}`,
            type: r.type || 'chat',
            at: iso(r.createdAt),
            userId: str(r.userId),
            userName: r.userName || '',
            userPhone: '',
            advocateId: str(r.advocateId),
            advocateName: r.advocateName || '',
            status: r.status || '',
            detail: bits.filter(Boolean).join(' · '),
            href: `/admin/consultations/${r._id}`,
          };
        })
      )
    );
  }

  // Taps on a lawyer's Call / WhatsApp / Email buttons.
  if (wantAny('phone', 'whatsapp', 'email')) {
    const kinds = { phone: 'call', whatsapp: 'whatsapp', email: 'email' };
    const filter = { type: type ? kinds[type] : { $in: ['call', 'whatsapp', 'email'] }, ...after('createdAt') };
    jobs.push(
      Activity.find(filter).sort({ createdAt: -1 }).limit(PER_SOURCE).lean().then((rows) =>
        rows.map((r) => ({
          id: `a-${r._id}`,
          type: r.type === 'call' ? 'phone' : r.type,
          at: iso(r.createdAt),
          userId: str(r.userId),
          userName: '',
          userPhone: '',
          advocateId: str(r.advocateId),
          advocateName: r.advocateName || '',
          status: r.type === 'call' ? 'call placed' : 'tapped',
          detail: [r.advocatePhone ? `to ${r.advocatePhone}` : '', r.advocateCity].filter(Boolean).join(' · '),
          href: r.type === 'call' ? '/admin/calls' : '',
        }))
      )
    );
  }

  // Booking requests sent to a lawyer from their profile.
  if (want('enquiry')) {
    jobs.push(
      Enquiry.find(after('createdAt')).sort({ createdAt: -1 }).limit(PER_SOURCE).lean().then((rows) =>
        rows.map((r) => ({
          id: `e-${r._id}`,
          type: 'enquiry',
          at: iso(r.createdAt),
          userId: str(r.userId),
          userName: r.name || '',
          userPhone: r.phone || '',
          advocateId: str(r.advocateId),
          advocateName: r.advocateName || '',
          status: r.status || '',
          detail: [r.preferredDate ? `for ${r.preferredDate}` : '', r.message].filter(Boolean).join(' — '),
          href: OBJECT_ID.test(str(r.advocateId)) ? `/admin/advocates/${r.advocateId}` : '',
        }))
      )
    );
  }

  // Public questions, once a lawyer has taken one (an open one has no lawyer yet).
  if (want('query')) {
    jobs.push(
      LegalQuery.find({ claimedBy: { $ne: null }, ...after('claimedAt') }).sort({ claimedAt: -1 }).limit(PER_SOURCE).lean().then((rows) =>
        rows.map((r) => ({
          id: `q-${r._id}`,
          type: 'query',
          at: iso(r.claimedAt || r.createdAt),
          userId: str(r.userId),
          userName: r.name || '',
          userPhone: r.phone || '',
          advocateId: str(r.claimedBy),
          advocateName: r.claimedByName || '',
          status: r.status || '',
          detail: [r.category, r.city, r.message].filter(Boolean).join(' · '),
          href: '',
        }))
      )
    );
  }

  // Document reviews handed to a lawyer.
  if (want('review')) {
    jobs.push(
      DocumentReview.find({ advocateId: { $ne: null }, ...after('createdAt') }).sort({ createdAt: -1 }).limit(PER_SOURCE).lean().then((rows) =>
        rows.map((r) => ({
          id: `r-${r._id}`,
          type: 'review',
          at: iso(r.createdAt),
          userId: str(r.userId),
          userName: r.userName || '',
          userPhone: r.userPhone || '',
          advocateId: str(r.advocateId),
          advocateName: r.advocateName || '',
          status: r.status || '',
          detail: r.title || '',
          href: '/admin/document-reviews',
        }))
      )
    );
  }

  // Clients an admin referred to a lawyer.
  if (want('assignment')) {
    jobs.push(
      LawyerAssignment.find(after('assignedAt')).sort({ assignedAt: -1 }).limit(PER_SOURCE).lean().then((rows) =>
        rows.map((r) => ({
          id: `l-${r._id}`,
          type: 'assignment',
          at: iso(r.assignedAt),
          userId: str(r.userId),
          userName: r.userName || '',
          userPhone: r.userPhone || '',
          advocateId: str(r.advocateId),
          advocateName: r.advocateName || '',
          status: r.status || '',
          detail: [r.subCategory ? `${r.category} › ${r.subCategory}` : r.category, r.assignedBy ? `by ${r.assignedBy}` : ''].filter(Boolean).join(' · '),
          href: '',
        }))
      )
    );
  }

  let rows = (await Promise.all(jobs)).flat();

  // Fill in the client's name and phone where the source only kept their id.
  const missing = [...new Set(rows.filter((r) => (!r.userName || !r.userPhone) && OBJECT_ID.test(r.userId)).map((r) => r.userId))];
  if (missing.length) {
    const users = await User.find({ _id: { $in: missing } }).select('name phone').lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));
    rows = rows.map((r) => {
      const u = byId.get(r.userId);
      return u ? { ...r, userName: r.userName || u.name || '', userPhone: r.userPhone || u.phone || '' } : r;
    });
  }

  const term = String(q || '').trim().toLowerCase();
  if (term) {
    rows = rows.filter((r) => [r.userName, r.userPhone, r.advocateName].join(' ').toLowerCase().includes(term));
  }

  return rows.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
}
