export type Pt = [number, number];

const f = (n: number) => (Math.round(n * 10) / 10).toString();

/** Smooth path through points (Catmull-Rom converted to cubic Béziers). */
export function smoothLine(points: Pt[], tension = 0.5, moveTo = true): string {
  if (points.length === 0) return "";
  const [x0, y0] = points[0]!;
  let d = moveTo ? `M${f(x0)},${f(y0)}` : `L${f(x0)},${f(y0)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[i + 2] ?? p2;
    const t = tension / 3;
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) * t, p1[1] + (p2[1] - p0[1]) * t];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) * t, p2[1] - (p3[1] - p1[1]) * t];
    d += ` C${f(c1[0])},${f(c1[1])} ${f(c2[0])},${f(c2[1])} ${f(p2[0])},${f(p2[1])}`;
  }
  return d;
}

export interface StreamLayer {
  key: string;
  name: string;
  top: Pt[];
  bottom: Pt[];
  path: string;
  /** Index of the month where this layer is thickest, and its thickness. */
  peakIndex: number;
  peakThickness: number;
}

/**
 * Stack series into a centred ("silhouette") streamgraph.
 * values[i][j] = series i at month j.
 */
export function streamLayers(series: { key: string; name: string; values: number[] }[], months: number, width: number, height: number): StreamLayer[] {
  if (series.length === 0 || months === 0) return [];
  const totals = Array.from({ length: months }, (_, j) => series.reduce((s, ser) => s + Math.max(0, ser.values[j] ?? 0), 0));
  const maxTotal = Math.max(1e-9, ...totals);
  const scale = height / maxTotal;
  const xs = Array.from({ length: months }, (_, j) => (months === 1 ? width / 2 : (j / (months - 1)) * width));
  const base = totals.map((t) => height / 2 - (t * scale) / 2);
  const running = [...base];
  return series.map((ser) => {
    const top: Pt[] = [];
    const bottom: Pt[] = [];
    let peakIndex = 0;
    let peakThickness = -1;
    for (let j = 0; j < months; j++) {
      const v = Math.max(0, ser.values[j] ?? 0) * scale;
      const y0 = running[j]!;
      top.push([xs[j]!, y0]);
      bottom.push([xs[j]!, y0 + v]);
      running[j] = y0 + v;
      if (v > peakThickness) {
        peakThickness = v;
        peakIndex = j;
      }
    }
    const rev = [...bottom].reverse();
    const path = `${smoothLine(top, 0.6)} ${smoothLine(rev, 0.6, false)} Z`;
    return { key: ser.key, name: ser.name, top, bottom, path, peakIndex, peakThickness };
  });
}

/**
 * Two paths with identical command structure: a tangle and a straight line.
 * Motion can morph between them because every command lines up.
 */
export function tanglePaths(seed: number, width: number, y: number): { tangled: string; straight: string } {
  const segs = 6;
  let s = seed * 9301 + 49297;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  let tangled = `M0,${f(y)}`;
  let straight = `M0,${f(y)}`;
  for (let i = 1; i <= segs; i++) {
    const x = (i / segs) * width;
    const px = ((i - 1) / segs) * width;
    const amp = 34;
    const c1x = px + (rnd() - 0.2) * width * 0.45;
    const c1y = y + (rnd() - 0.5) * amp * 2;
    const c2x = x - (rnd() - 0.2) * width * 0.45;
    const c2y = y + (rnd() - 0.5) * amp * 2;
    const ey = i === segs ? y : y + (rnd() - 0.5) * amp;
    tangled += ` C${f(c1x)},${f(c1y)} ${f(c2x)},${f(c2y)} ${f(x)},${f(ey)}`;
    straight += ` C${f(px + (x - px) / 3)},${f(y)} ${f(px + ((x - px) * 2) / 3)},${f(y)} ${f(x)},${f(y)}`;
  }
  return { tangled, straight };
}

export function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const toRad = (d: number) => ((d - 90) * Math.PI) / 180;
  const sweep = Math.min(359.99, Math.max(0, endDeg - startDeg));
  const a0 = toRad(startDeg);
  const a1 = toRad(startDeg + sweep);
  const large = sweep > 180 ? 1 : 0;
  return `M${f(cx + r * Math.cos(a0))},${f(cy + r * Math.sin(a0))} A${f(r)},${f(r)} 0 ${large} 1 ${f(cx + r * Math.cos(a1))},${f(cy + r * Math.sin(a1))}`;
}

/** Point on a circle, 0deg at 12 o'clock, clockwise. */
export function polar(cx: number, cy: number, r: number, deg: number): Pt {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}
