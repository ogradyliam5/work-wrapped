// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import { WrappedPlayer, sampleSlides } from "./index";

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(window, "requestIdleCallback");
  Reflect.deleteProperty(window, "cancelIdleCallback");
});

describe("next-scene warm-up", () => {
  it("lays the next scene out invisibly once the current one has played, then removes it", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    window.requestIdleCallback = ((cb: IdleRequestCallback) => setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 10 }), 0)) as unknown as typeof window.requestIdleCallback;
    window.cancelIdleCallback = ((h: number) => clearTimeout(h)) as typeof window.cancelIdleCallback;
    const next = [...sampleSlides].sort((a, b) => a.order - b.order)[1]!;

    render(<WrappedPlayer slides={sampleSlides} autoAdvance={false} />);
    expect(document.querySelector(".ww-stage__warm")).toBeNull();

    act(() => void vi.advanceTimersByTime(4600));
    const warm = document.querySelector(".ww-stage__warm");
    expect(warm?.getAttribute("aria-hidden")).toBe("true");
    expect(warm?.querySelector(`[data-slide-id="${next.id}"]`)).not.toBeNull();
    // The visible stage still shows only the current scene.
    expect(document.querySelectorAll(".ww-stage__scene .ww-scene")).toHaveLength(1);

    act(() => void vi.advanceTimersByTime(100));
    expect(document.querySelector(".ww-stage__warm")).toBeNull();
  });

  it("does nothing where the browser can't report idle time", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    // Fresh slide objects: the first test already warmed the fixture's second slide.
    render(<WrappedPlayer slides={sampleSlides.map((s) => ({ ...s }))} autoAdvance={false} />);
    act(() => void vi.advanceTimersByTime(6000));
    expect(document.querySelector(".ww-stage__warm")).toBeNull();
  });
});
