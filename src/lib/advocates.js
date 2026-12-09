import mongoose from 'mongoose';
import { unstable_cache } from 'next/cache';
import { ADVOCATES } from '@/data/advocates';
import { connectDB } from '@/lib/db';
import { advocateRate } from '@/constants/callRates';
import Advocate from '@/models/Advocate';
import { slugify } from '@/utils/slugify';
import { advocateProfilePath, parseAdvocateParam } from '@/utils/advocateUrl';
import { inPersonOffer } from '@/utils/officeTiming';
import { sortAdvocates } from '@/lib/advocateSearch';

/**
 * Public lawyer reads are cached and tagged so pages can render statically
 * (ISR) instead of hitting MongoDB on every request. The cache is invalidated
 * the moment a lawyer registers or edits their profile via
 * `revalidateTag(ADVOCATES_TAG)`, so new records still appear immediately.
 */
export const ADVOCATES_TAG = 'advocates';
const CACHE_TTL = 3600; // seconds — safety refresh; writes invalidate sooner

/**
 * Lawyer data-access layer.
 *
 * The homepage/listing only need the lean records in `src/data/advocates.js`.
 * The public profile needs a rich, fully-populated lawyer. Rather than bloat
 * the source data with dozens of fields per record, we derive the extended
 * profile deterministically here (stable across renders — no Math.random),
 * merging any real overrides present on the base record.
 *
 * Swap this module for real API calls later; components stay untouched.
 */

/**
 * Convert a Mongoose lean document into a plain, JSON-safe object.
 * `.lean()` still leaves non-plain values (ObjectId, Buffer, Date) that
 * Next.js refuses to pass from a Server to a Client Component. Round-tripping
 * through JSON turns ObjectId → string, Date → ISO string, etc.
 */
function serialize(doc) {
  return JSON.parse(JSON.stringify(doc));
}

/** Deterministic small integer from a string — keeps SSR/CSR output stable. */
function hash(value = '') {
  let h = 0;
  for (let i = 0; i < value.length; i += 1) {
    h = (h * 31 + value.charCodeAt(i)) >>> 0;
  }
  return h;
}

/** Pick a stable element from `list` based on `seed`. */
function pick(list, seed) {
  return list[seed % list.length];
}


const OFFICE_AREAS = [
  'Connaught Place', 'Bandra West', 'MG Road', 'Banjara Hills', 'T. Nagar',
  'Civil Lines', 'Sector 17', 'C-Scheme', 'Salt Lake', 'Gomti Nagar',
];

const EDUCATION_POOL = [
  { degree: 'LL.M. (Constitutional Law)', institute: 'National Law School of India University', year: 2012 },
  { degree: 'LL.B.', institute: 'Faculty of Law, University of Delhi', year: 2009 },
  { degree: 'B.A. LL.B. (Hons.)', institute: 'NALSAR University of Law', year: 2010 },
  { degree: 'LL.M. (Corporate Law)', institute: 'Government Law College, Mumbai', year: 2013 },
  { degree: 'Diploma in Cyber Law', institute: 'Asian School of Cyber Laws', year: 2015 },
];

const AWARDS_POOL = [
  { title: 'Best Advocate of the Year', org: 'District Bar Association', year: 2022 },
  { title: 'Pro Bono Excellence Award', org: 'State Legal Services Authority', year: 2021 },
  { title: 'Young Achiever in Law', org: 'Legal Era Awards', year: 2019 },
  { title: 'Client Choice Award', org: 'Justiceland', year: 2023 },
];

const CERTIFICATES_POOL = [
  { title: 'Certified Mediator', issuer: 'Indian Institute of Arbitration & Mediation', year: 2018 },
  { title: 'Advanced Advocacy Training', issuer: 'Bar Council of India', year: 2017 },
  { title: 'Certificate in Company Law', issuer: 'ICSI', year: 2016 },
];

