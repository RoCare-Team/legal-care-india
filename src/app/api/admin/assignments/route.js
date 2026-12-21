import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin';
import { assignLawyer, finishAssignment, assignmentsForUser } from '@/lib/lawyerAssignments';

export const dynamic = 'force-dynamic';

/*
 * [assign-lawyer] TRIAL FEATURE — branch `feature/admin-assign-lawyer`.
 * See docs/ASSIGN_LAWYER_FEATURE.md. Admin only (same check as
 * /api/admin/document-reviews).
 */

/** GET /api/admin/assignments?userId=… → { assignments } — one client's matters. */
export async function GET(request) {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  const userId = new URL(request.url).searchParams.get('userId') || '';
  const assignments = await assignmentsForUser(userId);
  return NextResponse.json({ assignments }, { headers: { 'Cache-Control': 'no-store' } });
}

/**
 * POST /api/admin/assignments
 *   { action: 'assign', userId, category, subCategory?, note?, advocate }  — new
 *   { action: 'assign', id, advocate }                                     — reassign
 *   { action: 'close' | 'cancel', id, note? }
 * `advocate` is the lawyer's _id or Justiceland ID.
 */
export async function POST(request) {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const by = admin.email || 'admin';
  try {
    let assignment;
    if (body?.action === 'assign') {
      assignment = await assignLawyer({
        id: String(body.id || ''),
        userId: String(body.userId || ''),
        category: String(body.category || ''),
        subCategory: String(body.subCategory || ''),
        note: String(body.note || ''),
        advocateRef: body.advocate,
        by,
      });
    } else if (body?.action === 'close' || body?.action === 'cancel') {
      assignment = await finishAssignment({
        id: String(body.id || ''),
        action: body.action === 'close' ? 'closed' : 'cancelled',
        note: String(body.note || ''),
        by,
      });
    } else {
      return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
    }
    return NextResponse.json({ ok: true, assignment });
  } catch (err) {
    if (err?.status) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('admin assignment error', err);
    return NextResponse.json({ error: 'Could not update the assignment.' }, { status: 500 });
  }
}
