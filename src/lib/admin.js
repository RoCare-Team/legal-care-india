import { cookies } from 'next/headers';
import { verifyToken } from '@/lib/auth';
import { connectDB } from '@/lib/db';
import Advocate from '@/models/Advocate';
import User from '@/models/User';
import Enquiry from '@/models/Enquiry';
import Testimonial from '@/models/Testimonial';
import Consultation from '@/models/Consultation';
import Activity from '@/models/Activity';
import ContactMessage from '@/models/ContactMessage';
import WhatsAppCampaignSend from '@/models/WhatsAppCampaignSend';
import { advocateRates } from '@/constants/callRates';
import { describeDiscount } from '@/constants/discounts';
import { settleExpiredSessions } from '@/lib/consultations';
import { completionOf } from '@/lib/profileCompletion';
import { membershipSummary } from '@/lib/adminMembership';
import { listVerificationDocuments } from '@/lib/verificationDocuments';
import { activePlan, getPlan, FREE_PLAN_ID } from '@/constants/membershipPlans';

/**
 * Admin access + read-only data for the /admin panel.
 *
 * The admin logs in with dedicated credentials (ADMIN_EMAIL + ADMIN_PASSWORD
 * from the environment) — no user/lawyer account needed. On success a signed
 * httpOnly cookie is set and every /admin route checks it.
 */

/** Separate cookie so admin auth is independent of user/lawyer sessions. */
export const ADMIN_COOKIE = 'lci_admin';

/** Validate a login attempt against the ADMIN_EMAIL/ADMIN_PASSWORD env vars. */
export function verifyAdminCredentials(email, password) {
  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  if (!adminEmail || !adminPassword) return false;
  return String(email || '').trim().toLowerCase() === adminEmail && String(password || '') === adminPassword;
}

/**
 * The current admin session from the signed cookie, or null.
 * Returns `{ email, role: 'admin' }`.
 */
export async function getAdminSession() {
  const store = await cookies();
  const token = store.get(ADMIN_COOKIE)?.value;
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'admin') return null;
  return { email: payload.email || '', role: 'admin' };
}

/* ── Read-only data for the panel ───────────────────────────────────────── */

function iso(v) {
  return v ? new Date(v).toISOString() : null;
}

/** Whether a string field has anything in it, decided in the database. */
const filled = (path) => ({ $gt: [{ $strLenCP: { $trim: { input: { $ifNull: [path, ''] } } } }, 0] });
/** Length of an array field, tolerating documents that never had it. */
const count = (path) => ({ $size: { $ifNull: [path, []] } });

/**
 * Every lawyer (all statuses), newest first, with how complete each profile is.
 *
 * The completion figure is computed in the database rather than by reading the
 * documents, and that is not a micro-optimisation: photographs and gallery
 * images are stored as base64 inside the document, so fetching the fields the
 * score depends on would pull tens of megabytes across for a table that shows
 * a percentage. `$addFields` reduces each one to the boolean or count the
 * score actually needs, and `$project` then keeps only those.
 *
 * The scoring itself still comes from lib/profileCompletion, so the number an
 * admin sees is the same number the lawyer is shown on their own dashboard.
 * Two different answers to "how complete is this profile" would make every
 * conversation about it useless.
 */
