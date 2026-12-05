import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getAdminSession } from '@/lib/admin';
import { connectDB } from '@/lib/db';
import Staff from '@/models/Staff';
import { tenDigits } from '@/lib/staffApp';
import { STAFF_ROLE_KEYS, DEFAULT_STAFF_ROLE } from '@/constants/staffRoles';

export const dynamic = 'force-dynamic';

/**
 * /api/admin/staff — the people who may sign in to the call tracker app.
 *
 *   GET                                   list
 *   POST  { name, mobile, role? }         add one (role: a key from constants/staffRoles)
 *   PATCH { id, status: active|blocked }  block or unblock (blocking also signs them out)
 *   PATCH { id, role }                    change the role
 */
export async function GET() {
  if (!(await getAdminSession())) return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  await connectDB();
  const rows = await Staff.find({}).sort({ createdAt: -1 }).select('name mobile role status lastLoginAt createdAt').lean();
  return NextResponse.json({ staff: rows.map((s) => ({ ...s, _id: String(s._id) })) });
}

export async function POST(request) {
  if (!(await getAdminSession())) return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const name = String(body?.name || '').trim().slice(0, 80);
  const mobile = tenDigits(body?.mobile);
  const role = body?.role || DEFAULT_STAFF_ROLE;
  if (name.length < 2) return NextResponse.json({ error: 'Enter the staff member’s name.' }, { status: 400 });
  if (!/^[6-9]\d{9}$/.test(mobile)) return NextResponse.json({ error: 'Enter a valid 10-digit mobile number.' }, { status: 400 });
  if (!STAFF_ROLE_KEYS.includes(role)) return NextResponse.json({ error: 'Choose a role.' }, { status: 400 });

  await connectDB();
  try {
    const s = await Staff.create({ name, mobile, role });
    return NextResponse.json({ ok: true, id: String(s._id) });
  } catch (err) {
    if (err?.code === 11000) return NextResponse.json({ error: 'This mobile number is already added.' }, { status: 409 });
    throw err;
  }
}

export async function PATCH(request) {
  if (!(await getAdminSession())) return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const id = String(body?.id || '');
  const status = body?.status;
  const role = body?.role;
  if (!mongoose.Types.ObjectId.isValid(id)) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  await connectDB();

  if (role !== undefined) {
    if (!STAFF_ROLE_KEYS.includes(role)) return NextResponse.json({ error: 'Choose a role.' }, { status: 400 });
    const res = await Staff.updateOne({ _id: id }, { $set: { role } });
    if (!res.matchedCount) return NextResponse.json({ error: 'Staff member not found.' }, { status: 404 });
    return NextResponse.json({ ok: true });
  }

  if (!['active', 'blocked'].includes(status)) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  // Blocking clears the devices, so the app is sent back to the OTP screen on its next request.
  const update = status === 'blocked' ? { status, devices: [] } : { status };
  const res = await Staff.updateOne({ _id: id }, { $set: update });
  if (!res.matchedCount) return NextResponse.json({ error: 'Staff member not found.' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
