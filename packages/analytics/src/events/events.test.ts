import { describe, expect, it } from "vitest";
import { EventCandidate, type Assertion } from "@workwrapped/schema";
import { assessAssertion } from "./assertion";
import { extractEvents } from "./extract";
import { extractQuantities } from "./quantities";
import { RULES } from "./rules";
import { chat, channelMsg, dataset, file, mail, ME, person } from "../test/builders";

/** Assess the first trigger of `type` found in a sentence. */
function assertionOf(sentence: string, type?: string): Assertion | undefined {
  for (const rule of RULES) {
    if (type && rule.type !== type) continue;
    rule.re.lastIndex = 0;
    const m = rule.re.exec(sentence);
    if (m) return assessAssertion(sentence, m.index, m.index + m[0].length, { tense: rule.tense, allowAnnouncement: rule.type === "new-responsibility", awardLike: rule.type === "recognition" || rule.type === "promotion" });
  }
  return undefined;
}

describe("assertion detection", () => {
  it.each([
    ["We plan to go live next Friday if the final UAT run is clean.", "go-live", "planned"],
    ["Update: the go-live will not happen this week.", "go-live", "negated"],
    ["so production deployment is postponed until the fix is verified.", "deployment", "negated"],
    ["Finance is not planning to sign off the phase 2 budget until Q3, so please don't treat this as approved.", "sign-off", "negated"],
    ["Finance is not planning to sign off the phase 2 budget until Q3, so please don't treat this as approved.", "approval", "negated"],
    ["Proposal: should we launch the new portal before Easter?", "launch", "proposed"],
    ["Hopefully we can launch the Atlas mobile app by Christmas, maybe, if funding lands", "launch", "tentative"],
    ["We didn't launch the portal.", "launch", "negated"],
    ["We went live this morning!", "go-live", "completed"],
    ["The new Atlas customer portal is live in production for all Fabrikam users.", "go-live", "completed"],
    ["Congratulations Niamh and team on the successful launch of the Atlas portal.", "launch", "completed"],
    ["The lakehouse migration is complete: all 120 pipelines have been migrated.", "completion", "completed"],
    ["The contract has been awarded to Northwind Traders.", "contract-award", "completed"],
    ["I'm delighted to announce that Niamh will lead the Platform Guild from July.", "new-responsibility", "completed"],
    ["Niamh will lead the Platform Guild from July.", "new-responsibility", "planned"],
    ["Revenue of €2m expected in year one.", "revenue", "planned"],
    ["Atlas go-live timing", "go-live", "unknown"],
    ["Early results suggest a 40% reduction in onboarding time.", "quantified-improvement", "completed"],
    ["Atlas cut support costs by about a third this year", "quantified-improvement", "completed"],
    ["You have been nominated for the Engineering Excellence Award.", "recognition", "unknown"],
    ["Our team was shortlisted for the Innovation Award.", "recognition", "unknown"],
    ["Congratulations, you won the Innovation Award!", "recognition", "completed"],
  ])("%s -> %s %s", (sentence, type, expected) => {
    expect(assertionOf(sentence, type)).toBe(expected);
  });
});

describe("quantities", () => {
  it("extracts percentages, money with period, and counts", () => {
    const q = extractQuantities("reduced onboarding by 40%, saving €85,000 per year across 120 pipelines and 200 users; 4 hours saved per user per week");
    expect(q).toEqual(
      expect.arrayContaining([
        { value: 40, unit: "percent", text: "40%" },
        { value: 85000, unit: "EUR/year", text: "€85,000 per year" },
        { value: 120, unit: "pipelines", text: "120 pipelines" },
        { value: 200, unit: "users", text: "200 users" },
        { value: 4, unit: "hours per user per week", text: "4 hours saved per user per week" },
      ]),
    );
    expect(extractQuantities("€2m expected")[0]).toMatchObject({ value: 2_000_000, unit: "EUR" });
  });

  it("reads approximate fractions of an improvement as percentages", () => {
    expect(extractQuantities("cut support costs by about a third")).toEqual([{ value: 33.3, unit: "percent", text: "about a third" }]);
    expect(extractQuantities("on behalf of the first half")).toEqual([]);
  });

  it("ignores times, ticket ids, severities and versions", () => {
    expect(extractQuantities("restored at 21:40 after ADR-004; Severity 1 incident; release 3 users")).toEqual([]);
  });
});

const sarah = person("sarah");
const tomas = person("tomas");
const declan = person("declan");
const bot = person("ci", { email: "azuredevops@notifications.contoso.com", kind: "bot" });
const certs = person("certs", { email: "no-reply@certifications.example", kind: "bot" });
const allStaff = person("allstaff", { email: "all-staff@contoso.com", kind: "group" });