export async function adminGetAdvocates() {
  await connectDB();

  // Stage order is load-bearing, and this exact pipeline has been got wrong
  // before: sorting first means MongoDB sorts whole documents — base64
  // photographs included — and blows the 32 MB in-memory sort limit at this
  // collection's size, taking the admin list down with a server error. Reduce
  // to `_flat`, drop the heavy fields, and only then sort.
  // Both reads start together: they are independent, and run back to back
  // they were the bulk of the Lawyers page's load time.
  const rowsQuery = Advocate.aggregate([
    {
      $addFields: {
        _flat: {
          hasPhoto: { $gt: [{ $strLenBytes: { $ifNull: ['$photo', ''] } }, 0] },
          about: filled('$about'),
          tagline: filled('$tagline'),
          areas: count('$specializations'),
          matters: count('$subSpecializations'),
          courts: count('$courts'),
          languages: count('$languages'),
          barCouncil: filled('$barCouncilNumber'),
          experience: { $ifNull: ['$experience', 0] },
          education: count('$education'),
          // A Map is stored as a sub-document; its entry count is its size.
          slotPrices: {
            $size: { $objectToArray: { $ifNull: ['$slotPrices', {}] } },
          },
          officeAddress: filled('$office.address'),
          timing: count('$timing'),
          gallery: {
            $size: {
              $filter: {
                input: { $ifNull: ['$gallery', []] },
                as: 'g',
                cond: { $gt: [{ $strLenBytes: { $ifNull: ['$$g.url', ''] } }, 0] },
              },
            },
          },
        },
      },
    },
    {
      $project: {
        name: 1, email: 1, phone: 1, city: 1, state: 1, legalCareId: 1, slug: 1,
        status: 1, verified: 1, specializations: 1, consultationFee: 1,
        experience: 1, createdAt: 1, _flat: 1, planId: 1, planExpiresAt: 1,
        // Admin remarks: how many, and only the newest — the rest stay in the
        // database until the remarks dialog asks for them.
        remarksCount: { $size: { $ifNull: ['$remarks', []] } },
        lastRemark: { $arrayElemAt: [{ $ifNull: ['$remarks', []] }, -1] },
      },
    },
    { $sort: { createdAt: -1 } },
  ]).exec();

  // How many times each lawyer has had each WhatsApp campaign from the panel,
  // and when last — { [advocateId]: { [campaign]: { count, lastAt } } }.
  const sendsQuery = WhatsAppCampaignSend.aggregate([
    { $match: { status: { $ne: 'failed' } } },
    { $group: { _id: { a: '$advocate', c: '$campaign' }, count: { $sum: 1 }, lastAt: { $max: '$sentAt' } } },
  ]).exec();

  const [rows, sendRows] = await Promise.all([rowsQuery, sendsQuery]);
  const sends = {};
  for (const s of sendRows) {
    const id = String(s._id.a);
    (sends[id] ||= {})[s._id.c] = { count: s.count, lastAt: iso(s.lastAt) };
  }

  return rows.map((r) => {
    const { percent, done, total } = completionOf(r._flat || {});
    return {
      whatsappSends: sends[String(r._id)] || {},
      id: String(r._id),
      name: r.name || '',
      email: r.email || '',
      phone: r.phone || '',
      city: r.city || '',
      state: r.state || '',
      legalCareId: r.legalCareId || '',
      slug: r.slug || '',
      status: r.status || 'published',
      verified: Boolean(r.verified),
      specializations: r.specializations || [],
      consultationFee: r.consultationFee || 0,
      experience: r.experience || 0,
      createdAt: iso(r.createdAt),
      completion: { percent, done, total },
      remarksCount: r.remarksCount || 0,
      lastRemark: r.lastRemark
        ? { text: r.lastRemark.text || '', by: r.lastRemark.by || '', createdAt: iso(r.lastRemark.createdAt) }
        : null,
      plan: {
        id: activePlan(r).id,
        name: activePlan(r).name,
        // A paid plan on record that has run out, so the list can say so.
        lapsed: Boolean(r.planId && r.planId !== FREE_PLAN_ID && activePlan(r).id === FREE_PLAN_ID),
        lapsedName: getPlan(r.planId).name,
        expiresAt: iso(r.planExpiresAt),
      },
    };
  });
}

/** Every registered user (client), newest first. */
export async function adminGetUsers() {
  await connectDB();
  const rows = await User.find({})
    .sort({ createdAt: -1 })
    .select('name email phone city walletBalance createdAt remarks')
    .lean();
  return rows.map((r) => {
    const remarks = r.remarks || [];
    const last = remarks[remarks.length - 1];
    return {
      id: String(r._id),
      name: r.name || '',
      email: r.email || '',
      phone: r.phone || '',
      city: r.city || '',
      walletBalance: r.walletBalance || 0,
      createdAt: iso(r.createdAt),
      // Admin remarks: how many, and the newest one for the table cell.
      remarksCount: remarks.length,
      lastRemark: last ? { text: last.text || '', by: last.by || '', createdAt: iso(last.createdAt) } : null,
    };
  });
}

/** Map a lean Consultation doc into a compact history row for detail pages. */
function toConsultationRow(r) {
  return {
    id: String(r._id),
    userName: r.userName || 'Client',
    advocateName: r.advocateName || 'Lawyer',
    minutes: r.minutes || 0,
    price: r.price || 0,
    status: r.status || 'pending',
    charged: ['active', 'ended'].includes(r.status),
    messagesCount: (r.messages || []).length,
    createdAt: iso(r.createdAt),
  };
}

/** Map a wallet ledger sub-doc into a plain row. */
function toWalletRow(t) {
  return {
    id: String(t._id),
    type: t.type || 'credit',
    amount: t.amount || 0,
    note: t.note || '',
    createdAt: iso(t.createdAt),
  };
}

/**
 * Full detail for a single user (client) — profile, wallet ledger and their
 * complete consultation history. Returns null if the id is unknown.
 */
export async function adminGetUserById(id) {
  await connectDB();
  let user;
  try {
    user = await User.findById(id).lean();
  } catch {
    return null; // malformed ObjectId
  }
  if (!user) return null;

  const consultations = await Consultation.find({ userId: id })
    .sort({ createdAt: -1 })
    .select('userName advocateName minutes price status messages createdAt')
    .lean();

  const rows = consultations.map(toConsultationRow);
  return {
    id: String(user._id),
    name: user.name || '',
    email: user.email || '',
    phone: user.phone || '',
    city: user.city || '',
    photo: user.photo || '',
    anonymous: Boolean(user.anonymous),
    walletBalance: user.walletBalance || 0,
    walletTransactions: (user.walletTransactions || []).map(toWalletRow).reverse(),
    createdAt: iso(user.createdAt),
    consultations: rows,
    stats: {
      total: rows.length,
      connected: rows.filter((r) => r.charged).length,
      spent: rows.filter((r) => r.charged).reduce((s, r) => s + r.price, 0),
    },
  };
}

