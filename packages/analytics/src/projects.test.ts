import { describe, expect, it } from "vitest";
import { Project } from "@workwrapped/schema";
import { toContext } from "./context";
import { buildProjectDocs, discoverProjects } from "./projects";
import { dataset, file, mail, ME, meeting, person, task } from "./test/builders";
import type { MailRecord, MeetingRecord } from "@workwrapped/schema";

const alice = person("alice");
const bob = person("bob");
const carol = person("carol");
const others = ["dan", "eve", "fay", "gus", "hal", "ivy", "jon"].map((k) => person(k));

function weekly(startWeek: number, weeks: number, fn: (iso: string, i: number) => void) {
  for (let i = 0; i < weeks; i++) {
    const d = new Date(Date.UTC(2026, 0, 5 + 7 * (startWeek + i), 10));
    fn(d.toISOString(), i);
  }
}

/** Two projects worked on by the SAME people with different vocabulary, plus general chatter. */
function fixture() {
  const mails: MailRecord[] = [];
  const meetings: MeetingRecord[] = [];
  weekly(0, 12, (at, i) => {
    mails.push(mail({ at, subject: `[PHX] Sprint ${i} review`, to: [alice, bob] }));
    mails.push(mail({ at, subject: "RE: Phoenix checkout redesign", from: alice, to: [ME, bob] }));
    if (i % 3 === 0) mails.push(mail({ at, subject: `PHX-${100 + i} payment crash`, to: [bob] }));
    meetings.push(meeting({ start: at, subject: "Phoenix weekly", seriesMasterId: "s-phx", attendees: [alice, bob, carol] }));
    mails.push(mail({ at, subject: "Lighthouse data model", to: [alice, bob] }));
    mails.push(mail({ at, subject: "RE: Lighthouse warehouse ingestion", from: bob, to: [ME, alice] }));
    mails.push(mail({ at, subject: "Beacon ingestion backlog", to: [alice] }));
    mails.push(mail({ at, subject: "Quick question", from: others[i % others.length]!, to: [ME] }));
    mails.push(mail({ at, subject: "Coffee next week?", to: [others[(i + 3) % others.length]!] }));
  });
  return dataset({
    mail: mails,
    meetings,
    files: [file({ name: "Phoenix checkout design.docx", created: "2026-02-02T10:00:00Z", site: "Project Phoenix" })],
    tasks: [
      task({ title: "Warehouse ingestion spike", created: "2026-02-02T10:00:00Z", container: "Lighthouse Rollout" }),
      task({ title: "Lighthouse data model review", created: "2026-02-09T10:00:00Z", container: "Lighthouse Rollout" }),
    ],
  });
}

describe("discoverProjects", () => {
  const ds = fixture();
  const res = discoverProjects(ds, { preferences: { projectAliases: [{ alias: "Beacon", project: "Lighthouse Rollout" }] } });
  const byName = (n: string) => res.projects.find((p) => p.name === n);

  it("finds two distinct projects even though the same people work on both", () => {
    expect(res.projects.map((p) => p.name).sort()).toEqual(["Lighthouse Rollout", "Project Phoenix"]);
    for (const p of res.projects) expect(() => Project.parse(p)).not.toThrow();
  });

  it("links ticket refs and codes, and names clusters deterministically", () => {
    const phx = byName("Project Phoenix")!;
    expect(phx.codes).toContain("PHX");
    const crash = ds.mail.find((m) => m.subject.startsWith("PHX-"))!;
    expect(res.assignment.get(crash.id)).toBe(phx.id);
    expect(phx.signals.meetingSeries).toBe(1);
    expect(phx.status).toBe("inferred");
    expect(phx.provenance).toBe("heuristic");
  });

  it("applies user aliases", () => {
    const lh = byName("Lighthouse Rollout")!;
    const beacon = ds.mail.find((m) => m.subject.startsWith("Beacon"))!;
    expect(res.assignment.get(beacon.id)).toBe(lh.id);
  });

  it("never turns general chatter into a project", () => {
    for (const m of ds.mail.filter((x) => /Quick question|Coffee/.test(x.subject))) expect(res.assignment.has(m.id)).toBe(false);
  });

  it("computes activity, shares and scores in range", () => {
    const total = res.projects.reduce((s, p) => s + p.share, 0);
    expect(total).toBeGreaterThan(0.99);
    expect(total).toBeLessThan(1.01);
    for (const p of res.projects) {
      expect(Object.values(p.activityByMonth).reduce((s, v) => s + v, 0)).toBe(p.totalActivity);
      expect(p.score).toBeGreaterThan(0);
      expect(p.score).toBeLessThanOrEqual(1);
    }
  });

  it("is deterministic", () => {
    const again = discoverProjects(fixture(), { preferences: { projectAliases: [{ alias: "Beacon", project: "Lighthouse Rollout" }] } });
    expect(again.projects.map((p) => [p.id, p.name, p.totalActivity])).toEqual(res.projects.map((p) => [p.id, p.name, p.totalActivity]));
  });

  it("re-applies overrides: merge, rename, hide and split", () => {
    const merged = discoverProjects(ds, { projectOverrides: { merges: [{ from: ["Lighthouse Rollout"], into: "Project Phoenix" }] } });
    expect(merged.projects).toHaveLength(1);
    const renamed = discoverProjects(ds, { projectOverrides: { renames: [{ project: "Project Phoenix", name: "Checkout Revamp" }], hidden: ["Lighthouse Rollout"] } });
    expect(renamed.projects.find((p) => p.name === "Checkout Revamp")?.provenance).toBe("user");
    expect(renamed.projects.find((p) => p.name === "Lighthouse Rollout")?.status).toBe("hidden");
    const split = discoverProjects(ds, { projectOverrides: { splits: [{ from: "Project Phoenix", keywords: ["payment"], name: "Payments" }] } });
    const payments = split.projects.find((p) => p.name === "Payments");
    expect(payments?.totalActivity).toBe(4);
  });
});

