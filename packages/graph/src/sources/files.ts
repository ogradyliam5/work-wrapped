import type { DriveItem } from "@microsoft/microsoft-graph-types";
import type { FileRecord, User } from "@workwrapped/schema";
import { inPeriod, parseCursor, type SourceContext, type SourceOutcome } from "./context";

interface SearchResponse {
  value?: Array<{
    hitsContainers?: Array<{ hits?: Array<{ hitId?: string; resource?: DriveItem }>; total?: number; moreResultsAvailable?: boolean }>;
  }>;
}
interface ChildrenPage {
  value?: DriveItem[];
  "@odata.nextLink"?: string;
}

/**
 * Document types searched for. Code, images, media and Markdown are left out of search on purpose:
 * synced code folders (node_modules and the like) hold tens of thousands of them, which made
 * acquisition slow and drowned real work. Markdown and text deliverables from AI tools are read
 * directly from their folders instead (see AI_FOLDER_TYPES).
 */
export const SEARCH_FILE_TYPES = ["docx", "doc", "docm", "dotx", "xlsx", "xls", "xlsm", "xlsb", "pptx", "ppt", "pptm", "pdf", "one", "loop", "fluid", "vsdx", "vsd", "whiteboard", "pbix"] as const;
const AI_FOLDER_TYPES = new Set<string>([...SEARCH_FILE_TYPES, "md", "txt", "csv", "html", "htm", "rtf"]);

/** Path segments that mark generated, dependency or build folders rather than someone's work. */
const NOISE_SEGMENTS = new Set(["node_modules", ".git", ".svn", ".venv", "venv", "__pycache__", "site-packages", ".next", ".nuxt", ".cache"]);

/** Where Microsoft 365 Copilot Chat saves files it creates for you. */
const COPILOT_CHAT_FOLDER = "Microsoft Copilot Chat Files";
/** Where Cowork keeps one folder per task (tried in order; the first that exists wins). */
const COWORK_TASK_ROOTS = ["Documents/Cowork/Tasks", "Cowork/Tasks"];

const SELECT = "id,name,file,folder,size,webUrl,createdDateTime,lastModifiedDateTime,createdBy,lastModifiedBy,parentReference";

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

type IdentityLike = { user?: { id?: string | null; displayName?: string | null; email?: string | null } | null; application?: { displayName?: string | null } | null } | null | undefined;

function byMe(identity: IdentityLike, user: Pick<User, "id" | "mail" | "displayName">): boolean {
  const u = identity?.user;
  if (!u) return false;
  if (u.id && u.id === user.id) return true;
  if (u.email && user.mail && u.email.toLowerCase() === user.mail.toLowerCase()) return true;
  return !!(u.displayName && u.displayName === user.displayName);
}

const extensionOf = (name: string) => /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]?.toLowerCase() ?? "";

function locationOf(webUrl: string | undefined): { location: FileRecord["location"]; siteName?: string; path: string; segments: string[] } {
  if (!webUrl) return { location: "unknown", path: "", segments: [] };
  try {
    const u = new URL(webUrl);
    const segments = decodeURIComponent(u.pathname).split("/").filter(Boolean);
    const path = `/${segments.slice(0, -1).join("/")}`;
    if (/-my\.sharepoint\.(com|us|cn|de)$/i.test(u.hostname)) {
      // /personal/<user>/<library>/<folders…>/<file>: folders start after the library.
      return { location: "onedrive", path, segments: segments.slice(3) };
    }
    if (segments[0] === "sites" || segments[0] === "teams") {
      const siteName = segments[1];
      return { location: segments[0] === "teams" ? "teams" : "sharepoint", ...(siteName ? { siteName } : {}), path, segments: segments.slice(3) };
    }
    return { location: /sharepoint\./i.test(u.hostname) ? "sharepoint" : "unknown", path, segments: segments.slice(1) };
  } catch {
    return { location: "unknown", path: "", segments: [] };
  }
}