/**
 * Full detail for a single lawyer — the entire profile, earnings wallet,
 * consultation history and the enquiries they've received. Null if unknown.
 */
export async function adminGetAdvocateById(id) {
  await connectDB();
  let adv;
  try {
    adv = await Advocate.findById(id).lean();
  } catch {
    return null;
  }
  if (!adv) return null;

  const [consultations, enquiries, documents] = await Promise.all([
    Consultation.find({ advocateId: id })
      .sort({ createdAt: -1 })
      .select('userName advocateName minutes price status messages createdAt')
      .lean(),
    Enquiry.find({ advocateId: id }).sort({ createdAt: -1 }).lean(),
    listVerificationDocuments(id),
  ]);

  const rows = consultations.map(toConsultationRow);
  return {
    id: String(adv._id),
    name: adv.name || '',
    email: adv.email || '',
    phone: adv.phone || '',
    legalCareId: adv.legalCareId || '',
    slug: adv.slug || '',
    photo: adv.photo || '',
    city: adv.city || '',
    state: adv.state || '',
    status: adv.status || 'published',
    verified: Boolean(adv.verified),
    available: Boolean(adv.available),
    experience: adv.experience || 0,
    barCouncilNumber: adv.barCouncilNumber || '',
    tagline: adv.tagline || '',
    about: adv.about || '',
    specializations: adv.specializations || [],
    subSpecializations: adv.subSpecializations || [],
    languages: adv.languages || [],
    consultationFee: adv.consultationFee || 0,
    // Per-minute rates, converted from any legacy plans the lawyer still has.
    rates: advocateRates(adv),
    office: {
      name: adv.office?.name || '',
      address: adv.office?.address || '',
      area: adv.office?.area || '',
      pincode: adv.office?.pincode || '',
    },
    contact: {
      phone: adv.contact?.phone || '',
      whatsapp: adv.contact?.whatsapp || '',
      email: adv.contact?.email || '',
    },
    social: {
      linkedin: adv.social?.linkedin || '',
      website: adv.social?.website || '',
      facebook: adv.social?.facebook || '',
      twitter: adv.social?.twitter || '',
    },
    education: (adv.education || []).map((e) => ({ degree: e.degree || '', institute: e.institute || '', year: e.year || '' })),
    certificates: (adv.certificates || []).map((c) => ({ title: c.title || '', issuer: c.issuer || c.org || '', year: c.year || '' })),
    awards: (adv.awards || []).map((c) => ({ title: c.title || '', issuer: c.issuer || c.org || '', year: c.year || '' })),
    rating: adv.rating || 0,
    reviews: adv.reviews || 0,
    metrics: {
      cases: adv.metrics?.cases || 0,
      clients: adv.metrics?.clients || 0,
      successRate: adv.metrics?.successRate || 0,
      cashHandled: adv.metrics?.cashHandled || 0,
    },
    walletBalance: adv.walletBalance || 0,
    walletTransactions: (adv.walletTransactions || []).map(toWalletRow).reverse(),
    membership: membershipSummary(adv),
    documents,
    createdAt: iso(adv.createdAt),
    consultations: rows,
    enquiries: enquiries.map((e) => ({
      id: String(e._id),
      name: e.name || '',
      phone: e.phone || '',
      email: e.email || '',
      message: e.message || '',
      status: e.status || 'new',
      createdAt: iso(e.createdAt),
    })),
    stats: {
      totalConsultations: rows.length,
      connected: rows.filter((r) => r.charged).length,
      earned: rows.filter((r) => r.charged).reduce((s, r) => s + r.price, 0),
      enquiries: enquiries.length,
    },
  };
}

/** Every platform testimonial, newest first. */
/**
 * Messages sent through the public contact form, newest first.
 *
 * Distinct from enquiries: an enquiry goes to one lawyer and lives in that
 * lawyer's dashboard, whereas these are written to Justiceland itself and
 * only the admin ever sees them.
 */
export async function adminGetContactMessages() {
  await connectDB();
  const rows = await ContactMessage.find({}).sort({ createdAt: -1 }).limit(500).lean();
  return rows.map((r) => ({
    id: String(r._id),
    name: r.name || '',
    email: r.email || '',
    subject: r.subject || '',
    message: r.message || '',
    status: r.status || 'new',
    createdAt: iso(r.createdAt),
  }));
}

