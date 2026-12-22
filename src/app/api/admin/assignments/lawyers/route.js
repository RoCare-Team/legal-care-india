import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin';
import { suggestLawyersForMatter } from '@/lib/lawyerAssignments';

export const dynamic = 'force-dynamic';

/**
 * [assign-lawyer] TRIAL FEATURE — branch `feature/admin-assign-lawyer`.
 * See docs/ASSIGN_LAWYER_FEATURE.md.
 *
 * GET /api/admin/assignments/lawyers?category=Family%20Law&sub=Divorce&city=Lucknow&q=&pending=1
 * Lawyers to suggest for a client's matter, best match first, or searched.
 */
export async function GET(request) {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  const p = new URL(request.url).searchParams;
  const lawyers = await suggestLawyersForMatter({
    category: p.get('category') || '',
    subCategory: p.get('sub') || '',
    city: p.get('city') || '',
    state: p.get('state') || '',
    q: p.get('q') || '',
    includePending: p.get('pending') === '1',
  });
  return NextResponse.json({ lawyers });
}
