import { describe, expect, it } from "vitest";
import { WrappedReport, type MailRecord } from "@workwrapped/schema";
import { analyse } from "./analyse";
import { hideProject, mergeProjects, renameProject, splitProject } from "./project-edits";
import { dataset, mail, ME, person } from "./test/builders";

const alice = person("alice");
const bob = person("bob");

function report() {
  const mails: MailRecord[] = [];
  for (let i = 0; i < 10; i++) {
    const at = new Date(Date.UTC(2026, 1, 2 + 7 * i, 10)).toISOString();
    mails.push(mail({ at, subject: "[ORCA] payments ledger", to: [alice] }));
    mails.push(mail({ at, subject: "RE: [ORCA] reconciliation engine", from: alice, to: [ME] }));
    mails.push(mail({ at, subject: "[KITE] marketing site refresh", to: [bob] }));
    mails.push(mail({ at, subject: "RE: [KITE] landing page copy", from: bob, to: [ME] }));
  }
  mails.push(mail({ at: "2026-03-10T10:00:00Z", subject: "[ORCA] reconciliation engine is live", body: "The reconciliation engine went live today. I led the cutover.", to: [alice] }));
  return analyse(dataset({ mail: mails }), { now: "2026-12-06T00:00:00.000Z" });
}

describe("project edits", () => {
  const base = report();
  const orca = base.projects.find((p) => p.codes.includes("ORCA"))!;
  const kite = base.projects.find((p) => p.codes.includes("KITE"))!;

  it("starts from two inferred projects", () => {
    expect(orca).toBeDefined();
    expect(kite).toBeDefined();
    expect(base.events.some((e) => e.projectId === orca.id && e.type === "go-live")).toBe(true);
  });

  it("renames without mutating the input and bumps the version", () => {
    const r = renameProject(base, orca.id, "Orca Payments", { now: "2026-12-07T00:00:00.000Z" });
    expect(r.projects.find((p) => p.id === orca.id)?.name).toBe("Orca Payments");
    expect(r.projects.find((p) => p.id === orca.id)?.provenance).toBe("user");
    expect(base.projects.find((p) => p.id === orca.id)?.name).toBe(orca.name);
    expect(r.version).toBe(base.version + 1);
    expect(r.updatedAt).toBe("2026-12-07T00:00:00.000Z");
    const ach = r.achievements.find((a) => r.events.find((e) => e.id === a.eventId)?.projectId === orca.id);
    if (ach) expect(ach.headline).toContain("Orca Payments");
    expect(() => WrappedReport.parse(r)).not.toThrow();
  });

  it("merges projects: activity, events and collaborators move to the target", () => {
    const r = mergeProjects(base, [kite.id], orca.id, { now: "2026-12-07T00:00:00.000Z" });
    const target = r.projects.find((p) => p.id === orca.id)!;
    const src = r.projects.find((p) => p.id === kite.id)!;
    expect(src.status).toBe("merged");
    expect(src.mergedInto).toBe(orca.id);
    expect(target.totalActivity).toBe(orca.totalActivity + kite.totalActivity);
    expect(target.share).toBe(1);
    expect(r.events.every((e) => e.projectId !== kite.id)).toBe(true);
    expect(r.collaborators.every((c) => !c.projectIds.includes(kite.id))).toBe(true);
    expect(() => WrappedReport.parse(r)).not.toThrow();
  });

  it("hides a project", () => {
    const r = hideProject(base, kite.id, { now: "2026-12-07T00:00:00.000Z", replan: false });
    expect(r.projects.find((p) => p.id === kite.id)?.status).toBe("hidden");
    expect(r.projects.find((p) => p.id === orca.id)?.share).toBe(1);
  });

  it("splits matching events and evidence into a new user-confirmed project", () => {
    const r = splitProject(base, orca.id, { name: "Reconciliation", keywords: ["reconciliation"] }, { now: "2026-12-07T00:00:00.000Z" });
    const created = r.projects.find((p) => p.name === "Reconciliation")!;
    expect(created.status).toBe("confirmed");
    expect(created.provenance).toBe("user");
    expect(r.events.filter((e) => e.projectId === created.id).length).toBeGreaterThan(0);
    expect(() => WrappedReport.parse(r)).not.toThrow();
  });
});
