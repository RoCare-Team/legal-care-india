import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getAdminSession } from '@/lib/admin';
import { connectDB } from '@/lib/db';
import User from '@/models/User';

export const dynamic = 'force-dynamic';

/**
 * Admin remarks on a client account (internal notes, never shown to the client).
 *
 *   GET    /api/admin/users/remarks?userId=…          → { remarks } newest first
 *   POST   /api/admin/users/remarks { userId, text }  → { remarks }
 *   DELETE /api/admin/users/remarks?userId=…&id=…     → { remarks }
 *
 * Each remark records the admin's email and the time it was written.
 */

const MAX_LEN = 2000;

function serialize(user) {
  return [...(user?.remarks || [])]
    .reverse()
    .map((r) => ({
      id: String(r._id),
      text: r.text || '',
      by: r.by || '',
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    }));
}

const bad = (error, status = 400) => NextResponse.json({ error }, { status });

export async function GET(request) {
  const admin = await getAdminSession();
  if (!admin) return bad('Not authorised.', 401);
  const userId = new URL(request.url).searchParams.get('userId') || '';
  if (!mongoose.isValidObjectId(userId)) return bad('Invalid user.');
  await connectDB();
  const user = await User.findById(userId).select('remarks').lean();
  if (!user) return bad('User not found.', 404);
  return NextResponse.json({ remarks: serialize(user) });
}

export async function POST(request) {
  const admin = await getAdminSession();
  if (!admin) return bad('Not authorised.', 401);
  const body = await request.json().catch(() => ({}));
  const userId = String(body.userId || '');
  const text = String(body.text || '').trim();
  if (!mongoose.isValidObjectId(userId)) return bad('Invalid user.');
  if (!text) return bad('Write a remark first.');
  if (text.length > MAX_LEN) return bad(`Keep the remark under ${MAX_LEN} characters.`);

  await connectDB();
  const user = await User.findByIdAndUpdate(
    userId,
    { $push: { remarks: { text, by: admin.email || 'admin', createdAt: new Date() } } },
    { returnDocument: 'after', projection: { remarks: 1 } }
  ).lean();
  if (!user) return bad('User not found.', 404);
  return NextResponse.json({ remarks: serialize(user) });
}

export async function DELETE(request) {
  const admin = await getAdminSession();
  if (!admin) return bad('Not authorised.', 401);
  const p = new URL(request.url).searchParams;
  const userId = p.get('userId') || '';
  const id = p.get('id') || '';
  if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(id)) return bad('Invalid remark.');

  await connectDB();
  const user = await User.findByIdAndUpdate(
    userId,
    { $pull: { remarks: { _id: new mongoose.Types.ObjectId(id) } } },
    { returnDocument: 'after', projection: { remarks: 1 } }
  ).lean();
  if (!user) return bad('User not found.', 404);
  return NextResponse.json({ remarks: serialize(user) });
}
