import mongoose from 'mongoose';

/**
 * WhatsAppCampaignSend — one template campaign sent to one lawyer from the
 * admin panel.
 *
 * Limbu does not tell us which campaign went to whom, so this is the only
 * record of it. The Lawyers page counts these to show how many times a lawyer
 * has had, say, the verification reminder, and the send dialog uses them to
 * warn before the same lawyer is messaged again too soon.
 */
const { Schema } = mongoose;

const WhatsAppCampaignSendSchema = new Schema(
  {
    advocate: { type: Schema.Types.ObjectId, ref: 'Advocate', required: true },
    campaign: { type: String, required: true },
    /** The number it went to, country code + digits ('919876543210'). */
    phone: { type: String, default: '' },
    sentAt: { type: Date, default: Date.now },
    /** The admin who sent it. */
    sentBy: { type: String, default: '' },
    /**
     * 'sent' when the gateway took it. Rows backfilled from Limbu's history
     * carry WhatsApp's own status, and 'failed' ones are not counted as a send.
     */
    status: { type: String, default: 'sent' },
  },
  { versionKey: false }
);

WhatsAppCampaignSendSchema.index({ advocate: 1, campaign: 1, sentAt: -1 });
WhatsAppCampaignSendSchema.index({ campaign: 1, sentAt: -1 });

export default mongoose.models.WhatsAppCampaignSend ||
  mongoose.model('WhatsAppCampaignSend', WhatsAppCampaignSendSchema);