/** Human-friendly "time ago" label from an ISO date string. */
function timeAgo(iso) {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  const secs = Math.max(0, Math.floor((Date.now() - then) / 1000));
  const units = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [name, size] of units) {
    const n = Math.floor(secs / size);
    if (n >= 1) return `${n} ${name}${n > 1 ? 's' : ''} ago`;
  }
  return 'just now';
}

/** Build the fixed FAQ block, lightly personalised. */
function buildFaqs(a) {
  const service = a.specializations?.[0] || 'legal';
  return [
    {
      q: `What types of cases does ${a.name} handle?`,
      a: `${a.name} primarily handles ${a.specializations?.join(', ') || 'a range of legal'} matters, with ${a.experience}+ years of courtroom and advisory experience.`,
    },
    {
      q: 'How can I book a consultation?',
      a: 'You can call, message on WhatsApp, or email directly using the contact options on this profile. Online booking is coming soon.',
    },
    {
      q: 'What is the consultation fee?',
      // A lawyer who has not set a fee has no figure to quote. "₹0" read as a
      // free consultation — on the profile and, worse, inside the FAQ structured
      // data this page hands to search engines.
      a: a.consultationFee > 0
        ? `The standard consultation fee is ₹${Number(a.consultationFee).toLocaleString('en-IN')}. Fees for representation vary by the complexity of your ${service.toLowerCase()} matter.`
        : `${a.name} has not published a standard consultation fee. Ask directly using the contact options on this profile — fees for representation vary by the complexity of your ${service.toLowerCase()} matter.`,
    },
    {
      q: 'Which languages can I communicate in?',
      a: `${a.name} can consult in ${a.languages?.join(', ') || 'English'}.`,
    },
  ];
}

/** Deterministic office timings. */
const OFFICE_TIMING = [
  { day: 'Monday – Friday', hours: '10:00 AM – 7:00 PM', open: true },
  { day: 'Saturday', hours: '10:00 AM – 3:00 PM', open: true },
  { day: 'Sunday', hours: 'By appointment', open: false },
];

/**
 * Enrich a lean lawyer record into a full public profile.
 * @param {object} a base lawyer record
 */
