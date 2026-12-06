import { describe, expect, it } from "vitest";
import { localParts } from "@workwrapped/schema";
import { cleanSubject, contentTokens, extractCodes, normaliseSubject, splitSentences, titleCase, truncate } from "./text";
import { ZonedClock } from "./time";
import { mergeIntervals, totalDuration, clipIntervals } from "./intervals";
import { classifyAddress, isExternalEmail } from "./people";

describe("text", () => {
  it("normalises subjects: strips RE/FW, [tags], ticket refs and numbers", () => {
    expect(normaliseSubject("RE: FW: [ATLAS] Sprint 19 review")).toBe("sprint review");
    expect(normaliseSubject("ATL-123 login timeout fix")).toBe("login timeout fix");
    expect(normaliseSubject("Fwd: Copilot pilot adoption metrics (week 9)")).toBe("copilot pilot adoption metrics week");
    expect(cleanSubject("RE: [ATLAS] Sprint 19 review")).toBe("Sprint 19 review");
  });

  it("drops stop-words, generic work words and excluded names", () => {
    expect(contentTokens("Quick question")).toEqual([]);
    expect(contentTokens("Friday catch-up")).toEqual([]);
    expect(contentTokens("Lakehouse: medallion layer naming conventions")).toEqual(["lakehouse", "medallion", "layer", "naming", "conventions"]);
    expect(contentTokens("Niamh / Declan 1:1", new Set(["niamh", "declan"]))).toEqual([]);
    expect(contentTokens("Sev1 post-incident review")).toEqual(["sev", "post", "incident"]);
  });

  it("extracts codes, ticket prefixes and explicit project names, ignoring generic acronyms", () => {
    const a = extractCodes("[ATLAS] architecture runway");
    expect(a.codes).toEqual(["ATLAS"]);
    expect(extractCodes("ATL-123 login timeout fix").tickets).toEqual(["ATL"]);
    expect(extractCodes("OBS RFP scoring matrix").codes).toEqual(["OBS"]);
    expect(extractCodes("ADR-004 Atlas API gateway.docx")).toEqual({ codes: [], tickets: [], explicitNames: [] });
    expect(extractCodes("Project Atlas: design review").explicitNames).toEqual([{ key: "atlas", name: "Project Atlas" }]);
    expect(extractCodes("Atlas Programme").explicitNames).toEqual([{ key: "atlas", name: "Project Atlas" }]);
    expect(extractCodes("Quick question about the UAT").codes).toEqual([]);
  });

  it("splits sentences and formats text", () => {
    expect(splitSentences("We went live! It completed. Next?")).toEqual(["We went live!", "It completed.", "Next?"]);
    expect(titleCase("observability platform RFP")).toBe("Observability Platform RFP");
    expect(truncate("a ".repeat(200), 20).length).toBeLessThanOrEqual(20);
  });
});

describe("time", () => {
  it("matches the shared localParts across DST transitions", () => {
    const clock = new ZonedClock("Europe/Dublin");
    for (const iso of ["2026-03-29T00:59:00Z", "2026-03-29T01:00:00Z", "2026-03-29T01:30:00Z", "2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z", "2026-12-31T23:59:00Z"]) {
      expect(clock.parts(iso)).toEqual(localParts(iso, "Europe/Dublin"));
    }
    const ny = new ZonedClock("America/New_York");
    expect(ny.parts("2026-11-01T05:30:00Z")).toEqual(localParts("2026-11-01T05:30:00Z", "America/New_York"));
    expect(new ZonedClock("Asia/Kolkata").parts("2026-06-01T10:15:00Z").minute).toBe(45);
  });

  it("indexes consecutive local weeks", () => {
    const clock = new ZonedClock("Europe/Dublin");
    const mon = clock.weekIndex("2026-03-02T09:00:00Z");
    expect(clock.weekIndex("2026-03-08T21:00:00Z")).toBe(mon);
    expect(clock.weekIndex("2026-03-09T09:00:00Z")).toBe(mon + 1);
  });
});

describe("intervals", () => {
  it("merges overlapping, nested and touching intervals", () => {
    const m = mergeIntervals([
      { start: 0, end: 10 },
      { start: 5, end: 15 },
      { start: 15, end: 20 },
      { start: 30, end: 40 },
      { start: 32, end: 35 },
    ]);
    expect(m).toEqual([
      { start: 0, end: 20 },
      { start: 30, end: 40 },
    ]);
    expect(totalDuration(m)).toBe(30);
    expect(clipIntervals(m, 5, 35)).toEqual([
      { start: 5, end: 20 },
      { start: 30, end: 35 },
    ]);
  });
});

describe("people heuristics", () => {
  it("flags bots, services and distribution lists by address", () => {
    for (const e of ["noreply@contoso.com", "no-reply@certifications.example", "learning-noreply@contoso.com", "newsletter@contoso.com", "azuredevops@notifications.contoso.com", "mailer-daemon@contoso.com"])
      expect(classifyAddress(e).bot).toBe(true);
    for (const e of ["all-staff@contoso.com", "architecture-guild@contoso.com"]) expect(classifyAddress(e).group).toBe(true);
    expect(classifyAddress("sarah.byrne@contoso.com")).toEqual({ bot: false, group: false });
  });

  it("detects external addresses using home domains and subdomains", () => {
    expect(isExternalEmail("anna@fabrikam.com", ["contoso.com"])).toBe(true);
    expect(isExternalEmail("x@eu.contoso.com", ["contoso.com"])).toBe(false);
  });
});
