import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin';
import { getThread, sendReply, cleanPhone } from '@/lib/whatsappInbox';

export const dynamic = 'force-dynamic';

/**
 * GET  /api/admin/whatsapp/conversations/:phone — the thread; marks it read.
 * POST /api/admin/whatsapp/conversations/:phone — { text } send a reply.
 */
export async function GET(_request, { params }) {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });

  const { phone } = await params;
  if (cleanPhone(phone).length < 10) {
    return NextResponse.json({ error: 'Invalid phone number.' }, { status: 400 });
  }

  try {
    return NextResponse.json(await getThread(phone));
  } catch (err) {
    console.error('whatsapp thread failed', err);
    return NextResponse.json({ error: 'Could not load the conversation.' }, { status: 500 });
  }
}

export async function POST(request, { params }) {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });

  const { phone } = await params;
  if (cleanPhone(phone).length < 10) {
    return NextResponse.json({ error: 'Invalid phone number.' }, { status: 400 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const text = String(body?.text || '').trim();
  if (!text) return NextResponse.json({ error: 'Type a message first.' }, { status: 400 });
  if (text.length > 4096) {
    return NextResponse.json({ error: 'WhatsApp messages can be at most 4096 characters.' }, { status: 400 });
  }

  try {
    const result = await sendReply({ phone, text, adminEmail: admin.email });
    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  } catch (err) {
    console.error('whatsapp reply failed', err);
    return NextResponse.json({ error: 'Could not send the message.' }, { status: 500 });
  }
}
