/**
 * What a Justiceland staff member does, as set in Admin → Staff.
 *
 * The key is what the call tracker app receives as `user_type` on login and
 * what the Call Tracker report filters by; the label is what people read.
 */
export const STAFF_ROLES = [
  { key: 'sales', label: 'Sales – Clients', description: 'Calls clients to book consultations and legal services.' },
  { key: 'lawyer_onboarding', label: 'Lawyer Onboarding', description: 'Calls lawyers to register, complete their profile and take a plan.' },
  { key: 'client_support', label: 'Client Support', description: 'Bookings, wallet, refunds and complaints from clients.' },
  { key: 'lawyer_support', label: 'Lawyer Support', description: 'Payouts, profile and app problems for lawyers.' },
  { key: 'verification', label: 'Verification', description: 'Checks lawyers’ Bar Council documents.' },
  { key: 'team_lead', label: 'Team Lead', description: 'Runs a team, reviews its calls and follow-ups.' },
];

export const STAFF_ROLE_KEYS = STAFF_ROLES.map((r) => r.key);
export const DEFAULT_STAFF_ROLE = 'sales';

/** "Lawyer Onboarding" for "lawyer_onboarding"; unknown keys come back as given. */
export function staffRoleLabel(key) {
  return STAFF_ROLES.find((r) => r.key === key)?.label || key || '—';
}
