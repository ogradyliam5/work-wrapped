import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ShareBundle, type WrappedSlide } from "@workwrapped/schema";
import { BUNDLE_ISLAND, buildShareBundle, escapeJsonForHtml, exportPortableHtmlFile, readEmbeddedBundle, renderPortableHtml } from "./index";
import { readEmbeddedBundleLoose } from "./island";

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const NOW = new Date("2026-12-06T12:00:00Z");

function slides(): WrappedSlide[] {
  return [
    { id: "intro", order: 0, palette: "ember", scene: "intro", headline: "Hi Alex", evidenceIds: [], provenance: ["deterministic"], shareable: true, data: { firstName: "Alex", periodLabel: "2026", tagline: "Your year" } },
    {
      id: "moments",
      order: 2,
      palette: "aurora",
      scene: "standout-moments",
      headline: "Moments — see https://contoso.sharepoint.com/sites/x and mail alex@contoso.com",
      evidenceIds: ["ev1", "ev2"],
      provenance: ["heuristic"],
      shareable: true,
      data: {
        moments: [
          { eventId: "e1", date: "2026-03-14T10:00:00Z", title: "Launched Atlas (ping sam.rivera@contoso.com)", detail: "Notes at www.contoso.com/atlas", type: "go-live", confidence: "confirmed" },
        ],
      },
    },
    {
      id: "recognition",
      order: 3,
      palette: "sunrise",
      scene: "recognition",
      headline: "People noticed",
      evidenceIds: ["ev3"],
      provenance: ["heuristic"],
      shareable: true,
      data: { items: [{ eventId: "e2", date: "2026-06-05T10:00:00Z", title: "Thanked", type: "recognition", confidence: "likely", quote: "Huge thanks, Alex — you saved the quarter!", from: "Finance director" }] },
    },
    {
      id: "defining",
      order: 4,
      palette: "ember",
      scene: "defining-achievement",
      headline: "Your defining moment",
      evidenceIds: ["ev1"],
      provenance: ["heuristic"],
      shareable: true,
      data: {
        moment: { eventId: "e1", date: "2026-03-14T10:00:00Z", title: "Launched Atlas", type: "go-live", confidence: "confirmed" },
        headline: "You took Atlas live",
        story: "From pilot to GA.",
        alternatives: [{ eventId: "e9", title: "A private thing I didn't pick" }],
      },
    },
    { id: "private", order: 1, palette: "mono", scene: "looking-ahead", headline: "Private", evidenceIds: [], provenance: ["deterministic"], shareable: false, data: { suggestions: ["Ask for a raise"] } },
    { id: "share", order: 5, palette: "mono", scene: "share", headline: "Share", evidenceIds: [], provenance: ["deterministic"], shareable: true, data: { options: [] } },
  ];
}

const report = () => ({ reportId: "rep_1", user: { firstName: "Alex" }, period: { label: "2026" }, slides: slides() });

describe("buildShareBundle", () => {
  it("keeps only selected, shareable story slides in order", () => {
    const bundle = buildShareBundle(report(), ["defining", "intro", "private", "share", "moments", "unknown"], { now: NOW });
    expect(bundle.slides.map((s) => s.id)).toEqual(["intro", "moments", "defining"]);
    expect(bundle.slides.map((s) => s.order)).toEqual([0, 1, 2]);
    expect(bundle).toMatchObject({ schemaVersion: "1.0.0", reportId: "rep_1", firstName: "Alex", periodLabel: "2026", createdAt: NOW.toISOString() });
    expect(ShareBundle.safeParse(bundle).success).toBe(true);
  });

  it("strips evidence ids, quotes, alternatives, links and e-mail addresses", () => {
    const bundle = buildShareBundle(report(), ["moments", "recognition", "defining"], { now: NOW });
    const json = JSON.stringify(bundle);
    expect(bundle.slides.every((s) => s.evidenceIds.length === 0)).toBe(true);
    expect(json).not.toMatch(/ev1|ev2|ev3/);
    expect(json).not.toContain("Huge thanks");
    expect(json).not.toContain("private thing");
    expect(json).not.toMatch(/https?:|www\.|sharepoint/);
    expect(json).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    expect(json).toContain("Finance director");
    expect(json).toContain("Launched Atlas");
    const defining = bundle.slides.find((s) => s.scene === "defining-achievement");
    expect(defining?.scene === "defining-achievement" && defining.data.alternatives).toEqual([]);
  });

  it("keeps every scene valid after scrubbing (e.g. per-channel mail counts)", () => {
    const connections: WrappedSlide = {
      id: "conn",
      order: 0,
      palette: "lime",
      scene: "connections",
      headline: "Your people",
      evidenceIds: ["ev9"],
      provenance: ["deterministic"],
      shareable: true,
      data: { people: [{ id: "p1", name: "Sam Rivera <sam@contoso.com>", interactions: 210, activeMonths: 12, channels: { mail: 80, chat: 90, meetings: 40 }, since: "2026-01" }] },
    };
    const bundle = buildShareBundle({ ...report(), slides: [connections] }, ["conn"], { now: NOW });
    expect(bundle.slides).toHaveLength(1);
    const people = bundle.slides[0]?.scene === "connections" ? bundle.slides[0].data.people : [];
    expect(people[0]?.channels.mail).toBe(80);
    expect(people[0]?.name).not.toContain("@");
  });

  it("returns an empty bundle when nothing shareable is selected", () => {
    expect(buildShareBundle(report(), ["private", "share"], { now: NOW }).slides).toEqual([]);
  });
});

