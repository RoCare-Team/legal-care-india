/**
 * The WhatsApp campaigns the admin panel knows how to fill.
 *
 * Each template on Meta takes its variables by position ({{1}}, {{2}}, …), so
 * the server has to know, per campaign, what goes in each slot. `params` lists
 * them in order:
 *   'name'   — the lawyer's first name ("there" for unnamed accounts)
 *   'phone'  — their 10-digit mobile, as it reads in the message
 *   'reason' — free text the admin types in the send dialog
 *   'deadline' — a date `deadlineDays` from the day it is sent, e.g. "20 Dec 2026"
 *   'link'   — the campaign's fixed `link`, for templates that put a URL in the body
 *
 * A campaign not listed here is still sendable by typing its name; it is
 * treated as taking the first name only, which is what every campaign sent from
 * this panel took before this list existed.
 *
 * Shared by the dialog (to know which fields to show) and the API route (to
 * build the values), so the two cannot disagree.
 */
export const WHATSAPP_CAMPAIGNS = [
  {
    id: 'app_updates_lawyer',
    label: 'App update announcement',
    params: ['name'],
    image: true,
  },
  {
    id: 'contact_followup',
    label: 'Contact follow-up',
    params: ['name', 'phone', 'reason'],
    reasonHint: 'your profile verification',
    preview:
      'Hello {name}, This is the Justiceland team. We tried to reach you on your registered number {phone} regarding {reason}. …',
  },
  {
    id: 'lawyer_verification_reminder',
    label: 'Verification reminder (verify or account removed)',
    params: ['name', 'phone', 'deadline', 'link'],
    deadlineDays: 2,
    link: 'https://www.justiceland.online/setup',
    preview:
      'Hello {name}, Your Justiceland lawyer account registered with mobile number {phone} is currently pending verification. Please complete your profile and account verification by {deadline}. … Complete your verification here: {link}',
  },
  {
    // Plan details for a lawyer who asked about them (on a call or in chat).
    // Text-only template, so no header image.
    id: 'copy_of_copy_of_berifo_2',
    label: 'Membership plans (Silver / Gold details)',
    params: ['name', 'link'],
    link: 'https://www.justiceland.online/pricing',
    preview:
      'Hello {name}, As per your request, the subscription details for your Justiceland lawyer profile are provided below: Silver Plan – ₹2,818/year (access to 10 client queries per month) … Gold Plan – ₹7,066/year (access to 25 client queries per month) … Requested subscription details: {link}',
  },
];

/**
 * The date a deadline campaign names, as WhatsApp will show it. Counted from
 * today in India, since that is the calendar the lawyer is reading it in.
 */
export function deadlineDate(id, from = new Date()) {
  const days = WHATSAPP_CAMPAIGNS.find((c) => c.id === id)?.deadlineDays ?? 2;
  return new Date(from.getTime() + days * 86_400_000).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
  });
}

/** The Silver / Gold plan details — what the Lawyers page's "Send plans" button sends. */
export const MEMBERSHIP_PLANS_CAMPAIGN = 'copy_of_copy_of_berifo_2';

/** The verification reminder — what the Lawyers page's reminder buttons send. */
export const VERIFICATION_REMINDER = 'lawyer_verification_reminder';

/** The fixed link a campaign puts in its body, or ''. */
export function campaignLink(id) {
  return WHATSAPP_CAMPAIGNS.find((c) => c.id === id)?.link || '';
}

/** The fields a campaign takes, in template order. */
export function campaignParams(id) {
  return WHATSAPP_CAMPAIGNS.find((c) => c.id === id)?.params || ['name'];
}
