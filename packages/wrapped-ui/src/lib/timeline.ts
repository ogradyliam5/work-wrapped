/**
 * Layout for the milestones timeline: which stretch of time the line covers, where its month
 * marks go, and where each label sits so that no two labels overlap.
 *
 * Dots stay on their true dates. Labels move as little as they can (least squares), keep their
 * order, and never collide. When there are more labels than room, they first drop to one line
 * each, then the least important ones are left out of the picture (they stay in the list for
 * screen readers).
 */

const DAY = 86_400_000;

/** A stretch of time in epoch milliseconds; `end` is exclusive. */
export interface Span {
  start: number;
  end: number;
}

/**
 * The stretch the timeline covers: the story's period when the slide carries it (YYYY-MM-DD,
 * both days included). Without one, it falls back to the calendar year the entries fall in, as
 * before, or, when they cross a year boundary, to the months they cover.
 */
export function timelineSpan(dates: string[], start?: string, end?: string): Span {
  const s = start ? Date.parse(`${start}T00:00:00Z`) : Number.NaN;
  const e = end ? Date.parse(`${end}T00:00:00Z`) + DAY : Number.NaN;
  if (Number.isFinite(s) && Number.isFinite(e) && e > s) return { start: s, end: e };
  const months = dates
    .map((d) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1)
    .filter((m) => Number.isFinite(m) && m > 0);
  if (!months.length) {
    const year = new Date().getUTCFullYear();
    return { start: Date.UTC(year, 0, 1), end: Date.UTC(year + 1, 0, 1) };
  }
  const first = Math.min(...months);
  const last = Math.max(...months);
  const firstYear = Math.floor(first / 12);
  if (firstYear === Math.floor(last / 12)) return { start: Date.UTC(firstYear, 0, 1), end: Date.UTC(firstYear + 1, 0, 1) };
  return { start: Date.UTC(firstYear, first % 12, 1), end: Date.UTC(Math.floor(last / 12), (last % 12) + 1, 1) };
}

/** Where a date falls along the span, 0..1. */
export function spanFraction(iso: string, span: Span): number {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 0;
  return Math.min(1, Math.max(0, (t - span.start) / (span.end - span.start)));
}

export interface Tick {
  /** 0..1 along the span. */
  fraction: number;
  /** Month index 0-11. */
  month: number;
  year: number;
  /** Write the year under the month: the first mark, and the first mark of each new year, when the span crosses years. */
  showYear: boolean;
}

const STEPS = [1, 2, 3, 6, 12];

/**
 * Month marks for the span, thinned so that none sit closer than `minGap` pixels on a line
 * `height` pixels tall, with more room under a mark that shows its year (every other month,
 * quarters, half-years or years, as room allows).
 */
export function monthTicks(span: Span, height: number, minGap = 20): Tick[] {
  const length = span.end - span.start;
  if (!(length > 0)) return [];
  const startDate = new Date(span.start);
  let y = startDate.getUTCFullYear();
  let m = startDate.getUTCMonth();
  const all: Tick[] = [];
  for (;;) {
    const t = Math.max(span.start, Date.UTC(y, m, 1));
    if (t >= span.end) break;
    all.push({ fraction: (t - span.start) / length, month: m, year: y, showYear: false });
    if (++m === 12) {
      m = 0;
      y++;
    }
  }
  const yearGap = minGap * 1.6;
  const px = (a: Tick, b: Tick) => (b.fraction - a.fraction) * height;
  const crosses = (ticks: Tick[]) => ticks.length > 0 && ticks[0]!.year !== ticks.at(-1)!.year;
  // A period that starts late in a month: its first mark would crowd the next, so start at the next.
  const first = all[0];
  const partial = !!first && span.start > Date.UTC(first.year, first.month, 1);
  if (partial && all.length > 1 && px(all[0]!, all[1]!) < (crosses(all) ? yearGap : minGap)) all.shift();

  const showYears = crosses(all);
  const withYears = (ticks: Tick[]) => {
    if (!showYears) return ticks;
    let lastYear = Number.NaN;
    return ticks.map((t) => {
      const showYear = t.year !== lastYear;
      lastYear = t.year;
      return { ...t, showYear };
    });
  };
  const roomAfter = (t: Tick) => (t.showYear ? yearGap : minGap);
  // Calendar-aligned marks (every month, odd months, quarters...), plus the line's first month when it has room.
  const pick = (step: number) => {
    const aligned = all.filter((t) => t.month % step === 0);
    const head = all[0];
    if (!head || aligned[0] === head) return withYears(aligned);
    const room = showYears ? yearGap : minGap;
    return withYears(!aligned.length || px(head, aligned[0]!) >= room ? [head, ...aligned] : aligned);
  };
  const spacious = (ticks: Tick[]) => ticks.every((t, i) => i === 0 || px(ticks[i - 1]!, t) >= roomAfter(ticks[i - 1]!));
  const ticks = STEPS.map(pick).find(spacious);
  if (ticks) return ticks;
  // Even yearly marks are too close: keep whichever ones have room.
  const kept: Tick[] = [];
  for (const t of pick(12)) if (!kept.length || px(kept.at(-1)!, t) >= roomAfter(kept.at(-1)!)) kept.push(t);
  return kept;
}

