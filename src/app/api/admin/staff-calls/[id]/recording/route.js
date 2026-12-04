import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getAdminSession } from '@/lib/admin';
import { connectDB } from '@/lib/db';
import StaffCallRecording from '@/models/StaffCallRecording';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/staff-calls/[id]/recording — a staff call's audio, for the
 * Call Tracker report's player. Admin-only. Answers Range requests, which is
 * what lets the player seek.
 */
export async function GET(request, { params }) {
  if (!(await getAdminSession())) return new NextResponse(null, { status: 401 });
  const { id } = await params;
  if (!mongoose.Types.ObjectId.isValid(id)) return new NextResponse(null, { status: 404 });

  await connectDB();
  const rec = await StaffCallRecording.findOne({ call: id }).select('contentType ext data').lean();
  if (!rec) return new NextResponse(null, { status: 404 });

  const body = Buffer.from(rec.data.buffer || rec.data);
  const total = body.length;
  const headers = {
    'Content-Type': rec.contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
    'Content-Disposition': `inline; filename="call-${id}.${rec.ext || 'audio'}"`,
  };

  const range = request.headers.get('range');
  const m = range && range.match(/bytes=(\d*)-(\d*)/);
  if (m) {
    let start = m[1] === '' ? total - Number(m[2]) : Number(m[1]);
    let end = m[1] !== '' && m[2] !== '' ? Number(m[2]) : total - 1;
    start = Math.max(0, start);
    end = Math.min(total - 1, end);
    if (start > end) {
      return new NextResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
    }
    return new NextResponse(body.subarray(start, end + 1), {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': String(end - start + 1) },
    });
  }

  return new NextResponse(body, { headers: { ...headers, 'Content-Length': String(total) } });
}
