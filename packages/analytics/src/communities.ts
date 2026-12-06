export interface WeightedEdge {
  source: string;
  target: string;
  weight: number;
}

/**
 * Deterministic weighted label propagation. Nodes are visited in sorted order; each adopts the label
 * with the highest total edge weight among its neighbours (ties: keep current label if tied, else the
 * lexicographically smallest). Returns node -> community label (a member id).
 */
export function labelPropagation(nodes: readonly string[], edges: readonly WeightedEdge[], maxRounds = 50): Map<string, string> {
  const order = [...new Set(nodes)].sort();
  const adj = new Map<string, Array<[string, number]>>();
  for (const n of order) adj.set(n, []);
  for (const e of edges) {
    if (e.source === e.target || e.weight <= 0) continue;
    adj.get(e.source)?.push([e.target, e.weight]);
    adj.get(e.target)?.push([e.source, e.weight]);
  }
  for (const list of adj.values()) list.sort((a, b) => a[0].localeCompare(b[0]));
  const label = new Map(order.map((n) => [n, n] as const));
  for (let round = 0; round < maxRounds; round++) {
    let changed = false;
    for (const n of order) {
      const neigh = adj.get(n)!;
      if (neigh.length === 0) continue;
      const score = new Map<string, number>();
      for (const [m, w] of neigh) {
        const l = label.get(m)!;
        score.set(l, (score.get(l) ?? 0) + w);
      }
      let best = -Infinity;
      for (const v of score.values()) best = Math.max(best, v);
      const current = label.get(n)!;
      const eps = 1e-12;
      let next: string;
      if ((score.get(current) ?? -Infinity) >= best - eps) next = current;
      else next = [...score.entries()].filter(([, v]) => v >= best - eps).map(([l]) => l).sort()[0]!;
      if (next !== current) {
        label.set(n, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return label;
}

/** Group a node->label map into member lists (sorted), largest first. */
export function groupLabels(labels: Map<string, string>): string[][] {
  const groups = new Map<string, string[]>();
  for (const [n, l] of labels) {
    let g = groups.get(l);
    if (!g) groups.set(l, (g = []));
    g.push(n);
  }
  return [...groups.values()].map((g) => g.sort()).sort((a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!));
}
