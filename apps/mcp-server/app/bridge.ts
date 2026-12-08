/**
 * MCP Apps bridge for the WorkWrapped player: owns the ext-apps `App` client, normalises
 * tool results into a small observable state, and wraps the server tools the UI calls.
 * The UI never sees tokens or server configuration: data arrives only through tool
 * results (`_meta["workwrapped/player"]` is widget-private) and callServerTool.
 */
import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { AppView, PlayerPayload, SetupPayload } from "../src/tools";
import type { JobState } from "../src/generation/jobs";
import type { ToolResultLike } from "./views";

export const PLAYER_META_KEY = "workwrapped/player";
/** Widget-private result `_meta` key for the setup, progress and consent views. */
export const APP_META_KEY = "workwrapped/app";

export interface EvidenceItem {
  evidenceId: string;
  sourceType: string;
  title?: string;
  occurredAt: string;
  excerpt?: string;
  link?: string;
  accessStatus: string;
}

export interface BridgeState {
  phase: "connecting" | "waiting" | "ready" | "view" | "empty" | "error";
  payload?: PlayerPayload;
  /** Setup, build progress or consent, when there's no story to play (yet). */
  view?: AppView;
  /** Text content of a non-player result (e.g. "no report yet"). */
  message?: string;
  /** Deep link from the result for the empty/error states. */
  link?: string;
  hostContext?: McpUiHostContext;
  displayMode: "inline" | "fullscreen" | "pip";
  /** "yes" | "no" | "unknown" — M365 Copilot doesn't report availableDisplayModes. */
  fullscreen: "yes" | "no" | "unknown";
  canCallTools: boolean;
  canOpenLinks: boolean;
  canUpdateContext: boolean;
  /** Arguments of the originating tool call (e.g. startAt). */
  toolArgs?: Record<string, unknown>;
}

type Listener = () => void;

const app = new App({ name: "WorkWrapped", version: "0.1.0" }, {}, { autoResize: true });

let state: BridgeState = {
  phase: "connecting",
  displayMode: "inline",
  fullscreen: "unknown",
  canCallTools: false,
  canOpenLinks: false,
  canUpdateContext: false,
};
const listeners = new Set<Listener>();

function set(patch: Partial<BridgeState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export const bridge = {
  getState: () => state,
  subscribe(l: Listener) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

// ------------------------------------------------------------------ host context / theme

function applyContext(ctx: McpUiHostContext | undefined) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.wwappTheme = ctx.theme;
  }
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
  if (ctx.locale) document.documentElement.lang = ctx.locale;
  const modes = ctx.availableDisplayModes;
  set({
    hostContext: { ...state.hostContext, ...ctx },
    displayMode: ctx.displayMode ?? state.displayMode,
    fullscreen: Array.isArray(modes) ? (modes.includes("fullscreen") ? "yes" : "no") : state.fullscreen,
  });
}

// ------------------------------------------------------------------ results

function textOf(result: ToolResultLike): string | undefined {
  return result.content?.find((c) => c.type === "text" && typeof c.text === "string")?.text;
}

function isPayload(value: unknown): value is PlayerPayload {
  const v = value as Partial<PlayerPayload> | undefined;
  return !!v && typeof v.reportId === "string" && Array.isArray(v.slides);
}

export function payloadOf(result: ToolResultLike): PlayerPayload | undefined {
  const fromMeta = result._meta?.[PLAYER_META_KEY];
  if (isPayload(fromMeta)) return fromMeta;
  // Some hosts may only forward structuredContent; accept a full payload there too.
  if (isPayload(result.structuredContent)) return result.structuredContent;
  return undefined;
}

const isJob = (v: unknown): v is JobState => !!v && typeof (v as JobState).jobId === "string" && typeof (v as JobState).stage === "string";

/** A fresh setup view (after a failed or cancelled build, or a granted permission). */
export function setupView(): AppView {
  const setup: SetupPayload = { today: new Date().toISOString().slice(0, 10), detail: "metadata-only", hasReport: false };
  return { view: "setup", setup };
}

/** The view a result asks for: from widget-private `_meta`, or rebuilt from structuredContent when a host drops `_meta`. */
export function viewOf(result: ToolResultLike): AppView | undefined {
  const v = result._meta?.[APP_META_KEY] as AppView | undefined;
  if (v && (v.view === "setup" || v.view === "progress" || v.view === "consent")) return v;
  if (result.isError) return undefined;
  const sc = result.structuredContent ?? {};
  if (typeof sc.consentUrl === "string") {
    const scopes = Array.isArray(sc.scopes) ? sc.scopes.filter((x): x is string => typeof x === "string") : [];
    return { view: "consent", consent: { url: sc.consentUrl, scopes, message: textOf(result)?.split("\n")[0] ?? "WorkWrapped needs your permission first." } };
  }
  if (isJob(sc.job) && ["queued", "connecting", "acquiring", "analysing", "saving"].includes(sc.job.stage)) return { view: "progress", job: sc.job };
  if (sc.view === "setup") return setupView();
  return undefined;
}

