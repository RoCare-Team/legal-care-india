import crypto from 'crypto';
import mongoose from 'mongoose';
import { NextResponse } from 'next/server';
import Staff from '@/models/Staff';

/**
 * Shared pieces of the staff call-tracker app API (/api/staff-app/*).
 *
 * The four endpoints keep the request keys and the reply shapes of the RO Care
 * PHP call tracker (send_otp_user, verify_otp_user, save_call_details,
 * upload_call_recording), so the same app code talks to both. Requests are
 * form posts (urlencoded or multipart); JSON is accepted too.
 *
 * STAFF_APP_TOKEN in the environment is the fixed `security_token_check` the
 * app sends. Without it set, every request is refused.
 */

/** A JSON reply with a status code, as the PHP ucd_reply sends. */
export function reply(data, status = 200) {
  return NextResponse.json(data, { status });
}

/** The thrown form of reply(), for helpers that end the request. */
export class StaffAppReply extends Error {
  constructor(data, status = 200) {
    super(data?.msg || 'reply');
    this.data = data;
    this.status = status;
  }
}

/**
 * The request's fields, whatever it was sent as.
 * @returns {Promise<{ get: (key: string) => string, file: (key: string) => File|null, has: (key: string) => boolean }>}
 */
export async function readFields(request) {
  const type = request.headers.get('content-type') || '';
  let source = new Map();
  let files = new Map();

  if (type.includes('application/json')) {
    const body = await request.json().catch(() => ({}));
    for (const [k, v] of Object.entries(body || {})) {
      source.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    }
  } else {
    const form = await request.formData().catch(() => null);
    if (form) {
      for (const [k, v] of form.entries()) {
        if (typeof v === 'string') source.set(k, v);
        else files.set(k, v);
      }
    }
  }

  return {
    get: (key) => String(source.get(key) ?? '').trim(),
    has: (key) => source.has(key),
    file: (key) => files.get(key) || null,
  };
}

/** Whether the app's fixed token matches. */
export function tokenOk(token) {
  const expected = process.env.STAFF_APP_TOKEN || '';
  if (!expected || !token) return false;
  const a = Buffer.from(String(token));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Audio a call recording may be, by file extension. */
export const RECORDING_TYPES = {
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  amr: 'audio/amr',
  aac: 'audio/aac',
  wav: 'audio/wav',
  '3gp': 'audio/3gpp',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
};

/** Largest recording sent straight to S3 (the presigned route). */
export const MAX_S3_RECORDING_MB = 50;

/**
 * Where a call's recordings live in S3: one folder a month, the call id in the
 * name, and 128 random bits after it. The random part is what keeps a
 * recording private if the bucket allows public reads (the shared LimbuAI
 * bucket does): nobody can guess a URL they were not given.
 */
export const RECORDING_PREFIX = 'staff-call-recordings/';
export function safeCallId(callId) {
  return String(callId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
}
export function recordingKey(callId, ext) {
  const nonce = crypto.randomBytes(16).toString('hex');
  return `${RECORDING_PREFIX}${istDay().slice(0, 7)}/${safeCallId(callId)}_${Date.now()}_${nonce}.${ext}`;
}

/** Last ten digits of a phone number, or '' if there are not ten. */
export function tenDigits(value) {
  const digits = String(value || '').replace(/\D/g, '').slice(-10);
  return digits.length === 10 ? digits : '';
}

/** Today's date in India, as YYYY-MM-DD. */
export function istDay(date = new Date()) {
  return new Date(date.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * "2026-12-02 13:20:05", read as India time, to a Date — or null when it is
 * not exactly that shape or not a real moment (Feb 30, 25:00 …).
 */
export function parseIst(value) {
  const v = String(value || '').trim();
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return null;
  const date = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+05:30`);
  if (Number.isNaN(date.getTime())) return null;
  return formatIst(date) === v ? date : null;
}

/** A Date as "YYYY-MM-DD HH:MM:SS" in India time. */
export function formatIst(date) {
  if (!date) return '';
  return new Date(new Date(date).getTime() + 330 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * The login check every call-tracker request makes: the token, an active staff
 * member, and a device that staff member signed in on. Anything wrong ends
 * the request with "Login again" and logout: true, which sends the app back to
 * the OTP screen.
 *
 * @returns {Promise<{ staff: object, deviceId: string }>}
 */
export async function authStaff(fields) {
  if (!tokenOk(fields.get('security_token_check'))) {
    throw new StaffAppReply({ error: true, msg: 'Access Error!' }, 403);
  }
  const loginAgain = new StaffAppReply({ error: true, msg: 'Login again', logout: true }, 401);
  const userId = fields.get('user_id');
  const deviceId = fields.get('device_id');
  if (!mongoose.Types.ObjectId.isValid(userId) || !deviceId) throw loginAgain;

  const staff = await Staff.findById(userId).select('name mobile status devices').lean();
  if (!staff || staff.status !== 'active') throw loginAgain;
  if (!(staff.devices || []).some((d) => d.deviceId === deviceId)) throw loginAgain;

  return { staff, deviceId };
}

/** Run a handler, turning a thrown StaffAppReply into its reply and anything else into a 500. */
export async function handle(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StaffAppReply) return reply(err.data, err.status);
    console.error('staff-app error', err);
    return reply({ error: true, msg: 'Something went wrong! Please try again.' }, 500);
  }
}
