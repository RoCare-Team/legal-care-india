import mongoose from 'mongoose';
import { connectDB } from '@/lib/db';
import LawyerAssignment from '@/models/LawyerAssignment';
import Advocate from '@/models/Advocate';
import User from '@/models/User';
import { notifyLawyer } from '@/lib/notifications';
import { LEGAL_SERVICE_NAMES, getSubServices } from '@/data/categories';

/**
 * [assign-lawyer] TRIAL FEATURE — branch `feature/admin-assign-lawyer`.
 * See docs/ASSIGN_LAWYER_FEATURE.md for the whole feature and how to remove it.
 *
 * Server logic for an admin giving a client to a lawyer:
 *   suggestLawyersForMatter — which lawyers fit the client's need
 *   assignLawyer            — create an assignment, or reassign an existing one
 *   finishAssignment        — close or cancel one
 *   assignmentsByUser       — for the admin Users table ("Lawyer" column)
 *   assignmentsForUser      — one client's assignments (admin modal)
 *   assignmentsForAdvocate  — the lawyer's "Assigned Clients" page
 *
 * Pattern copied from assignReview / suggestLawyers in lib/documentReviews.js.
 */

function httpError(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  return e;
}

const iso = (d) => (d ? new Date(d).toISOString() : null);
const escapeRx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const norm = (s) => String(s || '').trim().toLowerCase();

/** Plain object, safe for client components. */
export function serializeAssignment(a) {
  if (!a) return null;
  return {
    id: String(a._id),
    userId: String(a.userId || ''),
    userName: a.userName || '',
    userPhone: a.userPhone || '',
    userEmail: a.userEmail || '',
    userCity: a.userCity || '',
    category: a.category || '',
    subCategory: a.subCategory || '',
    note: a.note || '',
    advocateId: String(a.advocateId || ''),
    advocateName: a.advocateName || '',
    advocateLegalCareId: a.advocateLegalCareId || '',
    status: a.status || 'assigned',
    assignedBy: a.assignedBy || '',
    assignedAt: iso(a.assignedAt),
    closedAt: iso(a.closedAt),
    history: (a.history || []).map((h) => ({
      action: h.action,
      advocateName: h.advocateName || '',
      note: h.note || '',
      by: h.by || '',
      at: iso(h.at),
    })),
  };
}

/**
 * Lawyers who fit a matter, best first.
 *
 * Without a search term: lawyers whose `specializations` include the category,
 * ranked by score —
 *   +4  sub-category is in their `subSpecializations`
 *   +3  practises in the client's city (city or practiceCities)
 *   +2  verified badge
 *   +1  based in the client's state
 *   then online now, then years of experience.
 * With a search term: any lawyer by name, Justiceland ID, city or phone,
 * whatever their category (to assign someone the admin already has in mind).
 *
 * Only `published` (approved) lawyers unless includePending is set — a pending
 * lawyer is not yet public on the site, so by default they are not offered.
 */
export async function suggestLawyersForMatter({ category = '', subCategory = '', city = '', state = '', q = '', includePending = false } = {}) {
  await connectDB();
  const filter = includePending ? {} : { status: 'published' };
  const term = String(q || '').trim();
  if (term) {
    const rx = new RegExp(escapeRx(term), 'i');
    filter.$or = [{ name: rx }, { legalCareId: rx }, { city: rx }, { phone: rx }];
  } else if (category) {
    filter.specializations = category;
  } else {
    return [];
  }

  const rows = await Advocate.find(filter)
    .select('name legalCareId city state practiceCities specializations subSpecializations experience available verified status')
    .limit(400)
    .lean();

  // Some lawyers typed their start year ("2019") as experience; treat anything
  // past a working lifetime as unknown (same rule as documentReviews.js).
  const years = (a) => (Number(a.experience) > 0 && Number(a.experience) <= 60 ? Number(a.experience) : 0);
  const wantCity = norm(city);
  const wantState = norm(state);

  const scored = rows.map((a) => {
    const subMatch = Boolean(subCategory) && (a.subSpecializations || []).includes(subCategory);
    const cityMatch = Boolean(wantCity) && [a.city, ...(a.practiceCities || [])].some((c) => norm(c) === wantCity);
    const stateMatch = Boolean(wantState) && norm(a.state) === wantState;
    const score = (subMatch ? 4 : 0) + (cityMatch ? 3 : 0) + (a.verified ? 2 : 0) + (stateMatch ? 1 : 0);
    return { a, subMatch, cityMatch, stateMatch, score };
  });

  scored.sort(
    (x, y) =>
      y.score - x.score ||
      Number(Boolean(y.a.available)) - Number(Boolean(x.a.available)) ||
      years(y.a) - years(x.a)
  );

  return scored.slice(0, 12).map(({ a, subMatch, cityMatch, stateMatch }) => ({
    id: String(a._id),
    name: a.name || '',
    legalCareId: a.legalCareId || '',
    city: [a.city, a.state].filter(Boolean).join(', '),
    experience: years(a),
    available: Boolean(a.available),
    verified: Boolean(a.verified),
    published: a.status === 'published',
    specializations: (a.specializations || []).slice(0, 3),
    // Why this lawyer was suggested, shown as small tags in the picker.
    reasons: [
      category && (a.specializations || []).includes(category) ? category : '',
      subMatch ? subCategory : '',
      cityMatch ? 'Same city' : stateMatch ? 'Same state' : '',
    ].filter(Boolean),
  }));
}