export async function adminGetTestimonials() {
  await connectDB();
  const rows = await Testimonial.find({}).sort({ createdAt: -1 }).lean();
  return rows.map((r) => ({
    id: String(r._id),
    name: r.name || '',
    role: r.role || '',
    city: r.city || '',
    rating: r.rating || 0,
    text: r.text || '',
    createdAt: iso(r.createdAt),
  }));
}

/**
 * Every paid live-chat consultation, newest first. This is the actual paid
 * activity on the platform — who booked whom, for how long, what it cost, and
 * where the session ended up.
 */
export async function adminGetConsultations() {
  await connectDB();
  // Same sweep as the live desk: a session that ran out days ago should read
  // "Ended", with the bill it came to, not "Active" for ever.
  await settleExpiredSessions();
  const rows = await Consultation.find({})
    .sort({ createdAt: -1 })
    .limit(500)
    .select('userName advocateName minutes price status startedAt endedAt messages call discount createdAt')
    .lean();
  return rows.map((r) => ({
    id: String(r._id),
    userName: r.userName || 'Client',
    advocateName: r.advocateName || 'Lawyer',
    minutes: r.minutes || 0,
    price: r.price || 0,
    status: r.status || 'pending',
    // Only a connected session (accepted by the lawyer) actually cost money.
    charged: ['active', 'ended'].includes(r.status),
    discount: mapDiscount(r.discount),
    messagesCount: (r.messages || []).length,
    // Latest video-call attempt on this session (see mapCall below).
    call: mapCall(r.call),
    startedAt: iso(r.startedAt),
    createdAt: iso(r.createdAt),
  }));
}

/** 24-char hex — anything else would make an `_id` query throw a CastError. */
const OBJECT_ID = /^[a-f\d]{24}$/i;

/**
 * Every phone call placed through the dialler, newest first — who called which
 * lawyer, and when.
 *
 * These are read back out of `Activity`, which is written when a call is
 * successfully handed to Smartflo. So this is a log of calls *placed*: a row
 * does not prove the lawyer picked up, and calls the dialler refused never
 * appear at all.
 */
export async function adminGetPhoneCalls() {
  await connectDB();
  const rows = await Activity.find({ type: 'call' })
    .sort({ createdAt: -1 })
    .limit(500)
    .lean();

  // Activity snapshots the lawyer but keeps only the caller's id, so the client
  // names come from one extra query rather than one lookup per row.
  const ids = [...new Set(rows.map((r) => String(r.userId || '')))].filter((id) => OBJECT_ID.test(id));
  const users = ids.length ? await User.find({ _id: { $in: ids } }).select('name phone').lean() : [];
  const byId = new Map(users.map((u) => [String(u._id), u]));

  return rows.map((r) => {
    const user = byId.get(String(r.userId || ''));
    return {
      id: String(r._id),
      userId: String(r.userId || ''),
      // A caller whose account has since been deleted still has their calls on
      // record; showing a blank cell would read as a bug.
      userName: user?.name || 'Deleted user',
      userPhone: user?.phone || '',
      advocateId: r.advocateId || '',
      advocateName: r.advocateName || 'Lawyer',
      advocatePhone: r.advocatePhone || '',
      advocateCity: r.advocateCity || '',
      advocateProfilePath: r.advocateProfilePath || '',
      createdAt: iso(r.createdAt),
    };
  });
}

/**
 * A session's recordings, labelled for the admin player. The web client uploads
 * one file with both voices; the phone app uploads two, one per audio channel
 * of the uploader's device (`-app-in` is their own mic, `-app-out` is what they
 * heard), so the label says whose device and which side.
 */
function mapRecordings(list) {
  return (list || []).map((rec) => {
    const id = rec.callId || '';
    const who = rec.by === 'advocate' ? 'Lawyer' : 'Client';
    const label = id.endsWith('-app-in')
      ? `${who}'s app · their own voice`
      : id.endsWith('-app-out')
        ? `${who}'s app · the other side`
        : /-web(-|$)/.test(id)
          ? `${who}'s browser · both voices`
          : 'Web · both voices';
    return {
      callId: id,
      label,
      mimeType: rec.mimeType || 'audio/webm',
      size: rec.size || 0,
      createdAt: iso(rec.createdAt),
    };
  });
}

/**
 * Every audio and video consultation that actually ran, newest first, each with
 * whatever recordings it has — the admin's one place to review calls. A call
 * with no recording is still listed, so a gap (a browser without recording
 * support, a dropped upload) is visible instead of silently missing.
 */
export async function adminGetRecordedCalls({ page = 1, perPage = 20 } = {}) {
  await connectDB();
  const filter = { type: { $in: ['audio', 'video'] }, status: { $in: ['active', 'ended'] } };

  const [total, rows] = await Promise.all([
    Consultation.countDocuments(filter),
    Consultation.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * perPage)
      .limit(perPage)
      .select('userName advocateName type status minutes price startedAt endedAt createdAt call recordings')
      .lean(),
  ]);

  return {
    total,
    page,
    perPage,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
    rows: rows.map((r) => ({
      id: String(r._id),
      userName: r.userName || 'Client',
      advocateName: r.advocateName || 'Lawyer',
      type: r.type,
      status: r.status,
      minutes: r.minutes || 0,
      price: r.price || 0,
      startedAt: iso(r.startedAt),
      endedAt: iso(r.endedAt),
      createdAt: iso(r.createdAt),
      call: mapCall(r.call),
      recordings: mapRecordings(r.recordings),
    })),
  };
}

