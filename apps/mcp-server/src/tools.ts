import { z } from "zod";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { ContentAccess, SCENE_ORDER, SourceType, type UserPreferences, type WrappedReport, type WrappedSlide } from "@workwrapped/schema";
import type { ServerConfig } from "./config";
import { loadDemoReport, type DemoOptions, type DemoSource } from "./demo";
import { AuthenticationError, type Identity } from "./identity";
import { signExportToken, webLinks } from "./links";
import { applyReview, defaultPreferences, loadStoryPlanner, mergePreferences, ReviewError, type SlidePlanner } from "./review";
import type { LedgerStore, UserLedger } from "./store";
import { ConsentRequiredError } from "./auth/obo";
import { buildHarnessRequest, importHandoffResult } from "@workwrapped/providers";
import {
  achievementEvidence,
  coverageSummary,
  coverageText,
  describeSlide,
  evidenceStub,
  findProject,
  projectDetails,
  reportSummary,
  resolveEvidenceTarget,
  sceneIndex,
  summaryAdaptiveCard,
  summaryText,
  visibleSlides,
} from "./views";

export const PLAYER_RESOURCE_URI = "ui://workwrapped/player.html";
/** Widget-private result `_meta` key carrying the player payload (not model-visible). */
export const PLAYER_META_KEY = "workwrapped/player";
/** Result `_meta` key carrying an Adaptive Card summary (fallback for card-only channels). */
export const ADAPTIVE_CARD_META_KEY = "workwrapped/adaptiveCard";

export interface ToolContext {
  identity: Identity;
}

export interface ServiceDeps {
  config: ServerConfig;
  store: LedgerStore;
  now?: () => Date;
  demoLoader?: (options: DemoOptions) => Promise<{ report: WrappedReport; source: DemoSource }>;
  /** Defaults to @workwrapped/story planSlides when available. */
  planner?: SlidePlanner | null;
}

export interface PlayerPayload {
  reportId: string;
  firstName: string;
  periodLabel: string;
  version: number;
  mode: WrappedReport["mode"];
  slides: WrappedSlide[];
  /** Evidence referenced by the slides, metadata only; excerpts are fetched on demand. */
  evidence: WrappedReport["evidence"];
  initialIndex: number;
  links: { report: string };
  exportTtlSeconds: number;
}

export interface ToolDefinition<S extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  inputSchema: S;
  annotations: ToolAnnotations;
  /** Attach the MCP App player UI to this tool. */
  ui?: boolean;
  handler: (args: z.infer<S>, ctx: ToolContext) => Promise<CallToolResult>;
}

const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const reportIdArg = z.string().min(1).max(200).optional().describe("Report id. Omit to use the user's latest WorkWrapped.");
const sceneArg = z.enum(SCENE_ORDER as [WrappedSlide["scene"], ...WrappedSlide["scene"][]]);

// ------------------------------------------------------------------ result helpers

function textResult(text: string, structuredContent?: Record<string, unknown>, meta?: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text }],
    ...(structuredContent ? { structuredContent } : {}),
    ...(meta ? { _meta: meta } : {}),
  };
}

function errorResult(text: string, structuredContent: Record<string, unknown> = {}): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent: { error: true, ...structuredContent }, isError: true };
}

const withLink = (text: string, label: string, url: string) => `${text}\n\n${label}: ${url}`;

// ------------------------------------------------------------------ service

