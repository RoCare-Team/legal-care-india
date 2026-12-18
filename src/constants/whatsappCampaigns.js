/**
 * The WhatsApp campaigns the admin panel knows how to fill.
 *
 * Each template on Meta takes its variables by position ({{1}}, {{2}}, …), so
 * the server has to know, per campaign, what goes in each slot. `params` lists
 * them in order:
 *   'name'   — the lawyer's first name ("there" for unnamed accounts)
 *   'phone'  — their 10-digit mobile, as it reads in the message
 *   'reason' — free text the admin types in the send dialog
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
];

/** The fields a campaign takes, in template order. */
export function campaignParams(id) {
  return WHATSAPP_CAMPAIGNS.find((c) => c.id === id)?.params || ['name'];
}
