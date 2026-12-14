import { connectDB } from '@/lib/db';
import StaffCall from '@/models/StaffCall';
import Staff from '@/models/Staff';
import { readFields, reply, authStaff, parseIst, handle, StaffAppReply } from '@/lib/staffApp';

export const dynamic = 'force-dynamic';

const MAX_CALLS = 50;
const DIRECTIONS = ['incoming', 'outgoing', 'missed', 'rejected', 'other'];
const STATUSES = ['connected', 'not_connected', 'busy', 'no_answer', 'other'];
const RECORDING = ['found', 'missing', 'notNeeded'];
const APP_VARIANTS = ['normal', 'recorder'];

/** The phone's details the app sends with each batch: POST key → field, max length. */
const PHONE_INFO = [
  ['dialer_app', 'dialerApp', 100],
  ['dialer_name', 'dialerName', 100],
  ['phone_recorder', 'phoneRecorder', 30],
  ['device_brand', 'deviceBrand', 50],
  ['device_model', 'deviceModel', 50],
  ['android_version', 'androidVersion', 20],
];

const pick = (v, allowed, fallback) => (allowed.includes(String(v ?? '').trim()) ? String(v).trim() : fallback);
const txt = (v, max) => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s.slice(0, max);
};

/**
 * POST /api/staff-app/save_call_details — the call tracker's call log.
 *
 *   user_id, device_id, security_token_check   (from verify_otp_user)
 *   calls  = JSON array of 1–50 calls (one call may also be sent as plain fields)
 *
 * One call:
 *   call_id*          unique per call, made by the app
 *   user_mobile       the staff member's SIM
 *   customer_mobile*
 *   customer_name
 *   direction         incoming / outgoing / missed / rejected / other
 *   call_status       connected / not_connected / busy / no_answer / other
 *   start_time*       "YYYY-MM-DD HH:MM:SS", India time
 *   end_time, duration_sec, sim_slot
 *   recording_status  found / missing / notNeeded
 *   outcome, note, follow_up_at
 *
 * {"error":false,"msg":"Calls saved","saved":2,"saved_call_ids":[..],"failed":[{"call_id":"..","reason":".."}],
 *  "need_recording":[..]}
 *
 * The same call_id again updates its row: the number, direction and start
 * time never change, and an empty value never wipes a saved one.
 *
 * Optional, beside user_id / device_id (not inside "calls"): dialer_app,
 * dialer_name, phone_recorder (on / off / some_calls / wrong_dialer /
 * google_dialer_only / unknown), device_brand, device_model, android_version.
 * Saved on this staff member's device, the latest value kept, with the time
 * it arrived. An app that does not send them is answered exactly the same.
 *
 * app_variant, sent the same way: normal / recorder — which build of the app
 * this is. Empty, missing or anything else is saved as normal.
 */
