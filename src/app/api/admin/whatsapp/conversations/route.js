import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin';
import { listConversations } from '@/lib/whatsappInbox';

export const dynamic = 'force-dynamic';

/** GET /api/admin/whatsapp/conversations — every chat, newest first. */
export async function GET() {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });

  try {
    const conversations = await listConversations();
    return NextResponse.json({ conversations });
  } catch (err) {
    console.error('whatsapp conversations failed', err);
    return NextResponse.json({ error: 'Could not load conversations.' }, { status: 500 });
  }
}
