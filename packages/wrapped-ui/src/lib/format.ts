import { MONTH_LABELS, MONTH_NAMES, type ConfidenceState, type EventType, type Provenance } from "@workwrapped/schema";

const nf = new Map<number, Intl.NumberFormat>();
export function formatNumber(n: number, decimals = 0): string {
  let f = nf.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat("en-GB", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    nf.set(decimals, f);
  }
  return f.format(Number.isFinite(n) ? n : 0);
}

export function decimalsOf(n: number): number {
  if (!Number.isFinite(n) || Number.isInteger(n)) return 0;
  return Math.min(2, (String(n).split(".")[1] ?? "").length);
}

/** Month index 0-11 from an ISO date-time or YYYY-MM key, in UTC (dates are day-granular here). */
export function monthIndex(isoOrKey: string): number {
  const m = Number(isoOrKey.slice(5, 7)) - 1;
  return Number.isFinite(m) && m >= 0 && m < 12 ? m : 0;
}

export function dayOfMonth(iso: string): number {
  const d = Number(iso.slice(8, 10));
  return Number.isFinite(d) && d > 0 ? d : 1;
}

/** Fractional position of a date within its year, 0..1. */
export function yearFraction(iso: string): number {
  const y = Number(iso.slice(0, 4));
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || !Number.isFinite(y)) return 0;
  const start = Date.UTC(y, 0, 1);
  const end = Date.UTC(y + 1, 0, 1);
  return Math.min(1, Math.max(0, (t - start) / (end - start)));
}

export const shortMonth = (i: number) => MONTH_LABELS[i] ?? "";
export const longMonth = (i: number) => MONTH_NAMES[i] ?? "";

export function shortDate(iso: string): string {
  return `${dayOfMonth(iso)} ${shortMonth(monthIndex(iso))}`;
}

export function longDate(iso: string): string {
  return `${dayOfMonth(iso)} ${longMonth(monthIndex(iso))}`;
}

export function initials(name: string): string {
  const parts = name
    .replace(/\(.*?\)/g, "")
    .split(/[\s,]+/)
    .filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

/** First 4-digit year found in a label, e.g. "2026" or "Jan 2026 – Dec 2026". */
export function yearFromLabel(label: string): string | undefined {
  return label.match(/\b(19|20)\d{2}\b/)?.[0];
}

export function isTentative(c: ConfidenceState): boolean {
  return c === "possible" || c === "unverified" || c === "contradicted";
}

export function confidenceNote(c: ConfidenceState): string | undefined {
  switch (c) {
    case "possible":
      return "Possible highlight — check the evidence";
    case "unverified":
      return "Not yet verified — check the evidence";
    case "contradicted":
      return "The evidence disagrees — check before sharing";
    default:
      return undefined;
  }
}

const EVENT_LABELS: Record<EventType, string> = {
  "go-live": "Go-live",
  deployment: "Deployment",
  launch: "Launch",
  completion: "Completion",
  approval: "Approval",
  "sign-off": "Sign-off",
  "contract-award": "Contract award",
  "delivery-milestone": "Delivery milestone",
  "issue-resolution": "Problem solved",
  "customer-feedback": "Customer feedback",
  recognition: "Recognition",
  promotion: "Promotion",
  certification: "Certification",
  training: "Training",
  decision: "Decision",
  "business-outcome": "Business outcome",
  "quantified-improvement": "Measured improvement",
  savings: "Savings",
  revenue: "Revenue",
  "new-responsibility": "New responsibility",
  other: "Moment",
};
export const eventLabel = (t: EventType) => EVENT_LABELS[t] ?? "Moment";

export interface ProvenanceBadgeInfo {
  key: Provenance;
  label: string;
  description: string;
}

/** Badges are shown only for AI-assisted or user-supplied content. */
export function provenanceBadges(p: Provenance[]): ProvenanceBadgeInfo[] {
  const out: ProvenanceBadgeInfo[] = [];
  if (p.includes("premium-ai"))
    out.push({ key: "premium-ai", label: "Deep research", description: "Written or ranked with premium Copilot research. Check the evidence before sharing." });
  else if (p.includes("included-ai"))
    out.push({ key: "included-ai", label: "Copilot-assisted", description: "Wording or ranking suggested by Microsoft 365 Copilot. Check the evidence before sharing." });
  if (p.includes("user")) out.push({ key: "user", label: "Edited by you", description: "Includes details you added or corrected." });
  return out;
}

export function clampText(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/**
 * Split a headline around the number it mentions, so the number can be set as a giant
 * counter and the words around it as the sentence ("You set" / 14,286 / "pieces of work").
 */
export function splitHeadline(headline: string, value: number): { before: string; after: string } | null {
  const candidates = [formatNumber(value, decimalsOf(value)), String(value)];
  for (const c of candidates) {
    let from = 0;
    while (from <= headline.length) {
      const i = headline.indexOf(c, from);
      if (i < 0) break;
      const prev = i > 0 ? headline[i - 1]! : " ";
      const next = headline[i + c.length] ?? " ";
      // Whole-number match only: "612" must not match inside "1612" or "6,120".
      if (!/[0-9.,]/.test(prev) && !/[0-9]/.test(next) && !(/[.,]/.test(next) && /[0-9]/.test(headline[i + c.length + 1] ?? ""))) {
        return { before: headline.slice(0, i).trim(), after: headline.slice(i + c.length).trim() };
      }
      from = i + 1;
    }
  }
  return null;
}