/**
 * Places labels of the given heights as close as possible to their ideal centres (least squares),
 * keeping their order, at least `gap` apart and inside [0, height]. Returns the centres, or null
 * when the labels can't all fit.
 *
 * With offset_i = the space taken by the labels before i, the tops t_i = u_i + offset_i don't
 * overlap exactly when u is non-decreasing, so this is isotonic regression of the targets
 * (pool adjacent violators), then clamped to the line's ends.
 */
export function placeLabels(ideal: number[], heights: number[], height: number, gap: number): number[] | null {
  const n = ideal.length;
  if (!n) return [];
  const offset: number[] = [];
  let used = 0;
  for (let i = 0; i < n; i++) {
    offset.push(used);
    used += heights[i]! + gap;
  }
  const total = used - gap;
  if (total > height + 0.5) return null;

  const blocks: { sum: number; count: number }[] = [];
  for (let i = 0; i < n; i++) {
    blocks.push({ sum: ideal[i]! - heights[i]! / 2 - offset[i]!, count: 1 });
    while (blocks.length > 1) {
      const b = blocks.at(-1)!;
      const a = blocks.at(-2)!;
      if (a.sum / a.count <= b.sum / b.count) break;
      a.sum += b.sum;
      a.count += b.count;
      blocks.pop();
    }
  }
  const hi = Math.max(0, height - total);
  const centres: number[] = [];
  let i = 0;
  for (const b of blocks) {
    const u = Math.min(hi, Math.max(0, b.sum / b.count));
    for (let k = 0; k < b.count; k++, i++) centres.push(u + offset[i]! + heights[i]! / 2);
  }
  return centres;
}

export interface LabelFit {
  /** Label centres in pixels, in entry order (left-out entries stay near their date, inside the line). */
  centres: number[];
  /** Labels shortened to one line. */
  compact: boolean[];
  /** Entries left out of the picture for lack of room. */
  dropped: boolean[];
}

/**
 * Which of the `keep` labels to shorten to one line so that they all fit: none if they fit
 * wrapped, otherwise those that save the most space first, and no more than needed. Null when
 * they don't fit even on one line each. (Labels fit exactly when their heights and gaps add up
 * to no more than the line, so only the total matters.)
 */
function shorten(keep: number[], natural: number[], compact: number[], height: number, gap: number): boolean[] | null {
  const flags = natural.map(() => false);
  let total = keep.reduce((sum, k) => sum + natural[k]!, 0) + gap * Math.max(0, keep.length - 1);
  const bySaving = [...keep].sort((a, b) => natural[b]! - compact[b]! - (natural[a]! - compact[a]!) || a - b);
  for (const k of bySaving) {
    if (total <= height + 0.5) break;
    if (natural[k]! <= compact[k]!) continue;
    flags[k] = true;
    total -= natural[k]! - compact[k]!;
  }
  return total <= height + 0.5 ? flags : null;
}

/**
 * Fits the labels: wrapped if they fit; otherwise the labels that save the most space go on one
 * line, only as many as needed; otherwise the least important entries are left out (highest
 * `priority` number first, among equals the later one), only as many as needed, always keeping
 * the most important.
 */
export function fitLabels(input: { ideal: number[]; natural: number[]; compact: number[]; priority: number[]; height: number; gap: number }): LabelFit {
  const { ideal, natural, compact, priority, height, gap } = input;
  const all = ideal.map((_, i) => i);
  const dropped = ideal.map(() => false);
  const place = (keep: number[], flags: boolean[]): LabelFit => {
    const heights = keep.map((k) => (flags[k] ? compact[k]! : natural[k]!));
    const placed = placeLabels(
      keep.map((k) => ideal[k]!),
      heights,
      height,
      gap,
    );
    // Left-out labels are invisible but keep a box: hold it inside the line as well.
    const inside = (centre: number, h: number) => Math.min(Math.max(centre, h / 2), Math.max(h / 2, height - h / 2));
    const centres = ideal.map((c, k) => inside(c, natural[k]!));
    keep.forEach((k, j) => (centres[k] = placed ? placed[j]! : inside(ideal[k]!, heights[j]!)));
    return { centres, compact: flags, dropped: [...dropped] };
  };

  const flags = shorten(all, natural, compact, height, gap);
  if (flags) return place(all, flags);

  const order = [...all].sort((a, b) => priority[b]! - priority[a]! || b - a);
  for (const i of order.slice(0, -1)) {
    dropped[i] = true;
    const keep = all.filter((k) => !dropped[k]);
    const kept = shorten(keep, natural, compact, height, gap);
    if (kept) return place(keep, kept);
  }
  // Not even one label fits: keep the most important, on one line, as near its date as the line allows.
  const best = order.at(-1)!;
  return place([best], all.map((k) => k === best));
}
