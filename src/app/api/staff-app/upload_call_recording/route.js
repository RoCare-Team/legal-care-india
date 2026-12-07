import crypto from 'crypto';
import { connectDB } from '@/lib/db';
import StaffCall from '@/models/StaffCall';
import StaffCallRecording from '@/models/StaffCallRecording';
import { s3Configured, headObject, putObject, deleteObject } from '@/lib/s3';
import {
  readFields, reply, authStaff, handle,
  RECORDING_TYPES, MAX_S3_RECORDING_MB, RECORDING_PREFIX, safeCallId, recordingKey,
} from '@/lib/staffApp';

export const dynamic = 'force-dynamic';

/**
 * The largest file accepted in the request body. The host refuses any body
 * over about 4.5 MB before it reaches this code; anything bigger goes straight
 * to S3 (get_recording_upload_url) and is confirmed here with s3_key.
 */
const MAX_BODY_MB = 4;

/**
 * POST /api/staff-app/upload_call_recording — save one call's recording.
 *
 * Two ways, the same reply:
 *
 * 1. Large files (recommended for all): after PUTting the file to the URL from
 *    get_recording_upload_url, confirm it —
 *      user_id, device_id, security_token_check, call_id
 *      s3_key   as get_recording_upload_url returned it
 *      size     optional, bytes — must match the uploaded file if sent
 *
 * 2. Small files, up to 4 MB, as multipart/form-data —
 *      user_id, device_id, security_token_check, call_id
 *      recording   the audio (m4a, mp3, amr, aac, wav, 3gp, ogg, opus)
 *      size, md5   optional — must match if sent
 *
 * {"error":false,"msg":"Recording saved","call_id":".."}
 *
 * A new recording for the same call replaces the old one. With S3 set up,
 * both ways store the audio in S3.
 */
export async function POST(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > (MAX_BODY_MB + 0.5) * 1024 * 1024) {
    return reply({ error: true, msg: 'File too large for server, use get_recording_upload_url' }, 413);
  }

  return handle(async () => {
    const fields = await readFields(request);
    await connectDB();
    const { staff } = await authStaff(fields);

    const callId = fields.get('call_id');
    if (!callId || callId.length > 100) return reply({ error: true, msg: 'call_id missing' }, 400);

    const call = await StaffCall.findOne({ callId, staff: staff._id }).select('_id recording').lean();
    if (!call) return reply({ error: true, msg: 'Unknown call, save call details first' }, 404);

    let saved; // { key, ext, contentType, size }

    const s3Key = fields.get('s3_key');
    if (s3Key) {
      // ── 1. Already in S3: check it is this call's file and that it arrived whole.
      if (!s3Configured()) {
        return reply({ error: true, msg: 'Recording storage not available, please contact admin' }, 503);
      }
      const ownKey =
        s3Key.startsWith(RECORDING_PREFIX) &&
        s3Key.split('/').pop().startsWith(`${safeCallId(callId)}_`) &&
        !s3Key.includes('..');
      const ext = s3Key.split('.').pop().toLowerCase();
      if (!ownKey || !RECORDING_TYPES[ext]) return reply({ error: true, msg: 'Invalid s3_key for this call' }, 400);

      const head = await headObject(s3Key);
      if (!head || !head.size) return reply({ error: true, msg: 'Upload incomplete, please retry' }, 400);
      if (fields.get('size') !== '' && Number.parseInt(fields.get('size'), 10) !== head.size) {
        return reply({ error: true, msg: 'Upload incomplete, please retry' }, 400);
      }
      if (head.size > MAX_S3_RECORDING_MB * 1024 * 1024) {
        await deleteObject(s3Key);
        return reply({ error: true, msg: `File size must be less than ${MAX_S3_RECORDING_MB} MB` }, 413);
      }
      saved = { key: s3Key, ext, contentType: RECORDING_TYPES[ext], size: head.size };
    } else {
      // ── 2. The file in this request.
      const file = fields.file('recording');
      if (!file) return reply({ error: true, msg: 'Recording file missing' }, 400);
      if (!file.size || file.size > MAX_BODY_MB * 1024 * 1024) {
        return reply({ error: true, msg: `File size must be less than ${MAX_BODY_MB} MB, use get_recording_upload_url` }, 413);
      }
      const ext = String(file.name || '').split('.').pop().toLowerCase();
      if (!RECORDING_TYPES[ext]) return reply({ error: true, msg: 'Only audio files are allowed' }, 400);

      const data = Buffer.from(await file.arrayBuffer());
      // A size or md5 that does not match means the upload was cut short.
      if (fields.get('size') !== '' && Number.parseInt(fields.get('size'), 10) !== data.length) {
        return reply({ error: true, msg: 'Upload incomplete, please retry' }, 400);
      }
      const md5 = fields.get('md5').toLowerCase();
      if (md5 && md5 !== crypto.createHash('md5').update(data).digest('hex')) {
        return reply({ error: true, msg: 'Upload incomplete, please retry' }, 400);
      }

      const contentType = RECORDING_TYPES[ext];
      if (s3Configured()) {
        const key = recordingKey(callId, ext);
        await putObject(key, data, contentType);
        saved = { key, ext, contentType, size: data.length };
      } else {
        await StaffCallRecording.updateOne(
          { call: call._id },
          { $set: { contentType, ext, data, size: data.length } },
          { upsert: true }
        );
        saved = { key: '', ext, contentType, size: data.length };
      }
    }

    await StaffCall.updateOne(
      { _id: call._id, staff: staff._id },
      { $set: { recordingStatus: 'found', recording: { ...saved, uploadedAt: new Date() } } }
    );

    // The recording this one replaces.
    const oldKey = call.recording?.key;
    if (oldKey && oldKey !== saved.key) await deleteObject(oldKey);
    if (saved.key) await StaffCallRecording.deleteOne({ call: call._id });

    return reply({ error: false, msg: 'Recording saved', call_id: callId });
  });
}
