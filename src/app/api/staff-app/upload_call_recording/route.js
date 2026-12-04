import crypto from 'crypto';
import { connectDB } from '@/lib/db';
import StaffCall from '@/models/StaffCall';
import StaffCallRecording from '@/models/StaffCallRecording';
import { readFields, reply, authStaff, handle } from '@/lib/staffApp';

export const dynamic = 'force-dynamic';

/**
 * The largest recording accepted. Lower than the PHP tracker's 15 MB because
 * the host refuses any request body over about 4.5 MB before it reaches this
 * code; 4 MB of 32 kbps AAC/AMR is roughly fifteen minutes of call.
 */
const MAX_MB = 4;
const TYPES = {
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  amr: 'audio/amr',
  aac: 'audio/aac',
  wav: 'audio/wav',
  '3gp': 'audio/3gpp',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
};

/**
 * POST /api/staff-app/upload_call_recording — one call's audio, one file a request.
 *
 * multipart/form-data:
 *   user_id, device_id, security_token_check   (login fields)
 *   call_id     a call already sent to save_call_details
 *   recording   the audio (m4a, mp3, amr, aac, wav, 3gp, ogg, opus), up to 4 MB
 *   size        optional, bytes — must match if sent
 *   md5         optional — must match if sent
 *
 * {"error":false,"msg":"Recording saved","call_id":".."}
 *
 * A new file for the same call replaces the old one.
 */
export async function POST(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > (MAX_MB + 0.5) * 1024 * 1024) {
    return reply({ error: true, msg: 'File too large for server' }, 413);
  }

  return handle(async () => {
    const fields = await readFields(request);
    await connectDB();
    const { staff } = await authStaff(fields);

    const callId = fields.get('call_id');
    if (!callId || callId.length > 100) return reply({ error: true, msg: 'call_id missing' }, 400);

    const call = await StaffCall.findOne({ callId, staff: staff._id }).select('_id').lean();
    if (!call) return reply({ error: true, msg: 'Unknown call, save call details first' }, 404);

    const file = fields.file('recording');
    if (!file) return reply({ error: true, msg: 'Recording file missing' }, 400);
    if (!file.size || file.size > MAX_MB * 1024 * 1024) {
      return reply({ error: true, msg: `File size must be less than ${MAX_MB} MB` }, 413);
    }

    const ext = String(file.name || '').split('.').pop().toLowerCase();
    if (!TYPES[ext]) return reply({ error: true, msg: 'Only audio files are allowed' }, 400);

    const data = Buffer.from(await file.arrayBuffer());
    // A size or md5 that does not match means the upload was cut short.
    if (fields.get('size') !== '' && Number.parseInt(fields.get('size'), 10) !== data.length) {
      return reply({ error: true, msg: 'Upload incomplete, please retry' }, 400);
    }
    const md5 = fields.get('md5').toLowerCase();
    if (md5 && md5 !== crypto.createHash('md5').update(data).digest('hex')) {
      return reply({ error: true, msg: 'Upload incomplete, please retry' }, 400);
    }

    await StaffCallRecording.updateOne(
      { call: call._id },
      { $set: { contentType: TYPES[ext], ext, data, size: data.length } },
      { upsert: true }
    );
    await StaffCall.updateOne(
      { _id: call._id, staff: staff._id },
      {
        $set: {
          recordingStatus: 'found',
          recording: { ext, contentType: TYPES[ext], size: data.length, uploadedAt: new Date() },
        },
      }
    );

    return reply({ error: false, msg: 'Recording saved', call_id: callId });
  });
}
