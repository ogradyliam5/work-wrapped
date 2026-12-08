// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WrappedSlide, type SceneKind } from "@workwrapped/schema";
import { SceneRenderer, WrappedPlayer, sampleEvidence, sampleSlides } from "./index";

beforeAll(() => {
  // Finish motion animations instantly so exit transitions don't linger between assertions.
  MotionGlobalConfig.skipAnimations = true;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const indexOf = (kind: SceneKind) => sampleSlides.findIndex((s) => s.scene === kind);
const slideOf = (kind: SceneKind) => sampleSlides[indexOf(kind)] as WrappedSlide;
const root = () => document.querySelector(".ww-root") as HTMLElement;
const stage = () => document.querySelector(".ww-stage") as HTMLElement;
const press = (key: string, target: Element | Window = document.body) => act(() => void fireEvent.keyDown(target, { key }));

/** A ResizeObserver that reports every observed element at the given content-box size. */
function sizedObserver(width: number, height: number) {
  return class {
    constructor(private readonly cb: ResizeObserverCallback) {}
    observe(target: Element) {
      this.cb([{ target, contentRect: { width, height } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve() {}
    disconnect() {}
  };
}

describe("SceneRenderer", () => {
  it.each(sampleSlides.map((s) => [s.scene, s] as const))("renders the %s scene from the fixture", (_kind, slide) => {
    for (const active of [false, true]) {
      const { container, unmount } = render(<SceneRenderer slide={slide} active={active} reducedMotion={!active} />);
      const section = container.querySelector(`section[data-scene="${slide.scene}"]`);
      expect(section).not.toBeNull();
      expect(section?.getAttribute("aria-label")).toBe(slide.headline);
      expect(section?.textContent).toContain(slide.headline);
      expect(section?.classList.contains(`ww-pal-${slide.palette}`)).toBe(true);
      unmount();
    }
  });

  it("says 'on this device' only for stories built on the device", () => {
    const intro = slideOf("intro") as Extract<WrappedSlide, { scene: "intro" }>;
    const server = { ...intro, data: { ...intro.data, builtOn: "server" as const } };
    const { container, unmount } = render(<SceneRenderer slide={server} active={false} />);
    expect(container.textContent).toContain("Made from your activity patterns");
    expect(container.textContent).not.toContain("on this device");
    unmount();
    const device = { ...intro, data: { ...intro.data, builtOn: "device" as const } };
    const again = render(<SceneRenderer slide={device} active={false} />);
    expect(again.container.textContent).toContain("Made from your activity patterns on this device");
  });

  it("shows final counter values immediately under reduced motion", () => {
    const { container } = render(<SceneRenderer slide={slideOf("year-in-motion")} active reducedMotion />);
    const live = [...container.querySelectorAll(".ww-counter__live")].map((el) => el.textContent);
    expect(live).toContain("14,286");
    expect(live.every((t) => t !== "0")).toBe(true);
  });

  it("marks possible moments and offers their evidence", () => {
    render(<SceneRenderer slide={slideOf("standout-moments")} active={false} />);
    expect(screen.getByText("Possible highlight — check the evidence")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Check the evidence for Ran Contoso's first ops hackathon/ })).toBeTruthy();
  });

  it("shows a provenance badge for AI-assisted slides only", () => {
    const { unmount } = render(<SceneRenderer slide={slideOf("defining-achievement")} active={false} />);
    expect(screen.getByText("Deep research")).toBeTruthy();
    unmount();
    render(<SceneRenderer slide={slideOf("rhythm")} active={false} />);
    expect(document.querySelector(".ww-badge")).toBeNull();
  });

  it("toggles the 'How we counted' footnote", () => {
    const slide = slideOf("meeting-marathon");
    render(<SceneRenderer slide={slide} active={false} />);
    const toggle = screen.getByRole("button", { name: "How we counted" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    act(() => void fireEvent.click(toggle));
    expect(screen.getByRole("region", { name: "How we counted" }).textContent).toContain(slide.footnote);
  });
});

// Real planner output, when the demo pipeline has been run (out/demo/slides.analytics.json).
const realFile = resolve(dirname(fileURLToPath(import.meta.url)), "../../../out/demo/slides.analytics.json");
const realSlides: WrappedSlide[] = existsSync(realFile) ? WrappedSlide.array().parse(JSON.parse(readFileSync(realFile, "utf8"))) : [];

describe.skipIf(realSlides.length === 0)("SceneRenderer with real planner output", () => {
  it.each(realSlides.map((s) => [s.scene, s] as const))("renders the real %s slide", (_kind, slide) => {
    for (const active of [false, true]) {
      const { container, unmount } = render(<SceneRenderer slide={slide} active={active} reducedMotion={!active} />);
      const section = container.querySelector(`section[data-scene="${slide.scene}"]`);
      expect(section?.textContent?.length ?? 0).toBeGreaterThan(0);
      unmount();
    }
  });

  it("plays the whole real story in the player", () => {
    render(<WrappedPlayer slides={realSlides} autoAdvance={false} />);
    for (let i = 1; i < realSlides.length; i++) press("ArrowRight");
    expect(root().dataset.index).toBe(String(realSlides.length - 1));
  });
});

describe("WrappedPlayer", () => {
  it("navigates with the arrow keys, Home and End, and reports slide changes", () => {
    const onSlideChange = vi.fn();
    render(<WrappedPlayer slides={sampleSlides} autoAdvance={false} onSlideChange={onSlideChange} />);
    expect(root().dataset.index).toBe("0");
    expect(onSlideChange).toHaveBeenLastCalledWith(0, sampleSlides[0]);

    press("ArrowRight");
    expect(root().dataset.index).toBe("1");
    expect(onSlideChange).toHaveBeenLastCalledWith(1, sampleSlides[1]);
    expect(screen.getByText(`2 of ${sampleSlides.length}: ${sampleSlides[1]!.headline}`)).toBeTruthy();

    press("ArrowRight");
    press("ArrowLeft");
    expect(root().dataset.index).toBe("1");

    press("End");
    expect(root().dataset.index).toBe(String(sampleSlides.length - 1));
    press("ArrowRight");
    expect(root().dataset.index).toBe(String(sampleSlides.length - 1));
    press("Home");
    expect(root().dataset.index).toBe("0");
    press("ArrowLeft");
    expect(root().dataset.index).toBe("0");
  });

  it("toggles pause with Space and the pause button", () => {
    render(<WrappedPlayer slides={sampleSlides} />);
    const pause = screen.getByRole("button", { name: "Pause" });
    expect(pause.getAttribute("aria-pressed")).toBe("false");
    expect(root().dataset.paused).toBe("false");

    press(" ");
    const play = screen.getByRole("button", { name: "Play" });
    expect(play.getAttribute("aria-pressed")).toBe("true");
    expect(root().dataset.paused).toBe("true");

    press(" ");
    expect(screen.getByRole("button", { name: "Pause" }).getAttribute("aria-pressed")).toBe("false");

    act(() => void fireEvent.click(screen.getByRole("button", { name: "Pause" })));
    expect(root().dataset.paused).toBe("true");
  });

  it("calls onClose on Escape", () => {
    const onClose = vi.fn();
    render(<WrappedPlayer slides={sampleSlides} onClose={onClose} />);
    press("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows final counter values when reducedMotion is set", () => {
    render(<WrappedPlayer slides={sampleSlides} initialIndex={indexOf("year-in-motion")} reducedMotion autoAdvance={false} />);
    const live = [...document.querySelectorAll('[data-ww-active="true"] .ww-counter__live')].map((el) => el.textContent);
    expect(live).toContain("14,286");
    expect(live).not.toContain("0");
    expect(root().classList.contains("ww-reduced")).toBe(true);
  });

  it("exports exactly the selected share options", async () => {
    const onExport = vi.fn();
    render(<WrappedPlayer slides={sampleSlides} initialIndex={indexOf("share")} onExport={onExport} />);
    const rhythm = screen.getByRole("checkbox", { name: /Your rhythm/ }) as HTMLInputElement;
    const projects = screen.getByRole("checkbox", { name: /Top projects/ }) as HTMLInputElement;
    expect(rhythm.checked).toBe(false);
    expect(projects.checked).toBe(true);

    act(() => void fireEvent.click(rhythm));
    act(() => void fireEvent.click(projects));
    act(() => void fireEvent.click(screen.getByRole("button", { name: /Export selected/ })));

    expect(onExport).toHaveBeenCalledWith(["s22-summary", "s20-defining", "s04-rhythm"]);
    await waitFor(() => expect(screen.getByRole("status").textContent ?? "").toMatch(/Exporting 3 scenes/));
  });

  it("disables export when nothing is selected", () => {
    const onExport = vi.fn();
    render(<WrappedPlayer slides={sampleSlides} initialIndex={indexOf("share")} onExport={onExport} />);
    act(() => void fireEvent.click(screen.getByRole("button", { name: "Select all" })));
    act(() => void fireEvent.click(screen.getByRole("button", { name: "Clear all" })));
    const exportBtn = screen.getByRole("button", { name: /Export selected \(0\)/ }) as HTMLButtonElement;
    expect(exportBtn.disabled).toBe(true);
  });

  it("lets the person choose a different defining achievement", () => {
    const onChoose = vi.fn();
    render(<WrappedPlayer slides={sampleSlides} initialIndex={indexOf("defining-achievement")} onChooseDefiningAchievement={onChoose} />);
    act(() => void fireEvent.click(screen.getByRole("button", { name: "Choose a different one" })));
    expect(root().dataset.paused).toBe("true");
    const dialog = screen.getByRole("dialog", { name: "Choose a different defining moment" });
    act(() => void fireEvent.click(within(dialog).getByRole("button", { name: "Atlas beta shipped to Finance" })));
    expect(onChoose).toHaveBeenCalledWith("ev-atlas-beta");
  });

  it("opens evidence via onOpenEvidence and shows the evidence sheet with links routed to onOpenLink", () => {
    const onOpenEvidence = vi.fn();
    const onOpenLink = vi.fn();
    render(<WrappedPlayer slides={sampleSlides} evidence={sampleEvidence} initialIndex={indexOf("standout-moments")} onOpenEvidence={onOpenEvidence} onOpenLink={onOpenLink} />);
    act(() => void fireEvent.click(screen.getByRole("button", { name: /See the evidence/ })));
    expect(onOpenEvidence).toHaveBeenCalledWith(slideOf("standout-moments").evidenceIds);
    const sheet = screen.getByRole("dialog", { name: "Evidence" });
    expect(within(sheet).getByText("Harbour is live")).toBeTruthy();
    expect(root().dataset.paused).toBe("true");
    act(() => void fireEvent.click(within(sheet).getAllByRole("button", { name: "Open original" })[0]!));
    expect(onOpenLink).toHaveBeenCalledWith("https://outlook.office.com/mail/id/mail-golive");
    press("Escape", sheet);
    expect(screen.queryByRole("dialog", { name: "Evidence" })).toBeNull();
  });

  it("pauses auto-advance while the footnote is open", () => {
    render(<WrappedPlayer slides={sampleSlides} initialIndex={indexOf("rhythm")} />);
    expect(root().dataset.paused).toBe("false");
    act(() => void fireEvent.click(screen.getByRole("button", { name: "How we counted" })));
    expect(root().dataset.paused).toBe("true");
  });

  it("auto-advances after the scene's duration", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(<WrappedPlayer slides={sampleSlides} />);
    expect(root().dataset.index).toBe("0");
    act(() => void vi.advanceTimersByTime(6600));
    expect(root().dataset.index).toBe("1");
  });

  it("does not auto-advance when autoAdvance is false", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(<WrappedPlayer slides={sampleSlides} autoAdvance={false} />);
    act(() => void vi.advanceTimersByTime(20000));
    expect(root().dataset.index).toBe("0");
  });

  it("swipes left to go forward", () => {
    render(<WrappedPlayer slides={sampleSlides} autoAdvance={false} />);
    const stage = document.querySelector(".ww-stage") as HTMLElement;
    act(() => void fireEvent.pointerDown(stage, { pointerId: 1, button: 0, clientX: 300, clientY: 400 }));
    act(() => void fireEvent.pointerMove(stage, { pointerId: 1, clientX: 180, clientY: 405 }));
    act(() => void fireEvent.pointerUp(stage, { pointerId: 1, button: 0, clientX: 120, clientY: 405 }));
    expect(root().dataset.index).toBe("1");
  });

  it("keeps 'How we counted' inside the card on a phone", () => {
    vi.stubGlobal("ResizeObserver", sizedObserver(390, 844));
    try {
      render(<WrappedPlayer slides={sampleSlides} initialIndex={indexOf("meeting-marathon")} autoAdvance={false} />);
      act(() => void fireEvent.click(screen.getByRole("button", { name: "How we counted" })));
      const note = screen.getByRole("region", { name: "How we counted" });
      expect(stage().contains(note)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("fills its container when embedded and never offers full screen", () => {
    const onClose = vi.fn();
    render(<WrappedPlayer slides={sampleSlides} embedded onClose={onClose} autoAdvance={false} />);
    expect(root().classList.contains("ww-root--embedded")).toBe(true);
    expect(screen.queryByRole("button", { name: /full screen/i })).toBeNull();
    // Embedded players listen on their own element, not the host window.
    press("ArrowRight", root());
    expect(root().dataset.index).toBe("1");
  });
});

describe("WrappedPlayer on a wide screen", () => {
  // jsdom has no layout: a ResizeObserver stub reports the size the player's root would have
  // (the same 1000px-wide, at-least-square threshold as the stylesheet's desktop block).
  beforeEach(() => void vi.stubGlobal("ResizeObserver", sizedObserver(1280, 800)));
  afterEach(() => void vi.unstubAllGlobals());

  it("opens 'How we counted' in a panel beside the card; Esc closes it and focus returns", () => {
    render(<WrappedPlayer slides={sampleSlides} initialIndex={indexOf("meeting-marathon")} autoAdvance={false} />);
    const trigger = screen.getByRole("button", { name: "How we counted" });
    act(() => {
      trigger.focus();
      fireEvent.click(trigger);
    });

    const panel = screen.getByRole("region", { name: "How we counted" });
    expect(stage().contains(panel)).toBe(false);
    expect(stage().parentElement?.contains(panel)).toBe(true);
    expect(panel.textContent).toContain(slideOf("meeting-marathon").footnote);
    expect(panel.querySelector("h2")?.textContent).toBe("How we counted");
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(root().dataset.paused).toBe("true");

    press("Escape", document.activeElement!);
    expect(screen.queryByRole("region", { name: "How we counted" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "How we counted" }));
    expect(root().dataset.paused).toBe("false");
  });

  it("opens the evidence beside the card too", () => {
    render(<WrappedPlayer slides={sampleSlides} evidence={sampleEvidence} initialIndex={indexOf("standout-moments")} autoAdvance={false} />);
    const trigger = screen.getByRole("button", { name: /See the evidence/ });
    act(() => {
      trigger.focus();
      fireEvent.click(trigger);
    });

    const panel = screen.getByRole("region", { name: "The evidence" });
    expect(stage().contains(panel)).toBe(false);
    expect(stage().parentElement?.contains(panel)).toBe(true);
    expect(within(panel).getByText("Harbour is live")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Evidence" })).toBeNull();
    expect(panel.contains(document.activeElement)).toBe(true);

    act(() => void fireEvent.click(within(panel).getByRole("button", { name: "Close the evidence" })));
    expect(screen.queryByRole("region", { name: "The evidence" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /See the evidence/ }));
  });

  it("closes the panel when the story moves on", () => {
    render(<WrappedPlayer slides={sampleSlides} initialIndex={indexOf("meeting-marathon")} autoAdvance={false} />);
    act(() => void fireEvent.click(screen.getByRole("button", { name: "How we counted" })));
    expect(screen.getByRole("region", { name: "How we counted" })).toBeTruthy();
    press("ArrowRight");
    expect(screen.queryByRole("region", { name: "How we counted" })).toBeNull();
    expect(root().dataset.paused).toBe("false");
  });
});
