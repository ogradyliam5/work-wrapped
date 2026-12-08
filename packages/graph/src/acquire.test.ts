import { Dataset, zonedEndExclusive, zonedStartOfDay, type ReportingPeriod } from "@workwrapped/schema";
import { describe, expect, it } from "vitest";
import { acquireDataset, AcquisitionAbortedError } from "./acquire";
import { mailSlices } from "./sources/mail";
import { scopesFor } from "./scopes";
import { type FakeRequest, fakeGraph, fakeTokens, graphError, type Handler, json, noSleep } from "./testing/fake-graph";
import { calendarEvent, chatMessage, driveItemHit, ME, plannerTask, prefs, receivedMessage, sentMessage, systemEventMessage, todoTask } from "./testing/fixtures";
import { DEFAULT_LIMITS, type AcquisitionProgress } from "./types";

const YEAR: ReportingPeriod = { kind: "calendar-year", start: "2026-01-01", end: "2026-12-31", timeZone: "Europe/Dublin", label: "2026" };
const G = "https://graph.microsoft.com/v1.0";
const ADELE = { id: "adele-id", displayName: "Adele Vance" };

function tenant(overrides: Array<[RegExp | string, Handler]> = []) {
  const routes: Array<[RegExp | string, Handler]> = [
    ...overrides,
    // --- sent mail: two pages, the second repeats one id (dedupe) ---
    [
      "/me/mailFolders/sentitems/messages",
      (r) =>
        r.url.searchParams.get("$skiptoken") === "p2"
          ? json({ value: [sentMessage("s2", "2026-06-01T09:00:00Z"), sentMessage("s3", "2026-11-20T09:00:00Z")] })
          : json({ value: [sentMessage("s1", "2026-01-10T09:00:00Z"), sentMessage("s2", "2026-06-01T09:00:00Z")], "@odata.nextLink": `${G}/me/mailFolders/sentitems/messages?$skiptoken=p2` }),
    ],
    [/^\/me\/mailFolders\/(sentitems|drafts|outbox|junkemail)\?/, (r) => json({ id: `${r.url.pathname.split("/").pop()}-folder-id`.replace("sentitems-folder-id", "sent-folder-id") })],
    // --- received mail: one in sent folder and one from me must be excluded ---
    [
      "/me/messages",
      () =>
        json({
          value: [
            receivedMessage("r1", "2026-01-15T10:00:00Z", { name: "Adele Vance", address: "AdeleV@contoso.com" }),
            receivedMessage("r2", "2026-03-15T10:00:00Z", { name: "Microsoft Planner", address: "noreply@planner.office365.com" }),
            receivedMessage("r3", "2026-03-16T10:00:00Z", { name: "Adele Vance", address: "AdeleV@contoso.com" }, { parentFolderId: "sent-folder-id" }),
            receivedMessage("r4", "2026-03-17T10:00:00Z", { name: "Megan Bowen", address: "MeganB@contoso.com" }),
          ],
        }),
    ],
    ["/me/calendarView", () => json({ value: [calendarEvent("e1", "2026-03-30T08:00:00.0000000", "2026-03-30T09:00:00.0000000")] })],
    // --- chats: newest first; the third chat is older than the period so listing stops there ---
    [
      "/me/chats",
      () =>
        json({
          value: [
            { id: "chatA", topic: "Atlas squad", chatType: "group", lastMessagePreview: { createdDateTime: "2026-12-01T10:00:00Z" } },
            { id: "chatB", topic: null, chatType: "oneOnOne", lastMessagePreview: { createdDateTime: "2026-05-01T10:00:00Z" } },
            { id: "chatOld", topic: null, chatType: "oneOnOne", lastMessagePreview: { createdDateTime: "2025-06-01T10:00:00Z" } },
          ],
        }),
    ],
    [/^\/chats\/[^/]+\/members/, () => json({ value: [{ userId: ME.id, displayName: "Megan Bowen", email: "MeganB@contoso.com" }, { userId: ADELE.id, displayName: ADELE.displayName, email: "AdeleV@contoso.com" }] })],
    [
      /^\/chats\/chatA\/messages/,
      (r) =>
        r.url.searchParams.get("$skiptoken") === "a2"
          ? json({ value: [chatMessage("a3", "2026-02-01T10:00:00Z", ADELE, "Kick-off"), chatMessage("a4", "2025-12-20T10:00:00Z", ADELE, "Last year")] })
          : json({ value: [chatMessage("a1", "2026-12-01T10:00:00Z", { id: ME.id, displayName: "Megan Bowen" }, "<p>Shipped it</p>"), systemEventMessage("a2", "2026-11-30T10:00:00Z")], "@odata.nextLink": `${G}/chats/chatA/messages?$skiptoken=a2` }),
    ],
    [/^\/chats\/chatB\/messages/, () => json({ value: [chatMessage("b1", "2026-05-01T10:00:00Z", ADELE, "Thanks!")] })],
    [
      "/search/query",
      () =>
        json({
          value: [
            {
              searchTerms: [],
              hitsContainers: [
                {
                  total: 2,
                  moreResultsAvailable: false,
                  hits: [
                    driveItemHit("f1", "Atlas cutover plan.docx", "2026-03-02T10:00:00Z", { displayName: "Megan Bowen", email: "MeganB@contoso.com" }, "https://contoso-my.sharepoint.com/personal/meganb/Documents/Atlas%20cutover%20plan.docx"),
                    { ...driveItemHit("f2", "Someone else.xlsx", "2026-03-02T10:00:00Z", { displayName: "Adele Vance", email: "AdeleV@contoso.com" }, "https://contoso.sharepoint.com/sites/Ops/x.xlsx"), resource: { ...driveItemHit("f2", "Someone else.xlsx", "2026-03-02T10:00:00Z", { displayName: "Adele Vance", email: "AdeleV@contoso.com" }, "https://contoso.sharepoint.com/sites/Ops/x.xlsx").resource, createdBy: { user: { displayName: "Adele Vance", email: "AdeleV@contoso.com" } } } },
                  ],
                },
              ],
            },
          ],
        }),
    ],
    ["/me/planner/tasks", () => json({ value: [plannerTask("p1"), plannerTask("p-old", { createdDateTime: "2024-01-01T00:00:00Z", completedDateTime: "2024-02-01T00:00:00Z", dueDateTime: null })] })],
    [/^\/planner\/plans\//, () => json({ id: "xqQg5FS2LkCp935s-FIFm2QAFkHM", title: "Atlas launch plan" })],
    ["/me/todo/lists", () => json({ value: [{ id: "list1", displayName: "Tasks", wellknownListName: "defaultList" }] })],
    [/^\/me\/todo\/lists\/list1\/tasks/, () => json({ value: [todoTask("t1")] })],
  ];
  return fakeGraph(routes);
}

describe("acquireDataset", () => {
  it("acquires every enabled source into a valid Dataset with coverage", async () => {
    const g = tenant();
    const progress: AcquisitionProgress[] = [];
    const { dataset, checkpoints } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs(), fetchImpl: g.fetch, sleep: noSleep, onProgress: (p) => progress.push(p), now: () => new Date("2026-12-06T00:00:00Z") });

    expect(() => Dataset.parse(dataset)).not.toThrow();
    expect(dataset.mail.filter((m) => m.direction === "sent").map((m) => m.id)).toEqual(["s1", "s2", "s3"]); // deduped
    expect(dataset.mail.filter((m) => m.direction === "received").map((m) => m.id)).toEqual(["r1", "r2"]);
    expect(dataset.meetings).toHaveLength(1);
    expect(dataset.chats.map((c) => c.id).sort()).toEqual(["a1", "a3", "b1"]); // system event + pre-period message skipped
    expect(dataset.chats.find((c) => c.id === "a1")).toMatchObject({ isFromMe: true, text: "Shipped it", chatType: "group" });
    expect(dataset.chats.find((c) => c.id === "b1")?.members).toHaveLength(2);
    expect(dataset.files.map((f) => f.id)).toEqual(["f1"]); // only files I created/modified
    expect(dataset.tasks.map((t) => t.id).sort()).toEqual(["p1", "t1"]);
    expect(dataset.tasks.find((t) => t.id === "p1")?.containerName).toBe("Atlas launch plan");

    const cov = Object.fromEntries(dataset.coverage.map((c) => [c.source, c]));
    expect(cov["mail-sent"]).toMatchObject({ status: "complete", recordsRetrieved: 3, permissions: ["Mail.Read"] });
    expect(cov.files).toMatchObject({ status: "complete", exhaustive: false });
    expect(cov["teams-channel"]?.status).toBe("not-requested");
    expect(cov.transcript?.status).toBe("not-requested");
    expect(checkpoints.filter((c) => c.done).map((c) => c.source).sort()).toEqual(["calendar", "files", "mail-received", "mail-sent", "planner", "teams-chat", "todo"]);
    expect(progress.at(-1)).toMatchObject({ phase: "completed", percent: 100 });

    // Never the metered export APIs, never beta.
    expect(g.calls.some((c) => /getAllMessages/i.test(c.path))).toBe(false);
    expect(g.calls.every((c) => !c.url.pathname.startsWith("/beta"))).toBe(true);
    // Chat messages were fetched through $batch with the documented ordering/filter.
    const chatReq = g.calls.find((c) => c.path.startsWith("/chats/chatA/messages")) as FakeRequest;
    expect(chatReq.path).toContain("$orderby=createdDateTime desc");
    expect(chatReq.path).toContain("$filter=createdDateTime lt 2027-01-01T00:00:00Z");
    expect(g.calls.some((c) => c.path.startsWith("/chats/chatOld"))).toBe(false);
  });

  it("uses DST-correct period bounds in the user's zone", async () => {
    const g = tenant();
    const summer: ReportingPeriod = { kind: "custom", start: "2026-04-01", end: "2026-09-30", timeZone: "Europe/Dublin", label: "Summer" };
    await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: summer, preferences: prefs({ sources: { "mail-sent": true, calendar: true } as never }), fetchImpl: g.fetch, sleep: noSleep });
    // Mail is read month by month (in the user's zone); together the slices cover the DST-correct period.
    const filters = g.calls.filter((c) => c.path.startsWith("/me/mailFolders/sentitems/messages?") && c.url.searchParams.get("$filter")).map((c) => c.url.searchParams.get("$filter")!);
    expect(filters).toContain("sentDateTime ge 2026-03-31T23:00:00Z and sentDateTime lt 2026-04-30T23:00:00Z");
    expect(filters).toContain("sentDateTime ge 2026-08-31T23:00:00Z and sentDateTime lt 2026-09-30T23:00:00Z");
    expect(filters).toHaveLength(6);
    const cal = g.calls.find((c) => c.path.startsWith("/me/calendarView")) as FakeRequest;
    expect(cal.url.searchParams.get("startDateTime")).toBe("2026-03-31T23:00:00.000Z");
    expect(cal.url.searchParams.get("endDateTime")).toBe("2026-09-30T23:00:00.000Z");
    expect(cal.headers.prefer).toBe('outlook.timezone="UTC"');
  });

  it("requests metadata-only scopes and $select without bodyPreview in metadata-only mode", async () => {
    const g = tenant();
    const tokens = fakeTokens();
    const p = prefs({ contentAccess: "metadata-only" });
    const { dataset } = await acquireDataset({ tokenProvider: tokens, user: ME, period: YEAR, preferences: p, fetchImpl: g.fetch, sleep: noSleep });
    expect(tokens.requested.flat()).toContain("Mail.ReadBasic");
    expect(tokens.requested.flat()).not.toContain("Mail.Read");
    expect(g.calls.find((c) => c.path.startsWith("/me/mailFolders/sentitems/messages"))?.path).not.toContain("bodyPreview");
    expect(dataset.mail.every((m) => m.bodyPreview === undefined)).toBe(true);
    expect(dataset.chats.every((c) => c.text === undefined)).toBe(true);
    expect(scopesFor(p)).toEqual(["Calendars.ReadBasic", "Chat.Read", "Files.Read.All", "Mail.ReadBasic", "MailboxSettings.Read", "Tasks.Read", "User.Read"]);
  });

  it("maps 403 / refused consent to coverage 'denied' without failing the run", async () => {
    const g = tenant([
      [/^\/teams\//, () => graphError(403, "Forbidden", "Missing role permissions on the request. API requires one of 'ChannelMessage.Read.All'.")],
      ["/search/query", () => graphError(403, "AccessDenied", "Access denied")],
    ]);
    const tokens = fakeTokens((scopes) => scopes.includes("Tasks.Read"));
    const p = prefs({ sources: { ...prefs().sources, "teams-channel": true } });
    const { dataset } = await acquireDataset({ tokenProvider: tokens, user: ME, period: YEAR, preferences: p, fetchImpl: g.fetch, sleep: noSleep, channels: [{ teamId: "team1", channelId: "19:chan@thread.tacv2", teamName: "Atlas", channelName: "General" }] });
    const cov = Object.fromEntries(dataset.coverage.map((c) => [c.source, c]));
    expect(cov["teams-channel"]).toMatchObject({ status: "denied", permissions: ["ChannelMessage.Read.All"] });
    expect(cov.files?.status).toBe("denied");
    expect(cov.planner?.status).toBe("denied");
    expect(cov.todo?.status).toBe("denied");
    expect(cov["mail-sent"]?.status).toBe("complete");
    expect(dataset.mail.length).toBeGreaterThan(0);
  });

  it("detects a retention gap when the earliest retained item is long after the period start", async () => {
    const g = tenant([["/me/calendarView", () => json({ value: [calendarEvent("late", "2026-09-01T08:00:00.0000000", "2026-09-01T09:00:00.0000000")] })]]);
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs(), fetchImpl: g.fetch, sleep: noSleep });
    const cal = dataset.coverage.find((c) => c.source === "calendar");
    expect(cal?.retentionGapDetected).toBe(true);
    expect(cal?.notes.join(" ")).toMatch(/retention/);
    expect(dataset.coverage.find((c) => c.source === "mail-sent")?.retentionGapDetected).toBe(false);
  });

  it("survives 429 throttling with Retry-After", async () => {
    let first = true;
    const g = tenant([["/me/calendarView", () => (first ? ((first = false), graphError(429, "ApplicationThrottled", "throttled", { "Retry-After": "1" })) : undefined)]]);
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs(), fetchImpl: g.fetch, sleep: noSleep });
    expect(dataset.meetings).toHaveLength(1);
    expect(dataset.coverage.find((c) => c.source === "calendar")?.status).toBe("complete");
  });

  it("resumes from checkpoints after cancellation without losing or duplicating records", async () => {
    const ctrl = new AbortController();
    const g = tenant([
      [
        "/me/mailFolders/sentitems/messages",
        (r) => {
          // Cancel while the June slice asks for its second page; earlier slices have finished by then.
          if (r.url.searchParams.get("$skiptoken") === "p2" && g.calls.filter((c) => c.url.searchParams.get("$skiptoken") === "p2").length >= 6) ctrl.abort();
          return undefined;
        },
      ],
    ]);
    const only = prefs({ sources: { "mail-sent": true } as never });
    const err = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: only, fetchImpl: g.fetch, sleep: noSleep, signal: ctrl.signal, limits: { concurrency: 1 } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AcquisitionAbortedError);
    const partial = (err as AcquisitionAbortedError).partial;
    const cp = partial.checkpoints.find((c) => c.source === "mail-sent");
    expect(cp?.done).toBe(false);
    const state = JSON.parse(cp!.cursor!) as { v: number; slices: Record<string, string> };
    expect(state.v).toBe(1);
    const doneSlices = Object.values(state.slices).filter((v) => v === "done").length;
    expect(doneSlices).toBeGreaterThan(0);

    const g2 = tenant();
    const { dataset, checkpoints } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: only, fetchImpl: g2.fetch, sleep: noSleep, checkpoints: partial.checkpoints, resumeFrom: partial.dataset });
    expect(dataset.mail.map((m) => m.id).sort()).toEqual(["s1", "s2", "s3"]);
    // Finished slices are not read again.
    const reread = g2.calls.filter((c) => c.path.startsWith("/me/mailFolders/sentitems/messages") && c.url.searchParams.get("$filter")).length;
    expect(reread).toBe(12 - doneSlices - Object.values(state.slices).filter((v) => v !== "done").length);
    expect(checkpoints.find((c) => c.source === "mail-sent")?.done).toBe(true);

    // A further run with all checkpoints done makes no Graph calls for that source.
    const g3 = tenant();
    const again = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: only, fetchImpl: g3.fetch, sleep: noSleep, checkpoints, resumeFrom: dataset });
    expect(g3.calls).toHaveLength(0);
    expect(again.dataset.mail).toHaveLength(3);
  });

  it("resolves the user from /me + mailboxSettings when not supplied", async () => {
    const g = tenant([
      ["/me", (r) => (r.path.startsWith("/me?") ? json({ id: ME.id, displayName: "Megan Bowen", givenName: "Megan", mail: "MeganB@contoso.com", userPrincipalName: "MeganB@contoso.com" }) : undefined)],
      ["/me/mailboxSettings", () => json({ timeZone: "GMT Standard Time", language: { locale: "en-IE", displayName: "English (Ireland)" } })],
    ]);
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), period: YEAR, preferences: prefs({ sources: { calendar: true } as never }), fetchImpl: g.fetch, sleep: noSleep });
    expect(dataset.user).toMatchObject({ id: ME.id, firstName: "Megan", timeZone: "Europe/London", locale: "en-IE", homeDomains: ["contoso.com"] });
  });

  it("records the user's other addresses (UPN, otherMails, SMTP proxy addresses) as aliases", async () => {
    const g = tenant([
      [
        "/me",
        (r) =>
          r.path.startsWith("/me?")
            ? json({
                id: ME.id,
                displayName: "Megan Bowen",
                givenName: "Megan",
                mail: "MeganB@contoso.com",
                userPrincipalName: "megan_fabrikam.com#EXT#@contoso.onmicrosoft.com",
                otherMails: ["megan.bowen@example.org", "MeganB@contoso.com"],
                proxyAddresses: ["SMTP:MeganB@contoso.com", "smtp:megan@contoso.ie", "X500:/o=ExchangeLabs/cn=Recipients/cn=megan", "SIP:meganb@contoso.com"],
              })
            : undefined,
      ],
      ["/me/mailboxSettings", () => json({ timeZone: "GMT Standard Time", language: { locale: "en-IE" } })],
    ]);
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), period: YEAR, preferences: prefs({ sources: { calendar: true } as never }), fetchImpl: g.fetch, sleep: noSleep });
    const me = g.calls.find((c) => c.path.startsWith("/me?")) as FakeRequest;
    expect(me.url.searchParams.get("$select")?.split(",")).toEqual(expect.arrayContaining(["otherMails", "proxyAddresses"]));
    expect([...(dataset.user.aliases ?? [])].sort()).toEqual(
      ["meganb@contoso.com", "megan_fabrikam.com#ext#@contoso.onmicrosoft.com", "megan@fabrikam.com", "megan.bowen@example.org", "megan@contoso.ie"].sort(),
    );
  });

  it("treats a chat you no longer have access to as complete, with a note", async () => {
    const g = tenant([[/^\/chats\/chatB\/messages/, () => graphError(403, "Forbidden", "You no longer have access to this chat")]]);
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs({ sources: { "teams-chat": true } as never }), fetchImpl: g.fetch, sleep: noSleep });
    const cov = dataset.coverage.find((c) => c.source === "teams-chat");
    expect(cov?.status).toBe("complete");
    expect(cov?.notes.filter((n) => /no longer have access/.test(n))).toHaveLength(1);
  });

  it("still resolves the user when otherMails and proxyAddresses are missing", async () => {
    const g = tenant([
      ["/me", (r) => (r.path.startsWith("/me?") ? json({ id: ME.id, displayName: "Megan Bowen", givenName: "Megan", mail: "MeganB@contoso.com", userPrincipalName: "Megan.Bowen@contoso.com" }) : undefined)],
      ["/me/mailboxSettings", () => json({ timeZone: "GMT Standard Time", language: { locale: "en-IE" } })],
    ]);
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), period: YEAR, preferences: prefs({ sources: { calendar: true } as never }), fetchImpl: g.fetch, sleep: noSleep });
    expect([...(dataset.user.aliases ?? [])].sort()).toEqual(["megan.bowen@contoso.com", "meganb@contoso.com"]);
  });

  it("keeps an enumerated source that hit its cap partial, so its numbers read as lower bounds", async () => {
    const g = tenant();
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs({ sources: { "mail-sent": true } as never }), fetchImpl: g.fetch, sleep: noSleep, limits: { maxMailMessages: 1 } });
    const cov = dataset.coverage.find((c) => c.source === "mail-sent");
    expect(cov?.status).toBe("partial");
    expect(cov?.exhaustive).toBe(false);
  });

  it("carries over a resumed source of 160,000 records", async () => {
    const me = { name: "Megan Bowen", email: "MeganB@contoso.com", kind: "person" as const, isMe: true };
    const adele = { name: "Adele Vance", email: "AdeleV@contoso.com", kind: "person" as const };
    const mail = Array.from({ length: 160_000 }, (_, i) => ({
      kind: "mail" as const,
      id: `bulk-${i}`,
      subject: "Update",
      sentAt: new Date(Date.UTC(2026, 0, 1) + (i % 300) * 86_400_000).toISOString(),
      direction: "sent" as const,
      from: me,
      to: [adele],
      cc: [],
      hasAttachments: false,
    }));
    const resumeFrom = Dataset.parse({ user: ME, period: YEAR, acquiredAt: "2026-12-06T00:00:00.000Z", coverage: [], mail, meetings: [], chats: [], channelMessages: [], files: [], tasks: [] });
    const g = tenant();
    const { dataset } = await acquireDataset({
      tokenProvider: fakeTokens(),
      user: ME,
      period: YEAR,
      preferences: prefs({ sources: { "mail-sent": true } as never }),
      fetchImpl: g.fetch,
      sleep: noSleep,
      checkpoints: [{ source: "mail-sent", done: true, pages: 160 }],
      resumeFrom,
    });
    const cov = dataset.coverage.find((c) => c.source === "mail-sent");
    expect(cov?.status).toBe("complete");
    expect(cov?.recordsRetrieved).toBe(160_000);
  }, 60_000);

  it("has no count caps by default except search results", () => {
    for (const k of ["maxMailMessages", "maxEvents", "maxChats", "maxMessagesPerChat", "maxMessagesPerChannel", "maxTasks"] as const) expect(DEFAULT_LIMITS[k], k).toBe(Number.POSITIVE_INFINITY);
    expect(DEFAULT_LIMITS.maxFiles).toBe(5000);
    expect(DEFAULT_LIMITS.maxDurationMs).toBe(30 * 60_000);
  });

  it("stops a source at the reading ceiling and marks it partial", async () => {
    const g = tenant();
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs({ sources: { "mail-sent": true } as never }), fetchImpl: g.fetch, sleep: noSleep, limits: { maxDurationMs: 0 } });
    const cov = dataset.coverage.find((c) => c.source === "mail-sent");
    expect(cov?.status).toBe("partial");
    expect(cov?.notes.some((n) => /^Stopped after \d+ minutes? of reading/.test(n))).toBe(true);
  });

  it("reads mail in monthly slices with each slice's own date filter", async () => {
    const g = tenant();
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs({ sources: { "mail-sent": true } as never }), fetchImpl: g.fetch, sleep: noSleep });
    const filters = new Set(g.calls.filter((c) => c.path.startsWith("/me/mailFolders/sentitems/messages") && c.url.searchParams.get("$filter")).map((c) => c.url.searchParams.get("$filter")));
    expect(filters.size).toBe(12);
    expect(filters).toContain("sentDateTime ge 2026-01-01T00:00:00Z and sentDateTime lt 2026-02-01T00:00:00Z");
    expect(filters).toContain("sentDateTime ge 2026-05-31T23:00:00Z and sentDateTime lt 2026-06-30T23:00:00Z");
    expect(dataset.mail.filter((m) => m.direction === "sent").map((m) => m.id).sort()).toEqual(["s1", "s2", "s3"]);
  });

  it("reads a partial month as one slice with the period's own bounds", () => {
    const start = zonedStartOfDay("2026-03-10", "Europe/Dublin");
    const end = zonedEndExclusive("2026-03-31", "Europe/Dublin");
    const slices = mailSlices(start, end, "Europe/Dublin");
    expect(slices).toHaveLength(1);
    expect(slices[0]!.start.toISOString()).toBe(start.toISOString());
    expect(slices[0]!.end.toISOString()).toBe(end.toISOString());
  });

  it("retries a throttled slice without losing or duplicating mail", async () => {
    let throttled = false;
    const g = tenant([
      [
        "/me/mailFolders/sentitems/messages",
        (r) => {
          if (!throttled && !r.path.includes("$count") && (r.url.searchParams.get("$filter") ?? "").includes("ge 2026-05-31T23:00:00Z")) {
            throttled = true;
            return graphError(429, "TooManyRequests", "Slow down", { "Retry-After": "0" });
          }
          return undefined;
        },
      ],
    ]);
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs({ sources: { "mail-sent": true } as never }), fetchImpl: g.fetch, sleep: noSleep });
    expect(throttled).toBe(true);
    expect(dataset.mail.map((m) => m.id).sort()).toEqual(["s1", "s2", "s3"]);
    expect(dataset.coverage.find((c) => c.source === "mail-sent")?.status).toBe("complete");
  });

  it("tells progress how many messages to expect when Outlook can count them", async () => {
    const g = tenant([["/me/mailFolders/sentitems/messages/$count", () => json(40)]]);
    const seen: AcquisitionProgress[] = [];
    await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs({ sources: { "mail-sent": true } as never }), fetchImpl: g.fetch, sleep: noSleep, onProgress: (p) => seen.push(p) });
    expect(seen.some((p) => p.source === "mail-sent" && p.expected === 480)).toBe(true);
  });

  it("reads normally when counting isn't supported", async () => {
    const g = tenant([["/me/mailFolders/sentitems/messages/$count", () => graphError(400, "BadRequest", "Unsupported")]]);
    const seen: AcquisitionProgress[] = [];
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs({ sources: { "mail-sent": true } as never }), fetchImpl: g.fetch, sleep: noSleep, onProgress: (p) => seen.push(p) });
    expect(seen.some((p) => p.expected !== undefined)).toBe(false);
    expect(dataset.mail.map((m) => m.id).sort()).toEqual(["s1", "s2", "s3"]);
  });

  it("stops every month's reader when one month fails, so nothing is read after the source gives up", async () => {
    const g = tenant([
      [
        "/me/mailFolders/sentitems/messages",
        async (r) => {
          if ((r.url.searchParams.get("$filter") ?? "").includes("ge 2026-01-01T00:00:00Z")) return graphError(500, "InternalServerError", "Boom");
          await new Promise((res) => setTimeout(res, 5));
          const n = Number((r.url.searchParams.get("$skiptoken") ?? "x-0").split("-")[1]);
          return n < 5 ? json({ value: [], "@odata.nextLink": `${G}/me/mailFolders/sentitems/messages?$skiptoken=x-${n + 1}` }) : json({ value: [] });
        },
      ],
    ]);
    const { dataset } = await acquireDataset({ tokenProvider: fakeTokens(), user: ME, period: YEAR, preferences: prefs({ sources: { "mail-sent": true } as never }), fetchImpl: g.fetch, sleep: noSleep });
    expect(dataset.coverage.find((c) => c.source === "mail-sent")?.status).not.toBe("complete");
    const callsAtReturn = g.calls.length;
    await new Promise((res) => setTimeout(res, 100));
    expect(g.calls.length).toBe(callsAtReturn);
  });
});