export function buildAdvocateProfile(a) {
  // The account's own credential never leaves this function. Everything built
  // here is handed to client components and to /api/advocates/nearby, so a
  // field spread through `...a` below ends up in public HTML — and a bcrypt
  // hash published beside the name it belongs to is an offline attack anyone
  // can run at their leisure. Nothing needs it here: the login route reads the
  // Advocate document straight from Mongo.
  // eslint-disable-next-line no-unused-vars
  const { passwordHash, ...rest } = a;
  a = rest;

  const seed = hash(a.slug);
  const initials = a.name.replace(/^Adv\.?\s*/, '').charAt(0).toUpperCase();
  const area = pick(OFFICE_AREAS, seed);
  const phone = `+91 ${90000 + (seed % 9999)} ${String(10000 + (seed % 89999))}`;

  // Real client reviews (newest first) + derived aggregate rating.
  const reviewsList = (a.reviewsList || [])
    .filter((r) => r && r.text && r.rating)
    .map((r) => ({
      id: r._id || r.id,
      author: r.author,
      rating: r.rating,
      text: r.text,
      date: timeAgo(r.createdAt),
      createdAt: r.createdAt,
    }))
    .sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt));
  const reviewsCount = reviewsList.length;
  const avgRating = reviewsCount
    ? Math.round((reviewsList.reduce((s, r) => s + r.rating, 0) / reviewsCount) * 10) / 10
    : 0;

  return {
    ...a,
    legalCareId: a.legalCareId || '',
    profilePath: advocateProfilePath(a),
    // Manual availability switch (defaults to offline for older records).
    available: Boolean(a.available),
    // Note: there is deliberately no server-rendered `online` here. These reads
    // are ISR-cached, so any "reachable right now" computed at this point is
    // frozen into the cache and would keep showing a stale green badge for the
    // whole cache window. Live status comes from /api/presence via
    // PresenceProvider, which is the only source the badges trust.
    // Per-minute rates per live channel (0 ⇒ that channel is not offered).
    chatRate: a.chatRate || 0,
    audioRate: a.audioRate || 0,
    videoRate: a.videoRate || 0,
    // The fixed plans these replaced, still carried so a lawyer who hasn't
    // saved a rate yet is priced from their old ones rather than reading ₹0.
    consultationPlans: a.consultationPlans || [],
    // Video-call rates, priced separately (empty ⇒ video not offered).
    videoPlans: a.videoPlans || [],
    // Audio-call rates, priced separately (empty ⇒ audio calls not offered).
    audioPlans: a.audioPlans || [],
    rating: avgRating,
    reviews: reviewsCount,
    reviewsList,
    initials,
    coverImage: a.coverImage || '',
    // Never invented. A bar council number is a real credential a visitor may
    // check against the roll, so an advocate who has not supplied one shows
    // nothing rather than a plausible-looking string.
    barCouncilNumber: a.barCouncilNumber || '',
    about:
      a.about ||
      `${a.name} is a ${a.verified ? 'verified ' : ''}lawyer based in ${a.city}, ${a.state}, with over ${a.experience} years of experience in ${a.specializations?.join(', ') || 'multiple areas of law'}. Known for a client-first approach, ${a.name.split(' ')[1] || 'the lawyer'} combines deep courtroom experience with clear, practical advice — helping individuals and businesses navigate complex legal matters with confidence.`,
    legalServices: (a.specializations || []).map((name) => ({
      name,
      slug: slugify(name),
    })),
    office: a.office || {
      name: `${a.name.replace(/^Adv\.?\s*/, '').split(' ')[0]} Legal Chambers`,
      area,
      address: `${100 + (seed % 400)}, ${area}, ${a.city}, ${a.state}`,
      pincode: String(110000 + (seed % 800000)),
      mapQuery: `${area}, ${a.city}, ${a.state}`,
    },
    timing: a.timing || OFFICE_TIMING,
    // Read from the lawyer's own record, before the display fallbacks above:
    // a visit can only be booked against a real office and real hours.
    inPerson: inPersonOffer(a).available,
    // Unlike the office timing above, never invented: this is "usually online
    // for a live consultation", and a client who tries at a made-up hour and
    // finds no one is worse off than one told nothing at all.
    availabilitySchedule: a.availabilitySchedule || [],
    timezone: a.timezone || 'Asia/Kolkata',
    contact: a.contact || {
      phone,
      whatsapp: phone.replace(/[^0-9]/g, ''),
      email: `${a.slug.replace(/-/g, '.')}@justiceland.online`,
    },
    social: a.social || {
      linkedin: `https://linkedin.com/in/${a.slug}`,
      website: `https://${a.slug}.example.in`,
    },
    education: a.education || [pick(EDUCATION_POOL, seed), pick(EDUCATION_POOL, seed + 3)],
    certificates: a.certificates || [pick(CERTIFICATES_POOL, seed), pick(CERTIFICATES_POOL, seed + 1)],
    awards: a.awards || [pick(AWARDS_POOL, seed), pick(AWARDS_POOL, seed + 2)],
    gallery:
      a.gallery ||
      Array.from({ length: 6 }, (_, i) => ({
        id: `${a.slug}-img-${i}`,
        label: ['Reception', 'Meeting Room', 'Library', 'Cabin', 'Waiting Area', 'Entrance'][i],
      })),
    faqs: a.faqs || buildFaqs(a),
    // Real practice highlights entered by the lawyer (0 when not provided).
    metrics: {
      cases: a.metrics?.cases || 0,
      clients: a.metrics?.clients || 0,
      successRate: a.metrics?.successRate || 0,
      cashHandled: a.metrics?.cashHandled || 0,
    },
  };
}

