/** Small, dependency-free helpers shared by every package. */

/** FNV-1a 32-bit hash -> base36. Stable across runtimes; used for deterministic ids. */
export function stableHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function stableId(prefix: string, ...parts: string[]): string {
  return `${prefix}_${stableHash(parts.join("␟"))}`;
}

/** Mulberry32 seeded PRNG. */
export function seededRandom(seed: number | string): () => number {
  let a = typeof seed === "number" ? seed >>> 0 : parseInt(stableHash(seed), 36) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Sunday
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      hourCycle: "h23",
    });
    fmtCache.set(timeZone, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Wall-clock parts of an instant in an IANA time zone (DST-correct via Intl). */
export function localParts(iso: string | Date, timeZone: string): LocalParts {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const parts = formatter(timeZone).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    weekday: WEEKDAYS[get("weekday")] ?? 0,
  };
}

export function monthKey(iso: string | Date, timeZone: string): string {
  const p = localParts(iso, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}`;
}

export function localDateKey(iso: string | Date, timeZone: string): string {
  const p = localParts(iso, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** All YYYY-MM keys from start..end inclusive (dates as YYYY-MM-DD). */
export function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let [y, m] = start.split("-").map(Number) as [number, number];
  const [ey, em] = end.split("-").map(Number) as [number, number];
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

export const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function monthLabel(key: string, long = false): string {
  const m = Number(key.split("-")[1]) - 1;
  return (long ? MONTH_NAMES : MONTH_LABELS)[m] ?? key;
}

/**
 * Convert a local wall-clock date (YYYY-MM-DD) at 00:00 in `timeZone` to a UTC instant.
 * Iterates to resolve the zone offset, which is DST-correct.
 */
export function zonedStartOfDay(date: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  let guess = Date.UTC(y, m - 1, d, 0, 0, 0);
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(guess), timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const target = Date.UTC(y, m - 1, d, 0, 0);
    guess += target - asUtc;
  }
  return new Date(guess);
}

/** Exclusive end instant for an inclusive local end date. */
export function zonedEndExclusive(date: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const key = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
  return zonedStartOfDay(key, timeZone);
}

export function firstNameOf(displayName: string): string {
  const cleaned = displayName.replace(/\(.*?\)/g, "").trim();
  if (cleaned.includes(",")) return cleaned.split(",")[1]?.trim().split(/\s+/)[0] ?? cleaned;
  return cleaned.split(/\s+/)[0] ?? cleaned;
}

/**
 * Append every item to `target` in place and return it. Unlike `target.push(...items)`, this never
 * overflows the call stack (V8 throws from about 125,000 spread arguments; a heavy mailbox has more).
 */
export function appendAll<T>(target: T[], items: readonly T[]): T[] {
  for (let i = 0; i < items.length; i++) target.push(items[i]!);
  return target;
}