export async function POST(request) {
  return handle(async () => {
    const fields = await readFields(request);
    await connectDB();
    const { staff, deviceId } = await authStaff(fields);

    // The phone's details, when this app version sends them.
    const phoneInfo = {
      'devices.$[d].appVariant': pick(fields.get('app_variant').toLowerCase(), APP_VARIANTS, 'normal'),
    };
    let reported = fields.has('app_variant');
    for (const [key, field, max] of PHONE_INFO) {
      if (!fields.has(key)) continue;
      phoneInfo[`devices.$[d].${field}`] = fields.get(key).slice(0, max) || null;
      reported = true;
    }
    if (reported) phoneInfo['devices.$[d].phoneInfoUpdatedAt'] = new Date();
    await Staff.updateOne(
      { _id: staff._id },
      { $set: phoneInfo },
      { arrayFilters: [{ 'd.deviceId': deviceId }] }
    ).catch((err) => console.error('save_call_details phone info', err));

    let calls;
    if (fields.get('calls') !== '') {
      try {
        calls = JSON.parse(fields.get('calls'));
      } catch {
        throw new StaffAppReply({ error: true, msg: 'Invalid calls data' }, 400);
      }
      if (calls && !Array.isArray(calls) && typeof calls === 'object') calls = [calls];
      if (!Array.isArray(calls)) throw new StaffAppReply({ error: true, msg: 'Invalid calls data' }, 400);
    } else {
      // One call sent as plain form fields.
      const single = {};
      for (const key of ['call_id', 'user_mobile', 'customer_mobile', 'customer_name', 'direction', 'call_status',
        'start_time', 'end_time', 'duration_sec', 'sim_slot', 'recording_status', 'outcome', 'note', 'follow_up_at']) {
        single[key] = fields.get(key);
      }
      calls = [single];
    }
    if (calls.length > MAX_CALLS) {
      throw new StaffAppReply({ error: true, msg: `Send at most ${MAX_CALLS} calls per request` }, 413);
    }

    const savedIds = [];
    const failed = [];

    for (const c of calls) {
      if (!c || typeof c !== 'object') { failed.push({ call_id: '', reason: 'Invalid item' }); continue; }

      const callId = txt(c.call_id, 100);
      if (!callId) { failed.push({ call_id: '', reason: 'call_id missing' }); continue; }

      const customerMobile = txt(c.customer_mobile, 20);
      const customerKey = customerMobile ? customerMobile.replace(/\D/g, '').slice(-10) : '';
      if (!customerMobile || customerKey.length < 3) {
        failed.push({ call_id: callId, reason: 'customer_mobile missing' }); continue;
      }

      const startTime = parseIst(c.start_time);
      if (!startTime) {
        failed.push({ call_id: callId, reason: 'start_time must be YYYY-MM-DD HH:MM:SS' }); continue;
      }

      const values = {
        customerName: txt(c.customer_name, 50),
        callStatus: pick(c.call_status, STATUSES, 'other'),
        endTime: parseIst(c.end_time),
        durationSec: Math.max(0, Number.parseInt(c.duration_sec, 10) || 0),
        recordingStatus: pick(c.recording_status, RECORDING, 'notNeeded'),
        outcome: txt(c.outcome, 250),
        note: txt(c.note, 5000),
        followUpAt: parseIst(c.follow_up_at),
      };

      try {
        const existing = await StaffCall.findOne({ callId }).select('staff recording.uploadedAt').lean();
        if (!existing) {
          try {
            await StaffCall.create({
              callId,
              staff: staff._id,
              deviceId,
              userMobile: txt(c.user_mobile, 20),
              customerMobile,
              customerKey,
              direction: pick(c.direction, DIRECTIONS, 'other'),
              startTime,
              simSlot: txt(c.sim_slot, 20),
              ...values,
            });
            savedIds.push(callId);
            continue;
          } catch (err) {
            // 11000: another request saved the same call_id a moment ago — update it below.
            if (err?.code !== 11000) throw err;
          }
        }

        const row = existing || (await StaffCall.findOne({ callId }).select('staff recording.uploadedAt').lean());
        if (!row) { failed.push({ call_id: callId, reason: 'Could not save, please retry' }); continue; }
        if (String(row.staff) !== String(staff._id)) {
          failed.push({ call_id: callId, reason: 'call_id belongs to another user' }); continue;
        }

        const set = {
          callStatus: values.callStatus,
          durationSec: values.durationSec,
          // A recording already on the server stays "found".
          recordingStatus: row.recording?.uploadedAt ? 'found' : values.recordingStatus,
        };
        for (const key of ['customerName', 'endTime', 'outcome', 'note', 'followUpAt']) {
          if (values[key] !== null) set[key] = values[key];
        }
        await StaffCall.updateOne({ _id: row._id, staff: staff._id }, { $set: set });
        savedIds.push(callId);
      } catch (err) {
        console.error('save_call_details', callId, err);
        failed.push({ call_id: callId, reason: 'Could not save, please retry' });
      }
    }

    // Calls marked as recorded whose audio has not reached the server (last 30 days, max 50).
    const need = await StaffCall.find({
      staff: staff._id,
      recordingStatus: 'found',
      'recording.uploadedAt': null,
      startTime: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
    })
      .sort({ _id: -1 })
      .limit(50)
      .select('callId')
      .lean();

    return reply({
      error: false,
      msg: failed.length ? 'Some calls could not be saved' : 'Calls saved',
      saved: savedIds.length,
      saved_call_ids: savedIds,
      failed,
      need_recording: need.map((r) => r.callId),
    });
  });
}
