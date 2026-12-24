import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getAdminSession } from '@/lib/admin';
import { connectDB } from '@/lib/db';

/**
 * GET / POST / DELETE handlers for admin remarks on any model with a
 * `remarks: [{ text, by, createdAt }]` array — client accounts and lawyers.
 *
 *   GET    ?<idParam>=…          → { remarks } newest first
 *   POST   { <idParam>, text }   → { remarks }
 *   DELETE ?<idParam>=…&id=…     → { remarks }
 *
 * Each remark records the admin's email and the time it was written. Remarks
 * are internal notes: these routes are admin-only, and nothing else returns them.
 *
 * @param {import('mongoose').Model} Model
 * @param {string} idParam  the request field naming the record, e.g. 'userId'
 * @param {string} noun     for errors, e.g. 'User'
 */
export function remarksHandlers(Model, idParam, noun) {
  const MAX_LEN = 2000;
  const bad = (error, status = 400) => NextResponse.json({ error }, { status });

  const serialize = (doc) =>
    [...(doc?.remarks || [])].reverse().map((r) => ({
      id: String(r._id),
      text: r.text || '',
      by: r.by || '',
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    }));

  // `remarks: 1` as an explicit projection, which also brings back a field
  // the schema marks `select: false`.
  const after = { returnDocument: 'after', projection: { remarks: 1 } };

  async function GET(request) {
    const admin = await getAdminSession();
    if (!admin) return bad('Not authorised.', 401);
    const id = new URL(request.url).searchParams.get(idParam) || '';
    if (!mongoose.isValidObjectId(id)) return bad(`Invalid ${noun.toLowerCase()}.`);
    await connectDB();
    // Naming the field includes it even when the schema hides it by default,
    // and keeps heavy fields (a lawyer's base64 photo) out of the read.
    const doc = await Model.findById(id).select('remarks').lean();
    if (!doc) return bad(`${noun} not found.`, 404);
    return NextResponse.json({ remarks: serialize(doc) });
  }

  async function POST(request) {
    const admin = await getAdminSession();
    if (!admin) return bad('Not authorised.', 401);
    const body = await request.json().catch(() => ({}));
    const id = String(body[idParam] || '');
    const text = String(body.text || '').trim();
    if (!mongoose.isValidObjectId(id)) return bad(`Invalid ${noun.toLowerCase()}.`);
    if (!text) return bad('Write a remark first.');
    if (text.length > MAX_LEN) return bad(`Keep the remark under ${MAX_LEN} characters.`);

    await connectDB();
    const doc = await Model.findByIdAndUpdate(
      id,
      { $push: { remarks: { text, by: admin.email || 'admin', createdAt: new Date() } } },
      after
    ).lean();
    if (!doc) return bad(`${noun} not found.`, 404);
    return NextResponse.json({ remarks: serialize(doc) });
  }

  async function DELETE(request) {
    const admin = await getAdminSession();
    if (!admin) return bad('Not authorised.', 401);
    const p = new URL(request.url).searchParams;
    const id = p.get(idParam) || '';
    const remarkId = p.get('id') || '';
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(remarkId)) return bad('Invalid remark.');

    await connectDB();
    const doc = await Model.findByIdAndUpdate(
      id,
      { $pull: { remarks: { _id: new mongoose.Types.ObjectId(remarkId) } } },
      after
    ).lean();
    if (!doc) return bad(`${noun} not found.`, 404);
    return NextResponse.json({ remarks: serialize(doc) });
  }

  return { GET, POST, DELETE };
}
