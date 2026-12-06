export interface Interval {
  start: number;
  end: number;
}

/** Union of intervals: overlapping or touching intervals are merged so no time is counted twice. */
export function mergeIntervals(list: readonly Interval[]): Interval[] {
  const sorted = list.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ start: i.start, end: i.end });
  }
  return out;
}

export function clipIntervals(list: readonly Interval[], start: number, end: number): Interval[] {
  const out: Interval[] = [];
  for (const i of list) {
    const s = Math.max(i.start, start);
    const e = Math.min(i.end, end);
    if (e > s) out.push({ start: s, end: e });
  }
  return out;
}

export function totalDuration(list: readonly Interval[]): number {
  return list.reduce((s, i) => s + (i.end - i.start), 0);
}