/** Folder segments below the drive root, from parentReference.path ("/drive/root:/A/B") when present. */
function folderSegments(item: DriveItem, fromUrl: string[]): string[] {
  const p = item.parentReference?.path;
  if (p && p.includes("root:")) return decodeURIComponent(p.slice(p.indexOf("root:") + 5)).split("/").filter(Boolean);
  return fromUrl.slice(0, -1);
}

/** Cowork names task folders like "board-pack-refresh-2026-09-03-0954": make that "Board pack refresh". */
export function humaniseTaskFolder(name: string): string {
  const words = name
    .replace(/[-_ ]?\d{4}-\d{2}-\d{2}(?:[-_ ]?\d{2,6})?$/, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!words) return name;
  return /[A-Z]/.test(words) ? words : words.charAt(0).toUpperCase() + words.slice(1);
}

/** Subfolders where Cowork puts a task's deliverables. */
const COWORK_OUTPUT_FOLDERS = new Set(["output", "outputs", "deliverables"]);

/** Recognises work produced by Microsoft 365 Copilot Chat or Cowork from where it was saved. */
export function aiContext(folders: string[], createdBy?: IdentityLike): Pick<FileRecord, "madeWith" | "coworkTask"> {
  const lower = folders.map((s) => s.toLowerCase());
  for (let i = 0; i + 2 < lower.length; i++) {
    if (lower[i] === "cowork" && lower[i + 1] === "tasks" && folders[i + 2]) return { madeWith: "cowork", coworkTask: humaniseTaskFolder(folders[i + 2]!) };
  }
  if (lower.includes(COPILOT_CHAT_FOLDER.toLowerCase()) || createdBy?.application?.displayName === "M365Chat") return { madeWith: "copilot-chat" };
  return {};
}

export function isNoisePath(folders: readonly string[]): boolean {
  return folders.some((s) => NOISE_SEGMENTS.has(s.toLowerCase()));
}

export function normaliseDriveItem(item: DriveItem, user: Pick<User, "id" | "mail" | "displayName">, opts: { fromSearch?: boolean } = {}): FileRecord | undefined {
  if (!item.id || !item.name || !item.lastModifiedDateTime || item.folder) return undefined;
  const createdAt = item.createdDateTime ?? item.lastModifiedDateTime;
  const where = locationOf(item.webUrl ?? undefined);
  const folders = folderSegments(item, where.segments);
  const record: FileRecord = {
    kind: "file",
    id: item.id,
    name: item.name,
    path: item.parentReference?.path ?? where.path,
    createdAt: new Date(createdAt).toISOString(),
    modifiedAt: new Date(item.lastModifiedDateTime).toISOString(),
    createdByMe: byMe(item.createdBy as IdentityLike, user),
    lastModifiedByMe: byMe(item.lastModifiedBy as IdentityLike, user),
    location: where.location,
    fromSearch: opts.fromSearch ?? true,
    ...aiContext(folders, item.createdBy as IdentityLike),
  };
  // A Cowork deliverable's meaningful folder is its task, not "output".
  const folder = record.coworkTask ?? folders.at(-1);
  if (folder) record.folder = folder;
  if (where.siteName) record.siteName = where.siteName;
  if (item.webUrl) record.webUrl = item.webUrl;
  if (typeof item.size === "number") record.size = item.size;
  return record;
}

