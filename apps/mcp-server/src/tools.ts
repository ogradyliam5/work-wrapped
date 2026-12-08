import { z } from "zod";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { ContentAccess, SCENE_ORDER, SourceType, stableId, type UserPreferences, type WrappedReport, type WrappedSlide } from "@workwrapped/schema";
import { hideProject, mergeProjects, renameProject, unhideProject } from "@workwrapped/analytics";
import { applyPatch, validatePatch } from "@workwrapped/providers";
import { planSlides } from "@workwrapped/story";
import { resolvePeriodChoice, type GenerationSettings, type PeriodRequest } from "@workwrapped/pipeline";
import type { ServerConfig } from "./config";
import { loadDemoReport, type DemoOptions, type DemoSource } from "./demo";
import { AuthenticationError, identityKey, type Identity } from "./identity";
import { signExportToken, webLinks } from "./links";
import { applyReview, defaultPreferences, loadStoryPlanner, mergePreferences, ReviewError, type SlidePlanner } from "./review";
import { OutdatedReportError, type LedgerStore, type UserLedger } from "./store";
import { asConsentError, createOboTokenProvider, GRAPH_RESOURCE, SignInExpiredError, type TokenProvider } from "./auth/obo";
import { isActive, JobManager, type JobState } from "./generation/jobs";
import { buildScopes, createJobRunner, runPreferences, type JobRunner } from "./generation/runner";
import { createJobStore, type JobStore } from "./generation/job-store";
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
/** Widget-private result `_meta` key for the MCP App's other views: setup, build progress and consent. */
export const APP_META_KEY = "workwrapped/app";

/** What the MCP App shows when there is no story to play (yet). */
export type AppView =
  | { view: "setup"; setup: SetupPayload }
  | { view: "progress"; job: JobState }
  | { view: "consent"; consent: { url: string; scopes: string[]; message: string } };

/** The setup view: the app offers the period presets (`@workwrapped/pipeline/period`), custom dates with a name, and the detail level. */
export interface SetupPayload {
  /** Today's date (YYYY-MM-DD) on the server, so presets match what start_generation will accept. */
  today: string;
  detail: UserPreferences["contentAccess"];
  hasReport: boolean;
}

export interface ToolContext {
  identity: Identity;
  /** Cancelled when the client disconnects. */
  signal?: AbortSignal;
  /** Sends an MCP progress notification when the client asked for progress (progressToken). */
  progress?: (progress: number, total: number, message: string) => Promise<void>;
}

export interface ServiceDeps {
  config: ServerConfig;
  store: LedgerStore;
  now?: () => Date;
  demoLoader?: (options: DemoOptions) => Promise<{ report: WrappedReport; source: DemoSource }>;
  /** Defaults to @workwrapped/story planSlides when available. */
  planner?: SlidePlanner | null;
  /** Server builds (Copilot add-on). Defaults to one JobManager per tool set, sized from config.generation. */
  jobs?: JobManager;
  /** Turns a request into a build. Defaults to createJobRunner over this store. */
  runner?: JobRunner;
  /** Where build progress is written through to. Defaults to Table storage when WW_JOB_TABLE_URL is set, memory otherwise. */
  jobStore?: JobStore;
  /** Delegated Graph tokens for the caller (consent pre-flight). Defaults to on-behalf-of when a credential is configured. */
  graphTokens?: (identity: Identity) => TokenProvider;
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
  /** What structuredContent holds on success (loose: extra fields are allowed). */
  outputSchema: z.ZodObject;
  annotations: ToolAnnotations;
  /** Attach the MCP App player UI to this tool. */
  ui?: boolean;
  handler: (args: z.infer<S>, ctx: ToolContext) => Promise<CallToolResult>;
}

const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const reportIdArg = z.string().min(1).max(200).optional().describe("Report id. Omit to use the user's latest WorkWrapped.");

// ------------------------------------------------------------------ output schemas
// Loose objects: every field the model relies on is declared; extra fields are allowed. "No story yet"
// and "made by an older version" answers share each tool's schema, so most fields are optional.

