import mongoose from 'mongoose';

/**
 * WhatsAppMessage — one message in a WhatsApp conversation with Justiceland's
 * business number, either direction.
 *
 * Inbound messages arrive from Limbu's webhook (/api/webhooks/whatsapp);
 * outbound ones are written when an admin replies from /admin/whatsapp. A
 * conversation is simply every message sharing a `phone`, so there is no
 * separate thread document to keep in step.
 *
 * `wamid` is WhatsApp's own message id. It is unique, which is what makes a
 * webhook retry harmless: the second delivery of the same message is an
 * upsert onto the first, not a duplicate bubble in the chat.
 */
const { Schema } = mongoose;

const WhatsAppMessageSchema = new Schema(
  {
    /** Country code + digits, no plus — '919876543210'. */
    phone: { type: String, required: true, index: true },
    /** The WhatsApp profile name, as the sender has set it. */
    contactName: { type: String, default: '' },

    direction: { type: String, enum: ['in', 'out'], required: true },
    /** text, image, audio, video, document, location, button, … */
    type: { type: String, default: 'text' },
    /** The text, or the caption/label for anything that is not text. */
    content: { type: String, default: '' },
    /** A link to the media, when the payload carries one. */
    mediaUrl: { type: String, default: '' },

    wamid: { type: String, default: undefined },
    repliedToWamid: { type: String, default: '' },
    sentAt: { type: Date, default: Date.now, index: true },

    /** Inbound only: whether an admin has opened the conversation since. */
    read: { type: Boolean, default: false },
    /** Outbound only: the admin who sent it. */
    sentBy: { type: String, default: '' },
    /** Outbound only: 'sent' or 'failed', with the gateway's reason. */
    status: { type: String, default: '' },
    error: { type: String, default: '' },

    /** The message object exactly as the webhook delivered it. */
    raw: { type: Schema.Types.Mixed, default: undefined },
  },
  { timestamps: true }
);

WhatsAppMessageSchema.index({ wamid: 1 }, { unique: true, sparse: true });
WhatsAppMessageSchema.index({ phone: 1, sentAt: -1 });
WhatsAppMessageSchema.index({ direction: 1, read: 1 });

export default mongoose.models.WhatsAppMessage ||
  mongoose.model('WhatsAppMessage', WhatsAppMessageSchema);