async function findAdvocate(ref) {
  const r = String(ref || '').trim();
  if (!r) return null;
  return mongoose.isValidObjectId(r)
    ? Advocate.findById(r).select('name legalCareId').lean()
    : Advocate.findOne({ legalCareId: new RegExp(`^${r.replace(/[^\w-]/g, '')}$`, 'i') }).select('name legalCareId').lean();
}

/** Push to the lawyer's phone app. Never throws (notifyLawyer runs in background). */
function tellLawyer(assignment) {
  notifyLawyer(assignment.advocateId, {
    type: 'lawyer_account',
    title: 'New client assigned to you',
    body: `${assignment.userName || 'A client'} needs help with ${assignment.subCategory || assignment.category}. Please contact them.`,
    route: '/lawyer',
    data: { reason: 'client_assigned', assignmentId: String(assignment._id) },
  });
}

/**
 * Admin assigns a lawyer.
 *   No `id`  → new assignment for `userId` (category required).
 *   With `id` → reassign that live assignment to a different lawyer.
 */
export async function assignLawyer({ id = '', userId = '', category = '', subCategory = '', note = '', advocateRef, by = 'admin' }) {
  await connectDB();
  const advocate = await findAdvocate(advocateRef);
  if (!advocate) throw httpError('No lawyer with that ID.');

  // Reassign.
  if (id) {
    if (!mongoose.isValidObjectId(id)) throw httpError('Invalid assignment.');
    const current = await LawyerAssignment.findById(id).lean();
    if (!current || current.status !== 'assigned') throw httpError('Only a live assignment can be reassigned.');
    if (String(current.advocateId) === String(advocate._id)) throw httpError('That lawyer already has this client.');
    const a = await LawyerAssignment.findOneAndUpdate(
      { _id: id, status: 'assigned' },
      {
        $set: {
          advocateId: advocate._id,
          advocateName: advocate.name || '',
          advocateLegalCareId: advocate.legalCareId || '',
          assignedAt: new Date(),
          assignedBy: by,
        },
        $push: {
          history: { action: 'reassigned', advocateId: advocate._id, advocateName: advocate.name || '', note: `from ${current.advocateName}`, by },
        },
      },
      { new: true }
    ).lean();
    if (!a) throw httpError('Only a live assignment can be reassigned.');
    tellLawyer(a);
    return serializeAssignment(a);
  }

  // New assignment.
  if (!mongoose.isValidObjectId(userId)) throw httpError('Invalid user.');
  if (!LEGAL_SERVICE_NAMES.includes(category)) throw httpError('Pick what the client needs help with.');
  const sub = String(subCategory || '').trim();
  if (sub && !getSubServices(category).includes(sub)) throw httpError('That sub-category is not part of the chosen category.');

  const user = await User.findById(userId).select('name phone email city').lean();
  if (!user) throw httpError('No such user.', 404);

  const a = await LawyerAssignment.create({
    userId: user._id,
    userName: user.name || '',
    userPhone: user.phone || '',
    userEmail: user.email || '',
    userCity: user.city || '',
    category,
    subCategory: sub,
    note: String(note || '').trim().slice(0, 2000),
    advocateId: advocate._id,
    advocateName: advocate.name || '',
    advocateLegalCareId: advocate.legalCareId || '',
    status: 'assigned',
    assignedBy: by,
    assignedAt: new Date(),
    history: [{ action: 'assigned', advocateId: advocate._id, advocateName: advocate.name || '', by }],
  });
  tellLawyer(a);
  return serializeAssignment(a.toObject());
}

/** Admin closes (done) or cancels (withdrawn) a live assignment. */
export async function finishAssignment({ id, action, note = '', by = 'admin' }) {
  if (!['closed', 'cancelled'].includes(action)) throw httpError('Unknown action.');
  if (!mongoose.isValidObjectId(id)) throw httpError('Invalid assignment.');
  await connectDB();
  const a = await LawyerAssignment.findOneAndUpdate(
    { _id: id, status: 'assigned' },
    {
      $set: { status: action, closedAt: new Date() },
      $push: { history: { action, note: String(note || '').slice(0, 500), by } },
    },
    { new: true }
  ).lean();
  if (!a) throw httpError('This assignment is already closed.');
  return serializeAssignment(a);
}

/**
 * For the admin Users table: userId → their LIVE assignments (newest first),
 * reduced to what the "Lawyer" column shows.
 */
export async function assignmentsByUser() {
  await connectDB();
  const rows = await LawyerAssignment.find({ status: 'assigned' })
    .select('userId category subCategory advocateName advocateLegalCareId assignedAt')
    .sort({ assignedAt: -1 })
    .lean();
  const map = {};
  for (const r of rows) {
    const k = String(r.userId);
    (map[k] ||= []).push({
      category: r.category,
      subCategory: r.subCategory || '',
      advocateName: r.advocateName || '',
      advocateLegalCareId: r.advocateLegalCareId || '',
      assignedAt: iso(r.assignedAt),
    });
  }
  return map;
}

/** One client's assignments, all statuses, newest first (admin modal). */
export async function assignmentsForUser(userId) {
  if (!mongoose.isValidObjectId(userId)) return [];
  await connectDB();
  const rows = await LawyerAssignment.find({ userId }).sort({ assignedAt: -1 }).limit(50).lean();
  return rows.map(serializeAssignment);
}

/** A lawyer's assigned clients, newest first. */
export async function assignmentsForAdvocate(advocateId) {
  if (!mongoose.isValidObjectId(advocateId)) return [];
  await connectDB();
  const rows = await LawyerAssignment.find({ advocateId }).sort({ assignedAt: -1 }).limit(200).lean();
  // The lawyer does not need the internal history (it may name other lawyers).
  return rows.map((r) => ({ ...serializeAssignment(r), history: [], assignedBy: '' }));
}
