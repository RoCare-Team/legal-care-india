import { connectDB } from '@/lib/db';
import StaffCall from '@/models/StaffCall';
import { presignPut, s3Configured } from '@/lib/s3';
import {
  readFields, reply, authStaff, handle, RECORDING_TYPES, MAX_S3_RECORDING_MB, recordingKey,
} from '@/lib/staffApp';

export const dynamic = 'force-dynamic';

/** How long the app has to start the upload. */
const EXPIRES_IN = 600;

/**
 * POST /api/staff-app/get_recording_upload_url — step 1 of a large recording upload.
 *
 * The host refuses request bodies over about 4.5 MB, so a recording does not
 * pass through this server: the app gets a presigned URL here, PUTs the file
 * straight to S3, then confirms with upload_call_recording (call_id + s3_key).
 *
 *   user_id, device_id, security_token_check   (login fields)
 *   call_id     a call already sent to save_call_details
 *   file_name   e.g. "rec.m4a" (only the extension is used) — or ext: "m4a"
 *   size        the file's size in bytes, up to 50 MB
 *
 * {"error":false,"msg":"Upload URL created","call_id":"..","s3_key":"..",
 *  "upload_url":"https://…","method":"PUT","headers":{"Content-Type":"audio/mp4"},"expires_in":600}
 *
 * The PUT must send exactly that Content-Type and the file's bytes as the body
 * (Content-Length = size), within expires_in seconds.
 */
export async function POST(request) {
  return handle(async () => {
    const fields = await readFields(request);
    await connectDB();
    const { staff } = await authStaff(fields);

    if (!s3Configured()) {
      return reply({ error: true, msg: 'Recording storage not available, please contact admin' }, 503);
    }

    const callId = fields.get('call_id');
    if (!callId || callId.length > 100) return reply({ error: true, msg: 'call_id missing' }, 400);
    const call = await StaffCall.exists({ callId, staff: staff._id });
    if (!call) return reply({ error: true, msg: 'Unknown call, save call details first' }, 404);

    const ext = (fields.get('ext') || fields.get('file_name').split('.').pop()).toLowerCase().replace(/^\./, '');
    const contentType = RECORDING_TYPES[ext];
    if (!contentType) return reply({ error: true, msg: 'Only audio files are allowed' }, 400);

    const size = Number.parseInt(fields.get('size'), 10);
    if (!size || size <= 0) return reply({ error: true, msg: 'size missing' }, 400);
    if (size > MAX_S3_RECORDING_MB * 1024 * 1024) {
      return reply({ error: true, msg: `File size must be less than ${MAX_S3_RECORDING_MB} MB` }, 413);
    }

    const key = recordingKey(callId, ext);
    const uploadUrl = await presignPut(key, { contentType, size, expiresIn: EXPIRES_IN });

    return reply({
      error: false,
      msg: 'Upload URL created',
      call_id: callId,
      s3_key: key,
      upload_url: uploadUrl,
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      expires_in: EXPIRES_IN,
    });
  });
}
