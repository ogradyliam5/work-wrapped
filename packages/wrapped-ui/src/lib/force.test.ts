import { describe, expect, it } from "vitest";
import { seededRandom } from "@workwrapped/schema";
import { firstName, layoutNetwork, networkLayout, pendingNetworkLayout, type NetInputEdge, type NetInputNode } from "./force";

/** Dense, near-uniform data shaped like real planner output: 24 people, ~107 edges, weights 0.94..1. */
function denseNetwork() {
  const rnd = seededRandom("dense");
  const names = ["Aisling Kennedy", "Marco Rossi", "Tomás Walsh", "Oisín Ryan", "Rajesh Iyer", "Emma Fitzgerald", "Lena Novak", "Fiona Byrne", "Kevin Doyle", "Sinéad Kelly", "Ahmed Khan", "Chen Wei", "Laura Murphy", "Pádraig Quinn", "Yuki Tanaka", "Grace Lee", "David Brennan", "Sara Lopez", "Niall Burke", "Eva Schmidt", "Liam Daly", "Zara Ahmed", "Owen Price", "Maya Patel"];
  const communities = ["c-atlas", "c-pilot", "c-lake", "c-rfp"];
  const nodes: NetInputNode[] = names.map((label, i) => ({ id: `p${i}`, label, weight: i === 0 ? 1 : 0.94 + rnd() * 0.055, communityId: communities[i < 12 ? 0 : i < 16 ? 1 : i < 20 ? 2 : 3] }));
  const edges: NetInputEdge[] = [];
  for (let i = 0; i < names.length && edges.length < 107; i++) for (let j = i + 1; j < names.length && edges.length < 107; j++) if (rnd() < 0.42) edges.push({ source: `p${i}`, target: `p${j}`, weight: 0.9 + rnd() * 0.1 });
  return { nodes, edges, communities };
}

describe("layoutNetwork", () => {
  const { nodes, edges, communities } = denseNetwork();
  const layout = layoutNetwork(nodes, edges, communities, 1000);
  const c = layout.size / 2;

  it("keeps every node inside the frame and off the 'you' disc", () => {
    for (const n of layout.nodes) {
      expect(n.x - n.r).toBeGreaterThanOrEqual(0);
      expect(n.y - n.r).toBeGreaterThanOrEqual(0);
      expect(n.x + n.r).toBeLessThanOrEqual(layout.size);
      expect(n.y + n.r).toBeLessThanOrEqual(layout.size);
      expect(Math.hypot(n.x - c, n.y - c) - n.r).toBeGreaterThanOrEqual(64);
    }
  });

  it("does not overlap nodes even with dense, near-uniform weights", () => {
    const ns = layout.nodes;
    for (let i = 0; i < ns.length; i++)
      for (let j = i + 1; j < ns.length; j++) {
        const a = ns[i]!;
        const b = ns[j]!;
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
      }
  });

  it("uses the whole orbit around 'you' rather than clumping to one side", () => {
    const quadrants = new Set(layout.nodes.map((n) => `${n.x >= c ? "r" : "l"}${n.y >= c ? "b" : "t"}`));
    expect(quadrants.size).toBe(4);
    const cx = layout.nodes.reduce((s, n) => s + n.x, 0) / layout.nodes.length;
    const cy = layout.nodes.reduce((s, n) => s + n.y, 0) / layout.nodes.length;
    expect(Math.hypot(cx - c, cy - c)).toBeLessThan(layout.size * 0.08);
  });

  it("labels the strongest ties by first name and caps the drawn edges", () => {
    const labelled = layout.nodes.filter((n) => n.labelled);
    expect(labelled.length).toBeGreaterThanOrEqual(6);
    expect(labelled.length).toBeLessThanOrEqual(8);
    expect(layout.nodes[0]!.labelled).toBe(true);
    expect(firstName("Aisling Kennedy")).toBe("Aisling");
    expect(firstName("Kennedy, Aisling")).toBe("Aisling");
    expect(layout.edges.length).toBeLessThanOrEqual(40);
  });

  it("is deterministic", () => {
    const again = layoutNetwork(nodes, edges, communities, 1000);
    expect(again.nodes.map((n) => [Math.round(n.x), Math.round(n.y)])).toEqual(layout.nodes.map((n) => [Math.round(n.x), Math.round(n.y)]));
  });

  it("copes with empty and single-node input", () => {
    expect(layoutNetwork([], [], []).nodes).toEqual([]);
    const one = layoutNetwork([{ id: "a", label: "Ann Lee", weight: 3 }], [], []);
    expect(one.nodes).toHaveLength(1);
    expect(one.nodes[0]!.labelled).toBe(true);
  });
});

describe("networkLayout (memoised, resumable)", () => {
  it("gives exactly the synchronous layout, whether run in slices or all at once", () => {
    const { nodes, edges, communities } = denseNetwork();
    const pending = pendingNetworkLayout(nodes, edges, communities, 1000);
    // A few idle slices, then the scene mounts and finishes the rest.
    expect(pending.step()).toBe(false);
    expect(pending.step()).toBe(false);
    const sliced = networkLayout(nodes, edges, communities, 1000);
    expect(sliced).toEqual(layoutNetwork(nodes, edges, communities, 1000));
  });

  it("computes each input once", () => {
    const { nodes, edges, communities } = denseNetwork();
    const first = networkLayout(nodes, edges, communities, 1000);
    expect(networkLayout(nodes, edges, [...communities], 1000)).toBe(first);
    expect(pendingNetworkLayout(nodes, edges, communities, 1000).step()).toBe(true);
    expect(networkLayout(nodes, edges, communities, 600)).not.toBe(first);
  });
});
