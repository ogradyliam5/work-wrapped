// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SlideOf } from "@workwrapped/schema";
import { sampleSlides } from "../fixtures/sample-slides";
import { layoutNetwork, pendingNetworkLayout } from "./force";
import { prepareInIdle, prepareSlide } from "./prepare";

const circleSlide = () => {
  const s = sampleSlides.find((x) => x.scene === "circle") as SlideOf<"circle">;
  // A fresh copy of the data, so the memoised layout starts cold in each test.
  return { ...s, data: { ...s.data, nodes: [...s.data.nodes], edges: [...s.data.edges] } } as SlideOf<"circle">;
};

afterEach(() => vi.useRealTimers());

describe("prepareSlide / prepareInIdle", () => {
  it("only has work for scenes with something heavy to precompute", () => {
    expect(prepareSlide(sampleSlides.find((x) => x.scene === "intro"))).toBeUndefined();
    expect(prepareSlide(undefined)).toBeUndefined();
    expect(prepareSlide(circleSlide())).toBeDefined();
  });

  it("computes the collaboration network's layout ahead of time, in slices", () => {
    vi.useFakeTimers();
    const slide = circleSlide();
    const { nodes, edges, communities } = slide.data;
    const ids = communities.map((c) => c.id);
    prepareInIdle([slide], 100);
    vi.advanceTimersByTime(5000);
    // Already finished: the scene's own call does no simulation work.
    expect(pendingNetworkLayout(nodes, edges, ids, 1000).step()).toBe(true);
    expect(pendingNetworkLayout(nodes, edges, ids, 1000).finish()).toEqual(layoutNetwork(nodes, edges, ids, 1000));
  });

  it("stops when cancelled, keeping the progress made", () => {
    vi.useFakeTimers();
    const slide = circleSlide();
    const { nodes, edges, communities } = slide.data;
    const cancel = prepareInIdle([slide], 100);
    cancel();
    vi.advanceTimersByTime(5000);
    expect(pendingNetworkLayout(nodes, edges, communities.map((c) => c.id), 1000).step()).toBe(false);
  });
});
