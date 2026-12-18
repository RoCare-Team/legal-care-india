import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getAdminSession } from '@/lib/admin';
import { connectDB } from '@/lib/db';
import Advocate from '@/models/Advocate';
import WhatsAppCampaignSend from '@/models/WhatsAppCampaignSend';
import { sendWhatsAppCampaign, firstName, toWhatsAppNumber } from '@/lib/whatsapp';
import { normalizeIndianMobile } from '@/lib/sms';
import { campaignParams, campaignLink, deadlineDate } from '@/constants/whatsappCampaigns';

export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/whatsapp-campaign
 *   { ids: string[], campaign: string, reason?: string, media?: { url, filename } }
 *
 * Admin-only. Sends one WhatsApp template campaign to the chosen lawyers. The
 * template's variables are filled per lawyer as constants/whatsappCampaigns
 * lists them (first name, mobile, the admin's reason), with the uploaded image
 * as the header when there is one.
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

  const campaign = String(body?.campaign || '').trim();
  if (!/^[\w-]{2,80}$/.test(campaign)) {
    return NextResponse.json({ error: 'Enter the campaign name exactly as it is in WhatsApp (letters, numbers, _ or -).' }, { status: 400 });
  }
  const ids = [...new Set((Array.isArray(body?.ids) ? body.ids : []).map(String))].filter((id) =>
    mongoose.Types.ObjectId.isValid(id)
  );
  if (!ids.length) return NextResponse.json({ error: 'Select at least one lawyer.' }, { status: 400 });

  const mediaUrl = String(body?.media?.url || '').trim();
  if (mediaUrl && !/^https:\/\/\S+$/i.test(mediaUrl)) {
    return NextResponse.json({ error: 'The image link must be an https URL.' }, { status: 400 });
  }

  // Which values this template takes, in {{1}}, {{2}}… order.
  const fields = campaignParams(campaign);
  const reason = String(body?.reason || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (fields.includes('reason') && !reason) {
    return NextResponse.json({ error: 'Enter what you are contacting them about.' }, { status: 400 });
  }

  try {
    await connectDB();
    const lawyers = await Advocate.find({ _id: { $in: ids } }).select('name phone').lean();
    // One date for the whole send, so everyone in it is given the same day.
    const deadline = deadlineDate(campaign);
    const valueOf = (a, field) => {
      if (field === 'phone') return normalizeIndianMobile(a.phone);
      if (field === 'reason') return reason;
      if (field === 'deadline') return deadline;
      if (field === 'link') return campaignLink(campaign);
      return firstName(a.name);
    };
    let result;
    try {
      result = await sendWhatsAppCampaign({
        campaign,
        recipients: lawyers.map((a) => ({
          phone: a.phone,
          params: fields.map((f) => valueOf(a, f)),
        })),
        media: mediaUrl ? { url: mediaUrl, filename: body.media.filename || 'image' } : undefined,
      });
    } catch (err) {
      // Batches before the failure did go out: record them, then report.
      await logSends({ lawyers, campaign, delivered: err.delivered, admin });
      throw err;
    }
    const logged = await logSends({ lawyers, campaign, delivered: result.delivered, admin });
    const { delivered, ...rest } = result;
    return NextResponse.json({ ...rest, selected: ids.length, logged });
  } catch (err) {
    console.error('whatsapp campaign failed', err);
    return NextResponse.json({ error: String(err.message || 'Could not send the campaign.').slice(0, 300) }, { status: 502 });
  }
}

/**
 * Record one WhatsAppCampaignSend per lawyer whose number the gateway took.
 * Two lawyers sharing a number are both logged: the one message reached both
 * records. Never throws — a failed log must not turn a sent campaign into an
 * error the admin would retry, messaging everyone twice.
 */
async function logSends({ lawyers, campaign, delivered, admin }) {
  if (!delivered?.length) return 0;
  const went = new Set(delivered);
  const sentAt = new Date();
  const docs = lawyers
    .map((a) => ({ a, phone: toWhatsAppNumber(a.phone) }))
    .filter(({ phone }) => phone && went.has(phone))
    .map(({ a, phone }) => ({ advocate: a._id, campaign, phone, sentAt, sentBy: admin?.email || '' }));
  try {
    if (docs.length) await WhatsAppCampaignSend.insertMany(docs, { ordered: false });
    return docs.length;
  } catch (err) {
    console.error('could not log whatsapp campaign sends', err);
    return 0;
  }
}
