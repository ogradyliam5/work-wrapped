import { describe, expect, it } from "vitest";
import { CollaborationGraph, Collaborator } from "@workwrapped/schema";
import { buildCollaboration, collaborationStrength } from "./collaboration";
import { labelPropagation, groupLabels } from "./communities";
import { computeMetrics } from "./metrics";
import { chat, dataset, mail, ME, meeting, person } from "./test/builders";

const p = (k: string, domain?: string) => person(k, { domain });
type P = ReturnType<typeof person>;
const [a, b, c, d, e, f, g, h] = ["ann", "bob", "cat", "dan", "eve", "fay", "gus", "hal"].map((k) => p(k)) as [P, P, P, P, P, P, P, P];
const bot = person("noreply", { email: "noreply@contoso.com", kind: "person" });
const dl = person("guild", { email: "architecture-guild@contoso.com", kind: "person" });
const ids = (cs: Collaborator[]) => cs.map((x) => x.displayName.split(" ")[0]).sort();

describe("direct interaction rules", () => {
  it("1:1 mail and To on small threads are direct; Cc-only, large threads, DLs and bots are not", () => {
    const ds = dataset({
      mail: [
        mail({ at: "2026-02-02T10:00:00Z", subject: "1:1", to: [a] }),
        mail({ at: "2026-02-02T11:00:00Z", subject: "small", to: [b, c], cc: [d] }),
        mail({ at: "2026-02-02T12:00:00Z", subject: "big", to: [e, f, g, h, a, b, c] }),
        mail({ at: "2026-02-02T13:00:00Z", subject: "with DL", to: [dl, e] }),
        mail({ at: "2026-02-02T14:00:00Z", subject: "bot", from: bot }),
      ],
    });
    const { collaborators } = buildCollaboration(ds);
    expect(ids(collaborators)).toEqual(["Ann", "Bob", "Cat"]);
  });

  it("replies in a shared thread are direct even when the thread is wider than 6", () => {
    const ds = dataset({
      mail: [
        mail({ at: "2026-02-02T10:00:00Z", subject: "Plan", to: [a, b, c, d, e, f, g], conversationId: "t1" }),
        mail({ at: "2026-02-03T10:00:00Z", subject: "RE: Plan", from: h, to: [ME, a, b, c, d, e, f], conversationId: "t1" }),
      ],
    });
    const { collaborators } = buildCollaboration(ds);
    expect(ids(collaborators)).toEqual(["Hal"]);
  });

  it("small accepted meetings are direct; large, declined or tentative ones are not", () => {
    const ds = dataset({
      meetings: [
        meeting({ start: "2026-03-02T09:00:00Z", subject: "small", attendees: [a, b] }),
        meeting({ start: "2026-03-03T09:00:00Z", subject: "declined", attendees: [c], response: "declined" }),
        meeting({ start: "2026-03-04T09:00:00Z", subject: "tentative", attendees: [d], response: "tentativelyAccepted" }),
        meeting({ start: "2026-03-05T09:00:00Z", subject: "big", attendees: Array.from({ length: 20 }, (_, i) => p(`x${i}`)) }),
        meeting({ start: "2026-03-06T09:00:00Z", subject: "mine", attendees: [e], isOrganizer: true }),
      ],
    });
    expect(ids(buildCollaboration(ds).collaborators)).toEqual(["Ann", "Bob", "Eve"]);
  });

  it("1:1 chats and small group chats are direct", () => {
    const ds = dataset({
      chats: [
        chat({ at: "2026-04-01T10:00:00Z", chatId: "1", from: ME, members: [a], text: "hi" }),
        chat({ at: "2026-04-01T10:00:00Z", chatId: "g", from: b, members: [b, c], text: "hey", topic: "Squad" }),
      ],
    });
    expect(ids(buildCollaboration(ds).collaborators)).toEqual(["Ann", "Bob"]);
  });

  it("flags external collaborators via home domains and honours excluded people", () => {
    const ext = p("anna", "fabrikam.com");
    const ds = dataset({ mail: [mail({ at: "2026-02-02T10:00:00Z", subject: "x", to: [ext] }), mail({ at: "2026-02-02T10:00:00Z", subject: "y", to: [a] })] });
    const res = buildCollaboration(ds, {}, { preferences: { excludedPeople: [a.email!] } });
    expect(res.collaborators).toHaveLength(1);
    expect(res.collaborators[0]!.isExternal).toBe(true);
  });
});

describe("new collaborators", () => {
  it("are first contacted in the period and absent from the first 30 days of retained data", () => {
    const ds = dataset({
      mail: [
        mail({ at: "2026-01-05T10:00:00Z", subject: "early", to: [a] }),
        mail({ at: "2026-01-06T10:00:00Z", subject: "cc only early", to: [c], cc: [b] }),
        mail({ at: "2026-08-05T10:00:00Z", subject: "later", to: [b] }),
        mail({ at: "2026-08-05T10:00:00Z", subject: "brand new", to: [d] }),
      ],
    });
    const { collaborators } = buildCollaboration(ds);
    const byName = Object.fromEntries(collaborators.map((x) => [x.displayName.split(" ")[0], x.isNew]));
    expect(byName).toEqual({ Ann: false, Bob: false, Cat: false, Dan: true });
    expect(computeMetrics(ds).find((m) => m.id === "collaborators.new")?.value).toBe(1);
  });
});

describe("strength", () => {
  it("rewards spread over time rather than raw volume", () => {
    const steady = collaborationStrength({ activeMonths: 10, periodMonths: 12, activeWeeks: 30, spanWeeks: 45, channelsUsed: 2, interactions: 40 });
    const burst = collaborationStrength({ activeMonths: 1, periodMonths: 12, activeWeeks: 2, spanWeeks: 2, channelsUsed: 1, interactions: 400 });
    expect(steady).toBeGreaterThan(burst);
    expect(steady).toBeLessThanOrEqual(1);
  });
});

describe("graph and communities", () => {
  it("separates two teams that only share one weak bridge", () => {
    const team1 = [a, b, c];
    const team2 = [e, f, g];
    const mails = [];
    for (let i = 0; i < 4; i++) {
      mails.push(mail({ at: `2026-0${i + 2}-02T10:00:00Z`, subject: `alpha ${i}`, to: team1, conversationId: `a${i}` }));
      mails.push(mail({ at: `2026-0${i + 2}-03T10:00:00Z`, subject: `beta ${i}`, to: team2, conversationId: `b${i}` }));
    }
    mails.push(mail({ at: "2026-07-01T10:00:00Z", subject: "bridge", to: [c, e], conversationId: "x" }));
    const { graph } = buildCollaboration(dataset({ mail: mails }));
    expect(() => CollaborationGraph.parse(graph)).not.toThrow();
    expect(graph.communities).toHaveLength(2);
    expect(graph.communities.map((x) => x.memberIds.length)).toEqual([3, 3]);
    expect(graph.edges.every((x) => x.weight > 0 && x.weight <= 1)).toBe(true);
  });

  it("label propagation is deterministic", () => {
    const edges = [
      { source: "a", target: "b", weight: 1 },
      { source: "b", target: "c", weight: 1 },
      { source: "x", target: "y", weight: 1 },
    ];
    const g1 = groupLabels(labelPropagation(["c", "b", "a", "x", "y"], edges));
    const g2 = groupLabels(labelPropagation(["y", "x", "a", "b", "c"], [...edges].reverse()));
    expect(g1).toEqual(g2);
    expect(g1).toEqual([["a", "b", "c"], ["x", "y"]]);
  });
});