/**
 * Fields that belong to the account, not to the public profile.
 *
 * `buildAdvocateProfile` spreads the whole document, and it serves two very
 * different readers: the lawyer's own dashboard, which needs their email, wallet
 * and plan payments, and every public page and API, which must never show them.
 * The directory used to publish all of it — every lawyer's email, login phone,
 * date of birth, home address, wallet balance and transactions, and the hash of
 * their password-reset code — inside the HTML of /lawyers, readable with View
 * Source. The public readers now run their records through
 * `toPublicAdvocate`; `getAdvocateById`, which only the lawyer's own
 * dashboard and the admin use, does not.
 *
 * `contact` stays: it is the phone, WhatsApp and email the lawyer chose to
 * publish on their profile, which is a different thing from the phone they log
 * in with.
 */
const PRIVATE_FIELDS = [
  'email',
  'phone',
  'phoneNormalized',
  'resetOtpHash',
  'resetOtpExpires',
  'resetOtpAttempts',
  'dob',
  'address',
  'pincode',
  'residence',
  'walletBalance',
  'walletTransactions',
  'planPayments',
  'bankAccounts',
  'openPayoutId',
  'commissionAppliedAt',
  'queryCreditCycle',
  'queryCreditsUsed',
  '__v',
];

/**
 * A profile with the account-only fields removed, and its rates worked out.
 *
 * The three rates are resolved here rather than left raw because this is the
 * seam every public reader passes through and the lawyer's own dashboard does
 * not. A lawyer who priced their time as slots ("₹500 for thirty minutes")
 * therefore shows ₹17/min on their card, on their profile and in the app,
 * while the editing form they own still shows the empty field they actually
 * left empty — and nothing is written to their record behind their back.
 *
 * It is also the figure the booking route bills at: `advocateRate` is what
 * both use, so what a client is quoted and what they are charged cannot drift.
 *
 * Never mutates its input.
 */
export function toPublicAdvocate(profile) {
  if (!profile) return profile;
  const out = { ...profile };
  for (const key of PRIVATE_FIELDS) delete out[key];
  // A stored link back to our own photo route is not a photograph — the 31 Oct
  // restore left those where the images were lost. Shown, it is a broken
  // image; empty, the profile shows the lawyer's initial.
  if (String(out.photo || '').startsWith('/api/advocates/')) out.photo = '';

  out.chatRate = advocateRate(profile, 'chat');
  out.audioRate = advocateRate(profile, 'audio');
  out.videoRate = advocateRate(profile, 'video');
  return out;
}

/**
 * The cached readers below deliberately DO NOT swallow DB errors: if the read
 * throws (e.g. MongoDB is temporarily unreachable), unstable_cache does not
 * cache anything and rethrows. The thin public wrappers catch that and return
 * the static fallback WITHOUT caching it — so once the DB recovers, the very
 * next request fetches fresh data instead of serving a stale empty list.
 * A successful-but-empty result is still cached (it's a real "no lawyers").
 */
/**
 * The URL a lawyer's photograph is served from.
 *
 * The list hands out this path instead of the image itself — see below for why.
 * Same-origin, so it needs no entry in next.config's remotePatterns.
 *
 * The photo route is cached for a year as immutable, so the URL has to change
 * when the photograph does: `v` is the profile's last-saved time. Without it a
 * lawyer who changed their photo kept seeing — and showing every client — the
 * old one, from their browser, the app and the CDN alike, while the database
 * held the new one.
 *
 * @param {string} id
 * @param {string|Date} [version]  the profile's `updatedAt`
 */
export function advocatePhotoUrl(id, version) {
  const v = version ? new Date(version).getTime() : 0;
  return `/api/advocates/${String(id)}/photo${v ? `?v=${v}` : ''}`;
}

/**
 * Every published lawyer, for the directory and the home page bands.
 *
 * The three image fields are deliberately left in the database. Photographs are
 * stored inline as base64 data URIs, and across the published set they are
 * 21.8 MB of the collection's 22.3 MB — `gallery` alone is 8.6 MB, `photo` 8.0,
 * `coverImage` 5.2. Reading them all to render a list of names was survivable
 * at twenty lawyers and fatal at 286: each request pulled 22 MB, `serialize`
 * copied it, `buildAdvocateProfile` spread it twice more, and the cache
 * serialised the result again — a few hundred megabytes per call, for pages
 * that show a 68-pixel avatar. Every route that called this stopped answering
 * at all.
 *
 * Excluding them takes the read from 22.3 MB to about half a megabyte. The
 * avatar is not lost: `photo` comes back as the URL of a route that serves that
 * one lawyer's image, which the browser then caches per lawyer rather than
 * re-downloading inside every list payload.
 *
 * Single-lawyer reads below are untouched and still return the stored image —
 * the lawyer's own edit form round-trips that value back on save, and handing
 * it a URL would overwrite the photograph with a link to itself.
 */