const noReportOut = { hasReport: z.boolean().optional(), generateUrl: z.string().optional(), outdated: z.boolean().optional() };
const consentOut = { consentRequired: z.boolean().optional(), consentUrl: z.string().optional(), scopes: z.array(z.string()).optional() };
const jobOut = z.looseObject({
  jobId: z.string(),
  stage: z.string(),
  percent: z.number(),
  message: z.string(),
  counts: z.record(z.string(), z.number()),
  startedAt: z.string(),
  updatedAt: z.string(),
  reportId: z.string().optional(),
  error: z.looseObject({ code: z.string(), message: z.string() }).optional(),
});
const OUT = {
  status: z.looseObject({
    hasReport: z.boolean(),
    latest: z.looseObject({ reportId: z.string(), periodLabel: z.string(), updatedAt: z.string(), version: z.number() }).nullable(),
    reportCount: z.number(),
    job: jobOut.nullable().optional(),
    links: z.record(z.string(), z.string()),
  }),
  summary: z.looseObject({ reportId: z.string().optional(), periodLabel: z.string().optional(), link: z.string().optional(), ...noReportOut }),
  open: z.looseObject({
    view: z.enum(["story", "setup", "progress"]).optional(),
    reportId: z.string().optional(),
    periodLabel: z.string().optional(),
    sceneCount: z.number().optional(),
    startIndex: z.number().optional(),
    scenes: z.array(z.looseObject({ slideId: z.string(), scene: z.string(), headline: z.string() })).optional(),
    job: jobOut.optional(),
    link: z.string().optional(),
    ...noReportOut,
  }),
  scene: z.looseObject({ reportId: z.string().optional(), index: z.number().optional(), slide: z.looseObject({ id: z.string(), scene: z.string(), headline: z.string() }).optional(), link: z.string().optional(), ...noReportOut }),
  project: z.looseObject({ reportId: z.string().optional(), projectId: z.string().optional(), name: z.string().optional(), sharePercent: z.number().optional(), link: z.string().optional(), ...noReportOut }),
  evidence: z.looseObject({ reportId: z.string().optional(), evidence: z.array(z.looseObject({ evidenceId: z.string(), sourceType: z.string(), occurredAt: z.string() })).optional(), ...noReportOut }),
  coverage: z.looseObject({ sources: z.array(z.looseObject({ source: z.string(), status: z.string() })).optional(), ...noReportOut }),
  preferences: z.looseObject({ preferences: z.looseObject({ contentAccess: z.string(), sources: z.record(z.string(), z.boolean()) }), changed: z.array(z.string()), appliesOnNextGeneration: z.boolean() }),
  review: z.looseObject({ reportId: z.string().optional(), version: z.number().optional(), eventId: z.string().optional(), reviewState: z.string().optional(), ...noReportOut }),
  export: z.looseObject({ reportId: z.string().optional(), url: z.string().optional(), expiresAt: z.string().optional(), slideIds: z.array(z.string()).nullable().optional(), ...noReportOut }),
  edit: z.looseObject({ reportId: z.string().optional(), version: z.number().optional(), changed: z.boolean().optional(), message: z.string().optional(), ...noReportOut }),
  patch: z.looseObject({ accepted: z.boolean().optional(), reportId: z.string().optional(), version: z.number().optional(), operations: z.number().optional(), warnings: z.array(z.string()).optional(), ...noReportOut }),
  delete: z.looseObject({ deleted: z.boolean(), reports: z.number().optional(), preferences: z.boolean().optional(), jobsForgotten: z.number().optional() }),
  generate: z.looseObject({ generated: z.boolean().optional(), started: z.boolean().optional(), alreadyRunning: z.boolean().optional(), job: jobOut.optional(), reportId: z.string().optional(), generateUrl: z.string().optional(), reason: z.string().optional(), ...consentOut }),
  startGeneration: z.looseObject({ started: z.boolean(), alreadyRunning: z.boolean().optional(), job: jobOut.optional(), generateUrl: z.string().optional(), ...consentOut }),
  generationStatus: z.looseObject({ found: z.boolean(), job: jobOut.optional(), ...consentOut }),
} as const;

/** Labels for the sources a build reads, in the person's words. */
const SOURCE_LABELS: Record<SourceType, string> = {
  "mail-sent": "emails you sent",
  "mail-received": "emails you received",
  calendar: "calendar",
  "teams-chat": "Teams chats",
  "teams-channel": "Teams channel posts",
  files: "files",
  planner: "Planner tasks",
  todo: "To Do tasks",
  transcript: "meeting transcripts",
};
/** Sources a build can read (transcripts are not used). */
const BUILD_SOURCES: readonly SourceType[] = SourceType.options.filter((s) => s !== "transcript");

/** "Mail.ReadBasic" rather than "https://graph.microsoft.com/Mail.ReadBasic", for the consent link. */
const bareScope = (s: string) => (s.startsWith(`${GRAPH_RESOURCE}/`) ? s.slice(GRAPH_RESOURCE.length + 1) : s);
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
const textOf = (r: CallToolResult) => (r.content[0]?.type === "text" ? r.content[0].text : "");
const sc = (r: CallToolResult) => (r.structuredContent ?? {}) as Record<string, unknown>;

