export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** Deterministic pseudo-random in [0,1) for decorative layouts. */
export function hash01(seed: string | number, salt = 0): number {
  let h = 2166136261 ^ salt;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const EASE_SNAP = [0.2, 0.9, 0.1, 1] as const;
export const EASE_IN_OUT = [0.65, 0, 0.35, 1] as const;