const _getAllAdvocates = unstable_cache(
  async () => {
    await connectDB();
    // Stage order is load-bearing, not stylistic. The images have to be
    // dropped BEFORE the sort: MongoDB sorts in memory and refuses at 32 MB,
    // and sorting whole documents hit that ceiling the moment the directory
    // passed roughly 400 lawyers at ~78 KB each. The aggregation then failed,
    // the catch below swallowed it, and every page quietly showed no lawyers
    // at all. Sorting the trimmed documents is about 1.5 KB each, so the same
    // ceiling is now thousands of lawyers away instead of a few dozen.
    const rows = await Advocate.aggregate([
      { $match: { status: 'published' } },
      // Whether there is a photograph, without reading it: a lawyer with none
      // must come back with an empty `photo` so the card falls back to their
      // initials rather than pointing at an image that 404s. This reads
      // `photo`, so it has to come before the stage that drops it. Only an
      // actual image counts — a stored link back to the photo route (left by
      // the 31 Oct restore, whose images were lost) is no photograph at all.
      {
        $addFields: {
          hasPhoto: { $regexMatch: { input: { $ifNull: ['$photo', ''] }, regex: '^(data:image/|https?://)' } },
        },
      },
      { $project: { photo: 0, coverImage: 0, gallery: 0, passwordHash: 0 } },
      // Newest first as the tie-break under the ranking below.
      { $sort: { createdAt: -1 } },
    ]);

    const list = rows.map((r) => {
      const profile = toPublicAdvocate(buildAdvocateProfile(serialize(r)));
      profile.photo = r.hasPhoto ? advocatePhotoUrl(r._id, r.updatedAt) : '';
      return profile;
    });
    // The directory's standard order: paid plans first, then the relevance
    // score (reviews, experience, photo) — the same ranking the pages apply,
    // so the home band's first twelve are the best twelve.
    return sortAdvocates(list, 'relevance');
  },
  // v5: plan + relevance order; a new key so lists cached before that are not
  // served after a deploy.
  ['all-advocates-public-v5'],
  { revalidate: CACHE_TTL, tags: [ADVOCATES_TAG] }
);

/**
 * All lean lawyer records.
 *
 * The fallback is `src/data/advocates.js`, which is empty — the seed records
 * were removed once real lawyers registered. So this catch is not a graceful
 * degrade: it is the whole directory going blank, on every page, behind an
 * HTTP 200. That is precisely how a broken aggregation went unnoticed here for
 * a day; the old message blamed MongoDB while MongoDB was answering every
 * other query on the site.
 *
 * So it shouts, and it says what actually happened. Whatever reads this still
 * gets an array and still renders — a lawyer directory should not 500 because
 * one query is sick — but nobody should have to guess again.
 */
export async function getAllAdvocates() {
  try {
    return await _getAllAdvocates();
  } catch (err) {
    console.error(
      `getAllAdvocates FAILED — the directory will render EMPTY (${ADVOCATES.length} static fallback records). ` +
        'This is not necessarily a connection problem; check the error before assuming the database is down.',
      err
    );
    return ADVOCATES;
  }
}

const _getAdvocateBySlug = unstable_cache(
  async (slug) => {
    await connectDB();
    const advocate = await Advocate.findOne({ slug }).lean();
    return advocate ? toPublicAdvocate(buildAdvocateProfile(serialize(advocate))) : null;
  },
  ['advocate-by-slug-public-v3'],
  { revalidate: CACHE_TTL, tags: [ADVOCATES_TAG] }
);