/** KQL for the period, the document types above and (optionally) the signed-in person as author or last editor. */
export function filesQuery(ctx: Pick<SourceContext, "start" | "end" | "user">, withAuthor: boolean): string {
  const dayBefore = new Date(ctx.start.getTime() - 86_400_000);
  const range = `LastModifiedTime>${ymd(dayBefore)} AND LastModifiedTime<${ymd(new Date(ctx.end.getTime() + 86_400_000))}`;
  const types = `(${SEARCH_FILE_TYPES.map((t) => `filetype:${t}`).join(" OR ")})`;
  const name = ctx.user.displayName?.replace(/"/g, "").trim();
  // A narrowing hint only: every hit is still checked against createdBy/lastModifiedBy below.
  const who = withAuthor && name ? ` AND (Author:"${name}" OR ModifiedBy:"${name}")` : "";
  return `${range} AND ${types}${who}`;
}

/**
 * Files you created or last edited during the period.
 *
 * 1. Microsoft Search (POST /search/query, driveItem), narrowed server-side to document types and to
 *    you as author or last editor, sorted deterministically, pages fetched in parallel. Search is
 *    relevance- and security-trimmed, so the result is a LOWER BOUND (exhaustive=false).
 * 2. The folders where Microsoft 365 Copilot Chat and Cowork save their work, read directly, so
 *    AI-assisted work — often the clearest sign of what someone was working on — is never missed.
 *
 * /me/drive/recent is not used (documented as returning no data after November 2026), and the whole
 * OneDrive is never walked: heavy users have tens of thousands of synced files.
 */
export async function fetchFiles(ctx: SourceContext): Promise<SourceOutcome> {
  const state = parseCursor<{ from: number; withAuthor?: boolean; aiDone?: boolean }>(ctx.checkpoint.cursor) ?? { from: 0, withAuthor: true };
  const seen = new Set<string>();
  let count = 0;
  let truncated = false;
  let partial = false;

  const keep = (rec: FileRecord | undefined): rec is FileRecord => {
    if (!rec || seen.has(rec.id)) return false;
    if (!inPeriod(rec.modifiedAt, ctx) && !inPeriod(rec.createdAt, ctx)) return false;
    if (!rec.createdByMe && !rec.lastModifiedByMe) return false;
    if (isNoisePath(rec.path.split("/"))) return false;
    seen.add(rec.id);
    return true;
  };

  // ---- 1. Search ----
  const size = ctx.limits.filePageSize;
  const page = async (from: number, withAuthor: boolean) => {
    const res = await ctx.client.request<SearchResponse>("/search/query", {
      scopes: ctx.scopes,
      method: "POST",
      body: { requests: [{ entityTypes: ["driveItem"], query: { queryString: filesQuery(ctx, withAuthor) }, from, size, sortProperties: [{ name: "lastModifiedDateTime", isDescending: true }] }] },
    });
    return res.value?.[0]?.hitsContainers?.[0];
  };
  const take = (hits: Array<{ resource?: DriveItem }>) => hits.map((h) => (h.resource ? normaliseDriveItem(h.resource, ctx.user) : undefined)).filter(keep);

  let withAuthor = state.withAuthor ?? true;
  let from = state.from;
  if (!state.aiDone) {
    let first = await page(from, withAuthor);
    if (from === 0 && withAuthor && (first?.total ?? first?.hits?.length ?? 0) === 0) {
      // The author hint can miss when display names differ between directory and documents.
      withAuthor = false;
      first = await page(0, false);
      ctx.note("Searching by author found nothing, so all documents you can see were searched and then filtered to yours.");
    }
    const total = first?.total ?? 0;
    let hits = first?.hits ?? [];
    let more = !!first?.moreResultsAvailable && hits.length > 0;
    for (;;) {
      from += hits.length;
      const records = take(hits);
      ctx.checkpoint.cursor = JSON.stringify({ from, withAuthor });
      ctx.emit(records);
      count += records.length;
      if (!more) break;
      if (from >= ctx.limits.maxFiles) {
        truncated = true;
        ctx.note(`Search results capped at ${from} of about ${total} documents (limit maxFiles).`);
        break;
      }
      // Fetch the next pages in parallel; ordering is deterministic (sorted by modification time).
      const starts: number[] = [];
      for (let f = from; starts.length < Math.max(1, ctx.limits.concurrency) && f < Math.min(ctx.limits.maxFiles, Math.max(total, from + size)); f += size) starts.push(f);
      const pages = await Promise.all(starts.map((f) => page(f, withAuthor)));
      hits = pages.flatMap((p) => p?.hits ?? []);
      more = pages.at(-1)?.moreResultsAvailable === true && (pages.at(-1)?.hits?.length ?? 0) > 0;
      if (hits.length === 0) break;
    }
  }

  // ---- 2. Copilot Chat and Cowork folders ----
  const listFiles = async (path: string): Promise<DriveItem[] | undefined> => {
    const items: DriveItem[] = [];
    let url: string | undefined = `${path}?$select=${SELECT}&$top=200`;
    while (url) {
      try {
        const res: ChildrenPage = await ctx.client.request<ChildrenPage>(url, { scopes: ctx.scopes });
        items.push(...(res.value ?? []));
        url = res["@odata.nextLink"];
      } catch (err) {
        if ((err as { status?: number }).status === 404) return undefined;
        throw err;
      }
    }
    return items;
  };
  const fromFolder = (item: DriveItem): FileRecord | undefined => {
    if (!item.file || !AI_FOLDER_TYPES.has(extensionOf(item.name ?? ""))) return undefined;
    return normaliseDriveItem(item, ctx.user, { fromSearch: false });
  };

  try {
    const copilot = await listFiles(`/me/drive/root:/${encodeURIComponent(COPILOT_CHAT_FOLDER)}:/children`);
    const records = (copilot ?? []).map(fromFolder).filter(keep);
    ctx.emit(records);
    count += records.length;

    let tasks: DriveItem[] | undefined;
    for (const root of COWORK_TASK_ROOTS) {
      tasks = await listFiles(`/me/drive/root:/${root.split("/").map(encodeURIComponent).join("/")}:/children`);
      if (tasks) break;
    }
    const active = (tasks ?? []).filter((t) => t.folder && t.id && (inPeriod(t.lastModifiedDateTime ?? undefined, ctx) || inPeriod(t.createdDateTime ?? undefined, ctx)));
    if (active.length) {
      const children = (ids: string[]) => ctx.client.batch<ChildrenPage>(ids.map((id) => ({ url: `/me/drive/items/${id}/children?$select=${SELECT}&$top=200` })), ctx.scopes);
      const coworkRecords: FileRecord[] = [];
      const add = (item: DriveItem, taskName: string) => {
        const rec = fromFolder(item);
        if (rec) coworkRecords.push({ ...rec, madeWith: "cowork", coworkTask: humaniseTaskFolder(taskName), folder: humaniseTaskFolder(taskName) });
      };
      // Each task folder's top level, then its output folder, where Cowork puts deliverables.
      const outputs: Array<{ id: string; task: string }> = [];
      (await children(active.map((t) => t.id!))).forEach((r, i) => {
        if (r.status !== 200) return void (partial = true);
        const task = active[i]!.name ?? "";
        for (const item of r.body?.value ?? []) {
          if (item.folder && item.id && COWORK_OUTPUT_FOLDERS.has((item.name ?? "").toLowerCase())) outputs.push({ id: item.id, task });
          else add(item, task);
        }
      });
      if (outputs.length) {
        (await children(outputs.map((o) => o.id))).forEach((r, i) => {
          if (r.status !== 200) return void (partial = true);
          for (const item of r.body?.value ?? []) add(item, outputs[i]!.task);
        });
      }
      const kept = coworkRecords.filter(keep);
      ctx.emit(kept);
      count += kept.length;
      ctx.note(`Read ${active.length} Cowork task folder${active.length === 1 ? "" : "s"} active in the period.`);
    }
  } catch (err) {
    // The AI folders are a bonus; search results above still stand.
    partial = true;
    ctx.note(`Copilot and Cowork folders couldn't be read (${(err as Error).message}).`);
  }
  ctx.checkpoint.cursor = JSON.stringify({ from, withAuthor, aiDone: true });

  ctx.note("Documents (Word, Excel, PowerPoint, PDF, OneNote, Loop, Visio) come from Microsoft Search, which is relevance- and security-trimmed, so counts are a lower bound.");
  ctx.note("'Last modified by me' reflects only the most recent editor, so earlier edits by you are not attributed.");
  return { count, truncated, partial, exhaustive: false };
}