/**
 * The video-call leg of a consultation, flattened for the admin screens.
 *
 * Only the *latest* attempt survives in the record — the signalling sub-document
 * is reused on every ring — so this is "the last call on this session", not a
 * history. Signalling payloads (SDP/ICE) are deliberately dropped: they are
 * useless to a human and can run to kilobytes.
 */
function mapCall(call) {
  const c = call || {};
  const status = c.status || 'idle';
  const connectedAt = c.connectedAt ? new Date(c.connectedAt) : null;
  const endedAt = c.endedAt ? new Date(c.endedAt) : null;

  // Seconds actually spent on video: connect → hang-up. A call still running
  // has no end yet, so it is measured against now.
  let durationSec = 0;
  if (connectedAt) {
    const until = endedAt || (status === 'active' ? new Date() : null);
    if (until) durationSec = Math.max(0, Math.round((until - connectedAt) / 1000));
  }

  return {
    status,
    // Did the two sides ever actually see each other on this session?
    connected: Boolean(connectedAt),
    // A ring that never got picked up (rejected, missed, or dropped first).
    attempted: status !== 'idle',
    endedReason: c.endedReason || '',
    endedBy: c.endedBy || '',
    ringingAt: iso(c.ringingAt),
    connectedAt: iso(c.connectedAt),
    endedAt: iso(c.endedAt),
    durationSec,
  };
}

/** The discount on a session, in the shape every admin screen reads it. */
function mapDiscount(d) {
  if (!d || !(Number(d.value) > 0)) return null;
  return {
    kind: d.kind,
    value: d.value,
    label: describeDiscount(d),
    note: d.note || '',
    by: d.by || '',
    at: iso(d.at),
    // Only once the session has settled: what it actually came to, and how
    // much of it the lawyer funded.
    off: d.off ?? null,
    fromAdvocate: d.fromAdvocate ?? null,
  };
}

/**
 * Every session happening right now — waiting for a lawyer, or already
 * running — for the panel that manages them.
 *
 * Deliberately raw: no elapsed time or running total is computed here. Those
 * change every second, so they are worked out on the screen from `startedAt`
 * and `rate` against `serverNow` (which the API sends alongside), rather than
 * being frozen into a response that is stale before it arrives.
 */
export async function adminGetLiveConsultations() {
  await connectDB();
  // Anything whose time is already up is finished first, so this panel lists
  // what is actually happening rather than every session nobody ever closed.
  await settleExpiredSessions();
  const rows = await Consultation.find({ status: { $in: ['pending', 'active'] } })
    .sort({ createdAt: -1 })
    .limit(100)
    .select(
      'userId userName advocateId advocateName type rate maxMinutes status ' +
        'discount messages call startedAt endsAt createdAt'
    )
    .lean();

  return rows.map((r) => ({
    id: String(r._id),
    userId: r.userId ? String(r.userId) : '',
    userName: r.userName || 'Client',
    advocateId: r.advocateId ? String(r.advocateId) : '',
    advocateName: r.advocateName || 'Lawyer',
    type: r.type || 'chat',
    status: r.status || 'pending',
    // ₹ per minute, and the wallet ceiling the session cuts off at.
    rate: r.rate || 0,
    maxMinutes: r.maxMinutes || 0,
    messagesCount: (r.messages || []).length,
    call: mapCall(r.call),
    discount: mapDiscount(r.discount),
    startedAt: iso(r.startedAt),
    endsAt: iso(r.endsAt),
    createdAt: iso(r.createdAt),
  }));
}

/**
 * One consultation in full, including the entire chat transcript, for the
 * admin drill-down. Returns null if the id is unknown or malformed.
 *
 * Note this deliberately ignores `hiddenForUser` / `hiddenForAdvocate` — those
 * only clear the row from a participant's own list, not from the record.
 */
