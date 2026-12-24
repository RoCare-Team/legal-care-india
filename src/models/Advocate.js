import mongoose from 'mongoose';

/**
 * Advocate — the single document representing a registered lawyer, their
 * login credentials and their full public profile.
 *
 * `status` controls public visibility:
 *   - 'pending'   : registered, not yet shown publicly
 *   - 'published' : profile complete, visible in the directory
 * `verified` adds the trust badge (reserved for manual/admin verification).
 */
const { Schema } = mongoose;

const EducationSchema = new Schema(
  { degree: String, institute: String, year: String },
  { _id: false }
);
const CredentialSchema = new Schema(
  { title: String, issuer: String, org: String, year: String },
  { _id: false }
);
const TimingSchema = new Schema(
  { day: String, hours: String, open: { type: Boolean, default: true } },
  { _id: false }
);
const GallerySchema = new Schema({ label: String, url: String }, { _id: false });
const ReviewSchema = new Schema(
  {
    author: { type: String, required: true, trim: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    text: { type: String, required: true, trim: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const AdvocateSchema = new Schema(
  {
    // Auth
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // Optional since signing in became a one-time code sent to the mobile
    // number. Accounts created before that still carry their hash and the
    // field is left alone; nothing writes a new one.
    passwordHash: { type: String, default: '' },

    // Password reset via OTP (SHA-256 hash of the 6-digit code + expiry).
    // `resetOtpAttempts` guards against brute-forcing the code.
    resetOtpHash: { type: String, default: null, select: false },
    resetOtpExpires: { type: Date, default: null, select: false },
    resetOtpAttempts: { type: Number, default: 0, select: false },

    // Identity
    name: { type: String, required: true, trim: true },
    // Permanent, unique public ID — the stable key behind every profile URL.
    // Sequential: JUSLD01, JUSLD02, …
    legalCareId: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    // The random `LCI-XXXXXX` this profile was registered under, for the ones
    // that predate the sequential scheme. Kept so their already-indexed URLs
    // still resolve and can be redirected to the current address rather than
    // 404ing. `sparse` because profiles created since have no old id, and
    // without it every one of them would collide on the same missing value.
    legacyLegalCareId: {
      type: String,
      default: undefined,
      unique: true,
      sparse: true,
      uppercase: true,
      trim: true,
    },
    // SEO slug — no longer unique (the legalCareId disambiguates), so two
    // lawyers with the same name can both be "manoj-sharma".
    slug: { type: String, required: true, index: true },
    phone: { type: String, required: true },
    /**
     * The same number as `phone`, reduced to bare 10 digits.
     *
     * `phone` is what a lawyer typed and what a client sees, so it carries
     * whatever they wrote — "+91 98765 43210", "098765 43210". That is no use
     * as a login key, and it is signing in that needs one: the code goes to a
     * number, so the number has to identify exactly one account. Hence a
     * second field that is normalised and unique, rather than rewriting what
     * the lawyer entered.
     *
     * `sparse` so the accounts that predate it do not all collide on a missing
     * value — they are backfilled, but the index must tolerate the gap.
     */
    phoneNormalized: {
      type: String,
      default: undefined,
      unique: true,
      sparse: true,
      trim: true,
    },

    // Profile basics
    photo: { type: String, default: '' },
    coverImage: { type: String, default: '' },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    experience: { type: Number, default: 0 },
    barCouncilNumber: { type: String, default: '' },
    tagline: { type: String, default: '' },
    about: { type: String, default: '' },

    // Personal details collected at registration. All optional — a lawyer is
    // not blocked from listing for want of a date of birth, and nothing here is
    // shown publicly unless a later change chooses to.
    gender: {
      type: String,
      enum: ['', 'Male', 'Female', 'Other', 'Prefer not to say'],
      default: '',
    },
    dob: { type: Date, default: null },
    // The lawyer's own residential/correspondence address, distinct from
    // `office.address` below, which is where clients are seen.
    address: { type: String, default: '' },
    pincode: { type: String, default: '' },

    // Enrolment details. `barCouncilNumber` above is the number itself; these
    // say which Bar Council issued it and when.
    barCouncilState: { type: String, default: '' },
    enrollmentDate: { type: Date, default: null },

    // How the lawyer describes their standing and where they work from.
    designation: { type: String, default: '' },
    chamberName: { type: String, default: '' },
    // 'Independent' | 'Law Firm' | 'Chamber' | 'Corporate / In-house' — kept as
    // a plain string rather than an enum so the option list can grow without a
    // migration.
    practiceMode: { type: String, default: '' },

    specializations: { type: [String], default: [] },
    subSpecializations: { type: [String], default: [] },
    languages: { type: [String], default: [] },

    // Courts the lawyer practises in (e.g. High Court, District Court).
    courts: { type: [String], default: [] },
    // Every city the lawyer serves. `city` above is their primary/base city;
    // this is the full list shown on the profile ("Practises in ...").
    practiceCities: { type: [String], default: [] },

    consultationFee: { type: Number, default: 0 },

    // ── Per-minute consultation rates ────────────────────────────────────
    // What the lawyer charges for each minute of a live session, set by them
    // and billed on the minutes actually used. 0 ⇒ they don't offer that
    // channel at all.
    //
    // These replace the fixed { minutes, price } plan lists below, which are
    // kept only so documents saved before the change still price correctly —
    // `advocateRate()` converts them on read. Nothing writes them any more.
    chatRate: { type: Number, default: 0, min: 0 },
    audioRate: { type: Number, default: 0, min: 0 },
    videoRate: { type: Number, default: 0, min: 0 },

    // ── Bookable slots ───────────────────────────────────────────────────
    // What the lawyer charges for a 10, 30 or 60 minute booking, keyed by the
    // number of minutes. A missing or zero entry means they have not set one
    // and the platform default applies — see constants/consultationSlots, and
    // note that a slot is a ceiling on the charge, not the charge itself: the
    // session still bills the minutes it actually ran.
    //
    // A Map rather than three fields so a fourth slot length needs no
    // migration, and one price per slot rather than one per channel — the
    // directory card quotes "10 min ₹200 · 30 min ₹500" and a lawyer with nine
    // different figures could not be summarised in a line.
    slotPrices: { type: Map, of: Number, default: undefined },

    // Live-chat consultation plans the lawyer defines themselves — both the
    // duration and the price. Empty ⇒ they don't offer live chat.
    consultationPlans: {
      type: [
        new Schema(
          {
            minutes: { type: Number, required: true, min: 1 },
            price: { type: Number, required: true, min: 1 },
          },
          { _id: false }
        ),
      ],
      default: [],
    },

    // Video-call plans — priced separately from live chat, since a video
    // consultation costs the lawyer more of their attention. Empty ⇒ no video.
    videoPlans: {
      type: [
        new Schema(
          {
            minutes: { type: Number, required: true, min: 1 },
            price: { type: Number, required: true, min: 1 },
          },
          { _id: false }
        ),
      ],
      default: [],
    },

    // Audio-call plans — the lawyer's own rates for a voice consultation,
    // priced separately again. Empty ⇒ they don't take audio calls.
    audioPlans: {
      type: [
        new Schema(
          {
            minutes: { type: Number, required: true, min: 1 },
            price: { type: Number, required: true, min: 1 },
          },
          { _id: false }
        ),
      ],
      default: [],
    },

    office: {
      name: { type: String, default: '' },
      address: { type: String, default: '' },
      area: { type: String, default: '' },
      pincode: { type: String, default: '' },
      mapQuery: { type: String, default: '' },
      // Geocoded office coordinates (from the address/pincode via OpenStreetMap).
      // Powers the "lawyers near me" distance filter. null ⇒ not yet located.
      location: {
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
      },
    },
    // A second place clients are seen, for advocates who also practise from
    // home. Not geocoded — `office` remains the address "near me" searches
    // rank on; this is shown on the profile as an additional location.
    residence: {
      practises: { type: Boolean, default: false },
      address: { type: String, default: '' },
      pincode: { type: String, default: '' },
    },
    timing: { type: [TimingSchema], default: [] },

    // When a lawyer usually takes live consultations — shown on the profile
    // as "Usually online" and on their own dashboard next to the actual
    // Online/Offline switch. Informational only: it never flips `available`
    // by itself, so it can never disagree with the switch the lawyer is
    // actually looking at. Same row shape as `timing` on purpose, so the one
    // day-and-hours picker (OfficeTimingRow) edits both.
    availabilitySchedule: { type: [TimingSchema], default: [] },

    // Which IANA zone `availabilitySchedule`'s clock times are in. Every
    // lawyer we have signed up so far practises in India, hence the default —
    // but a schedule of plain "10:00 PM"s means nothing without saying which
    // 10pm, so this travels with it rather than being assumed.
    timezone: { type: String, default: 'Asia/Kolkata', trim: true },

    contact: {
      phone: { type: String, default: '' },
      whatsapp: { type: String, default: '' },
      email: { type: String, default: '' },
    },
    social: {
      linkedin: { type: String, default: '' },
      website: { type: String, default: '' },
      facebook: { type: String, default: '' },
      twitter: { type: String, default: '' },
    },

    education: { type: [EducationSchema], default: [] },
    certificates: { type: [CredentialSchema], default: [] },
    awards: { type: [CredentialSchema], default: [] },
    gallery: { type: [GallerySchema], default: [] },

    // Ratings — derived from reviewsList whenever a review is added.
    rating: { type: Number, default: 0 },
    reviews: { type: Number, default: 0 },
    reviewsList: { type: [ReviewSchema], default: [] },

    // How many times this lawyer has generated a profile-photo avatar with AI
    // (Professional plan and above). Capped at MAX_AI_AVATARS
    // (constants/avatarAi.js) in the avatar route — kept here rather than
    // computed, since a generation costs real money and the count has to
    // survive a plan that later lapses.
    aiAvatarCount: { type: Number, default: 0 },

    // Practice highlights shown on the profile (entered by the lawyer).
    metrics: {
      cases: { type: Number, default: 0 },
      // Of `cases`. `successRate` is derived from the two and never sent.
      casesWon: { type: Number, default: 0 },
      clients: { type: Number, default: 0 },
      successRate: { type: Number, default: 0 },
      // Total value of the matters handled, in rupees — recoveries negotiated,
      // deals closed, claims settled. Optional like the rest of this group;
      // 0 hides it rather than printing "₹0" as though nothing has been done.
      cashHandled: { type: Number, default: 0 },
    },

    // Presence — bumped by the lawyer's call listener while they have the
    // site open. Recent `lastSeenAt` ⇒ available to take live consultations.
    lastSeenAt: { type: Date, default: null },

    // Manual availability switch the lawyer flips in their dashboard. When
    // off (the default) they show as "Offline" everywhere and can't be booked,
    // regardless of whether they have the site open.
    available: { type: Boolean, default: false },

    // Earnings wallet — what the lawyer can withdraw. Credited with their share
    // of each paid consultation (after JusticeLand's commission), debited when
    // they request a payout.
    walletBalance: { type: Number, default: 0, min: 0 },
    walletTransactions: {
      type: [
        new Schema(
          {
            type: { type: String, enum: ['credit', 'debit'], default: 'credit' },
            amount: { type: Number, required: true, min: 0 },
            note: { type: String, default: '' },
            // 'earning' | 'commission_adjustment' | 'payout' | 'payout_refund'
            // (empty on lines written before these existed).
            kind: { type: String, default: '' },
            // For an earning: what the client paid, and the commission kept.
            gross: { type: Number, default: 0 },
            commission: { type: Number, default: 0 },
            payoutId: { type: Schema.Types.ObjectId, ref: 'Payout', default: null },
            createdAt: { type: Date, default: Date.now },
          },
          { _id: true }
        ),
      ],
      default: [],
    },

    // When the one-time commission on balances earned before commission
    // existed was taken. Null until it has been — see lib/payouts.
    commissionAppliedAt: { type: Date, default: null },

    // The payout currently waiting on an admin, if any. One at a time, and
    // enforced in the update that creates it.
    openPayoutId: { type: Schema.Types.ObjectId, ref: 'Payout', default: null },

    // Where payouts go. The account number is sealed (lib/secretBox); only the
    // last four digits are ever sent to the lawyer's browser.
    bankAccounts: {
      type: [
        new Schema(
          {
            holderName: { type: String, required: true, trim: true },
            bankName: { type: String, default: '', trim: true },
            ifsc: { type: String, required: true, uppercase: true, trim: true },
            accountType: { type: String, enum: ['savings', 'current'], default: 'savings' },
            accountLast4: { type: String, default: '' },
            accountNumberEnc: { type: String, required: true },
            // PAN the payouts are reported under. Optional (the web form does
            // not ask for it); sealed like the account number, last four shown.
            panEnc: { type: String, default: '' },
            panLast4: { type: String, default: '' },
            isPrimary: { type: Boolean, default: false },
            createdAt: { type: Date, default: Date.now },
          },
          { _id: true }
        ),
      ],
      default: [],
    },

    // Visibility
    status: { type: String, enum: ['pending', 'published'], default: 'published' },
    verified: { type: Boolean, default: false },

    // Firebase Cloud Messaging registration tokens — one per device this
    // lawyer has signed into the app on, so a push (a new request, an
    // incoming call) reaches them whether or not the app is open. A list
    // rather than one token because a lawyer's phone and tablet are both
    // real devices; sending to all of them is not a bug. Pruned as tokens
    // are reported dead — see lib/push.js.
    fcmTokens: { type: [String], default: [] },

    // ── Membership ─────────────────────────────────────────────────────────
    // What the lawyer is paying for: how much of their practice they may list,
    // and where they sit in a search. See constants/membershipPlans.
    //
    // The plan is stored with its expiry rather than as a live boolean, and
    // `activePlan()` reads the two together — a membership that has lapsed is
    // Starter from the moment it lapses, with no job to run and no window in
    // which an unpaid listing keeps its placement.
    planId: {
      type: String,
      enum: ['free', 'professional', 'premium'],
      default: 'free',
    },
    planExpiresAt: { type: Date, default: null },

    // Client query credits spent in the current monthly cycle of the plan.
    // `queryCreditCycle` names the cycle (its start date) the count belongs
    // to; a different cycle means the count is stale and starts again from
    // zero. See lib/queryCredits.
    queryCreditCycle: { type: String, default: '' },
    queryCreditsUsed: { type: Number, default: 0, min: 0 },

    // Every membership payment, newest last. Kept on the lawyer because it is
    // their billing history: what they paid, for which plan, and the Razorpay
    // ids that prove it — which is also what makes crediting idempotent when
    // the browser callback and the webhook both report the same payment.
    planPayments: {
      type: [
        new Schema(
          {
            planId: { type: String, required: true },
            months: { type: Number, default: 12 },
            base: { type: Number, required: true },
            gst: { type: Number, required: true },
            total: { type: Number, required: true },
            razorpayOrderId: { type: String, default: '' },
            razorpayPaymentId: { type: String, default: '' },
            startedAt: { type: Date, default: Date.now },
            expiresAt: { type: Date, required: true },
            // Paid online through Razorpay, or set by hand from the admin
            // panel (an offline payment, a complimentary plan, a correction).
            source: { type: String, enum: ['razorpay', 'admin', 'apple'], default: 'razorpay' },
            // 'grant' gives or extends a plan; 'cancel' ends one early.
            action: { type: String, enum: ['grant', 'cancel'], default: 'grant' },
            grantedBy: { type: String, default: '' },
            note: { type: String, default: '' },
          },
          { _id: true }
        ),
      ],
      default: [],
    },
    // Admin-only notes about this lawyer (call outcomes, what was agreed…),
    // newest last. Never shown to the lawyer or the public: `select: false`
    // keeps them out of every query that does not ask for them by name
    // (`.select('+remarks')`). See AdminRemarks.jsx.
    remarks: {
      type: [
        new Schema(
          {
            text: { type: String, required: true, trim: true, maxlength: 2000 },
            by: { type: String, default: '' },
            createdAt: { type: Date, default: Date.now },
          },
          { _id: true }
        ),
      ],
      default: [],
      select: false,
    },
  },
  { timestamps: true }
);

/**
 * The directory's own query: published lawyers, newest first.
 *
 * Without this the read was a collection scan followed by an in-memory sort of
 * whole documents — and because photographs are stored inline, "whole
 * documents" meant tens of megabytes. MongoDB refuses an in-memory sort past
 * 32 MB, so the directory did not merely get slow as lawyers registered, it
 * started failing outright and every page went blank.
 *
 * The index removes the sort stage rather than making it cheaper, so that
 * ceiling stops applying instead of being pushed a little further away.
 */
AdvocateSchema.index({ status: 1, createdAt: -1 });

export default mongoose.models.Advocate || mongoose.model('Advocate', AdvocateSchema);
