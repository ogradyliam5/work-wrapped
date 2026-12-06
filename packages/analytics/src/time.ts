import { localParts, type LocalParts } from "@workwrapped/schema";

const HOUR = 3_600_000;
const DAY = 86_400_000;

export const toMs = (input: string | number | Date): number =>
  typeof input === "number" ? input : typeof input === "string" ? Date.parse(input) : input.getTime();

/**
 * Wall-clock helper for one IANA zone. Uses the shared `localParts` (Intl, DST-correct) once per
 * UTC hour and caches the zone offset, because zone transitions happen on hour boundaries.
 */
export class ZonedClock {
  private readonly offsets = new Map<number, number>();
  constructor(readonly timeZone: string) {}

  offsetAt(ms: number): number {
    const bucket = Math.floor(ms / HOUR);
    let off = this.offsets.get(bucket);
    if (off === undefined) {
      const b = bucket * HOUR;
      const p = localParts(new Date(b), this.timeZone);
      off = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - b;
      this.offsets.set(bucket, off);
    }
    return off;
  }

  parts(input: string | number | Date): LocalParts {
    const ms = toMs(input);
    const d = new Date(ms + this.offsetAt(ms));
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      weekday: d.getUTCDay(),
    };
  }

  monthKey(input: string | number | Date): string {
    const p = this.parts(input);
    return `${p.year}-${String(p.month).padStart(2, "0")}`;
  }

  dateKey(input: string | number | Date): string {
    const p = this.parts(input);
    return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  }

  /** Monday-based week index of the local calendar date (consecutive weeks differ by 1). */
  weekIndex(input: string | number | Date): number {
    const p = this.parts(input);
    const days = Math.floor(Date.UTC(p.year, p.month - 1, p.day) / DAY);
    return Math.floor((days + 3) / 7);
  }

  /** Local day index (days since epoch of the local calendar date). */
  dayIndex(input: string | number | Date): number {
    const p = this.parts(input);
    return Math.floor(Date.UTC(p.year, p.month - 1, p.day) / DAY);
  }
}

export function quarterOf(monthKey: string): string {
  const [y, m] = monthKey.split("-");
  return `${y}-Q${Math.floor((Number(m) - 1) / 3) + 1}`;
}

export const DAY_MS = DAY;
export const HOUR_MS = HOUR;