export async function adminGetConsultationById(id) {
  await connectDB();

  let r = null;
  try {
    r = await Consultation.findById(id).lean();
  } catch {
    return null; // malformed ObjectId
  }
  if (!r) return null;

  return {
    id: String(r._id),
    userId: r.userId ? String(r.userId) : '',
    userName: r.userName || 'Client',
    advocateId: r.advocateId ? String(r.advocateId) : '',
    advocateName: r.advocateName || 'Lawyer',
    minutes: r.minutes || 0,
    price: r.price || 0,
    status: r.status || 'pending',
    type: r.type || 'chat',
    rate: r.rate || 0,
    maxMinutes: r.maxMinutes || 0,
    settled: Boolean(r.settled),
    charged: ['active', 'ended'].includes(r.status),
    // An admin's discount on this session — pending while it runs, and what it
    // actually came to once it has settled.
    discount: mapDiscount(r.discount),
    // Set when an admin ended the session rather than either participant.
    endedByAdmin: r.endedByAdmin || '',
    messages: (r.messages || []).map((m) => ({
      id: String(m._id),
      from: m.from === 'advocate' ? 'advocate' : 'user',
      text: m.text || '',
      at: iso(m.at),
    })),
    call: mapCall(r.call),
    recordings: mapRecordings(r.recordings),
    hiddenForUser: Boolean(r.hiddenForUser),
    hiddenForAdvocate: Boolean(r.hiddenForAdvocate),
    startedAt: iso(r.startedAt),
    endsAt: iso(r.endsAt),
    endedAt: iso(r.endedAt),
    createdAt: iso(r.createdAt),
  };
}

/** Local YYYY-MM-DD key for bucketing by calendar day. */
function dayKey(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

/** Percentage change from `prev` to `curr`, rounded (0 when there's no base). */
function growthPct(curr, prev) {
  if (!prev) return curr > 0 ? 100 : 0;
  return Math.round(((curr - prev) / prev) * 100);
}

/**
 * Trend data for the overview dashboard — a daily series over the last N days
 * plus period-over-period growth (last half vs the half before it). Powers the
 * activity chart and the growth badges. Resilient to DB hiccups.
 *
 * @param {number} days  window length (default 14)
 */
export async function adminGetOverviewMetrics(days = 14) {
  const empty = {
    series: [],
    totals: { consultations: 0, revenue: 0, users: 0 },
    growth: { consultations: 0, revenue: 0, users: 0 },
  };

  try {
    await connectDB();

    // Start of the window: midnight, `days-1` days ago (so we get `days` buckets).
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (days - 1));

    const [consultations, users] = await Promise.all([
      Consultation.find({ createdAt: { $gte: start } }).select('price status createdAt').lean(),
      User.find({ createdAt: { $gte: start } }).select('createdAt').lean(),
    ]);

    // Build empty daily buckets first so gaps show as zero, not missing.
    const buckets = new Map();
    const order = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const key = dayKey(d);
      order.push(key);
      buckets.set(key, { date: key, consultations: 0, revenue: 0, users: 0 });
    }

    for (const c of consultations) {
      const b = buckets.get(dayKey(c.createdAt));
      if (!b) continue;
      b.consultations += 1;
      if (['active', 'ended'].includes(c.status)) b.revenue += c.price || 0;
    }
    for (const u of users) {
      const b = buckets.get(dayKey(u.createdAt));
      if (b) b.users += 1;
    }

    const series = order.map((k) => buckets.get(k));
    const totals = series.reduce(
      (acc, d) => ({
        consultations: acc.consultations + d.consultations,
        revenue: acc.revenue + d.revenue,
        users: acc.users + d.users,
      }),
      { consultations: 0, revenue: 0, users: 0 }
    );

    // Growth: sum of the recent half vs the prior half of the window.
    const half = Math.floor(days / 2);
    const prior = series.slice(0, days - half);
    const recent = series.slice(days - half);
    const sum = (arr, key) => arr.reduce((s, d) => s + d[key], 0);
    const growth = {
      consultations: growthPct(sum(recent, 'consultations'), sum(prior, 'consultations')),
      revenue: growthPct(sum(recent, 'revenue'), sum(prior, 'revenue')),
      users: growthPct(sum(recent, 'users'), sum(prior, 'users')),
    };

    return { series, totals, growth };
  } catch {
    return empty;
  }
}

/** Dashboard counts for the overview page (resilient to DB hiccups). */
export async function adminGetCounts() {
  try {
    await connectDB();

    // Midnight today (local) — anything created at/after this is "today".
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const since = { createdAt: { $gte: startOfToday } };

    const [
      advocates, users, testimonials, consultations,
      advocatesToday, usersToday, consultationsToday,
    ] = await Promise.all([
      Advocate.countDocuments({}),
      User.countDocuments({}),
      Testimonial.countDocuments({}),
      Consultation.countDocuments({}),
      Advocate.countDocuments(since),
      User.countDocuments(since),
      Consultation.countDocuments(since),
    ]);

    return {
      advocates, users, testimonials, consultations,
      today: { advocates: advocatesToday, users: usersToday, consultations: consultationsToday },
    };
  } catch {
    return {
      advocates: 0, users: 0, testimonials: 0, consultations: 0,
      today: { advocates: 0, users: 0, consultations: 0 },
    };
  }
}

/* ── Payments (everything collected through Razorpay) ───────────────────── */