async function handleToolResult(result: ToolResultLike) {
  const payload = payloadOf(result);
  if (payload) {
    set({ phase: "ready", payload, view: undefined, message: undefined });
    return;
  }
  const view = viewOf(result);
  if (view) {
    set({ phase: "view", view, message: undefined });
    return;
  }
  const sc = result.structuredContent ?? {};
  const reportId = typeof sc.reportId === "string" ? sc.reportId : undefined;
  // Host dropped _meta: fetch the player payload directly (the direct response keeps _meta).
  if (reportId && !result.isError && state.canCallTools) {
    try {
      const fresh = (await app.callServerTool({ name: "open_wrapped", arguments: { reportId } })) as ToolResultLike;
      const p = payloadOf(fresh);
      if (p) {
        set({ phase: "ready", payload: p });
        return;
      }
    } catch {
      // fall through to the text state
    }
  }
  const link = [sc.link, sc.generateUrl, sc.url].find((v): v is string => typeof v === "string");
  set({ phase: result.isError ? "error" : "empty", message: textOf(result) ?? "Nothing to show yet.", link });
}

app.ontoolinput = (params) => set({ toolArgs: (params.arguments ?? undefined) as Record<string, unknown> | undefined });
app.ontoolresult = (params) => void handleToolResult(params as ToolResultLike);
app.ontoolcancelled = () => set({ phase: "error", message: "The request was cancelled." });
app.onhostcontextchanged = (ctx) => applyContext(ctx);
app.onteardown = async () => ({});

export async function connect() {
  try {
    await app.connect();
  } catch {
    set({ phase: "error", message: "Couldn't connect to the chat host." });
    return;
  }
  const caps = app.getHostCapabilities();
  set({
    phase: state.phase === "connecting" ? "waiting" : state.phase,
    canCallTools: !!caps?.serverTools,
    canOpenLinks: !!caps?.openLinks,
    canUpdateContext: !!caps?.updateModelContext,
  });
  applyContext(app.getHostContext());
}

// ------------------------------------------------------------------ actions

/** Show a tool result the views fetched themselves (progress, consent or the finished story). */
export const showResult = (result: ToolResultLike) => void handleToolResult(result);

/** Back to the setup view. */
export const showSetup = () => set({ phase: "view", view: setupView(), payload: undefined });

/** Call a server tool for the views; errors come back as results, not exceptions. */
export async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResultLike> {
  return (await app.callServerTool({ name, arguments: args })) as ToolResultLike;
}

async function call(name: string, args: Record<string, unknown>): Promise<ToolResultLike> {
  const result = (await app.callServerTool({ name, arguments: args })) as ToolResultLike;
  if (result.isError) throw new Error(textOf(result) ?? `${name} failed`);
  return result;
}

export async function retryOpen(): Promise<void> {
  set({ phase: "waiting", message: undefined });
  try {
    const result = (await app.callServerTool({ name: "open_wrapped", arguments: state.payload ? { reportId: state.payload.reportId } : {} })) as ToolResultLike;
    await handleToolResult(result);
  } catch {
    set({ phase: "error", message: "Couldn't load your WorkWrapped. Please try again." });
  }
}

export async function openLink(url: string): Promise<boolean> {
  try {
    const r = await app.openLink({ url });
    return !r.isError;
  } catch {
    return false;
  }
}

export async function requestExport(reportId: string, slideIds: string[]): Promise<{ url: string; expiresAt?: string }> {
  const r = await call("request_report_export", { reportId, ...(slideIds.length ? { slideIds } : {}) });
  const url = r.structuredContent?.url;
  if (typeof url !== "string") throw new Error("No export link returned.");
  const expiresAt = r.structuredContent?.expiresAt;
  return { url, expiresAt: typeof expiresAt === "string" ? expiresAt : undefined };
}

export async function chooseDefining(reportId: string, eventId: string): Promise<string> {
  const r = await call("save_user_review", { reportId, eventId, action: "choose-defining" });
  const payload = payloadOf(r);
  if (payload) set({ payload });
  return textOf(r) ?? "Saved.";
}

export async function loadEvidence(reportId: string, evidenceIds: string[]): Promise<{ title?: string; items: EvidenceItem[] }> {
  const r = await call("get_achievement_evidence", { reportId, evidenceIds: evidenceIds.slice(0, 20) });
  const sc = r.structuredContent ?? {};
  const items = Array.isArray(sc.evidence) ? (sc.evidence as EvidenceItem[]) : [];
  const event = sc.event as { title?: string } | undefined;
  return { title: event?.title, items };
}

export async function setDisplayMode(mode: "inline" | "fullscreen"): Promise<void> {
  try {
    const r = await app.requestDisplayMode({ mode });
    set({ displayMode: r.mode, ...(mode === "fullscreen" && r.mode !== "fullscreen" ? { fullscreen: "no" as const } : {}) });
  } catch {
    if (mode === "fullscreen") set({ fullscreen: "no" });
  }
}

let contextTimer: ReturnType<typeof setTimeout> | undefined;
/** Tell the model which scene the user is looking at (debounced; only if the host supports it). */
export function reportViewing(text: string) {
  if (!state.canUpdateContext) return;
  clearTimeout(contextTimer);
  contextTimer = setTimeout(() => {
    void app.updateModelContext({ content: [{ type: "text", text }] }).catch(() => undefined);
  }, 800);
}
