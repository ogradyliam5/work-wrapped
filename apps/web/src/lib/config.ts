import type { UserPreferences } from "@workwrapped/schema";

export const config = {
  clientId: import.meta.env.VITE_WW_CLIENT_ID?.trim() || "",
  tenantId: import.meta.env.VITE_WW_TENANT_ID?.trim() || "organizations",
  /** Origin of the WorkWrapped MCP server (verifies export links issued inside Copilot). */
  mcpOrigin: import.meta.env.VITE_WW_MCP_ORIGIN?.trim().replace(/\/+$/, "") || "",
  /** Delegated scope of the "WorkWrapped API" app, e.g. api://<id>/access_as_user. */
  apiScope: import.meta.env.VITE_WW_API_SCOPE?.trim() || "",
  /** The hosted service (work-wrapped-hosted): any organisation's people sign in; an admin adds it with addToOrganisationUrl. */
  hosted: false,
  /** Hosted service only: who runs it, named at the foot of the landing page. */
  operatorName: "",
  /** Hosted service only: where to reach whoever runs it (https). */
  operatorContactUrl: "",
  /** Hosted service only: Microsoft's admin consent link that adds WorkWrapped to an organisation (https). */
  addToOrganisationUrl: "",
};

/**
 * The deployment's settings, from /config.json, which the server builds from its app settings, so one
 * prebuilt web app serves every organisation. Build-time VITE_WW_* values are the fallback. Ids and
 * public addresses only. This is the versioned contract between a release's server and its web app
 * (docs/deployment.md, "The /config.json contract"): fields are only ever added.
 */
export interface RuntimeConfig {
  clientId?: string;
  tenantId?: string;
  mcpOrigin?: string;
  apiScope?: string;
  /** Since 1.0: the hosted service. */
  hosted?: boolean;
  operatorName?: string;
  operatorContactUrl?: string;
  addToOrganisationUrl?: string;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const https = (v: unknown) => {
  const s = str(v);
  return s && /^https:\/\//i.test(s) ? s : undefined;
};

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
  if (r.hosted === true) config.hosted = true;
  const operatorName = str(r.operatorName);
  const operatorContactUrl = https(r.operatorContactUrl);
  const addToOrganisationUrl = https(r.addToOrganisationUrl);
  if (operatorName) config.operatorName = operatorName;
  if (operatorContactUrl) config.operatorContactUrl = operatorContactUrl;
  if (addToOrganisationUrl) config.addToOrganisationUrl = addToOrganisationUrl;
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
