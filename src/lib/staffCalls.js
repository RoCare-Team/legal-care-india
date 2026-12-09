import mongoose from 'mongoose';
import { connectDB } from '@/lib/db';
import Staff from '@/models/Staff';
import StaffCall from '@/models/StaffCall';
import { istDay } from '@/lib/staffApp';
import { STAFF_ROLE_KEYS } from '@/constants/staffRoles';
import { latestReportedDevice } from '@/components/admin/RecorderBadge';

/** The report's filters, read from the page's query string. Dates are India days. */
export function readCallFilters(sp = {}) {
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
  const today = istDay();
  return {
    from: day(sp.from) || today,
    to: day(sp.to) || today,
    staff: mongoose.Types.ObjectId.isValid(sp.staff) ? String(sp.staff) : '',
    role: STAFF_ROLE_KEYS.includes(sp.role) ? sp.role : '',
    customer: String(sp.customer || '').replace(/\D/g, '').slice(-10),
    direction: ['incoming', 'outgoing', 'missed', 'rejected', 'other'].includes(sp.direction) ? sp.direction : '',
    status: ['connected', 'not_connected', 'busy', 'no_answer', 'other'].includes(sp.status) ? sp.status : '',
    outcome: String(sp.outcome || '').trim().slice(0, 60),
    recording: ['yes', 'no'].includes(sp.recording) ? sp.recording : '',
    followup: ['yes', 'no'].includes(sp.followup) ? sp.followup : '',
  };
}

function toMatch(f) {
  const match = {
    startTime: {
      $gte: new Date(`${f.from}T00:00:00+05:30`),
      $lte: new Date(`${f.to}T23:59:59.999+05:30`),
    },
  };
  if (f.staff) match.staff = new mongoose.Types.ObjectId(f.staff);
  if (f.customer) match.customerKey = { $regex: f.customer.replace(/[^0-9]/g, '') };
  if (f.direction) match.direction = f.direction;
  if (f.status) match.callStatus = f.status;
  if (f.outcome) match.outcome = { $regex: f.outcome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  if (f.recording === 'yes') match['recording.uploadedAt'] = { $ne: null };
  if (f.recording === 'no') match['recording.uploadedAt'] = null;
  if (f.followup === 'yes') match.followUpAt = { $ne: null };
  if (f.followup === 'no') match.followUpAt = null;
  return match;
}

/**
 * Admin → Call Tracker: one page of staff calls, the totals across every call
 * the filters match, and the staff list for the filter.
 */
export async function adminStaffCallReport(filters, { page = 1, perPage = 50 } = {}) {
  await connectDB();
  const match = toMatch(filters);
  // A role narrows to the staff who hold it (and to the one chosen, if any).
  if (filters.role) {
    const ids = (await Staff.find({ role: filters.role }).select('_id').lean()).map((s) => s._id);
    match.staff = filters.staff
      ? { $in: ids.filter((id) => String(id) === filters.staff) }
      : { $in: ids };
  }

  const [rows, total, sums, staff] = await Promise.all([
    StaffCall.find(match)
      .sort({ startTime: -1 })
      .skip((page - 1) * perPage)
      .limit(perPage)
      .populate('staff', 'name mobile role devices')
      .lean(),
    StaffCall.countDocuments(match),
    StaffCall.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          calls: { $sum: 1 },
          connected: { $sum: { $cond: [{ $eq: ['$callStatus', 'connected'] }, 1, 0] } },
          missed: { $sum: { $cond: [{ $in: ['$direction', ['missed', 'rejected']] }, 1, 0] } },
          talkSec: { $sum: '$durationSec' },
          recordings: { $sum: { $cond: [{ $ifNull: ['$recording.uploadedAt', false] }, 1, 0] } },
          followUps: { $sum: { $cond: [{ $ifNull: ['$followUpAt', false] }, 1, 0] } },
        },
      },
    ]),
    Staff.find({}).sort({ name: 1 }).select('name mobile role').lean(),
  ]);

  const t = sums[0] || {};
  return {
    rows: rows.map((r) => ({
      id: String(r._id),
      callId: r.callId,
      staffName: r.staff?.name || '—',
      staffRole: r.staff?.role || '',
      // The staff phone's recorder state now, as it last reported it.
      staffDevice: ((d) => (d ? { phoneRecorder: d.phoneRecorder || null, dialerName: d.dialerName || null, dialerApp: d.dialerApp || null, deviceBrand: d.deviceBrand || null, deviceModel: d.deviceModel || null, androidVersion: d.androidVersion || null, phoneInfoUpdatedAt: d.phoneInfoUpdatedAt ? new Date(d.phoneInfoUpdatedAt).toISOString() : null } : null))(latestReportedDevice(r.staff?.devices)),
      staffMobile: r.userMobile || r.staff?.mobile || '',
      customerName: r.customerName || '',
      customerMobile: r.customerMobile,
      direction: r.direction,
      status: r.callStatus,
      startTime: r.startTime,
      durationSec: r.durationSec || 0,
      outcome: r.outcome || '',
      note: r.note || '',
      followUpAt: r.followUpAt,
      recordingStatus: r.recordingStatus,
      hasRecording: Boolean(r.recording?.uploadedAt),
    })),
    total,
    totals: {
      calls: t.calls || 0,
      connected: t.connected || 0,
      missed: t.missed || 0,
      talkSec: t.talkSec || 0,
      recordings: t.recordings || 0,
      followUps: t.followUps || 0,
    },
    staff: staff.map((s) => ({ id: String(s._id), name: s.name, mobile: s.mobile, role: s.role || '' })),
  };
}
