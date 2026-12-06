import type { Quantity } from "@workwrapped/schema";

const CURRENCY: Record<string, string> = { "€": "EUR", $: "USD", "£": "GBP" };
const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };

const NOUNS =
  "pipelines?|users?|customers?|clients?|people|staff|employees|colleagues|teams?|departments?|services?|applications?|apps?|systems?|sites?|tickets?|incidents?|servers?|markets?|countries|stores?|branches|hours?|days?|weeks?|minutes?|requests?|transactions?|records?|documents?|workloads?|databases?|reports?|dashboards?|integrations?|endpoints?|microservices?|licen[cs]es?|seats?|devices?|vendors?|suppliers?|partners?|projects?|releases?|deployments?|tests?|defects?|bugs?";

const PERCENT = /(\d+(?:\.\d+)?)\s?%/g;
const FRACTIONS: Record<string, number> = { "a third": 33.3, "a quarter": 25, half: 50, "two thirds": 66.7, "three quarters": 75, "a fifth": 20 };
const FRACTION = /\bby ((?:about|around|roughly|nearly|almost|over|more than) )?(a third|a quarter|half|two thirds|three quarters|a fifth)\b/gi;
const MONEY = /([€$£])\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?:\s?(k|m|bn|million|billion|thousand)\b)?((?:\s+(?:per|a|each|every)\s+(?:year|annum|month|week|quarter))|(?:\s*\/\s*(?:yr|year|month|mo)))?/gi;
const COUNT = new RegExp(
  `(?<![\\w:.,-])(?<!\\b(?:severity|sev|priority|tier|level|phase|wave|week|sprint|version|step|stage|round|release|day|p)\\s?)(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)\\s+(?:new\\s+)?(${NOUNS})\\b((?:\\s+saved)?(?:\\s+(?:per|a|each)\\s+(?:user|person|employee|week|month|year|day|team))*)`,
  "gi",
);

function num(s: string): number {
  return Number(s.replace(/,/g, ""));
}

/** Extract quantities: percentages, money (with period), and counts of known nouns. */
export function extractQuantities(text: string): Quantity[] {
  const out: Quantity[] = [];
  const seen = new Set<string>();
  const push = (q: Quantity) => {
    const k = q.text.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(q);
  };
  for (const m of text.matchAll(MONEY)) {
    const cur = CURRENCY[m[1]!] ?? m[1]!;
    const scale = m[3] ? SCALE[m[3].toLowerCase()] ?? 1 : 1;
    const per = m[4]?.trim().replace(/^\/\s*/, "per ").replace(/\b(?:yr|annum)\b/, "year").replace(/\bmo\b/, "month").replace(/^(?:a|each|every)\s+/, "per ");
    const unit = per ? `${cur}/${per.replace(/^per\s+/, "")}` : cur;
    push({ value: num(m[2]!) * scale, unit, text: m[0].trim() });
  }
  for (const m of text.matchAll(PERCENT)) push({ value: num(m[1]!), unit: "percent", text: `${m[1]}%` });
  for (const m of text.matchAll(FRACTION)) push({ value: FRACTIONS[m[2]!.toLowerCase()]!, unit: "percent", text: `${m[1] ?? ""}${m[2]}`.trim() });
  for (const m of text.matchAll(COUNT)) {
    const noun = m[2]!.toLowerCase();
    const qual = (m[3] ?? "").replace(/\s+saved/, "").trim();
    push({ value: num(m[1]!), unit: qual ? `${noun} ${qual}` : noun, text: m[0].trim() });
  }
  return out;
}

/** Strength of documented quantitative outcome in [0,1]: money 1, percentage 0.8, counts 0.6. */
export function quantitativeScore(qs: readonly Quantity[]): number {
  let best = 0;
  for (const q of qs) {
    if (/^(?:EUR|USD|GBP)/.test(q.unit)) best = Math.max(best, 1);
    else if (q.unit === "percent") best = Math.max(best, 0.8);
    else if (/hours?|days?|minutes?/.test(q.unit)) best = Math.max(best, 0.7);
    else best = Math.max(best, 0.6);
  }
  return best;
}
