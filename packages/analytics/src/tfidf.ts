/** Sparse TF-IDF vectors and cosine similarity (no external dependencies). */

export type SparseVector = Map<string, number>;

/** Smoothed inverse document frequency: ln((1 + N) / (1 + df)) + 1. */
export function idf(df: number, n: number): number {
  return Math.log((1 + n) / (1 + df)) + 1;
}

export function documentFrequencies(docs: Iterable<ReadonlyMap<string, number>>): { df: Map<string, number>; n: number } {
  const df = new Map<string, number>();
  let n = 0;
  for (const d of docs) {
    n++;
    for (const t of d.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  }
  return { df, n };
}

/**
 * TF-IDF vector of one document. `tf` holds raw term weights (already capped by the caller); terms
 * accepted by `keep` only (e.g. drop terms that occur in a single document and so cannot link anything).
 * Result is L2-normalised.
 */
export function tfidfVector(tf: ReadonlyMap<string, number>, df: ReadonlyMap<string, number>, n: number, keep?: (term: string) => boolean): SparseVector {
  const v: SparseVector = new Map();
  for (const [t, w] of tf) {
    if (w <= 0 || (keep && !keep(t))) continue;
    v.set(t, w * idf(df.get(t) ?? 1, n));
  }
  return normalise(v);
}

export function norm(v: ReadonlyMap<string, number>): number {
  let s = 0;
  for (const x of v.values()) s += x * x;
  return Math.sqrt(s);
}

export function normalise(v: SparseVector): SparseVector {
  const n = norm(v);
  if (n > 0) for (const [k, x] of v) v.set(k, x / n);
  return v;
}

export function dot(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let s = 0;
  for (const [k, x] of small) {
    const y = large.get(k);
    if (y !== undefined) s += x * y;
  }
  return s;
}

export function cosine(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  const na = norm(a);
  const nb = norm(b);
  return na > 0 && nb > 0 ? dot(a, b) / (na * nb) : 0;
}

/** Per-term contributions to the cosine of a and b, largest first. */
export function contributions(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): Array<[string, number]> {
  const na = norm(a);
  const nb = norm(b);
  if (na === 0 || nb === 0) return [];
  const out: Array<[string, number]> = [];
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const [k, x] of small) {
    const y = large.get(k);
    if (y !== undefined) out.push([k, (x * y) / (na * nb)]);
  }
  return out.sort((p, q) => q[1] - p[1] || p[0].localeCompare(q[0]));
}

export function addInto(target: SparseVector, v: ReadonlyMap<string, number>, scale = 1): SparseVector {
  for (const [k, x] of v) target.set(k, (target.get(k) ?? 0) + x * scale);
  return target;
}