describe("extractEvents", () => {
  const ds = dataset({
    mail: [
      mail({ at: "2026-06-13T06:05:00Z", subject: "Portal is live in production", body: "We went live this morning! I coordinated the overnight cutover.", to: [sarah, tomas], conversationId: "c1" }),
      mail({ at: "2026-06-13T09:05:00Z", subject: "RE: Portal is live in production", from: declan, to: [ME, sarah], body: "Congratulations Niamh — great work leading the cutover.", conversationId: "c1" }),
      mail({ at: "2026-05-22T10:00:00Z", subject: "Portal go-live timing", body: "We plan to go live next Friday.", to: [sarah] }),
      mail({ at: "2026-11-20T10:00:00Z", subject: "Mobile app is live", body: "The mobile app went live today.", to: [sarah] }),
      mail({ at: "2026-03-01T10:00:00Z", subject: "Build succeeded: portal-ci #12", from: bot, isAutomated: true }),
      mail({ at: "2026-03-20T10:00:00Z", subject: "You passed the Azure Developer exam", from: certs, body: "Congratulations, you have passed the exam and earned the certification.", isAutomated: true }),
      mail({ at: "2026-09-24T10:00:00Z", subject: "Contoso launches new product line", from: allStaff, body: "Today Contoso launched its new product line." }),
      mail({ at: "2026-04-01T10:00:00Z", subject: "Thanks!", from: sarah, body: "Thanks!" }),
    ],
    chats: [chat({ at: "2026-06-13T07:30:00Z", chatId: "g1", from: tomas, members: [tomas, sarah], topic: "Core team", text: "Portal is live in production 🎉 smoke tests all green" })],
    channelMessages: [channelMsg({ at: "2026-06-14T09:00:00Z", team: "Portal", channel: "General", from: sarah, text: "Portal migration complete" })],
    files: [file({ name: "Portal go-live retrospective.pptx", created: "2026-06-20T10:00:00Z" })],
  });
  const { events, evidence } = extractEvents(ds);
  const find = (re: RegExp) => events.filter((e) => re.test(e.title));

  it("produces schema-valid candidates with evidence", () => {
    for (const e of events) expect(() => EventCandidate.parse(e)).not.toThrow();
    const ids = new Set(evidence.map((e) => e.id));
    for (const e of events) for (const id of e.evidenceIds) expect(ids.has(id)).toBe(true);
  });

  it("merges several messages about one achievement into one event with all evidence", () => {
    const golive = events.filter((e) => e.type === "go-live" && e.assertion === "completed" && e.month === "2026-06");
    expect(golive).toHaveLength(1);
    const g = golive[0]!;
    expect(g.evidenceIds.length).toBe(4); // mail, reply, chat, retrospective file
    expect(g.sourceTypes).toEqual(expect.arrayContaining(["mail-sent", "mail-received", "teams-chat", "files"]));
    expect(g.confidence).toBe("confirmed");
    expect(g.verification).toBe("corroborated");
    expect(g.contribution).toBe("led");
  });

  it("keeps distinct achievements separate", () => {
    expect(find(/Mobile app is live/)).toHaveLength(1);
  });

  it("does not let a plan become a completed event", () => {
    const plan = find(/go-live timing/)[0]!;
    expect(plan.assertion).toBe("planned");
    expect(plan.confidence).toBe("unverified");
  });

  it("ignores bot noise but keeps personal certifications from automated senders", () => {
    expect(find(/Build succeeded/)).toHaveLength(0);
    const cert = find(/Azure Developer/)[0]!;
    expect(cert.type).toBe("certification");
    expect(cert.contribution).toBe("led");
  });

  it("treats distribution-list news as mentioned and unverified, never personal", () => {
    const news = find(/new product line/)[0]!;
    expect(news.contribution).toBe("mentioned");
    expect(news.confidence).toBe("unverified");
  });

  it("does not treat a bare thanks as an event", () => {
    expect(find(/^Thanks!$/)).toHaveLength(0);
  });

  it("keeps important but weakly evidenced items below 'likely' (research territory)", () => {
    const luis = person("luis", { domain: "fabrikam.com" });
    const grace = person("grace");
    const weak = extractEvents(
      dataset({
        mail: [
          mail({ at: "2026-09-29T15:00:00Z", subject: "Fabrikam contract renewal signed", from: luis, to: [ME, sarah, declan], body: "Good news: Fabrikam signed the contract renewal for another three years." }),
          mail({ at: "2026-09-15T16:00:00Z", subject: "Board approved €1.2m for phase 2", from: declan, to: [ME, sarah] }),
          mail({ at: "2026-11-12T10:00:00Z", subject: "Engineering Excellence Award nomination", from: grace, to: [ME], body: "You have been nominated for the Engineering Excellence Award for leading the re-platform." }),
          // Same kind of news, but corroborated by a second sender: allowed to be likely/confirmed.
          mail({ at: "2026-05-19T11:00:00Z", subject: "Contract awarded", from: sarah, to: [ME], body: "The contract has been awarded to Northwind.", conversationId: "k" }),
          mail({ at: "2026-05-19T12:00:00Z", subject: "RE: Contract awarded", from: declan, to: [ME], body: "Confirmed — contract awarded to Northwind.", conversationId: "k" }),
        ],
      }),
    ).events;
    const by = (re: RegExp) => weak.find((e) => re.test(e.title))!;
    expect(by(/renewal/).confidence).toBe("possible");
    expect(by(/renewal/).uncertainties.join(" ")).toMatch(/role is not stated/);
    expect(by(/phase 2/).confidence).toBe("possible");
    const nomination = by(/nomination/);
    expect(nomination.assertion).toBe("unknown");
    expect(nomination.confidence).toBe("unverified");
    expect(nomination.contribution).toBe("led");
    expect(nomination.uncertainties.join(" ")).toMatch(/nomination/i);
    expect(["likely", "confirmed"]).toContain(by(/^Contract awarded/).confidence);
  });

  it("only attaches excerpts with snippet consent", () => {
    expect(evidence.some((e) => e.excerpt)).toBe(true);
    const meta = extractEvents(ds, {}, { preferences: { contentAccess: "metadata-only" } });
    expect(meta.evidence.every((e) => e.excerpt === undefined)).toBe(true);
    // Subject-only: the go-live is still found (subject says "is live").
    expect(meta.events.some((e) => e.type === "go-live" && e.assertion === "completed")).toBe(true);
  });
});
