import { describe, expect, it } from "vitest";
import type { ShareBundle, WrappedSlide } from "@workwrapped/schema";
import {
  buildShareCaption,
  captionFor,
  renderShareCardSvg,
  shareTargetUrl,
} from "./index";

function slide(
  id: string,
  scene: WrappedSlide["scene"],
  headline: string,
): WrappedSlide {
  return {
    id,
    order: 0,
    palette: "ember",
    scene,
    headline,
    evidenceIds: [],
    provenance: ["deterministic"],
    shareable: true,
    data: {},
  } as unknown as WrappedSlide;
}

function bundle(slides: WrappedSlide[]): ShareBundle {
  return {
    schemaVersion: "1.0.0",
    reportId: "r1",
    createdAt: "2026-12-06T12:00:00.000Z",
    firstName: "Alex",
    periodLabel: "2026",
    slides,
  };
}

const STORY = bundle([
  slide("intro", "intro", "Ready, Alex? Here's your 2026"),
  slide("meetings", "meeting-marathon", "319 hours of scheduled meetings"),
  slide("projects", "top-projects", "Your year, told in 5 projects"),
  slide("knot", "problems-solved", "A knot you helped untangle"),
  slide("ahead", "looking-ahead", "Where could 2027 take you?"),
  slide("summary", "summary", "Alex's 2026, wrapped"),
]);

describe("the caption for a post", () => {
  it("turns the chosen scenes into first-person lines and skips greetings", () => {
    expect(buildShareCaption(STORY)).toBe(
      [
        "My 2026 at work, wrapped:",
        "• 319 hours of scheduled meetings",
        "• My year, told in 5 projects",
        "• A knot I helped untangle",
        "",
        "Made with WorkWrapped.",
      ].join("\n"),
    );
  });

  it("keeps to four highlights so a post stays short", () => {
    const many = bundle(
      Array.from({ length: 9 }, (_, i) =>
        slide(`s${i}`, "rhythm", `Highlight ${i}`),
      ),
    );
    expect(
      buildShareCaption(many)
        .split("\n")
        .filter((l) => l.startsWith("• ")),
    ).toHaveLength(4);
  });

  it("still reads well when only greeting scenes are chosen", () => {
    expect(buildShareCaption(bundle([slide("intro", "intro", "Ready?")]))).toBe(
      "My 2026 at work, wrapped.\n\nMade with WorkWrapped.",
    );
  });

  it("never carries an address or a link out of a headline", () => {
    const caption = buildShareCaption(
      bundle([
        slide(
          "a",
          "rhythm",
          "Ping sam@contoso.com at https://contoso.sharepoint.com/x",
        ),
      ]),
    );
    expect(caption).not.toMatch(/contoso\.com|https?:/);
  });
});

describe("where each share button goes", () => {
  const post = {
    caption:
      "My 2026 at work, wrapped:\n• 319 hours of scheduled meetings\n\nMade with WorkWrapped.",
    appUrl: "https://wrapped.example.org",
  };

  it("opens Microsoft's Share to Teams dialog with the app link and a short message", () => {
    const url = new URL(shareTargetUrl("teams", post));
    expect(url.origin + url.pathname).toBe("https://teams.microsoft.com/share");
    expect(url.searchParams.get("href")).toBe("https://wrapped.example.org");
    expect(url.searchParams.get("msgText")).toContain(
      "My 2026 at work, wrapped",
    );
  });

  it("keeps the Teams message within Microsoft's 200-character limit", () => {
    const url = new URL(
      shareTargetUrl("teams", { ...post, caption: "x".repeat(500) }),
    );
    expect(url.searchParams.get("msgText")!.length).toBeLessThanOrEqual(200);
  });

  it("opens the LinkedIn composer with the caption and no link to the organisation's site", () => {
    const url = new URL(shareTargetUrl("linkedin", post));
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/feed/");
    expect(url.searchParams.get("shareActive")).toBe("true");
    expect(url.searchParams.get("text")).toBe(post.caption);
    expect(url.href).not.toContain("wrapped.example.org");
  });

  it("opens Viva Engage without putting the caption in the address", () => {
    const url = shareTargetUrl("viva-engage", post);
    expect(url).toBe("https://engage.cloud.microsoft/");
  });

  it("adds the 'make yours' link for colleagues, but not for the public", () => {
    expect(captionFor("viva-engage", post)).toBe(
      `${post.caption}\n\nMake yours: https://wrapped.example.org`,
    );
    expect(captionFor("teams", post)).toBe(
      `${post.caption}\n\nMake yours: https://wrapped.example.org`,
    );
    expect(captionFor("linkedin", post)).toBe(post.caption);
  });
});

describe("the picture for a post", () => {
  it("is a square SVG naming the person, the period and the highlights", () => {
    const svg = renderShareCardSvg(STORY);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('viewBox="0 0 1080 1080"');
    expect(svg).toContain("Alex");
    expect(svg).toContain("2026");
    expect(svg).toContain("319 hours of scheduled meetings");
    // The picture speaks in the first person, like the caption.
    expect(svg).toContain("My year, told in 5 projects");
    expect(svg).toContain("Alex&apos;s 2026");
    expect(svg).toContain("WorkWrapped");
  });

  it("escapes markup in names and headlines", () => {
    const svg = renderShareCardSvg({
      ...bundle([slide("a", "rhythm", "R&D <script>alert(1)</script>")]),
      firstName: 'A"<b>',
    });
    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain("<b>");
    expect(svg).toContain("R&amp;D");
  });

  it("wraps a long headline onto more than one line", () => {
    const svg = renderShareCardSvg(
      bundle([
        slide(
          "a",
          "rhythm",
          "A very long headline that could never fit on a single line of a square picture card",
        ),
      ]),
    );
    expect(svg.match(/<tspan/g)!.length).toBeGreaterThan(1);
  });

  it("loads nothing from outside the picture", () => {
    expect(renderShareCardSvg(STORY)).not.toMatch(
      /href=|url\(|<image|<foreignObject/,
    );
  });
});
