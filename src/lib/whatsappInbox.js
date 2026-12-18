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

/** Limbu caps a contacts page at 100; past this many pages we stop asking. */
const CONTACT_PAGE_SIZE = 100;
const MAX_CONTACT_PAGES = 30;
/** How long the contact list is reused before Limbu is asked again. */
const CONTACTS_TTL_MS = 20_000;
let contactsCache = { at: 0, data: null, pending: null };

/**
 * Every contact in the Limbu workspace with their messages — the source of
 * "everyone we have ever talked to", including campaigns sent before this
 * site's webhook existed.
 *
 * `/api/external/contacts` is not in Limbu's published docs but is served with
 * the same workspace key; it pages at most 100 at a time, so every page is
 * fetched in parallel after the first says how many there are. The result is
 * reused for a few seconds, since every open admin screen polls this list.
 *
 * @returns {Promise<{timezone: string, contacts: object[]}|null>} null if Limbu
 *   cannot be reached, so the inbox can still show what this site stored.
 */
async function fetchLimbuContacts() {
  const now = Date.now();
  if (contactsCache.data && now - contactsCache.at < CONTACTS_TTL_MS) return contactsCache.data;
  if (contactsCache.pending) return contactsCache.pending;

  const key = process.env.LIMBU_WA_API_KEY;
  if (!key) return null;
  const origin = (process.env.LIMBU_WA_ORIGIN || DEFAULT_ORIGIN).replace(/\/$/, '');
  const page = async (n) => {
    const res = await fetch(`${origin}/api/external/contacts?limit=${CONTACT_PAGE_SIZE}&page=${n}`, {
      headers: { 'X-API-Key': key },
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`contacts page ${n}: ${res.status}`);
    return res.json();
  };

  contactsCache.pending = (async () => {
    try {
      const first = await page(1);
      const pages = Math.min(Number(first?.pagination?.total_pages) || 1, MAX_CONTACT_PAGES);
      const rest = await Promise.all(
        Array.from({ length: pages - 1 }, (_, i) => page(i + 2))
      );
      const contacts = [first, ...rest].flatMap((d) => (Array.isArray(d?.contacts) ? d.contacts : []));
      const data = { timezone: first?.timezone || 'Asia/Kolkata', contacts };
      contactsCache = { at: Date.now(), data, pending: null };
      return data;
    } catch (err) {
      console.warn('[whatsapp] could not list Limbu contacts', err?.message || err);
      contactsCache.pending = null;
      // A stale list beats an empty inbox when Limbu blips.
      return contactsCache.data;
    }
  })();
  return contactsCache.pending;
}

/** One Limbu contact as a conversation row. */
function contactToConversation(c, timezone) {
  const msgs = Array.isArray(c.messages) ? c.messages : [];
  let last = null;
  let lastInboundAt = null;
  for (const m of msgs) {
    const at = limbuDate(m.sent_at || m.created_at, timezone);
    if (!at) continue;
    if (!last || at > last.at) last = { at, m };
    if ((m.direction === 'inbound' || m.direction === 'in') && (!lastInboundAt || at > lastInboundAt)) {
      lastInboundAt = at;
    }
  }
  const shown = last ? readLimbuContent(last.m) : null;
  return {
    phone: cleanPhone(c.phone),
    contactName: pick(c.name),
    lastAt: last?.at || limbuDate(c.created_at, timezone),
    lastContent: shown
      ? (shown.content || `[${shown.type}]`).replace(/\s+/g, ' ').slice(0, 140)
      : '',
    lastDirection: last ? (last.m.direction === 'outbound' ? 'out' : 'in') : 'out',
    lastStatus: last ? String(last.m.status || '').toLowerCase() : '',
    lastInboundAt,
    totalMessages: Number(c.total_messages) || msgs.length,
    unread: 0,
  };
}

/**
 * Every conversation, most recent first: everyone in the Limbu workspace,
 * plus anyone the webhook stored here that Limbu did not list. Each carries
 * its last message, unread count (from the webhook's own records — Limbu has
 * no notion of what this panel has opened), and who the number is on the site.
 */
export async function listConversations() {
  const [local, limbu] = await Promise.all([listStoredConversations(), fetchLimbuContacts()]);

  const byPhone = new Map();
  for (const c of limbu?.contacts || []) {
    const row = contactToConversation(c, limbu.timezone);
    if (row.phone) byPhone.set(row.phone, row);
  }
  for (const l of local) {
    const r = byPhone.get(l.phone);
    if (!r) {
      byPhone.set(l.phone, { ...l, totalMessages: 0 });
      continue;
    }
    // The newer of the two sides wins for "last message"; unread is ours alone.
    r.unread = l.unread;
    if (l.lastAt && (!r.lastAt || new Date(l.lastAt) > new Date(r.lastAt))) {
      r.lastAt = l.lastAt;
      r.lastContent = l.lastContent;
      r.lastDirection = l.lastDirection;
    }
    if (l.lastInboundAt && (!r.lastInboundAt || new Date(l.lastInboundAt) > new Date(r.lastInboundAt))) {
      r.lastInboundAt = l.lastInboundAt;
    }
    if (!r.contactName) r.contactName = l.contactName;
  }

  const rows = [...byPhone.values()].sort(
    (a, b) => new Date(b.lastAt || 0) - new Date(a.lastAt || 0)
  );
  const owners = await whoIs(rows.map((r) => r.phone));
  return rows.map((r) => ({ ...r, owner: owners.get(String(r.phone).slice(-10)) || null }));
}

/** Conversations from what the webhook and replies stored on this site. */
async function listStoredConversations({ limit = 1000 } = {}) {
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

  return rows.map((r) => ({
    phone: r._id,
    contactName: r.names.find((n) => n) || '',
    lastAt: r.lastAt,
    lastContent: r.lastContent || (r.lastType !== 'text' ? `[${r.lastType}]` : ''),
    lastDirection: r.lastDirection,
    lastInboundAt: r.lastInboundAt,
    unread: r.unread,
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
 * A Limbu timestamp ("2026-09-14 18:18:12") as a Date. Limbu reports them in
 * the workspace's timezone, which it names in the response; for India that is
 * a fixed +05:30 with no daylight saving, and anything else is read as UTC.
 */
function limbuDate(value, timezone) {
  if (!value) return null;
  const iso = String(value).trim().replace(' ', 'T');
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(iso)) return new Date(iso);
  const offset = /kolkata|calcutta/i.test(timezone || '') ? '+05:30' : 'Z';
  const d = new Date(`${iso}${offset}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Limbu's stored content as text to show. A template arrives as a JSON string
 * carrying the filled-in body, header and buttons; anything else is the text.
 */
function readLimbuContent(m) {
  const raw = typeof m.content === 'string' ? m.content : '';
  if (m.type === 'template' || raw.startsWith('{"__type"')) {
    try {
      const t = JSON.parse(raw);
      return {
        type: 'template',
        templateName: t.template_name || '',
        content: [t.header_type === 'TEXT' ? t.header_content : '', t.body, t.footer]
          .filter(Boolean)
          .join('\n\n'),
        buttons: (t.buttons || []).map((b) => b.text).filter(Boolean),
        mediaUrl: t.header_type && t.header_type !== 'TEXT' ? pick(t.header_content) : '',
      };
    } catch {
      /* not JSON after all — shown as it is below */
    }
  }
  return {
    type: m.type || 'text',
    content: raw || pick(m.caption, m.text),
    mediaUrl: pick(m.media_url, m.mediaUrl, m.url),
  };
}

/**
 * The full conversation as Limbu holds it — every campaign template, every
 * reply, every inbound message, from before this site's webhook existed.
 *
 * @returns {Promise<{contactName: string, messages: object[]}|null>}
 *   null when Limbu is unreachable, unconfigured or has never seen the number;
 *   the caller then shows what this site stored itself.
 */
async function fetchLimbuHistory(phone) {
  const key = process.env.LIMBU_WA_API_KEY;
  if (!key) return null;
  const origin = (process.env.LIMBU_WA_ORIGIN || DEFAULT_ORIGIN).replace(/\/$/, '');
  try {
    const res = await fetch(`${origin}/api/external/contact?phone=${encodeURIComponent(phone)}`, {
      headers: { 'X-API-Key': key },
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data?.messages)) return null;

    return {
      contactName: pick(data.contact?.name),
      messages: data.messages.map((m) => {
        const shown = readLimbuContent(m);
        return {
          id: `limbu-${m.id}`,
          wamid: m.wamid || '',
          direction: m.direction === 'inbound' || m.direction === 'in' ? 'in' : 'out',
          ...shown,
          sentAt: limbuDate(m.sent_at || m.created_at, data.timezone),
          // sent / delivered / read / failed, as WhatsApp last reported it.
          status: String(m.status || '').toLowerCase(),
          error: pick(m.error, m.error_message, m.failure_reason),
          sentBy: '',
        };
      }),
    };
  } catch {
    return null;
  }
}

/** A stored row in the shape the chat screens draw. */
function fromStored(m) {
  return {
    id: String(m._id),
    wamid: m.wamid || '',
    direction: m.direction,
    type: m.type,
    content: m.content,
    mediaUrl: m.mediaUrl,
    buttons: [],
    templateName: '',
    sentAt: m.sentAt,
    status: m.status,
    error: m.error,
    sentBy: m.sentBy,
  };
}

/**
 * One conversation, oldest first, and mark its inbound messages read.
 *
 * Limbu's history is the backbone — it alone has the templates campaigns sent
 * and their delivered/read ticks. What this site stored itself is laid over
 * it: inbound messages from the webhook (in case Limbu's copy lags), and
 * replies that failed, which Limbu never recorded. A reply sent from here
 * appears in both, so a stored outbound row is dropped when Limbu has the same
 * text within a few minutes of it.
 */
export async function getThread(phone, { limit = 300 } = {}) {
  const p = cleanPhone(phone);
  await connectDB();
  const [stored, limbu, owners] = await Promise.all([
    WhatsAppMessage.find({ phone: p }).sort({ sentAt: -1 }).limit(limit).select('-raw').lean(),
    fetchLimbuHistory(p),
    whoIs([p]),
  ]);
  await WhatsAppMessage.updateMany({ phone: p, direction: 'in', read: false }, { $set: { read: true } });

  const local = stored.map(fromStored);
  let messages = local;
  if (limbu) {
    const wamids = new Set(limbu.messages.map((m) => m.wamid).filter(Boolean));
    const near = (a, b) => a && b && Math.abs(new Date(a) - new Date(b)) < 5 * 60 * 1000;
    const extra = local.filter((m) => {
      if (m.wamid && wamids.has(m.wamid)) return false;
      if (m.direction === 'out' && m.status !== 'failed') {
        return !limbu.messages.some(
          (l) => l.direction === 'out' && l.content.trim() === m.content.trim() && near(l.sentAt, m.sentAt)
        );
      }
      return true;
    });
    messages = [...limbu.messages, ...extra];
  }
  messages.sort((a, b) => new Date(a.sentAt || 0) - new Date(b.sentAt || 0));
  messages = messages.slice(-limit);

  const lastIn = [...messages].reverse().find((m) => m.direction === 'in');
  const storedIn = stored.find((m) => m.direction === 'in');
  return {
    phone: p,
    contactName: pick(storedIn?.contactName, limbu?.contactName),
    owner: owners.get(p.slice(-10)) || null,
    lastInboundAt: lastIn?.sentAt || null,
    source: limbu ? 'limbu' : 'local',
    messages,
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