/**
 * Every wallet top-up that came through Razorpay, newest first, with the user
 * it belongs to.
 *
 * The ledger lives inside each user document, so this unwinds it rather than
 * reading a payments collection. Filtering on `razorpayPaymentId` keeps out
 * manual credits and refunds, which have no payment behind them.
 *
 * @param {{page?:number, perPage?:number, search?:string}} opts
 *   `search` matches the user's name, email or phone, or a payment/order id.
 */
export async function adminGetPayments({ page = 1, perPage = 25, search = '', kind = '' } = {}) {
  await connectDB();

  const term = String(search || '').trim();
  const safe = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = safe ? new RegExp(safe, 'i') : null;

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const want = ['wallet', 'plan', 'service', 'test'].includes(kind) ? kind : '';

  // Wallet top-ups: a client putting money in to talk to a lawyer.
  const walletStages = [
    // Cheap pre-filter on the whole document before the expensive unwind.
    { $match: { 'walletTransactions.razorpayPaymentId': { $exists: true, $ne: '' } } },
    { $unwind: '$walletTransactions' },
    { $match: { 'walletTransactions.razorpayPaymentId': { $nin: ['', null] } } },
    {
      $project: {
        _id: 0,
        kind: 'wallet',
        accountId: '$_id',
        name: '$name',
        email: '$email',
        phone: '$phone',
        txnId: '$walletTransactions._id',
        amount: '$walletTransactions.amount',
        note: { $ifNull: ['$walletTransactions.note', 'Wallet top-up'] },
        paymentId: '$walletTransactions.razorpayPaymentId',
        orderId: '$walletTransactions.razorpayOrderId',
        source: 'razorpay',
        createdAt: '$walletTransactions.createdAt',
      },
    },
  ];

  // Memberships: a lawyer paying for Silver or Gold. Same money, same gateway,
  // and until now the only place it appeared was inside one lawyer's profile —
  // so "what came in this month" could not be answered from this screen at all.
  const planStages = [
    { $match: { 'planPayments.0': { $exists: true } } },
    { $unwind: '$planPayments' },
    // Cancellations are history, not income; nor are App Review / TestFlight
    // purchases made in Apple's Sandbox (lib/appleIap marks them).
    {
      $match: {
        'planPayments.action': { $ne: 'cancel' },
        'planPayments.total': { $gt: 0 },
        'planPayments.razorpayPaymentId': { $not: /^apple-sandbox:/ },
      },
    },
    {
      $project: {
        _id: 0,
        kind: 'plan',
        accountId: '$_id',
        name: '$name',
        email: '$email',
        phone: '$phone',
        txnId: '$planPayments._id',
        amount: '$planPayments.total',
        note: {
          $concat: [
            { $ifNull: ['$planPayments.planId', 'plan'] },
            ' · ',
            { $toString: { $ifNull: ['$planPayments.months', 12] } },
            ' months',
          ],
        },
        paymentId: { $ifNull: ['$planPayments.razorpayPaymentId', ''] },
        orderId: { $ifNull: ['$planPayments.razorpayOrderId', ''] },
        source: { $ifNull: ['$planPayments.source', 'razorpay'] },
        createdAt: { $ifNull: ['$planPayments.startedAt', '$createdAt'] },
      },
    },
  ];

  // Who paid, for the collections that only keep a userId.
  const withUser = [
    { $lookup: { from: 'users', localField: 'userId', foreignField: '_id', as: 'u' } },
    { $set: { u: { $first: '$u' } } },
  ];

  // Paid straight through Razorpay for a legal service, an office visit or a
  // document review. These never touch the wallet ledger — the money goes to
  // the order itself — so until they were listed here a client could pay and
  // the admin had no screen on which that payment existed.
  const servicePaid = (amountField, tag, label) => [
    // Apple Sandbox purchases (App Review, TestFlight) are not revenue.
    { $match: { razorpayPaymentId: { $nin: ['', null], $not: /^apple-sandbox:/ } } },
    ...withUser,
    {
      $project: {
        _id: 0,
        kind: 'service',
        tag,
        accountId: '$userId',
        name: { $ifNull: ['$u.name', '$userName'] },
        email: { $ifNull: ['$u.email', '$userEmail'] },
        phone: { $ifNull: ['$u.phone', '$userPhone'] },
        txnId: '$_id',
        amount: amountField,
        note: label,
        paymentId: '$razorpayPaymentId',
        orderId: '$razorpayOrderId',
        source: { $cond: [{ $eq: ['$paidWith', 'apple'] }, 'apple', 'razorpay'] },
        createdAt: { $ifNull: ['$paidAt', '$createdAt'] },
      },
    },
  ];

  const serviceStages = servicePaid(
    '$amounts.razorpayAmount',
    'Legal service',
    { $ifNull: ['$serviceTitle', 'Legal service'] }
  );
  const visitStages = servicePaid(
    '$amount',
    'Office visit',
    { $concat: ['Visit · ', { $ifNull: ['$advocateName', ''] }] }
  );
  const reviewStages = servicePaid(
    '$amount',
    'Doc review',
    { $ifNull: ['$fileName', 'Document review'] }
  );

  // The ₹1 checks run from this page. Real money, so it is listed and counted,
  // but under its own label so it is never mistaken for a client's.
  const testStages = [
    {
      $project: {
        _id: 0,
        kind: 'test',
        tag: 'Test',
        accountId: { $literal: null },
        name: 'Admin test payment',
        email: '$adminEmail',
        phone: { $literal: '' },
        txnId: '$_id',
        amount: '$amount',
        note: {
          $cond: [{ $ifNull: ['$webhookSeenAt', false] }, 'webhook received', 'webhook not received'],
        },
        paymentId: '$razorpayPaymentId',
        orderId: '$razorpayOrderId',
        source: 'razorpay',
        createdAt: '$createdAt',
      },
    },
  ];

  const match = [
    ...(want ? [{ $match: { kind: want } }] : []),
    ...(rx
      ? [{
        $match: {
          $or: [
            { name: rx }, { email: rx }, { phone: rx },
            { paymentId: rx }, { orderId: rx }, { note: rx },
          ],
        },
      }]
      : []),
  ];

  const pipeline = [
    ...walletStages,
    // One ledger out of two collections, so the page, the count and the totals
    // are all one pass over the same set rather than two lists stitched
    // together in JavaScript and paginated wrongly.
    { $unionWith: { coll: 'advocates', pipeline: planStages } },
    { $unionWith: { coll: 'serviceorders', pipeline: serviceStages } },
    { $unionWith: { coll: 'officevisits', pipeline: visitStages } },
    { $unionWith: { coll: 'documentreviews', pipeline: reviewStages } },
    { $unionWith: { coll: 'admintestpayments', pipeline: testStages } },
    ...match,
    { $sort: { createdAt: -1 } },
    {
      $facet: {
        rows: [{ $skip: Math.max(0, (page - 1) * perPage) }, { $limit: perPage }],
        count: [{ $count: 'n' }],
        total: [{ $group: { _id: null, sum: { $sum: '$amount' } } }],
        recent: [
          { $match: { createdAt: { $gte: thirtyDaysAgo } } },
          { $group: { _id: null, sum: { $sum: '$amount' }, n: { $sum: 1 } } },
        ],
        // What each side of the business brought in, over everything the
        // current filter covers.
        byKind: [{ $group: { _id: '$kind', sum: { $sum: '$amount' }, n: { $sum: 1 } } }],
      },
    },
  ];

  try {
    const [out] = await User.aggregate(pipeline);
    const rows = (out?.rows || []).map((r) => ({
      id: String(r.txnId),
      kind: ['plan', 'service', 'test'].includes(r.kind) ? r.kind : 'wallet',
      tag: r.tag || '',
      // Which panel page this row belongs to — a membership is a lawyer's,
      // a test is nobody's, everything else is a client's.
      accountId: r.accountId ? String(r.accountId) : '',
      accountHref:
        r.kind === 'plan'
          ? `/admin/advocates/${r.accountId}`
          : r.kind === 'test' || !r.accountId
            ? '/admin/payments'
            : `/admin/users/${r.accountId}`,
      name: r.name || '',
      email: r.email || '',
      phone: r.phone || '',
      amount: r.amount || 0,
      note: r.note || '',
      paymentId: r.paymentId || '',
      orderId: r.orderId || '',
      // 'razorpay' or 'admin' — a plan granted by hand has no payment id, and
      // showing it as a gateway payment that lost its id would be a lie.
      source: ['admin', 'apple'].includes(r.source) ? r.source : 'razorpay',
      createdAt: iso(r.createdAt),
    }));

    const total = out?.count?.[0]?.n || 0;
    const byKind = Object.fromEntries(
      (out?.byKind || []).map((k) => [k._id, { sum: k.sum || 0, count: k.n || 0 }])
    );

    return {
      rows,
      total,
      totalPages: Math.max(1, Math.ceil(total / perPage)),
      page,
      perPage,
      kind: want,
      stats: {
        collected: out?.total?.[0]?.sum || 0,
        last30Days: out?.recent?.[0]?.sum || 0,
        last30Count: out?.recent?.[0]?.n || 0,
        wallet: byKind.wallet?.sum || 0,
        walletCount: byKind.wallet?.count || 0,
        plans: byKind.plan?.sum || 0,
        planCount: byKind.plan?.count || 0,
        services: byKind.service?.sum || 0,
        serviceCount: byKind.service?.count || 0,
        tests: byKind.test?.sum || 0,
        testCount: byKind.test?.count || 0,
      },
    };
  } catch (err) {
    console.error('adminGetPayments failed', err);
    return {
      rows: [], total: 0, totalPages: 1, page, perPage, kind: want,
      stats: {
        collected: 0, last30Days: 0, last30Count: 0,
        wallet: 0, walletCount: 0, plans: 0, planCount: 0,
        services: 0, serviceCount: 0, tests: 0, testCount: 0,
      },
    };
  }
}