describe("discoverProjects: Cowork tasks, Copilot Chat files and folders", () => {
  /** Files Cowork wrote into one task folder, spread over a few weeks. */
  const coworkFiles = (task: string, names: string[], startWeek: number) =>
    names.map((name, i) => ({
      ...file({ name, created: new Date(Date.UTC(2026, 0, 5 + 7 * startWeek + i * 2, 10)).toISOString() }),
      folder: i % 3 === 2 ? "outputs" : task,
      madeWith: "cowork" as const,
      coworkTask: task,
    }));
  const chatFile = (name: string, at: string) => ({ ...file({ name, created: at }), folder: "Microsoft Copilot Chat Files", madeWith: "copilot-chat" as const });

  it("clusters a Cowork task's files into one document and lets the task stand as a project", () => {
    const names = ["Scorecard draft.docx", "Weights.xlsx", "Findings.md", "Supplier notes.docx", "Risk table.xlsx", "Summary.md", "Questions.docx", "Scores v2.xlsx", "Readout.pptx"];
    const ds = dataset({ files: coworkFiles("Supplier scorecard refresh", names, 2) });
    const res = discoverProjects(ds);
    const docs = res.docs.filter((d) => d.coworkTask);
    expect(docs).toHaveLength(1);
    expect(docs[0]!.recordIds).toHaveLength(names.length);
    const p = res.projects.find((x) => x.name === "Supplier Scorecard Refresh");
    expect(p, res.projects.map((x) => x.name).join(", ")).toBeDefined();
    for (const f of ds.files) expect(res.assignment.get(f.id)).toBe(p!.id);
  });

  it("folds a Cowork task into the project it belongs to instead of duplicating it", () => {
    const mails: MailRecord[] = [];
    const meetings: MeetingRecord[] = [];
    weekly(0, 12, (at, i) => {
      mails.push(mail({ at, subject: `[PHX] Sprint ${i} review`, to: [alice, bob] }));
      mails.push(mail({ at, subject: "RE: Phoenix checkout redesign", from: alice, to: [ME, bob] }));
      meetings.push(meeting({ start: at, subject: "Phoenix weekly", seriesMasterId: "s-phx", attendees: [alice, bob, carol] }));
    });
    const cowork = coworkFiles("Phoenix checkout redesign research", ["Checkout teardown.docx", "Competitor flows.xlsx", "Redesign options.md", "Checkout heuristics.docx", "Research notes.md", "Phoenix checkout summary.docx", "Flow audit.xlsx", "Readout.pptx"], 3);
    const before = discoverProjects(dataset({ mail: mails, meetings }));
    const res = discoverProjects(dataset({ mail: mails, meetings, files: cowork }));
    expect(res.projects.map((p) => p.name).sort()).toEqual(before.projects.map((p) => p.name).sort());
    const phx = res.projects.find((p) => p.name === "Phoenix")!;
    expect(phx.signals.files).toBe(cowork.length);
    for (const f of cowork) expect(res.assignment.get(f.id)).toBe(phx.id);
  });

  it("keeps Copilot Chat files as per-file documents titled by their names, and ignores generic folders", () => {
    const ds = dataset({
      files: [
        chatFile("Phoenix pricing options.docx", "2026-03-02T10:00:00Z"),
        { ...file({ name: "Agenda.docx", created: "2026-03-03T10:00:00Z" }), folder: "Board pack" },
        { ...file({ name: "Scan.pdf", created: "2026-03-04T10:00:00Z" }), folder: "Documents" },
      ],
    });
    const docs = buildProjectDocs(toContext(ds));
    const chat = docs.find((d) => d.recordIds.includes(ds.files[0]!.id))!;
    expect(chat.recordIds).toHaveLength(1);
    expect([...chat.tf.keys()]).toEqual(expect.arrayContaining(["phoenix", "pricing", "options"]));
    const containers = docs.flatMap((d) => [...d.containers.keys()].map((k) => k.toLowerCase()));
    expect(containers).toContain("board pack");
    for (const generic of ["microsoft copilot chat files", "documents"]) expect(containers).not.toContain(generic);
  });
});