export function createWrappedTools(deps: ServiceDeps): ToolDefinition[] {
  const { config, store } = deps;
  const now = deps.now ?? (() => new Date());
  const links = webLinks(config.webOrigin);
  const demoLoader = deps.demoLoader ?? loadDemoReport;
  let plannerPromise: Promise<SlidePlanner | undefined> | undefined;
  const planner = () => (deps.planner === null ? Promise.resolve(undefined) : deps.planner ? Promise.resolve(deps.planner) : (plannerPromise ??= loadStoryPlanner()));

  const ledgerOf = (ctx: ToolContext): UserLedger => store.forUser(ctx.identity);
  const prefsOf = async (ledger: UserLedger, ctx: ToolContext): Promise<UserPreferences> =>
    (await ledger.loadPreferences()) ?? defaultPreferences(ctx.identity.userId);

  function noReport(): CallToolResult {
    const url = links.generate();
    return textResult(
      withLink("You don't have a WorkWrapped yet. Generate one in the WorkWrapped web app; it runs in your browser under your own sign-in.", "Create your WorkWrapped", url),
      { hasReport: false, generateUrl: url },
    );
  }

  /** Load the requested (or latest) report for the caller; undefined result means "respond with this". */
  async function loadReport(ledger: UserLedger, reportId?: string): Promise<{ report: WrappedReport } | { result: CallToolResult }> {
    const report = await ledger.loadReport(reportId);
    if (report) return { report };
    if (reportId) return { result: errorResult(`No WorkWrapped report with id ${reportId} was found for you.`, { reportId }) };
    return { result: noReport() };
  }

  function playerPayload(report: WrappedReport, prefs: UserPreferences, initialIndex = 0, onlySlide?: WrappedSlide): PlayerPayload {
    const slides = onlySlide ? [onlySlide] : visibleSlides(report, prefs);
    const referenced = new Set(slides.flatMap((s) => s.evidenceIds));
    return {
      reportId: report.reportId,
      firstName: report.user.firstName,
      periodLabel: report.period.label,
      version: report.version,
      mode: report.mode,
      slides,
      evidence: report.evidence.filter((e) => referenced.has(e.id)).map(evidenceStub),
      initialIndex: Math.min(Math.max(0, initialIndex), Math.max(0, slides.length - 1)),
      links: { report: links.report(report.reportId) },
      exportTtlSeconds: config.linkTtlSeconds,
    };
  }

  const tools: ToolDefinition[] = [];
  const def = <S extends z.ZodObject>(t: ToolDefinition<S>) => tools.push(t as unknown as ToolDefinition);

  // 1 ---------------------------------------------------------------- status
  def({
    name: "get_wrapped_status",
    title: "WorkWrapped status",
    description:
      "Check whether the signed-in user has a WorkWrapped (their private, evidence-backed year in review of Microsoft 365 work) and its state: latest period, last update, number of slides, saved preferences and next steps. Use this first when the user mentions their WorkWrapped, Wrapped or year in review and you don't yet know whether one exists.",
    inputSchema: z.object({}),
    annotations: READ_ONLY,
    handler: async (_args, ctx) => {
      const ledger = ledgerOf(ctx);
      const [reports, prefs] = await Promise.all([ledger.listReports(), ledger.loadPreferences()]);
      const latest = reports[0];
      const structured = {
        hasReport: !!latest,
        latest: latest ?? null,
        reportCount: reports.length,
        reports: reports.slice(0, 10),
        preferencesSaved: !!prefs,
        demoAvailable: config.allowDemo,
        links: { generate: links.generate(), settings: links.settings(), ...(latest ? { report: links.report(latest.reportId) } : {}) },
      };
      if (!latest) {
        return textResult(
          withLink(
            `You don't have a WorkWrapped yet.${config.allowDemo ? " You can generate a demo from synthetic data, or" : ""} Generate your real one in the WorkWrapped web app.`,
            "Create your WorkWrapped",
            links.generate(),
          ),
          structured,
        );
      }
      return textResult(
        withLink(
          `Your latest WorkWrapped covers ${latest.periodLabel} (version ${latest.version}, updated ${latest.updatedAt.slice(0, 10)}). You have ${reports.length} report${reports.length === 1 ? "" : "s"}.`,
          "Open in WorkWrapped",
          links.report(latest.reportId),
        ),
        structured,
      );
    },
  });

  // 2 ---------------------------------------------------------------- report summary
  def({
    name: "get_wrapped_report",
    title: "WorkWrapped summary",
    description:
      "Get a text summary of the user's WorkWrapped: headline metrics (meeting hours, collaborators, busiest month...), top projects, top achievements with their event ids, and data coverage. Use this to answer questions about the user's year in words, e.g. 'what were my biggest achievements?'. Contains no message excerpts. To show the animated story, use open_wrapped instead.",
    inputSchema: z.object({ reportId: reportIdArg }),
    annotations: READ_ONLY,
    handler: async ({ reportId }, ctx) => {
      const ledger = ledgerOf(ctx);
      const loaded = await loadReport(ledger, reportId);
      if ("result" in loaded) return loaded.result;
      const summary = reportSummary(loaded.report, await prefsOf(ledger, ctx));
      const url = links.report(loaded.report.reportId);
      return textResult(withLink(summaryText(summary), "Open in WorkWrapped", url), { ...summary, link: url }, {
        [ADAPTIVE_CARD_META_KEY]: summaryAdaptiveCard(summary, url),
      });
    },
  });

  // 3 ---------------------------------------------------------------- open (MCP App)
  def({
    name: "open_wrapped",
    title: "Open WorkWrapped",
    description:
      "Show the user's WorkWrapped as an interactive, animated story (like Spotify Wrapped) inside the chat. Use this when the user asks to see, play, open or show their Wrapped or year in review. Optional startAt jumps to a scene such as 'top-projects' or 'defining-achievement'. Hosts without interactive UI get a short text summary and a link to the WorkWrapped web app.",
    inputSchema: z.object({
      reportId: reportIdArg,
      startAt: sceneArg.optional().describe("Scene to start on, e.g. 'meeting-marathon', 'top-projects', 'defining-achievement'."),
    }),
    annotations: READ_ONLY,
    ui: true,
    handler: async ({ reportId, startAt }, ctx) => {
      const ledger = ledgerOf(ctx);
      const loaded = await loadReport(ledger, reportId);
      if ("result" in loaded) return loaded.result;
      const { report } = loaded;
      const prefs = await prefsOf(ledger, ctx);
      const slides = visibleSlides(report, prefs);
      const start = startAt ? Math.max(0, sceneIndex(slides, { scene: startAt })) : 0;
      const payload = playerPayload(report, prefs, start);
      const url = links.report(report.reportId, slides[start]?.id);
      const summary = reportSummary(report, prefs);
      const text = withLink(
        `${report.user.firstName}'s WorkWrapped ${report.period.label} is ready to play (${slides.length} scenes).${summary.topAchievements[0] ? ` Defining highlight: ${summary.topAchievements[0].headline}.` : ""} If the interactive story is displayed, don't restate its contents; invite the user to play it or ask about any scene.`,
        "Open it in WorkWrapped",
        url,
      );
      return textResult(
        text,
        {
          reportId: report.reportId,
          firstName: report.user.firstName,
          periodLabel: report.period.label,
          sceneCount: slides.length,
          startIndex: payload.initialIndex,
          scenes: slides.map((s) => ({ slideId: s.id, scene: s.scene, headline: s.headline })),
          link: url,
        },
        { [PLAYER_META_KEY]: payload },
      );
    },
  });

  // 4 ---------------------------------------------------------------- one scene
  def({
    name: "get_wrapped_scene",
    title: "WorkWrapped scene",
    description:
      "Show one scene of the user's WorkWrapped, such as their meeting marathon, rhythm, collaboration circle, top projects or defining achievement, with its numbers. Use this when the user asks about one specific part of their Wrapped rather than the whole story. Pass scene (scene kind) or slideId.",
    inputSchema: z.object({
      reportId: reportIdArg,
      scene: sceneArg.optional().describe("Scene kind, e.g. 'meeting-marathon', 'circle', 'top-projects'."),
      slideId: z.string().max(200).optional().describe("Exact slide id (from open_wrapped)."),
    }),
    annotations: READ_ONLY,
    ui: true,
    handler: async ({ reportId, scene, slideId }, ctx) => {
      const ledger = ledgerOf(ctx);
      const loaded = await loadReport(ledger, reportId);
      if ("result" in loaded) return loaded.result;
      const { report } = loaded;
      const prefs = await prefsOf(ledger, ctx);
      const slides = visibleSlides(report, prefs);
      const index = sceneIndex(slides, { scene, slideId });
      const slide = slides[index];
      if (!slide) {
        const available = [...new Set(slides.map((s) => s.scene))];
        return errorResult(`That scene isn't in your WorkWrapped. Available scenes: ${available.join(", ")}.`, { available });
      }
      const url = links.report(report.reportId, slide.id);
      return textResult(
        withLink(describeSlide(slide), "Open in WorkWrapped", url),
        { reportId: report.reportId, index, slide: { ...slide, evidenceIds: undefined }, link: url },
        { [PLAYER_META_KEY]: playerPayload(report, prefs, 0, slide) },
      );
    },
  });

  // 5 ---------------------------------------------------------------- project
  def({
    name: "get_project_details",
    title: "WorkWrapped project details",
    description:
      "Get details of one project or workstream from the user's WorkWrapped: share of their year, activity by month, peak month, milestones, key collaborators and keywords. Use this when the user asks about a specific project. Identify it by projectId or by name (matched loosely); omit both for the biggest project.",
    inputSchema: z.object({
      reportId: reportIdArg,
      projectId: z.string().max(200).optional(),
      name: z.string().max(200).optional().describe("Project name or alias, e.g. 'Atlas'."),
    }),
    annotations: READ_ONLY,
    handler: async ({ reportId, projectId, name }, ctx) => {
      const loaded = await loadReport(ledgerOf(ctx), reportId);
      if ("result" in loaded) return loaded.result;
      const { report } = loaded;
      const project = findProject(report, { projectId, name });
      if (!project) {
        const known = report.projects.filter((p) => p.status !== "hidden").map((p) => p.name);
        return errorResult(`No matching project. Projects in your WorkWrapped: ${known.join(", ") || "none"}.`, { projects: known });
      }
      const details = projectDetails(report, project);
      const text = [
        `${details.name}: ${details.sharePercent}% of your clustered activity, active ${details.monthsActive} months${details.peakMonth ? `, peaking in ${details.peakMonth}` : ""}.`,
        details.summary,
        details.milestones.length ? `Milestones: ${details.milestones.map((m) => `${m.date.slice(0, 10)} ${m.title}`).join("; ")}.` : undefined,
        details.collaborators.length ? `Worked most with: ${details.collaborators.map((c) => c.name).join(", ")}.` : undefined,
        project.status === "inferred" ? "This project was inferred from your activity; you can rename or hide it in WorkWrapped." : undefined,
      ]
        .filter(Boolean)
        .join("\n");
      const url = links.report(report.reportId);
      return textResult(withLink(text, "Open in WorkWrapped", url), { reportId: report.reportId, ...details, link: url });
    },
  });

  // 6 ---------------------------------------------------------------- evidence
  def({
    name: "get_achievement_evidence",
    title: "WorkWrapped evidence",
    description:
      "Get the evidence behind an achievement or highlight in the user's WorkWrapped: the emails, meetings, chats or files it was inferred from, with dates, short excerpts and links to open them in Outlook, Teams or OneDrive. Use this when the user asks 'how do you know?', wants to verify a highlight, or asks where something came from. Identify it by achievementId or eventId.",
    inputSchema: z.object({
      reportId: reportIdArg,
      achievementId: z.string().max(200).optional(),
      eventId: z.string().max(200).optional(),
      evidenceIds: z.array(z.string().max(200)).max(20).optional().describe("Specific evidence ids (used by the story UI)."),
    }),
    annotations: READ_ONLY,
    handler: async ({ reportId, achievementId, eventId, evidenceIds }, ctx) => {
      const loaded = await loadReport(ledgerOf(ctx), reportId);
      if ("result" in loaded) return loaded.result;
      const { report } = loaded;
      const target = resolveEvidenceTarget(report, { achievementId, eventId, evidenceIds });
      if (!target) return errorResult("Tell me which highlight: pass an achievementId or eventId from your WorkWrapped summary.");
      const result = achievementEvidence(report, target);
      const lines = result.evidence.map(
        (e) => `- ${e.occurredAt.slice(0, 10)} ${e.sourceType}${e.title ? ` "${e.title}"` : ""}${e.excerpt ? `: ${e.excerpt}` : ""}${e.accessStatus !== "accessible" ? ` (${e.accessStatus})` : ""}`,
      );
      const header = result.event
        ? `Evidence for "${result.event.title}" (confidence: ${result.event.confidence}, ${result.event.verification}):`
        : "Evidence:";
      const text = [header, ...(lines.length ? lines : ["No evidence items are stored for this highlight."]), result.event?.uncertainties.length ? `Uncertainties: ${result.event.uncertainties.join("; ")}` : ""]
        .filter(Boolean)
        .join("\n");
      return textResult(text, { reportId: report.reportId, ...result });
    },
  });

  // 7 ---------------------------------------------------------------- coverage
  def({
    name: "get_coverage_summary",
    title: "WorkWrapped data coverage",
    description:
      "Explain how complete the user's WorkWrapped data is: which Microsoft 365 sources were included (mail, calendar, Teams chats and channels, files, Planner, To Do, transcripts), record counts, retention gaps, search-based lower bounds and missing permissions. Use this when the user asks what data was used, why something is missing, or how accurate the numbers are.",
    inputSchema: z.object({ reportId: reportIdArg }),
    annotations: READ_ONLY,
    handler: async ({ reportId }, ctx) => {
      const loaded = await loadReport(ledgerOf(ctx), reportId);
      if ("result" in loaded) return loaded.result;
      const summary = coverageSummary(loaded.report);
      return textResult(coverageText(summary), summary);
    },
  });

  // 8 ---------------------------------------------------------------- preferences
  const sourceToggles = z
    .object(Object.fromEntries(SourceType.options.map((s) => [s, z.boolean().optional()])) as Record<SourceType, z.ZodOptional<z.ZodBoolean>>)
    .partial();
  def({
    name: "update_report_preferences",
    title: "Update WorkWrapped preferences",
    description:
      "Update the user's WorkWrapped preferences: which Microsoft 365 sources to include, metadata-only vs snippet access, people or keywords to exclude, project aliases, after-hours window, and whether to show the work-style archetype or looking-ahead scenes. Use this when the user asks to change what WorkWrapped includes or shows. Display options apply immediately; source and exclusion changes apply the next time the Wrapped is generated.",
    inputSchema: z.object({
      sources: sourceToggles.optional().describe("Turn sources on/off, e.g. {\"teams-chat\": false}."),
      contentAccess: ContentAccess.optional(),
      excludePeople: z.array(z.string().min(1).max(200)).max(50).optional(),
      includePeople: z.array(z.string().min(1).max(200)).max(50).optional().describe("Remove people from the exclusion list."),
      excludeKeywords: z.array(z.string().min(1).max(100)).max(50).optional(),
      includeKeywords: z.array(z.string().min(1).max(100)).max(50).optional(),
      projectAliases: z.array(z.object({ alias: z.string().min(1).max(100), project: z.string().min(1).max(100) })).max(50).optional(),
      removeProjectAliases: z.array(z.string().max(100)).max(50).optional(),
      afterHours: z
        .object({ startHour: z.number().int().min(0).max(23).optional(), endHour: z.number().int().min(0).max(23).optional(), includeWeekends: z.boolean().optional() })
        .optional(),
      showArchetype: z.boolean().optional(),
      showLookingAhead: z.boolean().optional(),
      invitationOptOut: z.boolean().optional(),
      snoozeInvitationsUntil: z.string().datetime({ offset: true }).nullable().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    handler: async (args, ctx) => {
      const ledger = ledgerOf(ctx);
      const current = await prefsOf(ledger, ctx);
      const next = mergePreferences(current, args);
      await ledger.savePreferences(next);
      const changed = Object.keys(args).filter((k) => (args as Record<string, unknown>)[k] !== undefined);
      const regenerate = changed.some((k) => !["showArchetype", "showLookingAhead", "invitationOptOut", "snoozeInvitationsUntil"].includes(k));
      const text = changed.length
        ? `Saved your WorkWrapped preferences (${changed.join(", ")}).${regenerate ? " Source and exclusion changes take effect the next time you generate your Wrapped." : ""}`
        : "No changes requested; your current preferences are shown.";
      return textResult(regenerate ? withLink(text, "Regenerate in WorkWrapped", links.generate()) : text, {
        preferences: { ...next, userId: undefined },
        changed,
        appliesOnNextGeneration: regenerate,
      });
    },
  });

  // 9 ---------------------------------------------------------------- review
  def({
    name: "save_user_review",
    title: "Review a WorkWrapped highlight",
    description:
      "Record the user's review of a highlight in their WorkWrapped: accept it, edit its wording, hide it from the story, reject it as wrong, or choose it as their defining achievement of the year. Use this when the user confirms, corrects, removes or picks a highlight. Identify the highlight by eventId (from get_wrapped_report or the story).",
    inputSchema: z.object({
      reportId: reportIdArg,
      eventId: z.string().min(1).max(200),
      action: z.enum(["accept", "edit", "hide", "reject", "choose-defining"]),
      edits: z
        .object({
          title: z.string().min(3).max(140).optional(),
          description: z.string().max(1200).optional(),
          personalContribution: z.string().max(600).optional(),
          documentedOutcome: z.string().max(600).optional(),
          businessImpact: z.string().max(600).optional(),
        })
        .optional()
        .describe("Required for action 'edit'."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    handler: async ({ reportId, eventId, action, edits }, ctx) => {
      const ledger = ledgerOf(ctx);
      const loaded = await loadReport(ledger, reportId);
      if ("result" in loaded) return loaded.result;
      let outcome;
      try {
        outcome = await applyReview(loaded.report, { action, eventId, edits }, { now: now(), planner: (await planner()) ?? undefined });
      } catch (err) {
        if (err instanceof ReviewError) return errorResult(err.message, { eventId });
        throw err;
      }
      await ledger.saveReport(outcome.report);
      const prefs = await prefsOf(ledger, ctx);
      const ev = outcome.report.events.find((e) => e.id === eventId);
      return textResult(
        outcome.message,
        {
          reportId: outcome.report.reportId,
          version: outcome.report.version,
          eventId,
          action,
          reviewState: ev?.reviewState,
          replanned: outcome.replanned,
        },
        { [PLAYER_META_KEY]: playerPayload(outcome.report, prefs) },
      );
    },
  });

  // 10 --------------------------------------------------------------- export link
  def({
    name: "request_report_export",
    title: "Export WorkWrapped",
    description:
      "Create a short-lived private link to the WorkWrapped web app's export page, where the user can review and download or share selected scenes (image or portable offline file). Use this when the user wants to export, download, save or share their Wrapped. Returns a link that expires in about 15 minutes, never a file.",
    inputSchema: z.object({
      reportId: reportIdArg,
      slideIds: z.array(z.string().min(1).max(200)).max(40).optional().describe("Pre-select these slides; omit to choose on the export page."),
    }),
    annotations: READ_ONLY,
    handler: async ({ reportId, slideIds }, ctx) => {
      const ledger = ledgerOf(ctx);
      const loaded = await loadReport(ledger, reportId);
      if ("result" in loaded) return loaded.result;
      const { report } = loaded;
      const shareable = new Set(report.slides.filter((s) => s.shareable !== false && s.scene !== "share").map((s) => s.id));
      const selected = slideIds?.filter((id) => shareable.has(id));
      const signed = signExportToken(config.linkSecret, {
        reportId: report.reportId,
        userId: ctx.identity.userId,
        slideIds: selected,
        ttlSeconds: config.linkTtlSeconds,
        now: now().getTime(),
      });
      const url = links.export(report.reportId, signed.token);
      const minutes = Math.round(config.linkTtlSeconds / 60);
      const dropped = (slideIds?.length ?? 0) - (selected?.length ?? 0);
      return textResult(
        withLink(
          `Here's your private export link (valid for ${minutes} minutes). Only you can use it; you'll choose exactly what to share before anything is created.${dropped > 0 ? ` ${dropped} selected scene(s) aren't shareable and were left out.` : ""}`,
          "Export your WorkWrapped",
          url,
        ),
        { reportId: report.reportId, url, expiresAt: signed.expiresAt, slideIds: selected ?? null },
      );
    },
  });

  // 11 --------------------------------------------------------------- delete
  def({
    name: "delete_my_data",
    title: "Delete my WorkWrapped data",
    description:
      "Permanently delete the user's stored WorkWrapped data: one report (pass reportId) or everything including preferences (omit reportId). Use only when the user explicitly asks to delete their WorkWrapped data, and set confirm to true only after the user has confirmed. This cannot be undone. It never touches the user's emails, chats, meetings or files.",
    inputSchema: z.object({
      reportId: z.string().min(1).max(200).optional().describe("Delete only this report. Omit to delete everything."),
      confirm: z.boolean().describe("Must be true, after the user explicitly confirmed the deletion."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    handler: async ({ reportId, confirm }, ctx) => {
      if (confirm !== true) {
        return errorResult(
          reportId
            ? `Nothing was deleted. Ask the user to confirm deleting report ${reportId}, then call again with confirm: true.`
            : "Nothing was deleted. Ask the user to confirm deleting ALL their WorkWrapped data (reports and preferences), then call again with confirm: true.",
          { deleted: false },
        );
      }
      const ledger = ledgerOf(ctx);
      if (reportId) {
        const n = await ledger.deleteReport(reportId);
        return n
          ? textResult(`Deleted WorkWrapped report ${reportId}.`, { deleted: true, reports: n, preferences: false })
          : errorResult(`No WorkWrapped report with id ${reportId} was found for you; nothing was deleted.`, { deleted: false });
      }
      const result = await ledger.deleteAll();
      return textResult(
        `Deleted all your WorkWrapped data: ${result.reports} report${result.reports === 1 ? "" : "s"}${result.preferences ? " and your preferences" : ""}. Your Microsoft 365 content was not touched.`,
        { deleted: true, ...result },
      );
    },
  });

  // 12 --------------------------------------------------------------- generate
  def({
    name: "generate_wrapped",
    title: "Generate WorkWrapped",
    description:
      "Create or refresh the user's WorkWrapped. Real Microsoft 365 data is analysed in the WorkWrapped web app under the user's own sign-in, so by default this returns a link to start generation there. In demo environments, source 'demo' builds a sample Wrapped from synthetic data. Use this when the user asks to create, generate, refresh or rebuild their Wrapped.",
    inputSchema: z.object({
      source: z.enum(["m365", "demo"]).optional().describe("'m365' (default): the user's real data via the web app. 'demo': synthetic sample data."),
      year: z.number().int().min(2015).max(2100).optional(),
      mode: z
        .enum(["analytics", "standard", "premium-cowork", "premium-harness"])
        .optional()
        .describe("'analytics' (no AI, default) or 'standard' (adds licence-included Microsoft 365 Copilot). Premium modes never run here: they return the premium research hand-off for an existing report."),
      maxCredits: z.number().int().min(0).max(1000).optional().describe("Premium only: the Copilot Credit ceiling the user agreed to."),
      replace: z.boolean().optional().describe("Demo only: rebuild even if a demo report for that year already exists (discards reviews on it)."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    handler: async ({ source, year, replace, mode, maxCredits }, ctx) => {
      if (mode === "premium-cowork" || mode === "premium-harness") {
        const ledger = ledgerOf(ctx);
        const loaded = await loadReport(ledger, undefined);
        if ("result" in loaded) return loaded.result;
        const premium = loaded.report.providersApplied.find((p) => p === "cowork" || p === "copilot-harness");
        if (premium) return errorResult(`This WorkWrapped already includes premium research (${premium}). One premium provider per Wrapped.`, { reportId: loaded.report.reportId, premiumApplied: premium });
        const premiumUrl = links.premium(loaded.report.reportId);
        const text =
          mode === "premium-cowork"
            ? withLink(
                `To research with Microsoft 365 Copilot Cowork: open your Wrapped's premium page, download the private research pack, then run the "workwrapped-research" skill in Cowork with the pack attached${maxCredits ? ` (agreed ceiling: ${maxCredits} Copilot Credits)` : ""}. Import the result file on the same page.`,
                "Open premium research",
                premiumUrl,
              )
            : `To research with the WorkWrapped Premium agent: open "WorkWrapped Premium" in Microsoft 365 Copilot and ask it to research your ${loaded.report.period.label} Wrapped${maxCredits ? ` (agreed ceiling: ${maxCredits} Copilot Credits)` : ""}. It reads a bounded research pack and writes the verified result back to your Wrapped.`;
        return textResult(text, { generated: false, mode, reportId: loaded.report.reportId, premiumUrl, maxCredits: maxCredits ?? null });
      }
      const url = links.generate(year, mode === "standard" ? "standard" : mode === "analytics" ? "analytics" : undefined);
      if (source !== "demo") {
        return textResult(
          withLink(
            "Your WorkWrapped is generated in the WorkWrapped web app, in your browser and under your own Microsoft 365 sign-in, so your mail, chats and files never pass through this chat. Open the link to start; come back here to see it when it's ready.",
            "Generate your WorkWrapped",
            url,
          ),
          { generated: false, generateUrl: url, reason: "generation-runs-in-browser" },
        );
      }
      if (!config.allowDemo) {
        return errorResult(withLink("Demo data isn't available in this environment. Generate your real WorkWrapped in the web app.", "Generate your WorkWrapped", url), {
          generated: false,
          generateUrl: url,
        });
      }
      const ledger = ledgerOf(ctx);
      const { report: built, source: demoSource } = await demoLoader({ year });
      const existing = await ledger.loadReport(built.reportId);
      if (existing && !replace) {
        return textResult(`A demo WorkWrapped for ${existing.period.label} already exists. Use open_wrapped to see it, or generate again with replace: true to rebuild it.`, {
          generated: false,
          reportId: existing.reportId,
          exists: true,
        });
      }
      const stamp = now().toISOString();
      const report: WrappedReport = { ...built, updatedAt: stamp };
      await ledger.saveReport(report);
      const slides = visibleSlides(report, await prefsOf(ledger, ctx));
      return textResult(
        withLink(
          `Built a demo WorkWrapped for ${report.period.label} from synthetic data (${slides.length} scenes, source: ${demoSource}). Use open_wrapped to play it.`,
          "Open in WorkWrapped",
          links.report(report.reportId),
        ),
        { generated: true, reportId: report.reportId, periodLabel: report.period.label, sceneCount: slides.length, demoSource, synthetic: true },
      );
    },
  });

  // 13 --------------------------------------------------------------- premium research pack
  def({
    name: "get_research_pack",
    title: "Get WorkWrapped research pack",
    description:
      "Return the bounded premium-research input for the user's WorkWrapped: at most eight high-value highlights whose evidence, attribution or outcome is uncertain, with their existing evidence and the patch contract. Use this only inside the WorkWrapped Premium research flow after the user has explicitly asked for premium research. It never recalculates statistics.",
    inputSchema: z.object({ reportId: reportIdArg }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    handler: async ({ reportId }, ctx) => {
      const ledger = ledgerOf(ctx);
      const loaded = await loadReport(ledger, reportId);
      if ("result" in loaded) return loaded.result;
      const premium = loaded.report.providersApplied.find((p) => p === "cowork" || p === "copilot-harness");
      if (premium) return errorResult(`This WorkWrapped already includes premium research (${premium}). One premium provider per Wrapped keeps cost predictable.`, { reportId: loaded.report.reportId, premiumApplied: premium });
      const pack = buildHarnessRequest(loaded.report);
      return textResult(
        `Research pack for ${loaded.report.period.label} (report version ${loaded.report.version}). Research only these candidates, then submit one intelligence patch with submit_research_result.`,
        { reportId: loaded.report.reportId, version: loaded.report.version, pack: JSON.parse(pack.ledgerJson) as unknown, instructions: pack.instructions },
      );
    },
  });

  // 14 --------------------------------------------------------------- premium research result
  def({
    name: "submit_research_result",
    title: "Submit WorkWrapped research result",
    description:
      "Validate and apply a premium research result (an IntelligencePatch JSON object produced by the WorkWrapped Premium agent or the workwrapped-research Cowork skill) to the user's WorkWrapped. Rejected patches change nothing and return the reasons. Use exactly once at the end of a premium research run.",
    inputSchema: z.object({
      reportId: reportIdArg,
      patch: z.record(z.string(), z.unknown()).describe("IntelligencePatch object (schemaVersion 1.0.0). provider must be 'copilot-harness' or 'cowork'."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    handler: async ({ reportId, patch }, ctx) => {
      const ledger = ledgerOf(ctx);
      const loaded = await loadReport(ledger, reportId);
      if ("result" in loaded) return loaded.result;
      const provider = (patch as { provider?: unknown }).provider;
      if (provider !== "copilot-harness" && provider !== "cowork") return errorResult("Only premium research results (provider 'copilot-harness' or 'cowork') can be submitted here.", { accepted: false });
      const premium = loaded.report.providersApplied.find((p) => p === "cowork" || p === "copilot-harness");
      if (premium) return errorResult(`This WorkWrapped already includes premium research (${premium}).`, { accepted: false });
      const plan = await planner();
      const result = importHandoffResult(loaded.report, patch, { allowRebase: true, ...(plan ? { replan: (r: WrappedReport) => r.slides } : {}) });
      if (!result.ok) return errorResult(`The research result was rejected, so nothing changed: ${result.errors.slice(0, 6).join("; ")}`, { accepted: false, errors: result.errors });
      let next = result.report;
      if (plan) next = { ...next, slides: (await plan(next)) ?? next.slides };
      await ledger.saveReport({ ...next, updatedAt: now().toISOString() });
      const changed = result.patch.operations.length;
      return textResult(
        withLink(`Applied ${changed} research update${changed === 1 ? "" : "s"}. Your WorkWrapped is now version ${next.version}.`, "Open in WorkWrapped", links.report(next.reportId)),
        { accepted: true, reportId: next.reportId, version: next.version, operations: changed, warnings: result.warnings },
      );
    },
  });

  return tools;
}

/** Run a tool handler for an identity, mapping auth/consent failures to safe tool errors. */
export async function runTool(tool: ToolDefinition, args: unknown, resolveIdentity: () => Identity): Promise<CallToolResult> {
  let identity: Identity;
  try {
    identity = resolveIdentity();
  } catch (err) {
    if (err instanceof AuthenticationError) return errorResult(err.message, { authenticated: false });
    throw err;
  }
  try {
    return await tool.handler(args as never, { identity });
  } catch (err) {
    if (err instanceof ConsentRequiredError) return errorResult(err.message, { consentRequired: true });
    if (err instanceof z.ZodError) return errorResult("The stored WorkWrapped data didn't pass validation.", { validation: true });
    // Generic message: never leak tokens, paths or stack traces to the model.
    console.error(`[mcp] ${tool.name} failed:`, err instanceof Error ? err.message : err);
    return errorResult(`Something went wrong in ${tool.name}. Please try again.`);
  }
}

