import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getAdminSession } from '@/lib/admin';
import { connectDB } from '@/lib/db';
import Advocate from '@/models/Advocate';
import { sendWhatsAppCampaign, firstName } from '@/lib/whatsapp';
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
    const result = await sendWhatsAppCampaign({
      campaign,
      recipients: lawyers.map((a) => ({
        phone: a.phone,
        params: fields.map((f) => valueOf(a, f)),
      })),
      media: mediaUrl ? { url: mediaUrl, filename: body.media.filename || 'image' } : undefined,
    });
    return NextResponse.json({ ...result, selected: ids.length });
  } catch (err) {
    console.error('whatsapp campaign failed', err);
    return NextResponse.json({ error: String(err.message || 'Could not send the campaign.').slice(0, 300) }, { status: 502 });
  }
}