/**
 * Full profile for a legacy slug lookup, or null. Only used to redirect old
 * slug-only URLs — the primary key is now the Justiceland ID.
 */
export async function getAdvocateBySlug(slug) {
  try {
    return await _getAdvocateBySlug(slug);
  } catch (err) {
    console.warn('getAdvocateBySlug: MongoDB unavailable, falling back to static record', err);
    const base = ADVOCATES.find((a) => a.slug === slug);
    return base ? toPublicAdvocate(buildAdvocateProfile(base)) : null;
  }
}

const _getAdvocateByLegalCareId = unstable_cache(
  async (legalCareId) => {
    await connectDB();
    const advocate = await Advocate.findOne({ legalCareId }).lean();
    return advocate ? toPublicAdvocate(buildAdvocateProfile(serialize(advocate))) : null;
  },
  ['advocate-by-lci-public-v3'],
  { revalidate: CACHE_TTL, tags: [ADVOCATES_TAG] }
);

/** Full profile for a permanent Justiceland ID, or null. */
export async function getAdvocateByLegalCareId(legalCareId) {
  try {
    return await _getAdvocateByLegalCareId(legalCareId);
  } catch (err) {
    console.warn('getAdvocateByLegalCareId: MongoDB unavailable', err);
    const base = ADVOCATES.find((a) => a.legalCareId === legalCareId);
    return base ? toPublicAdvocate(buildAdvocateProfile(base)) : null;
  }
}

/**
 * Resolve a lawyer from a public `[slug]` route param.
 *
 * The param can be any of the three shapes a profile link has ever had — the
 * canonical `manoj-sharma-jusld07`, a bare `JUSLD07`, or a pre-sequential
 * `manoj-sharma-lci-8kq9pm` — because all three are indexed and shared, and a
 * link that used to work should keep working.
 *
 * Resolution is not the same thing as permission: an unpublished profile
 * resolves here so the caller can tell "no such lawyer" apart from "not
 * approved yet". Both the public page and GET /api/advocates/<param> then
 * refuse anything that is not published, and the page additionally redirects a
 * non-canonical param to the canonical one.
 *
 * @param {string} param
 * @returns {Promise<object|null>}
 */
export async function resolveAdvocateByParam(param) {
  const value = String(param || '');
  const { legalCareId, legacyLegalCareId } = parseAdvocateParam(value);
  if (legalCareId) return getAdvocateByLegalCareId(legalCareId);
  if (legacyLegalCareId) return getAdvocateByLegacyId(legacyLegalCareId);
  // A bare Justiceland ID — how the app addresses a lawyer it already holds a
  // record for — then a slug-only URL from before the ids existed at all.
  return (
    (await getAdvocateByLegalCareId(value.toUpperCase())) ||
    (await getAdvocateBySlug(value))
  );
}

const _getAdvocateByLegacyId = unstable_cache(
  async (legacyLegalCareId) => {
    await connectDB();
    const advocate = await Advocate.findOne({ legacyLegalCareId }).lean();
    return advocate ? toPublicAdvocate(buildAdvocateProfile(serialize(advocate))) : null;
  },
  ['advocate-by-legacy-lci-public-v2'],
  { revalidate: CACHE_TTL, tags: [ADVOCATES_TAG] }
);

/**
 * Full profile for a retired `LCI-XXXXXX` id, or null.
 *
 * Only reached by URLs that were shared or indexed before the sequential
 * scheme. The caller redirects to the profile's current address.
 */
export async function getAdvocateByLegacyId(legacyLegalCareId) {
  try {
    return await _getAdvocateByLegacyId(legacyLegalCareId);
  } catch (err) {
    console.warn('getAdvocateByLegacyId: MongoDB unavailable', err);
    return null;
  }
}

const _getAllAdvocateParams = unstable_cache(
  async () => {
    await connectDB();
    const rows = await Advocate.find({ status: 'published' })
      .select('slug legalCareId')
      .lean();
    return rows.map((a) => advocateProfilePath(a));
  },
  ['all-advocate-params'],
  { revalidate: CACHE_TTL, tags: [ADVOCATES_TAG] }
);

