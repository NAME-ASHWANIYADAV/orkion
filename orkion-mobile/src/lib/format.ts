/**
 * Readable formats.
 *
 * The audit asked for dates such as "28 Jul 2027" rather than "2027-07-28",
 * and for estimated dates to read as ranges everywhere. Every screen formats
 * through here so the app and the console never disagree on wording.
 */

import { getLang, t, translateValue } from "@/i18n";

const MONTH_KEYS = [
  "fmt.jan", "fmt.feb", "fmt.mar", "fmt.apr", "fmt.may", "fmt.jun",
  "fmt.jul", "fmt.aug", "fmt.sep", "fmt.oct", "fmt.nov", "fmt.dec",
];

/** Month names come from the dictionary, so a Hindi app shows Hindi dates. */
function month(i: number): string {
  return t(MONTH_KEYS[i]);
}

function parse(value?: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value.length <= 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "28 Jul 2027" */
export function fmtDate(value?: string | null, fallback = "—"): string {
  const d = parse(value);
  if (!d) return fallback;
  return `${d.getDate()} ${month(d.getMonth())} ${d.getFullYear()}`;
}

/** "28 Jul" — for items inside the current year */
export function fmtDayMonth(value?: string | null, fallback = "—"): string {
  const d = parse(value);
  if (!d) return fallback;
  return `${d.getDate()} ${month(d.getMonth())}`;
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
    return `${a.getDate()}–${b.getDate()} ${month(b.getMonth())} ${b.getFullYear()}`;
  }
  if (sameYear) {
    return `${a.getDate()} ${month(a.getMonth())} – ${b.getDate()} ${month(b.getMonth())} ${b.getFullYear()}`;
  }
  return `${fmtDate(from)} – ${fmtDate(to)}`;
}

/** "in 3 months", "in 18 days", "2 weeks ago" */
export function fmtRelative(value?: string | null, today = new Date()): string {
  const d = parse(value);
  if (!d) return "";
  const days = Math.round((d.getTime() - today.getTime()) / 86400000);
  const abs = Math.abs(days);
  if (abs < 1) return t("fmt.today");
  const unit =
    abs < 14 ? t(abs === 1 ? "fmt.day" : "fmt.days", { n: abs })
    : abs < 60 ? t("fmt.weeks", { n: Math.round(abs / 7) })
    : abs < 730 ? t("fmt.months", { n: Math.round(abs / 30) })
    : t("fmt.years", { n: Math.round(abs / 365) });
  return days > 0 ? t("fmt.in", { unit }) : t("fmt.ago", { unit });
}

/** "50,120 km" — Indian digit grouping reads oddly on distances, so keep it plain. */
export function fmtKm(km?: number | null, fallback = "—"): string {
  if (km == null || Number.isNaN(km)) return fallback;
  return `${Math.round(km).toLocaleString("en-IN")} ${t("fmt.km")}`;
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
  const suffix = h < 12 ? t("fmt.am") : t("fmt.pm");
  const hour = h % 12 === 0 ? 12 : h % 12;
  const clock = `${hour}:${(mRaw ?? "00").padStart(2, "0")}`;
  // Hindi puts the part of the day first: "सुबह 9:00", not "9:00 सुबह".
  return getLang() === "hi" ? `${suffix} ${clock}` : `${clock} ${suffix}`;
}

/** "in_progress" → "In progress" */
export function fmtLabel(value?: string | null, fallback = ""): string {
  if (!value) return fallback;
  const known = translateValue(value);
  if (known) return known;
  const spaced = value.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function fmtPercent(fraction?: number | null, fallback = "—"): string {
  if (fraction == null || Number.isNaN(fraction)) return fallback;
  return `${Math.round(fraction * 100)}%`;
}

/**
 * A part's name in the owner's language. The server sends an English label
 * alongside the key; the key is what we can translate, so it wins when known.
 */
export function partName(part: { key?: string | null; label: string }): string {
  return (part.key ? translateValue(part.key) : null) ?? part.label;
}

/**
 * The clock time of an ISO stamp, in the reader's own zone.
 *
 * The server stamps everything in UTC. Slicing the characters out of the
 * string — which is what the chat did — shows a message sent at 6:24 pm as
 * 12:54 pm, so the stamps are parsed as instants and read back locally.
 */
export function fmtClock(iso?: string | null, fallback = ""): string {
  if (!iso) return fallback;
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return fmtTime(
    `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:00`,
    fallback
  );
}
