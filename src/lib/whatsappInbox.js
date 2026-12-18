import crypto from 'crypto';
import { connectDB } from '@/lib/db';
import WhatsAppMessage from '@/models/WhatsAppMessage';
import Advocate from '@/models/Advocate';
import User from '@/models/User';

/**
 * The WhatsApp inbox: messages in from Limbu's webhook, replies out through
 * Limbu's direct-send API.
 *
 * Configure in .env:
 *   LIMBU_WA_WEBHOOK_SECRET  the secret given to the webhook in Limbu
 *                            (Settings → Webhooks & API). Required: with no
 *                            secret the webhook refuses everything.
 *   LIMBU_WA_API_KEY         the workspace API key — the same one campaigns use
 *   LIMBU_WA_ORIGIN          optional, defaults to https://whatsapp.limbu.ai
 */
const DEFAULT_ORIGIN = 'https://whatsapp.limbu.ai';

/** WhatsApp only lets a business send free text this long after the customer's last message. */
export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Digits only, so '+91 98765-43210' and '919876543210' are the same chat. */
export function cleanPhone(phone) {
  return String(phone || '').replace(/\D/g, '');
}

/** Constant-time string comparison that tolerates different lengths. */
function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * Whether a webhook request really came from Limbu.
 *
 * Two ways are accepted, either one enough:
 *   1. `X-Webhook-Signature: sha256=<hex>` — an HMAC-SHA256 of the exact body
 *      bytes with the shared secret. This is what Limbu documents sending.
 *   2. `?key=<secret>` on the webhook URL. A fallback for if the signature
 *      scheme ever differs from the one assumed here: a secret only Limbu and
 *      this server know, in a URL only they know, still keeps strangers out.
 *
 * @param {string} raw        the body exactly as received
 * @param {string} signature  the X-Webhook-Signature header
 * @param {string} urlKey     the `key` query parameter
 */
export function verifyWebhook(raw, signature, urlKey) {
  const secret = process.env.LIMBU_WA_WEBHOOK_SECRET || '';
  if (!secret) return false;

  if (urlKey && safeEqual(urlKey, secret)) return true;

  const given = String(signature || '').replace(/^sha256=/i, '').trim().toLowerCase();
  if (!given) return false;
  const expected = crypto.createHmac('sha256', secret).update(raw, 'utf8').digest('hex');
  return safeEqual(given, expected);
}

/** The first non-empty string among the candidates. */
function pick(...values) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

/**
 * A webhook timestamp as a Date. Limbu sends Unix seconds as a string;
 * milliseconds and ISO strings are accepted too, and anything unreadable
 * becomes "now" rather than a message filed in 1970.
 */