/** What a person sees when their saved story was made by an older version. */
export const OUTDATED_STORY = "This story was made by an older version of WorkWrapped. Build it again to see it.";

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

  // ---------------------------------------------------------------- server builds
  const jobs =
    deps.jobs ??
    new JobManager({
      maxConcurrent: config.generation.maxConcurrent,
      ...(config.generation.maxConcurrentTotal !== undefined ? { maxConcurrentTotal: config.generation.maxConcurrentTotal } : {}),
      ttlMs: config.generation.jobTtlMinutes * 60_000,
      now,
      store: deps.jobStore ?? createJobStore(config),
    });
  const runner = deps.runner ?? createJobRunner({ config, ledgerFor: (identity, tokens) => store.forUser(identity, tokens), now });
  const entra = config.entra;
  const graphTokens =
    deps.graphTokens ??
    (entra?.credential
      ? (identity: Identity): TokenProvider => {
          if (!identity.accessToken) throw new AuthenticationError();
          return createOboTokenProvider(entra, identity.accessToken, { tenantId: identity.tenantId });
        }
      : undefined);
  /** Builds happen here when they're on and there's a way to read data: the sample year, or on-behalf-of Graph. */
  const canBuild = config.serverBuilds && (config.allowDemo || !!graphTokens);

  /** Which of `scopes` the person hasn't granted yet; undefined when all are granted. */
  async function missingScopes(tokens: TokenProvider, scopes: string[]): Promise<string[] | undefined> {
    try {
      await tokens.getToken(scopes);
      return undefined;
    } catch (err) {
      if (!asConsentError(err)) throw err;
    }
    // Entra doesn't say which permission is missing: ask for each one alone.
    const results = await Promise.all(
      scopes.map(async (s) => {
        try {
          await tokens.getToken([s]);
          return undefined;
        } catch (err) {
          if (asConsentError(err)) return s;
          throw err;
        }
      }),
    );
    const missing = results.filter((s): s is string => !!s);
    return missing.length ? missing : scopes;
  }

  function consentResult(scopes: string[], extra: Record<string, unknown> = {}): CallToolResult {
    const bare = [...new Set(scopes.map(bareScope))].sort();
    const url = links.connect(bare);
    const message = "WorkWrapped needs your permission to read this Microsoft 365 data for you. Open the link, sign in and approve, then ask me again.";
    return textResult(withLink(message, "Give WorkWrapped permission", url), { consentRequired: true, consentUrl: url, scopes: bare, ...extra }, {
      [APP_META_KEY]: { view: "consent", consent: { url, scopes: bare, message } } satisfies AppView,
    });
  }

  function progressResult(text: string, structured: Record<string, unknown>, job: JobState): CallToolResult {
    return textResult(text, structured, { [APP_META_KEY]: { view: "progress", job } satisfies AppView });
  }

  /**
   * Start a server build for the caller: check the period, check consent for everything the run
   * reads (starting nothing if any is missing), then hand the build to the JobManager.
   */
  async function startBuild(ctx: ToolContext, request: { period?: PeriodRequest; detail?: UserPreferences["contentAccess"]; sources?: SourceType[] }): Promise<CallToolResult> {
    const chosen = resolvePeriodChoice(request.period ?? {}, now());
    if (!chosen.ok) return errorResult(chosen.error, { started: false });
    const ledger = ledgerOf(ctx);
    const userKey = identityKey(ctx.identity);
    const running = await jobs.get(userKey);
    if (running && isActive(running)) {
      return progressResult(`A WorkWrapped story is already being built (${running.percent}%: ${running.message}). I'll keep following it.`, { started: false, alreadyRunning: true, job: running }, running);
    }
    const demo = config.allowDemo;
    const tokens = demo ? undefined : graphTokens?.(ctx.identity);
    if (!demo && !tokens) return errorResult(withLink("Stories can't be built here. Build yours in the WorkWrapped web app instead.", "Build your WorkWrapped", links.generate()), { started: false, generateUrl: links.generate() });

    // Consent first: profile, time zone and OneDrive need it before preferences can even be read.
    const basePrefs = defaultPreferences(ctx.identity.userId);
    const firstSources = (request.sources ?? BUILD_SOURCES.filter((s) => basePrefs.sources[s])).filter((s) => BUILD_SOURCES.includes(s));
    const detail = request.detail ?? "metadata-only";
    if (tokens) {
      const first: GenerationSettings = { period: chosen.period, contentAccess: detail, sources: firstSources };
      const missing = await missingScopes(tokens, buildScopes(runPreferences(basePrefs, first), { includeStore: config.store === "onedrive" }));
      if (missing) return consentResult(missing, { started: false });
    }
    const prefs = await prefsOf(ledger, ctx);
    const sources = (request.sources ?? BUILD_SOURCES.filter((s) => prefs.sources[s])).filter((s) => BUILD_SOURCES.includes(s));
    if (!sources.length) return errorResult("Choose at least one source, for example calendar or emails you sent.", { started: false });
    const settings: GenerationSettings = { period: chosen.period, contentAccess: detail, sources };
    if (tokens && !request.sources) {
      // Saved preferences may turn on sources the first check didn't cover.
      const missing = await missingScopes(tokens, buildScopes(runPreferences(prefs, settings), { includeStore: config.store === "onedrive" }));
      if (missing) return consentResult(missing, { started: false });
    }

    let started: { state: JobState; existing: boolean };
    try {
      // Accepting the build exchanges the caller's token for the build's own (renewable) Graph tokens.
      started = await jobs.start(userKey, runner({ identity: ctx.identity, settings, preferences: prefs }));
    } catch (err) {
      const consent = asConsentError(err);
      if (consent) return consentResult(consent.scopes, { started: false });
      if (err instanceof SignInExpiredError) return errorResult("Your sign-in has expired, so the build couldn't start. Sign in again, then ask me to start it.", { started: false });
      throw err;
    }
    const { state, existing } = started;
    const period = chosen.period;
    const text = existing
      ? `A WorkWrapped story is already being built (${state.percent}%: ${state.message}). I'll keep following it.`
      : `Started building your WorkWrapped for ${period.label} (${period.start} to ${period.end}; ${detail === "metadata-only" ? "metadata only, no message text" : "metadata and short previews"}; ${sources.map((s) => SOURCE_LABELS[s]).join(", ")}) here, so there's no need to leave Copilot. It usually takes a few minutes and saves only to ${config.store === "onedrive" ? "your OneDrive (/WorkWrapped)" : "your WorkWrapped storage"}. Follow it with get_generation_status.`;
    return progressResult(text, { started: !existing, alreadyRunning: existing, job: state }, state);
  }

  function noReport(): CallToolResult {
    const url = links.generate();
    return textResult(
      withLink("You don't have a WorkWrapped yet. Generate one in the WorkWrapped web app; it runs in your browser under your own sign-in.", "Create your WorkWrapped", url),
      { hasReport: false, generateUrl: url },
    );
  }

  /** Load the requested (or latest) report for the caller; undefined result means "respond with this". */
  async function loadReport(ledger: UserLedger, reportId?: string): Promise<{ report: WrappedReport } | { result: CallToolResult }> {
    let report: WrappedReport | undefined;
    try {
      report = await ledger.loadReport(reportId);
    } catch (err) {
      if (!(err instanceof OutdatedReportError)) throw err;
      return {
        result: textResult(withLink(OUTDATED_STORY, "Build it again", links.generate()), { reportId: err.reportId, outdated: true }),
      };
    }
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
    outputSchema: OUT.status,
    annotations: READ_ONLY,
    handler: async (_args, ctx) => {
      const ledger = ledgerOf(ctx);
      const [reports, prefs, job] = await Promise.all([ledger.listReports(), ledger.loadPreferences(), canBuild ? jobs.get(identityKey(ctx.identity)) : undefined]);
      const latest = reports[0];
      const jobLine = job && isActive(job) ? ` A story is being built right now (${job.percent}%: ${job.message}); follow it with get_generation_status.` : "";
      const structured = {
        job: job ?? null,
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
            `You don't have a WorkWrapped yet.${jobLine}${canBuild ? " I can build it here without leaving Copilot (start_generation), or you can" : config.allowDemo ? " You can generate a demo from synthetic data, or" : ""} ${canBuild ? "build" : "Generate"} your real one in the WorkWrapped web app.`,
            "Create your WorkWrapped",
            links.generate(),
          ),
          structured,
        );
      }
      return textResult(
        withLink(
          `Your latest WorkWrapped covers ${latest.periodLabel} (version ${latest.version}, updated ${latest.updatedAt.slice(0, 10)}). You have ${reports.length} report${reports.length === 1 ? "" : "s"}.${jobLine}`,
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
    outputSchema: OUT.summary,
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
    outputSchema: OUT.open,
    annotations: READ_ONLY,
    ui: true,
    handler: async ({ reportId, startAt }, ctx) => {
      const ledger = ledgerOf(ctx);
      if (canBuild && !reportId) {
        // A build in progress takes the place of the story until it's ready.
        const job = await jobs.get(identityKey(ctx.identity));
        if (job && isActive(job)) return progressResult(`Your WorkWrapped story is still being built (${job.percent}%: ${job.message}).`, { view: "progress", job }, job);
      }
      const loaded = await loadReport(ledger, reportId);
      if ("result" in loaded) {
        if (!canBuild || reportId || loaded.result.isError || sc(loaded.result).hasReport !== false) return loaded.result;
        // No story yet: the app offers the setup view (period, dates and name, detail level).
        const setup: SetupPayload = { today: now().toISOString().slice(0, 10), detail: "metadata-only", hasReport: false };
        return textResult(
          withLink(
            "You don't have a WorkWrapped yet. The view lets you choose the period (this year, last year, the last 12 or 6 months, or your own dates and name) and the detail level, then build it here with no need to leave Copilot. Nothing is read until you press start. You can also build it in the web app.",
            "Build it in the web app",
            links.generate(),
          ),
          { view: "setup", hasReport: false, generateUrl: links.generate() },
          { [APP_META_KEY]: { view: "setup", setup } satisfies AppView },
        );
      }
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
    outputSchema: OUT.scene,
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
    outputSchema: OUT.project,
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
    outputSchema: OUT.evidence,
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
    outputSchema: OUT.coverage,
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
    outputSchema: OUT.preferences,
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
    outputSchema: OUT.review,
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
    outputSchema: OUT.export,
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
      "Delete the user's stored WorkWrapped data: one report (pass reportId) or everything (omit reportId): every report, their preferences and exports (the whole /WorkWrapped folder in their OneDrive, which keeps it in their recycle bin for a while) and any build in progress. Use only when the user explicitly asks to delete their WorkWrapped data, and set confirm to true only after the user has confirmed. It never touches the user's emails, chats, meetings or files.",
    inputSchema: z.object({
      reportId: z.string().min(1).max(200).optional().describe("Delete only this report. Omit to delete everything."),
      confirm: z.boolean().describe("Must be true, after the user explicitly confirmed the deletion."),
    }),
    outputSchema: OUT.delete,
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
      // A build in progress would save a story after the deletion: cancel and forget it first.
      const forgot = await jobs.forget(identityKey(ctx.identity));
      const result = await ledger.deleteAll();
      // Only say a build stopped when this instance saw it stop.
      const unconfirmed = forgot.unconfirmed
        ? " A build of your story was still running on another WorkWrapped server or already saving: I've asked it to stop, and it saves nothing once it sees that, but I can't confirm from here that it has. If a new story appears in the next few minutes, ask me to delete it."
        : "";
      return textResult(
        `Deleted all your WorkWrapped data: ${result.reports} report${result.reports === 1 ? "" : "s"}${result.preferences ? " and your preferences" : ""}${forgot.stopped ? ", and stopped the build in progress" : ""}.${unconfirmed}${store.kind === "onedrive" ? " The whole /WorkWrapped folder is in your OneDrive recycle bin for a while." : ""} Your Microsoft 365 content was not touched.`,
        { deleted: true, ...result, jobsForgotten: forgot.forgotten, ...(forgot.stopped || forgot.unconfirmed ? { buildStopConfirmed: !forgot.unconfirmed } : {}) },
      );
    },
  });

  // 12 --------------------------------------------------------------- generate
  def({
    name: "generate_wrapped",
    title: "Generate WorkWrapped",
    description:
      "Create or refresh the user's WorkWrapped for a calendar year. With source 'm365' (default) it builds the story here, on the user's behalf and under their own sign-in, and saves it to their OneDrive (same as start_generation for that year; follow it with get_generation_status). Where server builds are off it returns a link to build it in the WorkWrapped web app instead. In demo environments, source 'demo' builds a sample Wrapped from synthetic data. Use this when the user asks to create, generate, refresh or rebuild their Wrapped; for other periods use start_generation.",
    inputSchema: z.object({
      source: z.enum(["m365", "demo"]).optional().describe("'m365' (default): the user's real data via the web app. 'demo': synthetic sample data."),
      year: z.number().int().min(2015).max(2100).optional(),
      replace: z.boolean().optional().describe("Demo only: rebuild even if a demo report for that year already exists (discards reviews on it)."),
    }),
    outputSchema: OUT.generate,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    handler: async ({ source, year, replace }, ctx) => {
      const url = links.generate(year);
      if (source !== "demo" && canBuild) return startBuild(ctx, { period: { year: year ?? now().getUTCFullYear() } });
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

  // 13 --------------------------------------------------------------- projects
  /** Persist a changed report (version bumped) and return the refreshed player payload. */
  async function saveAndRespond(ledger: UserLedger, ctx: ToolContext, previousVersion: number, next: WrappedReport, message: string, extra: Record<string, unknown> = {}): Promise<CallToolResult> {
    const stamped: WrappedReport = { ...next, version: Math.max(next.version, previousVersion + 1), updatedAt: now().toISOString() };
    await ledger.saveReport(stamped);
    const prefs = await prefsOf(ledger, ctx);
    return textResult(message, { reportId: stamped.reportId, version: stamped.version, changed: true, message, ...extra }, { [PLAYER_META_KEY]: playerPayload(stamped, prefs) });
  }

  def({
    name: "edit_projects",
    title: "Rename, merge or hide WorkWrapped projects",
    description:
      "Change how projects appear in the user's WorkWrapped: rename one, merge several into one, hide one, or show a hidden one again. Shares are recalculated from the same activity; no number is invented. Use when the user says a project is wrongly named, split in two or irrelevant. Identify projects by projectId (from get_project_details or get_wrapped_report).",
    inputSchema: z.object({
      reportId: reportIdArg,
      action: z.enum(["rename", "merge", "hide", "unhide"]),
      projectId: z.string().min(1).max(200).describe("Project to rename, hide or unhide, or the project to merge into."),
      name: z.string().min(2).max(80).optional().describe("New name (rename)."),
      mergeProjectIds: z.array(z.string().min(1).max(200)).min(1).max(10).optional().describe("Projects to merge into projectId (merge)."),
    }),
    outputSchema: OUT.edit,
    annotations: WRITE,
    handler: async ({ reportId, action, projectId, name, mergeProjectIds }, ctx) => {
      const ledger = ledgerOf(ctx);
      const loaded = await loadReport(ledger, reportId);
      if ("result" in loaded) return loaded.result;
      const { report } = loaded;
      const target = report.projects.find((p) => p.id === projectId);
      if (!target) return errorResult("That project isn't in your WorkWrapped.", { projectId });
      const opts = { now: now().toISOString(), planSlides: (r: Omit<WrappedReport, "slides">) => planSlides(r) };
      let next: WrappedReport;
      let message: string;
      try {
        switch (action) {
          case "rename":
            if (!name) return errorResult("Give the new name.", { projectId });
            next = renameProject(report, projectId, name, opts);
            message = `Renamed "${target.name}" to "${name}".`;
            break;
          case "merge": {
            const sources = (mergeProjectIds ?? []).filter((id) => id !== projectId);
            if (!sources.length) return errorResult("Name at least one other project to merge in.", { projectId });
            const unknown = sources.filter((id) => !report.projects.some((p) => p.id === id));
            if (unknown.length) return errorResult(`Unknown project id(s): ${unknown.join(", ")}.`, { projectId });
            next = mergeProjects(report, sources, projectId, opts);
            message = `Merged ${sources.length} project${sources.length === 1 ? "" : "s"} into "${target.name}".`;
            break;
          }
          case "hide":
            next = hideProject(report, projectId, opts);
            message = `Hid "${target.name}" from your WorkWrapped.`;
            break;
          case "unhide":
            next = unhideProject(report, projectId, opts);
            message = `"${target.name}" is back in your WorkWrapped.`;
            break;
        }
      } catch (err) {
        return errorResult(`That change couldn't be made: ${(err as Error).message}`, { projectId });
      }
      return saveAndRespond(ledger, ctx, report.version, next, message, { action, projectId });
    },
  });

  // 14 --------------------------------------------------------------- people
  def({
    name: "exclude_person",
    title: "Hide a person from WorkWrapped",
    description:
      "Hide a person from the user's WorkWrapped (collaboration circle, top and new connections), or show them again. Future builds skip them entirely. Identify them by the id or name shown in the story. Use when the user doesn't want someone to appear.",
    inputSchema: z.object({
      reportId: reportIdArg,
      person: z.string().min(1).max(200).describe("Collaborator id or display name."),
      exclude: z.boolean().default(true).describe("false to show the person again."),
    }),
    outputSchema: OUT.edit,
    annotations: WRITE,
    handler: async ({ reportId, person, exclude }, ctx) => {
      const ledger = ledgerOf(ctx);
      const loaded = await loadReport(ledger, reportId);
      if ("result" in loaded) return loaded.result;
      const { report } = loaded;
      const needle = person.trim().toLowerCase();
      const match = report.collaborators.find((c) => c.id.toLowerCase() === needle || c.displayName.toLowerCase() === needle || c.email?.toLowerCase() === needle);
      if (!match) return errorResult("I couldn't find that person among your collaborators.", { person });
      const prefs = await prefsOf(ledger, ctx);
      const keys = [match.id, match.displayName, ...(match.email ? [match.email] : [])];
      const next = mergePreferences(prefs, exclude ? { excludePeople: keys } : { includePeople: keys });
      await ledger.savePreferences(next);
      const message = exclude ? `${match.displayName} is hidden from your WorkWrapped and will be skipped next time.` : `${match.displayName} can appear in your WorkWrapped again.`;
      return textResult(message, { reportId: report.reportId, version: report.version, changed: true, message }, { [PLAYER_META_KEY]: playerPayload(report, next) });
    },
  });

  // 15 --------------------------------------------------------------- validated wording patch
  def({
    name: "apply_story_patch",
    title: "Apply a WorkWrapped wording change",
    description:
      "Apply wording you (Copilot) wrote for the user's WorkWrapped, only after the user asks for it: set narration (intro, year summary, a project story, looking ahead), rename a project, update an event's wording, or reject an event, citing evidence ids from the report. The patch is validated against the report: numbers can never change and nothing can be added. A rejected patch changes nothing and returns the reasons.",
    inputSchema: z.object({
      reportId: reportIdArg,
      operations: z
        .array(z.record(z.string(), z.unknown()))
        .min(1)
        .max(20)
        .describe("Operations: set-narrative {section,text,refId?}, rename-project {projectId,name,rationale}, update-event {eventId,changes,rationale}, reject-event {eventId,reason}."),
    }),
    outputSchema: OUT.patch,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    handler: async ({ reportId, operations }, ctx) => {
      const ledger = ledgerOf(ctx);
      const loaded = await loadReport(ledger, reportId);
      if ("result" in loaded) return loaded.result;
      const { report } = loaded;
      const allowed = ["set-narrative", "rename-project", "update-event", "reject-event"];
      if (operations.some((o) => !allowed.includes(String(o.op)))) {
        return errorResult("Only set-narrative, rename-project, update-event and reject-event are allowed. Adding highlights or changing numbers isn't.", { accepted: false });
      }
      const stamp = now().toISOString();
      const patch = {
        schemaVersion: "1.0.0",
        patchId: stableId("patch", report.reportId, String(report.version), stamp),
        reportId: report.reportId,
        basedOnVersion: report.version,
        provider: "copilot-orchestrator",
        createdAt: stamp,
        operations: operations.map((o) => (o.op === "update-event" || o.op === "rename-project" ? { rationale: "Requested by the user in Copilot", ...o } : o)),
      };
      const validation = validatePatch(report, patch);
      if (!validation.ok) return errorResult(`The change was rejected, so nothing changed: ${validation.errors.slice(0, 6).join("; ")}`, { accepted: false, errors: validation.errors });
      // Event updates may only touch wording, never dates, scores or quantities.
      const wordingOnly = new Set(["title", "description", "personalContribution", "documentedOutcome", "businessImpact"]);
      for (const op of validation.patch.operations) {
        if (op.op === "update-event" && Object.keys(op.changes).some((k) => !wordingOnly.has(k))) {
          return errorResult("Event updates may change wording only (title, description, contribution, outcome, impact).", { accepted: false });
        }
      }
      let next = applyPatch(report, validation.patch, { now });
      const plan = await planner();
      const slides = plan ? await plan(next) : undefined;
      if (slides) next = { ...next, slides };
      const stamped: WrappedReport = { ...next, updatedAt: now().toISOString() };
      await ledger.saveReport(stamped);
      const prefs = await prefsOf(ledger, ctx);
      const n = validation.patch.operations.length;
      return textResult(
        `Applied ${n} wording change${n === 1 ? "" : "s"}. Your WorkWrapped is now version ${stamped.version}.`,
        { accepted: true, reportId: stamped.reportId, version: stamped.version, operations: n, warnings: validation.warnings },
        { [PLAYER_META_KEY]: playerPayload(stamped, prefs) },
      );
    },
  });

  // 16-18 ----------------------------------------------------------- server builds (Copilot add-on)
  if (!config.serverBuilds) return tools;

  def({
    name: "start_generation",
    title: "Build my WorkWrapped here",
    description:
      "Build the user's WorkWrapped story here in Copilot, so there's no need to leave it: their own Microsoft 365 activity (mail, calendar, Teams chats, files, Planner and To Do) is read under their own sign-in and the story is saved only to their OneDrive (/WorkWrapped). period: a calendar year (year), a rolling preset ('last-12-months', 'last-6-months'), or any dates (from, to) with an optional short name ('Promotion period'); default this year so far. detail: 'metadata-only' (default, never reads message text) or 'metadata-and-snippets' (short previews). sources: optional, default the user's saved choice. Call only when the user asks for a story and has agreed the period. If a permission is missing it returns a link to grant it and starts nothing. Returns a job; follow it with get_generation_status, then open_wrapped.",
    inputSchema: z.object({
      period: z
        .object({
          year: z.number().int().min(2015).max(2100).optional().describe("Calendar year."),
          from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Start date (YYYY-MM-DD) of a custom period."),
          to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("End date (YYYY-MM-DD). Default: today."),
          preset: z.enum(["last-12-months", "last-6-months"]).optional().describe("A rolling period ending today."),
          name: z.string().max(60).optional().describe("The user's own short name for the period."),
        })
        .optional()
        .describe("The period to cover. Omit for this year so far."),
      detail: ContentAccess.optional().describe("'metadata-only' (default) or 'metadata-and-snippets'."),
      sources: z.array(SourceType).max(9).optional().describe("Sources to read. Default: the user's saved choice."),
    }),
    outputSchema: OUT.startGeneration,
    annotations: WRITE,
    ui: true,
    handler: async ({ period, detail, sources }, ctx) => {
      if (!canBuild) {
        const url = links.generate();
        return errorResult(withLink("Stories can't be built here. Build yours in the WorkWrapped web app instead.", "Build your WorkWrapped", url), { started: false, generateUrl: url });
      }
      return startBuild(ctx, { period, detail, sources });
    },
  });

  def({
    name: "get_generation_status",
    title: "WorkWrapped build progress",
    description:
      "Check the user's WorkWrapped build: stage, percentage, per-source record counts and, when finished, the report id. Pass waitSeconds (up to 20) to wait for the next change, which keeps each call short. Use after start_generation; when it is complete, call open_wrapped. If the build needs a permission it returns the link to grant it.",
    inputSchema: z.object({
      jobId: z.string().max(80).optional().describe("Job id from start_generation. Omit for the latest build."),
      waitSeconds: z.number().int().min(0).max(20).optional().describe("Wait up to this many seconds for the next change."),
    }),
    outputSchema: OUT.generationStatus,
    annotations: READ_ONLY,
    handler: async ({ jobId, waitSeconds }, ctx) => {
      const userKey = identityKey(ctx.identity);
      let job = await jobs.get(userKey, jobId);
      if (!job) return textResult("There's no WorkWrapped build running or recently finished for you.", { found: false });
      const deadline = Date.now() + (waitSeconds ?? 0) * 1000;
      while (isActive(job) && Date.now() < deadline && !ctx.signal?.aborted) {
        await ctx.progress?.(job.percent, 100, job.message);
        job = (await jobs.waitForChange(userKey, job.jobId, deadline - Date.now(), ctx.signal)) ?? job;
      }
      await ctx.progress?.(job.percent, 100, job.message);
      const text =
        job.stage === "complete"
          ? `Your WorkWrapped story is ready (report ${job.reportId}). Call open_wrapped to play it.`
          : job.stage === "failed" || job.stage === "cancelled"
            ? `The build ${job.stage === "failed" ? "failed" : "was cancelled"}: ${job.error?.message ?? job.message}`
            : `Still building: ${job.percent}% (${job.message}).`;
      if (job.error?.code === "consent_required") {
        const consent = consentResult(job.error.scopes ?? [], { found: true, job });
        return { ...consent, content: [{ type: "text", text: `${text}\n\n${textOf(consent)}` }] };
      }
      return textResult(text, { found: true, job });
    },
  });

  def({
    name: "cancel_generation",
    title: "Cancel WorkWrapped build",
    description: "Cancel the user's WorkWrapped build that is in progress. Nothing partial is saved. Use when the user asks to stop or cancel.",
    inputSchema: z.object({ jobId: z.string().max(80).optional() }),
    outputSchema: OUT.generationStatus,
    annotations: WRITE,
    handler: async ({ jobId }, ctx) => {
      const userKey = identityKey(ctx.identity);
      const job = await jobs.cancel(userKey, jobId);
      if (!job) return textResult("Nothing is running, so there was nothing to cancel.", { found: false });
      if (isActive(job) && !jobs.runsHere(userKey, job.jobId)) {
        return textResult("That build is running on another WorkWrapped server instance, so it can't be cancelled from here. Ask again in a moment.", { found: true, job });
      }
      if (job.stage === "saving") {
        return textResult("Your story was already being saved, so the build may still finish. Check get_generation_status: if it completes, you can open the story or ask me to delete it.", { found: true, job });
      }
      return textResult(isActive(job) ? "Cancelling the build. Nothing will be saved." : job.stage === "cancelled" ? "That build was already cancelled. Nothing was saved." : `That build had already ${job.stage === "complete" ? "finished" : "stopped"}.`, { found: true, job });
    },
  });

  return tools;
}

/** Run a tool handler for an identity, mapping auth/consent failures to safe tool errors. */
export async function runTool(tool: ToolDefinition, args: unknown, resolveIdentity: () => Identity, extras: Omit<ToolContext, "identity"> = {}): Promise<CallToolResult> {
  let identity: Identity;
  try {
    identity = resolveIdentity();
  } catch (err) {
    if (err instanceof AuthenticationError) return errorResult(err.message, { authenticated: false });
    throw err;
  }
  try {
    return await tool.handler(args as never, { identity, ...extras });
  } catch (err) {
    const consent = asConsentError(err);
    if (consent) return errorResult(consent.message, { consentRequired: true, scopes: consent.scopes });
    if (err instanceof z.ZodError) return errorResult("The stored WorkWrapped data didn't pass validation.", { validation: true });
    // Generic message: never leak tokens, paths or stack traces to the model.
    console.error(`[mcp] ${tool.name} failed:`, err instanceof Error ? err.message : err);
    return errorResult(`Something went wrong in ${tool.name}. Please try again.`);
  }
}

