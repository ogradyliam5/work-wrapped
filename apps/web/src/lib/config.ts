import type { ReportingPeriod, UserPreferences } from "@workwrapped/schema";

export const config = {
  clientId: import.meta.env.VITE_WW_CLIENT_ID?.trim() || "",
  tenantId: import.meta.env.VITE_WW_TENANT_ID?.trim() || "organizations",
  copilotApis: (import.meta.env.VITE_WW_ENABLE_COPILOT_APIS ?? "true") !== "false",
  /** Origin of the WorkWrapped MCP server (verifies export links issued inside Copilot). */
  mcpOrigin: import.meta.env.VITE_WW_MCP_ORIGIN?.trim().replace(/\/+$/, "") || "",
  /** Delegated scope of the "WorkWrapped API" app, e.g. api://<id>/access_as_user. */
  apiScope: import.meta.env.VITE_WW_API_SCOPE?.trim() || "",
};

/**
 * Per-tenant settings written next to index.html at deployment (deploy/deploy.ps1), so one
 * prebuilt web artifact serves every organisation. Build-time VITE_WW_* values are the fallback.
 */
export interface RuntimeConfig {
  clientId?: string;
  tenantId?: string;
  mcpOrigin?: string;
  apiScope?: string;
  enableCopilotApis?: boolean;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export function applyRuntimeConfig(raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const r = raw as Record<keyof RuntimeConfig, unknown>;
  const clientId = str(r.clientId);
  const tenantId = str(r.tenantId);
  const mcpOrigin = str(r.mcpOrigin);
  const apiScope = str(r.apiScope);
  if (clientId) config.clientId = clientId;
  if (tenantId) config.tenantId = tenantId;
  if (mcpOrigin && /^https:\/\//.test(mcpOrigin)) config.mcpOrigin = mcpOrigin.replace(/\/+$/, "");
  if (apiScope) config.apiScope = apiScope;
  if (typeof r.enableCopilotApis === "boolean") config.copilotApis = r.enableCopilotApis;
}

/** Loads ./config.json before the app renders. Absent or unreadable: build-time values stay. */
export async function loadRuntimeConfig(fetchImpl: typeof fetch = fetch): Promise<void> {
  try {
    const res = await fetchImpl(new URL("config.json", window.location.href).href, { cache: "no-store", credentials: "same-origin" });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return;
    applyRuntimeConfig(await res.json());
  } catch {
    // Offline, or a deployment without config.json (demo-only): keep build-time values.
  }
}

export const signInAvailable = () => config.clientId.length > 0;

export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export type PeriodKind = ReportingPeriod["kind"];

/** Default: the current calendar year, ending today if the year is incomplete. */
export function makePeriod(kind: PeriodKind, opts: { timeZone: string; today?: Date; start?: string; end?: string; year?: number }): ReportingPeriod {
  const today = opts.today ?? new Date();
  if (kind === "calendar-year") {
    const year = opts.year ?? today.getFullYear();
    const yearEnd = `${year}-12-31`;
    const end = iso(today) < yearEnd ? iso(today) : yearEnd;
    return { kind, start: `${year}-01-01`, end, timeZone: opts.timeZone, label: String(year) };
  }
  if (kind === "rolling-12-months") {
    const start = new Date(today);
    start.setFullYear(start.getFullYear() - 1);
    start.setDate(start.getDate() + 1);
    const fmt = (d: Date) => d.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
    return { kind, start: iso(start), end: iso(today), timeZone: opts.timeZone, label: `${fmt(start)} – ${fmt(today)}` };
  }
  const start = opts.start ?? `${today.getFullYear()}-01-01`;
  const end = opts.end ?? iso(today);
  return { kind, start, end, timeZone: opts.timeZone, label: `${start} – ${end}` };
}

export const SOURCE_INFO: Record<keyof UserPreferences["sources"], { label: string; why: string; permission: string; default: boolean }> = {
  "mail-sent": { label: "Emails you sent", why: "Counts, collaborators, project threads and milestone messages you wrote.", permission: "Mail.ReadBasic (Mail.Read for snippets)", default: true },
  "mail-received": { label: "Emails you received", why: "Who you worked with, thanks and recognition you received.", permission: "Mail.ReadBasic (Mail.Read for snippets)", default: true },
  calendar: { label: "Calendar", why: "Scheduled meeting time, recurring series and meeting circles.", permission: "Calendars.Read", default: true },
  "teams-chat": { label: "Teams chats", why: "Conversations and collaborators in one-to-one and group chats.", permission: "Chat.Read", default: true },
  "teams-channel": { label: "Teams channels", why: "Project channels you posted in. Usually needs admin approval.", permission: "ChannelMessage.Read.All", default: false },
  files: { label: "Files", why: "Documents you created or edited (search-based, so counts are a minimum).", permission: "Files.Read.All, Sites.Read.All", default: true },
  planner: { label: "Planner", why: "Tasks you completed in plans.", permission: "Tasks.Read", default: true },
  todo: { label: "Microsoft To Do", why: "Personal tasks you completed.", permission: "Tasks.Read", default: true },
  transcript: { label: "Meeting transcripts", why: "Off by default. Only used to confirm decisions when you allow it.", permission: "OnlineMeetingTranscript.Read.All", default: false },
};