function toDate(ts) {
  if (ts === undefined || ts === null || ts === '') return new Date();
  const n = Number(ts);
  if (Number.isFinite(n) && n > 0) return new Date(n < 1e12 ? n * 1000 : n);
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

/**
 * Store one `message.received` event.
 *
 * Text is read from `message.content`. For media, location and button
 * replies the exact field names were not documented, so the common places a
 * link or caption lives are tried in turn, and the whole message object is
 * kept in `raw` so nothing is lost if a field is somewhere else.
 *
 * @returns {Promise<{saved: boolean, reason?: string}>}
 */
export async function saveInboundEvent(event) {
  if (event?.event !== 'message.received') {
    return { saved: false, reason: `ignored event ${event?.event || 'unknown'}` };
  }
  const contact = event.contact || {};
  const msg = event.message || {};
  const phone = cleanPhone(contact.phone);
  if (!phone) return { saved: false, reason: 'no contact phone' };

  const type = pick(msg.type) || 'text';
  const media = typeof msg.media === 'object' && msg.media ? msg.media : {};
  const location = typeof msg.location === 'object' && msg.location ? msg.location : null;

  let content = pick(
    typeof msg.content === 'string' ? msg.content : '',
    msg.text, msg.caption, media.caption, msg.button_text, msg.title
  );
  if (!content && location) {
    const where = pick(location.name, location.address);
    const coords = [location.latitude, location.longitude].filter((v) => v !== undefined).join(', ');
    content = [where, coords && `(${coords})`].filter(Boolean).join(' ');
  }

  const doc = {
    phone,
    contactName: pick(contact.name),
    direction: 'in',
    type,
    content,
    mediaUrl: pick(msg.media_url, msg.mediaUrl, msg.url, media.url, media.link),
    repliedToWamid: pick(msg.replied_to_wamid),
    sentAt: toDate(msg.timestamp),
    read: false,
    raw: msg,
  };

  await connectDB();
  const wamid = pick(msg.wamid);
  if (wamid) {
    // A retry of a message already stored is a no-op, not a second bubble.
    await WhatsAppMessage.updateOne(
      { wamid },
      { $setOnInsert: { ...doc, wamid } },
      { upsert: true }
    );
  } else {
    await WhatsAppMessage.create(doc);
  }
  return { saved: true };
}

/**
 * Who a WhatsApp number belongs to on the site, keyed by the last ten digits.
 * Stored phones were typed in two formats (with and without +91), so the
 * match is on the end of the number rather than the whole of it.
 */
async function whoIs(phones) {
  const tens = [...new Set(phones.map((p) => cleanPhone(p).slice(-10)).filter(Boolean))];
  if (!tens.length) return new Map();
  const pattern = new RegExp(`(${tens.join('|')})$`);

  const [lawyers, users] = await Promise.all([
    Advocate.find({ phone: pattern }).select('name phone legalCareId').lean(),
    User.find({ phone: pattern }).select('name phone').lean(),
  ]);

  const map = new Map();
  for (const u of users) {
    map.set(cleanPhone(u.phone).slice(-10), { kind: 'user', name: u.name || '', id: String(u._id) });
  }
  // A lawyer wins over a client account on the same number: it is the more
  // specific thing to know about who is writing in.
  for (const a of lawyers) {
    map.set(cleanPhone(a.phone).slice(-10), {
      kind: 'lawyer', name: a.name || '', id: String(a._id), legalCareId: a.legalCareId || '',
    });
  }
  return map;
}

/**
 * Every conversation, most recent first, with its last message, how many
 * inbound messages are unread, and who the number belongs to on the site.
 */
export async function listConversations({ limit = 200 } = {}) {
  await connectDB();
  const rows = await WhatsAppMessage.aggregate([
    { $sort: { sentAt: -1 } },
    {
      $group: {
        _id: '$phone',
        lastAt: { $first: '$sentAt' },
        lastContent: { $first: '$content' },
        lastType: { $first: '$type' },
        lastDirection: { $first: '$direction' },
        // The newest name the contact has sent under; outbound rows carry none.
        names: { $push: '$contactName' },
        lastInboundAt: {
          $max: { $cond: [{ $eq: ['$direction', 'in'] }, '$sentAt', null] },
        },
        unread: {
          $sum: { $cond: [{ $and: [{ $eq: ['$direction', 'in'] }, { $eq: ['$read', false] }] }, 1, 0] },
        },
      },
    },
    { $sort: { lastAt: -1 } },
    { $limit: limit },
  ]);

  const owners = await whoIs(rows.map((r) => r._id));
  return rows.map((r) => ({
    phone: r._id,
    contactName: r.names.find((n) => n) || '',
    lastAt: r.lastAt,
    lastContent: r.lastContent || (r.lastType !== 'text' ? `[${r.lastType}]` : ''),
    lastDirection: r.lastDirection,
    lastInboundAt: r.lastInboundAt,
    unread: r.unread,
    owner: owners.get(String(r._id).slice(-10)) || null,
  }));
}

/** How many inbound messages nobody has opened yet — the sidebar badge. */
export async function countUnreadWhatsApp() {
  try {
    await connectDB();
    return await WhatsAppMessage.countDocuments({ direction: 'in', read: false });
  } catch {
    return 0;
  }
}

/**
 * One conversation, oldest first, and mark its inbound messages read.
 */
export async function getThread(phone, { limit = 300 } = {}) {
  const p = cleanPhone(phone);
  await connectDB();
  const messages = await WhatsAppMessage.find({ phone: p })
    .sort({ sentAt: -1 })
    .limit(limit)
    .select('-raw')
    .lean();
  await WhatsAppMessage.updateMany({ phone: p, direction: 'in', read: false }, { $set: { read: true } });

  messages.reverse();
  const lastIn = [...messages].reverse().find((m) => m.direction === 'in');
  const owners = await whoIs([p]);
  return {
    phone: p,
    contactName: lastIn?.contactName || '',
    owner: owners.get(p.slice(-10)) || null,
    lastInboundAt: lastIn?.sentAt || null,
    messages: messages.map((m) => ({
      id: String(m._id),
      direction: m.direction,
      type: m.type,
      content: m.content,
      mediaUrl: m.mediaUrl,
      sentAt: m.sentAt,
      status: m.status,
      error: m.error,
      sentBy: m.sentBy,
    })),
  };
}

/**
 * Send a free-text reply and record it in the thread.
 *
 * A failed send is still recorded, marked failed with the gateway's reason,
 * so the admin sees in the thread that it did not go rather than assuming it
 * did. Outside WhatsApp's 24-hour window the gateway refuses free text — only
 * an approved template can reopen the chat — and that reason shows the same
 * way.
 *
 * @returns {Promise<{ok: boolean, error?: string, message: object}>}
 */
export async function sendReply({ phone, text, adminEmail }) {
  const p = cleanPhone(phone);
  const body = String(text || '').trim();
  const key = process.env.LIMBU_WA_API_KEY;
  const origin = (process.env.LIMBU_WA_ORIGIN || DEFAULT_ORIGIN).replace(/\/$/, '');

  let ok = false;
  let error = '';
  let wamid;

  if (!key) {
    error = 'WhatsApp API key not configured (LIMBU_WA_API_KEY).';
  } else {
    try {
      const res = await fetch(`${origin}/api/external/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': key },
        body: JSON.stringify({ phone: p, message: body }),
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success !== false) {
        ok = true;
        wamid = pick(data?.wamid, data?.message_id, data?.data?.wamid) || undefined;
      } else {
        error = String(data?.error || data?.message || `Gateway returned ${res.status}`).slice(0, 300);
      }
    } catch (err) {
      error = `Could not reach WhatsApp gateway: ${String(err?.message || err).slice(0, 200)}`;
    }
  }

  await connectDB();
  const saved = await WhatsAppMessage.create({
    phone: p,
    direction: 'out',
    type: 'text',
    content: body,
    sentAt: new Date(),
    sentBy: adminEmail || '',
    status: ok ? 'sent' : 'failed',
    error,
    ...(wamid ? { wamid } : {}),
  });

  return {
    ok,
    error,
    message: {
      id: String(saved._id),
      direction: 'out',
      type: 'text',
      content: body,
      mediaUrl: '',
      sentAt: saved.sentAt,
      status: saved.status,
      error,
      sentBy: saved.sentBy,
    },
  };
}