/** Canonical profile path segments (`slug-lci-id`) for sitemap + static params. */
export async function getAllAdvocateParams() {
  try {
    return await _getAllAdvocateParams();
  } catch (err) {
    console.warn('getAllAdvocateParams: MongoDB unavailable, falling back to static', err);
    return ADVOCATES.map((a) => advocateProfilePath(a));
  }
}

/** Full profile for a single lawyer id from MongoDB, or null. */
export async function getAdvocateById(id) {
  await connectDB();
  // The sealed account numbers never leave the server through this reader — it
  // feeds /api/auth/me and the dashboard profile, both of which reach a browser.
  const advocate = await Advocate.findById(id).select('-bankAccounts.accountNumberEnc -bankAccounts.panEnc').lean();
  return advocate ? buildAdvocateProfile(serialize(advocate)) : null;
}

/**
 * The lawyer's own record, exactly as it is stored.
 *
 * `getAdvocateById` runs the document through `buildAdvocateProfile`, which
 * invents an about paragraph, an office address, education, certificates and a
 * gallery for any profile that has none — good for a public page that must not
 * look half-built, useless for asking "what has this lawyer actually filled
 * in?". Anything measuring completeness has to read the record, not the
 * presentation of it, or a brand-new account reports itself as finished.
 *
 * Photographs are dropped: they are base64 in the document and nothing that
 * counts fields needs the bytes, only whether there are any.
 */
export async function getRawAdvocateById(id, { withImages = false } = {}) {
  await connectDB();
  if (!mongoose.isValidObjectId(id)) return null;

  // The photograph is base64 in the document and can be megabytes. Whether one
  // exists is decided in the database and the bytes are then dropped, so a
  // caller that only counts filled-in fields pays a boolean instead of an
  // image. `$addFields` has to run before `$project` removes the field it
  // reads, which is the order this pipeline exists to get right.
  //
  // `withImages` is for the editor, and it is not an optimisation switch: the
  // save endpoint writes `photo` whenever it is present in the body, so a form
  // seeded without the image would send an empty one back and erase it. An
  // editor must load what it is capable of overwriting.
  const [doc] = await Advocate.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(String(id)) } },
    {
      $addFields: {
        hasPhoto: { $regexMatch: { input: { $ifNull: ['$photo', ''] }, regex: '^(data:image/|https?://)' } },
      },
    },
    {
      $project: withImages
        ? { passwordHash: 0, 'bankAccounts.accountNumberEnc': 0, 'bankAccounts.panEnc': 0 }
        : { photo: 0, coverImage: 0, passwordHash: 0, 'bankAccounts.accountNumberEnc': 0, 'bankAccounts.panEnc': 0 },
    },
  ]);

  return doc ? serialize(doc) : null;
}

/**
 * Does this id still belong to a lawyer?
 *
 * A session token is signed for seven days and says nothing about whether the
 * account behind it is still there. When an account is removed — by an admin,
 * or during testing — every page that trusts the token alone starts disagreeing
 * with every page that loads the record, and two such pages redirecting to each
 * other is an infinite loop that shows the visitor a blank screen. Cheap enough
 * to call on the pages that make that decision.
 */
export async function advocateExists(id) {
  if (!id || !mongoose.isValidObjectId(id)) return false;
  await connectDB();
  return Boolean(await Advocate.exists({ _id: id }));
}

/** Related lawyers: same specialization or city, excluding the given one. */
export function getRelatedAdvocates(advocate, limit = 3) {
  const specs = new Set(advocate.specializations || []);
  return ADVOCATES.filter((a) => a.slug !== advocate.slug)
    .map((a) => {
      const sharesSpec = (a.specializations || []).some((s) => specs.has(s));
      const sameCity = a.city === advocate.city;
      return { a, score: (sharesSpec ? 2 : 0) + (sameCity ? 1 : 0) };
    })
    .sort((x, y) => y.score - x.score)
    .slice(0, limit)
    .map((x) => x.a);
}
