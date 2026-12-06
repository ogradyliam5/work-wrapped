import type { Provenance } from "@workwrapped/schema";
import { seededRandom } from "@workwrapped/schema";
import { capitalise, clampText, formatNumber, HEADLINE_MAX, KICKER_MAX } from "./format";

/** A phrasing. Returning undefined means "doesn't apply to this data", so it is skipped. */
export type Phrase<C> = (c: C) => string | undefined;

/**
 * Deterministic index in [0, n) for a seed + slot. FNV alone mixes its low bits poorly for
 * small moduli, so the hash seeds the shared PRNG and we take its first draw.
 */
export function pickIndex(seed: string, slot: string, n: number): number {
  if (n <= 1) return 0;
  return Math.min(n - 1, Math.floor(seededRandom(`${seed}::${slot}`)() * n));
}

/**
 * Pick one phrasing deterministically (seeded by report + scene + slot). If the chosen
 * phrasing does not apply or is longer than `max`, the next ones are tried in turn; as a
 * last resort the first applicable phrasing is clamped on a word boundary.
 */
export function chooseLine<C>(seed: string, slot: string, variants: readonly Phrase<C>[], ctx: C, max = HEADLINE_MAX): string {
  const n = variants.length;
  const start = pickIndex(seed, slot, n);
  let fallback: string | undefined;
  for (let i = 0; i < n; i++) {
    const v = variants[(start + i) % n]?.(ctx)?.replace(/\s+/g, " ").trim();
    if (!v) continue;
    if (v.length <= max) return v;
    fallback ??= v;
  }
  return clampText(fallback ?? "", max);
}

export const chooseKicker = <C,>(seed: string, slot: string, variants: readonly Phrase<C>[], ctx: C) =>
  chooseLine(seed, slot, variants, ctx, KICKER_MAX);

/** "at least 1,234", "about 1,234" or "1,234". */
export function qualify(value: string, q: { lowerBound?: boolean; estimate?: boolean }): string {
  if (q.lowerBound) return `at least ${value}`;
  if (q.estimate) return `about ${value}`;
  return value;
}

export function qualifiedNumber(n: number, locale: string, q: { lowerBound?: boolean; estimate?: boolean }, capital = false): string {
  const s = qualify(formatNumber(n, locale), q);
  return capital ? capitalise(s) : s;
}

const PROVENANCE_ORDER: Provenance[] = ["deterministic", "heuristic", "included-ai", "premium-ai", "user"];

/** Unique provenances in canonical order; defaults to ["deterministic"]. */
export function provenanceOf(...ps: Array<Provenance | undefined | readonly (Provenance | undefined)[]>): Provenance[] {
  const set = new Set<Provenance>();
  for (const p of ps) {
    if (!p) continue;
    if (Array.isArray(p)) p.forEach((x) => x && set.add(x));
    else set.add(p as Provenance);
  }
  const out = PROVENANCE_ORDER.filter((p) => set.has(p));
  return out.length ? out : ["deterministic"];
}

export function uniqueIds(...lists: Array<readonly string[] | undefined>): string[] {
  const out = new Set<string>();
  for (const l of lists) l?.forEach((id) => out.add(id));
  return [...out];
}

/** Joins footnote parts into one sentence block, dropping empties and duplicates. */
export function footnote(...parts: Array<string | undefined | false>): string | undefined {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    if (!p) continue;
    const t = p.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(/[.!?…]$/.test(t) ? t : `${t}.`);
  }
  return out.length ? out.join(" ") : undefined;
}

export const AT_LEAST_NOTE = "Some history wasn't available, so figures marked “at least” are lower bounds";
export const ESTIMATE_NOTE = "Figures marked “about” are estimates";
export const SCALE_NOT_SCORE = "A sense of scale, not a score";

export function completenessNote(q: { lowerBound?: boolean; estimate?: boolean }): string | undefined {
  if (q.lowerBound) return AT_LEAST_NOTE;
  if (q.estimate) return ESTIMATE_NOTE;
  return undefined;
}