describe("renderPortableHtml", () => {
  const template = `<!DOCTYPE html><html><head><title>__WW_TITLE__</title></head><body><div id="root"></div>${BUNDLE_ISLAND}<script type="module">/* "__WW_SHARE_BUNDLE__" appears in code too */</script></body></html>`;

  function hostileBundle() {
    const base = buildShareBundle(report(), ["intro"], { now: NOW });
    const intro = base.slides[0]!;
    return {
      ...base,
      firstName: `</title><script>alert(1)</script>`,
      slides: [
        {
          ...intro,
          headline: `</script><script>alert("x")</script><!-- ${LS}${PS} $& $' $\` & > done`,
        },
      ],
    } as typeof base;
  }

  it("embeds JSON that cannot break out of the script element", () => {
    const html = renderPortableHtml(hostileBundle(), template);
    const island = html.slice(html.indexOf('id="ww-share-bundle">'), html.indexOf("</script>", html.indexOf('id="ww-share-bundle">')));
    expect(island).not.toContain("<");
    expect(island).not.toContain(LS);
    expect(island).not.toContain(PS);
    expect(html.match(/<script>alert/g)).toBeNull();
    expect(html).toContain("<title>&lt;/title&gt;&lt;script&gt;");
    // The code placeholder is untouched; only the data island was filled.
    expect(html).toContain('"__WW_SHARE_BUNDLE__" appears in code too');
  });

  it("round-trips the exact bundle (no $-pattern mangling)", () => {
    const bundle = hostileBundle();
    const html = renderPortableHtml(bundle, template);
    const start = html.indexOf('id="ww-share-bundle">') + 'id="ww-share-bundle">'.length;
    const json = html.slice(start, html.indexOf("</script>", start));
    expect(JSON.parse(json)).toEqual(bundle);
    const doc = { getElementById: (id: string) => (id === "ww-share-bundle" ? ({ textContent: json } as HTMLElement) : null) };
    expect(readEmbeddedBundle(doc)).toEqual(bundle);
    expect(readEmbeddedBundleLoose(doc)).toEqual(bundle);
  });

  it("escapes every dangerous character", () => {
    const out = escapeJsonForHtml({ a: `</script><!--${LS}${PS}&>` });
    expect(out).not.toMatch(/[<>&]/);
    expect(out).not.toContain(LS);
    expect(JSON.parse(out)).toEqual({ a: `</script><!--${LS}${PS}&>` });
  });

  it("rejects invalid bundles and templates without exactly one data island", () => {
    const bundle = buildShareBundle(report(), ["intro"], { now: NOW });
    expect(() => renderPortableHtml({ ...bundle, slides: [{ nope: true }] } as never, template)).toThrow();
    expect(() => renderPortableHtml(bundle, "<html></html>")).toThrow(/exactly one/);
    expect(() => renderPortableHtml(bundle, template + BUNDLE_ISLAND)).toThrow(/exactly one/);
  });

  it("exportPortableHtmlFile writes the rendered file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ww-export-"));
    try {
      const templatePath = join(dir, "template.html");
      await writeFile(templatePath, template, "utf8");
      const out = await exportPortableHtmlFile(buildShareBundle(report(), ["intro", "moments"], { now: NOW }), join(dir, "nested", "out.html"), templatePath);
      const html = await readFile(out, "utf8");
      expect(html).toContain("<title>Alex&#39;s WorkWrapped 2026</title>");
      expect(html).toContain('"reportId":"rep_1"');
      await expect(exportPortableHtmlFile(buildShareBundle(report(), [], { now: NOW }), join(dir, "x.html"), join(dir, "missing.html"))).rejects.toThrow(/template not found/i);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
