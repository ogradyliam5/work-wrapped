/** Locale-aware, dependency-free formatting helpers for slide copy. */

export const HEADLINE_MAX = 60;
export const KICKER_MAX = 40;
export const DEFAULT_LOCALE = "en-GB";

const nfCache = new Map<string, Intl.NumberFormat>();
function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let f = nfCache.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat(locale, options);
    } catch {
      f = new Intl.NumberFormat(DEFAULT_LOCALE, options);
    }
    nfCache.set(key, f);
  }
  return f;
}

/**
 * Format a number for display in the user's locale. Integers get no decimals; small
 * non-integers get one, larger ones are rounded.
 */
export function formatNumber(n: number, locale: string = DEFAULT_LOCALE, maximumFractionDigits?: number): string {
  if (!Number.isFinite(n)) return "0";
  const digits = maximumFractionDigits ?? (Number.isInteger(n) ? 0 : Math.abs(n) < 10 ? 1 : 0);
  return numberFormat(locale || DEFAULT_LOCALE, { maximumFractionDigits: digits }).format(n);
}

/** "45 minutes", "1 hour", "7.5 hours", "618 hours". */
export function formatHours(h: number, locale: string = DEFAULT_LOCALE): string {
  if (!Number.isFinite(h) || h <= 0) return "0 hours";
  if (h < 1) {
    const m = Math.max(1, Math.round(h * 60));
    if (m >= 60) return "1 hour";
    return `${m} ${m === 1 ? "minute" : "minutes"}`;
  }
  const r = h < 10 ? Math.round(h * 10) / 10 : Math.round(h);
  return `${formatNumber(r, locale)} ${r === 1 ? "hour" : "hours"}`;
}

/** Share in [0,1] -> "38%" (or "<1%"). */
export function formatPercent(share: number, locale: string = DEFAULT_LOCALE): string {
  if (!Number.isFinite(share) || share <= 0) return "0%";
  if (share < 0.005) return "<1%";
  return numberFormat(locale || DEFAULT_LOCALE, { style: "percent", maximumFractionDigits: 0 }).format(share);
}

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

export function capitalise(s: string): string {
  return s.length ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** "a", "a and b", "a, b and c". */
export function joinList(items: readonly string[], conjunction = "and"): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${conjunction} ${items[items.length - 1]}`;
}

/** Shorten on a word boundary and add an ellipsis. Never returns more than `max` chars. */
export function clampText(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, Math.max(1, max - 1));
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > max * 0.5 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[\s,;:.\-–—]+$/, "")}…`;
}

/** First sentence of a paragraph (including its terminal punctuation). */
export function firstSentence(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  return m?.[1] ?? t;
}

/** Use the text as a headline if it (or its first sentence) fits; otherwise undefined. */
export function fitHeadline(text: string | undefined, max = HEADLINE_MAX): string | undefined {
  if (!text) return undefined;
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length > 0 && t.length <= max) return t;
  const s = firstSentence(t);
  return s.length > 0 && s.length <= max ? s : undefined;
}

/** Round a comparison value: one decimal below 10, whole numbers above. */
export function roundForDisplay(n: number): number {
  return n < 10 ? Math.round(n * 10) / 10 : Math.round(n);
}

/** "26 Apr 2026": a date for footnotes. */
export function formatDayMonthYear(iso: string, locale: string = DEFAULT_LOCALE): string {
  return new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
