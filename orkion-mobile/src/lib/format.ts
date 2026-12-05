/**
 * Readable formats.
 *
 * The audit asked for dates such as "28 Jul 2027" rather than "2027-07-28",
 * and for estimated dates to read as ranges everywhere. Every screen formats
 * through here so the app and the console never disagree on wording.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parse(value?: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value.length <= 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "28 Jul 2027" */
export function fmtDate(value?: string | null, fallback = "—"): string {
  const d = parse(value);
  if (!d) return fallback;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** "28 Jul" — for items inside the current year */
export function fmtDayMonth(value?: string | null, fallback = "—"): string {
  const d = parse(value);
  if (!d) return fallback;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/**
 * An estimate is never one day. "12–26 Mar 2027", collapsing the parts that
 * repeat, and falling back to a single date when both ends match.
 */
export function fmtRange(from?: string | null, to?: string | null, fallback = "—"): string {
  const a = parse(from);
  const b = parse(to);
  if (!a && !b) return fallback;
  if (!a) return fmtDate(to, fallback);
  if (!b) return fmtDate(from, fallback);
  if (a.getTime() === b.getTime()) return fmtDate(from, fallback);

  const sameYear = a.getFullYear() === b.getFullYear();
  const sameMonth = sameYear && a.getMonth() === b.getMonth();
  if (sameMonth) {
    return `${a.getDate()}–${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  }
  if (sameYear) {
    return `${a.getDate()} ${MONTHS[a.getMonth()]} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  }
  return `${fmtDate(from)} – ${fmtDate(to)}`;
}

/** "in 3 months", "in 18 days", "2 weeks ago" */
export function fmtRelative(value?: string | null, today = new Date()): string {
  const d = parse(value);
  if (!d) return "";
  const days = Math.round((d.getTime() - today.getTime()) / 86400000);
  const abs = Math.abs(days);
  const unit =
    abs < 1 ? "today" : abs < 14 ? `${abs} day${abs === 1 ? "" : "s"}`
    : abs < 60 ? `${Math.round(abs / 7)} weeks`
    : abs < 730 ? `${Math.round(abs / 30)} months`
    : `${Math.round(abs / 365)} years`;
  if (unit === "today") return "today";
  return days > 0 ? `in ${unit}` : `${unit} ago`;
}

/** "50,120 km" — Indian digit grouping reads oddly on distances, so keep it plain. */
export function fmtKm(km?: number | null, fallback = "—"): string {
  if (km == null || Number.isNaN(km)) return fallback;
  return `${Math.round(km).toLocaleString("en-IN")} km`;
}

/** "₹4,77,000" — lakh grouping, which is what the console shows. */
export function fmtRupees(amount?: number | string | null, fallback = "—"): string {
  if (amount == null) return fallback;
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (Number.isNaN(n)) return fallback;
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

/** "₹4,77,000 – ₹5,60,000" */
export function fmtRupeeRange(low?: number | string | null, high?: number | string | null): string {
  if (low == null && high == null) return "—";
  if (low == null) return fmtRupees(high);
  if (high == null) return fmtRupees(low);
  return `${fmtRupees(low)} – ${fmtRupees(high)}`;
}

/** "9:00 am" from "09:00:00" */
export function fmtTime(value?: string | null, fallback = "—"): string {
  if (!value) return fallback;
  const [hRaw, mRaw] = value.split(":");
  const h = Number(hRaw);
  if (Number.isNaN(h)) return fallback;
  const suffix = h < 12 ? "am" : "pm";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${(mRaw ?? "00").padStart(2, "0")} ${suffix}`;
}

/** "in_progress" → "In progress" */
export function fmtLabel(value?: string | null, fallback = ""): string {
  if (!value) return fallback;
  const spaced = value.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function fmtPercent(fraction?: number | null, fallback = "—"): string {
  if (fraction == null || Number.isNaN(fraction)) return fallback;
  return `${Math.round(fraction * 100)}%`;
}
