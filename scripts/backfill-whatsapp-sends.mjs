/**
 * Backfill the WhatsApp campaign send log from Limbu's message history.
 *
 *   node --env-file=.env.local scripts/backfill-whatsapp-sends.mjs
 *
 * The Lawyers page counts WhatsAppCampaignSend rows to show how many times a
 * lawyer has had a template (e.g. the verification reminder). Sends made
 * before that log existed are only in Limbu, so this copies every outbound
 * template message there into the log, matched to a lawyer on the last ten
 * digits of the mobile, with WhatsApp's own status (failed ones are stored
 * but not counted).
 *
 * Safe to re-run: a row is keyed on lawyer + campaign + time sent, so a send
 * already in the log is left alone.
 */
import mongoose from 'mongoose';

const { MONGODB_URI, LIMBU_WA_API_KEY } = process.env;
const ORIGIN = (process.env.LIMBU_WA_ORIGIN || 'https://whatsapp.limbu.ai').replace(/\/$/, '');
if (!MONGODB_URI || !LIMBU_WA_API_KEY) {
  console.error('MONGODB_URI and LIMBU_WA_API_KEY must be set. Run: node --env-file=.env.local scripts/backfill-whatsapp-sends.mjs');
  process.exit(1);
}

const page = async (n) => {
  const res = await fetch(`${ORIGIN}/api/external/contacts?limit=100&page=${n}`, {
    headers: { 'X-API-Key': LIMBU_WA_API_KEY },
  });
  if (!res.ok) throw new Error(`Limbu contacts page ${n}: ${res.status}`);
  return res.json();
};

/** Limbu reports times as IST wall-clock text: '2026-12-18 10:40:12'. */
const istDate = (s) => new Date(`${String(s).replace(' ', 'T')}+05:30`);
const tail = (phone) => String(phone || '').replace(/\D/g, '').slice(-10);

const first = await page(1);
const pages = [first];
for (let n = 2; n <= (first.pagination?.total_pages || 1); n++) pages.push(await page(n));
const contacts = pages.flatMap((p) => p.contacts || []);

await mongoose.connect(MONGODB_URI);
const db = mongoose.connection.db;
const lawyers = await db.collection('advocates').find({}, { projection: { phone: 1 } }).toArray();
const byTail = new Map();
for (const a of lawyers) {
  const t = tail(a.phone);
  if (t.length === 10) (byTail.get(t) || byTail.set(t, []).get(t)).push(a._id);
}

const ops = [];
for (const c of contacts) {
  const owners = byTail.get(tail(c.phone));
  if (!owners) continue;
  for (const m of c.messages || []) {
    if (m.direction !== 'outbound') continue;
    let campaign = '';
    try {
      const t = JSON.parse(m.content);
      if (t?.__type === 'template') campaign = t.template_name || '';
    } catch {
      continue;
    }
    if (!campaign) continue;
    const sentAt = istDate(m.sent_at);
    if (Number.isNaN(sentAt.getTime())) continue;
    for (const advocate of owners) {
      ops.push({
        updateOne: {
          filter: { advocate, campaign, sentAt },
          update: {
            $set: { status: m.status || 'sent' },
            $setOnInsert: { phone: String(c.phone).replace(/\D/g, ''), sentBy: 'limbu-backfill' },
          },
          upsert: true,
        },
      });
    }
  }
}

const result = ops.length ? await db.collection('whatsappcampaignsends').bulkWrite(ops, { ordered: false }) : null;
console.log(
  `${contacts.length} Limbu contacts, ${ops.length} template sends to lawyers — ` +
    `${result?.upsertedCount ?? 0} added, ${result?.modifiedCount ?? 0} status updated.`
);
await mongoose.disconnect();
