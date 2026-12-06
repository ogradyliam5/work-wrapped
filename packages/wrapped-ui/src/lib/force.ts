import { forceCollide, forceRadial, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";

export interface NetInputNode {
  id: string;
  label: string;
  weight: number;
  communityId?: string;
}
export interface NetInputEdge {
  source: string;
  target: string;
  weight: number;
}

export interface LaidNode {
  id: string;
  label: string;
  /** Relative prominence 0..1 (1 = strongest), blending rank and weight. */
  w: number;
  communityIndex: number;
  x: number;
  y: number;
  r: number;
  /** Orbit ring the node was assigned to (0 = innermost). */
  ring: number;
  labelled: boolean;
  /** Where to put the label relative to the node. */
  labelSide: "left" | "right" | "above" | "below";
}
export interface LaidEdge {
  a: LaidNode;
  b: LaidNode;
  w: number;
}
export interface NetworkLayout {
  nodes: LaidNode[];
  edges: LaidEdge[];
  rings: number[];
  size: number;
}

interface SimNode extends SimulationNodeDatum {
  id: string;
  ring: number;
  radius: number;
  tx: number;
  ty: number;
  r: number;
}

const MAX_NODES = 28;
const MAX_EDGES = 40;
const LABELS = 8;
const RING_FRACTIONS = [0.21, 0.33, 0.45];
/** Share of nodes per ring, roughly proportional to each ring's circumference. */
const RING_SHARE = [0.22, 0.34, 0.44];

/**
 * Lay the collaboration network out around "you" at the centre.
 *
 * Built to stay legible for real data, which is often dense (100+ edges) with near-uniform
 * weights: rings are assigned by rank, every community gets its own sector of the orbit
 * sized by membership, members are spread evenly inside their sector, and d3-force then
 * runs synchronously (fixed ticks, no animation frames) only to resolve collisions.
 * Edges are drawn, but they never pull the layout into a clump.
 */
export function layoutNetwork(nodesIn: NetInputNode[], edgesIn: NetInputEdge[], communityIds: string[], size = 1000, ticks = 240): NetworkLayout {
  const steps = layoutNetworkSteps(nodesIn, edgesIn, communityIds, size, ticks);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * {@link layoutNetwork} as a generator that pauses between small batches of simulation ticks,
 * so the work can be spread over idle time. Draining it gives exactly the same layout.
 */
export function* layoutNetworkSteps(nodesIn: NetInputNode[], edgesIn: NetInputEdge[], communityIds: string[], size = 1000, ticks = 240, batch = 10): Generator<void, NetworkLayout, void> {
  const half = size / 2;
  const rings = RING_FRACTIONS.map((f) => f * size);
  const sorted = [...nodesIn]
    .filter((n) => Number.isFinite(n.weight))
    .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id))
    .slice(0, MAX_NODES);
  const n = sorted.length;
  if (n === 0) return { nodes: [], edges: [], rings, size };

  // Prominence: half rank, half weight relative to the max. Near-uniform weights still
  // produce a gentle size gradient from rank instead of an exaggerated min-max stretch.
  const maxW = Math.max(1e-9, ...sorted.map((x) => x.weight));
  const prominence = sorted.map((x, i) => 0.5 * (n === 1 ? 1 : 1 - i / (n - 1)) + 0.5 * Math.max(0, x.weight / maxW));

  // Rings by rank.
  const ringOf: number[] = [];
  const cut0 = Math.max(1, Math.round(n * RING_SHARE[0]!));
  const cut1 = Math.max(cut0 + 1, Math.round(n * (RING_SHARE[0]! + RING_SHARE[1]!)));
  sorted.forEach((_, i) => ringOf.push(i < cut0 ? 0 : i < cut1 ? 1 : 2));

  // Sectors by community, sized by how many shown members each has.
  const groups = communityIds.length > 0 ? communityIds : ["_"];
  const groupOf = (x: NetInputNode) => Math.max(0, groups.indexOf(x.communityId ?? ""));
  const members: number[][] = groups.map(() => []);
  sorted.forEach((x, i) => members[groupOf(x)]!.push(i));
  const angleOf: number[] = new Array(n).fill(0);
  let start = -Math.PI / 2;
  for (const list of members) {
    if (list.length === 0) continue;
    const span = (list.length / n) * Math.PI * 2;
    // Interleave rings inside the sector so neighbours sit on different orbits.
    const ordered = [...list].sort((a, b) => ringOf[a]! - ringOf[b]! || a - b);
    const interleaved: number[] = [];
    const byRing = [0, 1, 2].map((r) => ordered.filter((i) => ringOf[i] === r));
    while (byRing.some((l) => l.length)) for (const l of byRing) if (l.length) interleaved.push(l.shift()!);
    interleaved.forEach((idx, j) => {
      angleOf[idx] = start + ((j + 0.5) / interleaved.length) * span;
    });
    start += span;
  }

  const radiusFor = (p: number) => 12 + p * 20;
  const sim: SimNode[] = sorted.map((x, i) => {
    const ringR = rings[ringOf[i]!]!;
    const a = angleOf[i]!;
    const tx = Math.cos(a) * ringR;
    const ty = Math.sin(a) * ringR;
    return { id: x.id, ring: ringOf[i]!, radius: ringR, tx, ty, r: radiusFor(prominence[i]!), x: tx, y: ty };
  });

  const simulation = forceSimulation<SimNode>(sim)
    .force("anchorX", forceX<SimNode>((d) => d.tx).strength(0.35))
    .force("anchorY", forceY<SimNode>((d) => d.ty).strength(0.35))
    .force("radial", forceRadial<SimNode>((d) => d.radius, 0, 0).strength(0.5))
    .force("collide", forceCollide<SimNode>((d) => d.r + 14).iterations(3).strength(0.9))
    .stop();
  for (let i = 0; i < ticks; i += batch) {
    simulation.tick(Math.min(batch, ticks - i));
    if (i + batch < ticks) yield;
  }

  // Keep everything inside the frame and clear of the "you" disc.
  const limit = half - 26;
  const youClear = 64 + 30;
  const laid: LaidNode[] = sim.map((s, i) => {
    let x = s.x ?? s.tx;
    let y = s.y ?? s.ty;
    const d = Math.hypot(x, y) || 1;
    const clamped = Math.min(limit - s.r, Math.max(youClear + s.r, d));
    x = (x / d) * clamped;
    y = (y / d) * clamped;
    const input = sorted[i]!;
    const cos = x / clamped;
    const sin = y / clamped;
    const labelSide: LaidNode["labelSide"] = Math.abs(cos) > 0.45 ? (cos > 0 ? "right" : "left") : sin < 0 ? "above" : "below";
    return { id: s.id, label: input.label, w: prominence[i]!, communityIndex: groupOf(input), x: x + half, y: y + half, r: s.r, ring: s.ring, labelled: false, labelSide };
  });

  // Label the strongest ties by first name, skipping any label that would collide.
  const boxes: { x0: number; y0: number; x1: number; y1: number }[] = laid.map((p) => ({ x0: p.x - p.r, y0: p.y - p.r, x1: p.x + p.r, y1: p.y + p.r }));
  const font = 38;
  let count = 0;
  const sides: LaidNode["labelSide"][] = ["right", "left", "above", "below"];
  for (const [pi, p] of laid.entries()) {
    if (count >= LABELS) break;
    const text = firstName(p.label);
    const w = text.length * font * 0.56;
    const h = font * 1.1;
    const gap = 10;
    const boxFor = (side: LaidNode["labelSide"]) =>
      side === "right"
        ? { x0: p.x + p.r + gap, y0: p.y - h / 2, x1: p.x + p.r + gap + w, y1: p.y + h / 2 }
        : side === "left"
          ? { x0: p.x - p.r - gap - w, y0: p.y - h / 2, x1: p.x - p.r - gap, y1: p.y + h / 2 }
          : side === "above"
            ? { x0: p.x - w / 2, y0: p.y - p.r - gap - h, x1: p.x + w / 2, y1: p.y - p.r - gap }
            : { x0: p.x - w / 2, y0: p.y + p.r + gap, x1: p.x + w / 2, y1: p.y + p.r + gap + h };
    // Outward side first, then the others.
    for (const side of [p.labelSide, ...sides.filter((s) => s !== p.labelSide)]) {
      const box = boxFor(side);
      const inFrame = box.x0 >= 0 && box.x1 <= size && box.y0 >= 0 && box.y1 <= size;
      const clash = boxes.some((b, bi) => bi !== pi && box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0);
      const youClash = box.x0 < half + 70 && box.x1 > half - 70 && box.y0 < half + 70 && box.y1 > half - 70;
      if (inFrame && !clash && !youClash) {
        p.labelled = true;
        p.labelSide = side;
        boxes.push(box);
        count++;
        break;
      }
    }
  }

  const byId = new Map(laid.map((p) => [p.id, p]));
  const maxEdge = Math.max(1e-9, ...edgesIn.map((e) => e.weight));
  const edges: LaidEdge[] = edgesIn
    .map((e) => ({ a: byId.get(e.source), b: byId.get(e.target), w: e.weight / maxEdge }))
    .filter((e): e is LaidEdge => !!e.a && !!e.b && e.a !== e.b)
    .sort((p, q) => q.w - p.w)
    .slice(0, MAX_EDGES);
  return { nodes: laid, edges, rings, size };
}

