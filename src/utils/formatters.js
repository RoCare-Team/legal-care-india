/**
 * Small, pure formatting helpers reused across the UI.
 */

/**
 * Compact a large number, e.g. 12500 -> "12.5K", 2100000 -> "2.1M".
 * @param {number} value
 * @returns {string}
 */
export function formatCompactNumber(value = 0) {
  return new Intl.NumberFormat('en-IN', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
}

/**
 * Format a rating to a single decimal place, e.g. 4 -> "4.0".
 * @param {number} rating
 * @returns {string}
 */
export function formatRating(rating = 0) {
  return Number(rating).toFixed(1);
}

/**
 * Pluralize a noun based on a count.
 * @param {number} count
 * @param {string} singular
 * @param {string} [plural]
 * @returns {string}
 */
export function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * Format years of experience into a human label.
 * @param {number} years
 * @returns {string}
 */
/**
 * Years of practice from what a lawyer typed. Some enter the year they began
 * ("2011") in the years box; that reads as years since then, not 2011 years.
 * @param {number|string} value
 * @returns {number}
 */
export function experienceYears(value) {
  const n = Math.round(Number(value) || 0);
  const thisYear = new Date().getFullYear();
  if (n >= 1950 && n <= thisYear) return thisYear - n;
  return Math.max(0, Math.min(n, 70));
}

export function formatExperience(years = 0) {
  const y = experienceYears(years);
  return `${y}+ ${y === 1 ? 'year' : 'years'} experience`;
}

/**
 * Format an ISO date string as "12 Jul 2026" (stable, locale-independent).
 * @param {string|Date} value
 * @returns {string}
 */
export function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * Format an ISO date string as "12 Jul 2026, 3:45 PM" in IST (Asia/Kolkata),
 * so server and client render identically regardless of machine timezone.
 * @param {string|Date} value
 * @returns {string}
 */
export function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute} ${String(parts.dayPeriod).toUpperCase()}`;
}
