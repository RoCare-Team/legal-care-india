import { NextResponse } from 'next/server';
import { verifyWebhook, saveInboundEvent } from '@/lib/whatsappInbox';

export const dynamic = 'force-dynamic';

/**
 * POST /api/webhooks/whatsapp — inbound WhatsApp messages from Limbu.
 *
 * Add this URL in Limbu → Settings → Webhooks & API, with the same secret as
 * LIMBU_WA_WEBHOOK_SECRET:
 *   https://www.justiceland.online/api/webhooks/whatsapp
 * (or …/api/webhooks/whatsapp?key=<secret> — see verifyWebhook).
 *
 * There is no session here: the signature or key is the only authentication,
 * so an unverified body is dropped. Anything verified is acknowledged with a
 * 2xx even when it is not a message we store, so the sender does not retry it.
 */
export async function POST(request) {
  if (!process.env.LIMBU_WA_WEBHOOK_SECRET) {
    console.warn('[whatsapp webhook] LIMBU_WA_WEBHOOK_SECRET not set — refusing.');
    return NextResponse.json({ error: 'Webhook not configured.' }, { status: 503 });
  }

  // Read raw: the signature covers the exact bytes, and re-serialising
  // parsed JSON would change them.
  const raw = await request.text();
  const signature = request.headers.get('x-webhook-signature') || '';
  const key = new URL(request.url).searchParams.get('key') || '';

  if (!verifyWebhook(raw, signature, key)) {
    console.warn('[whatsapp webhook] bad signature');
    return NextResponse.json({ error: 'Invalid signature.' }, { status: 401 });
  }

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Invalid payload.' }, { status: 400 });
  }

  try {
    const result = await saveInboundEvent(event);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    // A 5xx here is deliberate: the message was not stored, and a retry is
    // how it gets another chance.
    console.error('[whatsapp webhook] could not save', err);
    return NextResponse.json({ error: 'Could not store message.' }, { status: 500 });
  }
}

/** A GET answers so the URL can be checked in a browser or by Limbu's test. */
export async function GET() {
  return NextResponse.json({ ok: true, endpoint: 'whatsapp webhook', method: 'POST' });
}