/** A layout that may still be part-way through its simulation. */
export class PendingLayout {
  private result: NetworkLayout | undefined;
  private readonly steps: Generator<void, NetworkLayout, void>;
  constructor(steps: Generator<void, NetworkLayout, void>) {
    this.steps = steps;
  }
  /** Advances one batch of ticks. Returns true once the layout is complete. */
  step(): boolean {
    if (this.result) return true;
    const r = this.steps.next();
    if (r.done) this.result = r.value;
    return r.done === true;
  }
  /** Completes the remaining work synchronously and returns the layout. */
  finish(): NetworkLayout {
    while (!this.step());
    return this.result!;
  }
}

// One layout per input (slide data is immutable), so remounting the scene, replaying it or
// preparing it ahead of time never repeats the simulation.
const layouts = new WeakMap<NetInputNode[], WeakMap<NetInputEdge[], Map<string, PendingLayout>>>();

/** The (possibly unfinished) memoised layout for these inputs. */
export function pendingNetworkLayout(nodesIn: NetInputNode[], edgesIn: NetInputEdge[], communityIds: string[], size = 1000): PendingLayout {
  let byEdges = layouts.get(nodesIn);
  if (!byEdges) layouts.set(nodesIn, (byEdges = new WeakMap()));
  let byKey = byEdges.get(edgesIn);
  if (!byKey) byEdges.set(edgesIn, (byKey = new Map()));
  const key = `${size}|${communityIds.join("|")}`;
  let entry = byKey.get(key);
  if (!entry) byKey.set(key, (entry = new PendingLayout(layoutNetworkSteps(nodesIn, edgesIn, communityIds, size))));
  return entry;
}

/** Memoised {@link layoutNetwork}: finishes any work already started ahead of time. */
export function networkLayout(nodesIn: NetInputNode[], edgesIn: NetInputEdge[], communityIds: string[], size = 1000): NetworkLayout {
  return pendingNetworkLayout(nodesIn, edgesIn, communityIds, size).finish();
}

export function firstName(label: string): string {
  const cleaned = label.replace(/\(.*?\)/g, "").trim();
  if (cleaned.includes(",")) return cleaned.split(",")[1]?.trim().split(/\s+/)[0] ?? cleaned;
  return cleaned.split(/\s+/)[0] ?? cleaned;
}
