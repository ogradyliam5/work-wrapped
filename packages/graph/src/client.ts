import type { FetchLike, TokenProvider } from "./types";
import { abortableSleep, chunk, isAbortError, type Sleep, throwIfAborted } from "./util";

export const GRAPH_ORIGIN = "https://graph.microsoft.com";
/** JSON batching: Graph accepts at most 20 requests per $batch. */
export const MAX_BATCH_REQUESTS = 20;
const RETRYABLE = new Set([429, 503, 504]);

export class GraphError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly url: string,
  ) {
    super(message);
    this.name = "GraphError";
  }
  get isPermissionError(): boolean {
    return this.status === 403 || this.code === "Authorization_RequestDenied" || this.code === "ErrorAccessDenied";
  }
}

/** The host's TokenProvider refused (consent missing, interaction required, ...). */
export class TokenAcquisitionError extends Error {
  constructor(
    readonly scopes: string[],
    override readonly cause: unknown,
  ) {
    super(`Could not acquire a delegated token for ${scopes.join(" ")}: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "TokenAcquisitionError";
  }
}

export interface GraphClientOptions {
  tokenProvider: TokenProvider;
  fetchImpl?: FetchLike;
  /** Use https://graph.microsoft.com/beta. Off by default; v1.0 everywhere unless explicitly requested. */
  useBeta?: boolean;
  maxRetries?: number;
  /** Base delay for exponential backoff when no Retry-After is supplied (ms). */
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  signal?: AbortSignal;
  /** Injectable for tests. */
  sleep?: Sleep;
  random?: () => number;
  /**
   * Most requests to the person's mailbox (mail, folders, calendar) in flight at once, across every
   * source. Outlook allows 4 concurrent requests per app per mailbox; more only earns 429s.
   */
  mailboxConcurrency?: number;
}

/** Mail, mail folders and calendar share one Outlook mailbox and its concurrency limit. */
const MAILBOX_PATH = /\/me\/(?:messages|mailFolders|calendarView|events|calendar|mailboxSettings)\b/;

/** A FIFO counting semaphore. */
class Semaphore {
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  constructor(private readonly limit: number) {}
  async acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }
  release(): void {
    const next = this.waiting.shift();
    if (next) next(); // the slot passes straight to the next waiter
    else this.active--;
  }
}

export interface RequestOptions {
  scopes: string[];
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  /** Return raw text instead of JSON. */
  raw?: boolean;
}

export interface Page<T> {
  items: T[];
  nextLink?: string;
  url: string;
}

export interface BatchRequest {
  id?: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Relative to the version root, e.g. "/chats/{id}/messages?$top=50" (absolute Graph URLs are relativised). */
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface BatchResponse<T = unknown> {
  id: string;
  status: number;
  headers: Record<string, string>;
  body: T;
}

/**
 * Minimal Microsoft Graph transport: delegated bearer token per call, v1.0 by default,
 * Retry-After compliant retries for 429/503/504 with exponential backoff + jitter,
 * AbortSignal cancellation, @odata.nextLink paging and JSON $batch (<= 20 per batch).
 */
export class GraphClient {
  readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly maxRetries: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly sleep: Sleep;
  private readonly random: () => number;
  /** Requests issued (including retries); useful for diagnostics and tests. */
  requestCount = 0;
  private readonly mailboxLane: Semaphore;

  constructor(private readonly opts: GraphClientOptions) {
    this.baseUrl = `${GRAPH_ORIGIN}/${opts.useBeta ? "beta" : "v1.0"}`;
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.maxRetries = opts.maxRetries ?? 5;
    this.backoffBaseMs = opts.backoffBaseMs ?? 1000;
    this.backoffMaxMs = opts.backoffMaxMs ?? 60_000;
    this.sleep = opts.sleep ?? abortableSleep;
    this.random = opts.random ?? Math.random;
    this.mailboxLane = new Semaphore(Math.max(1, opts.mailboxConcurrency ?? 4));
  }

  get signal(): AbortSignal | undefined {
    return this.opts.signal;
  }

  /** Absolute URL for a version-relative path. Absolute URLs must point at Graph (tokens never leave graph.microsoft.com). */
  resolve(pathOrUrl: string): string {
    if (/^https?:\/\//i.test(pathOrUrl)) {
      const u = new URL(pathOrUrl);
      if (u.origin !== GRAPH_ORIGIN) throw new Error(`Refusing to send a Graph token to ${u.origin}`);
      return pathOrUrl;
    }
    return `${this.baseUrl}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
  }

  /** Version-relative form of a Graph URL, as required inside $batch. */
  relative(pathOrUrl: string): string {
    if (!/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
    const u = new URL(this.resolve(pathOrUrl));
    return `${u.pathname.replace(/^\/(v1\.0|beta)/, "")}${u.search}`;
  }

  async token(scopes: string[]): Promise<string> {
    try {
      return await this.opts.tokenProvider.getToken(scopes);
    } catch (e) {
      if (isAbortError(e)) throw e;
      throw new TokenAcquisitionError(scopes, e);
    }
  }

  /** Delay before retry `attempt` (0-based): Retry-After when present, else capped exponential backoff with jitter. */
  retryDelay(attempt: number, retryAfter: string | null | undefined): number {
    if (retryAfter) {
      const secs = Number(retryAfter);
      if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
      const at = Date.parse(retryAfter);
      if (Number.isFinite(at)) return Math.max(0, at - Date.now());
    }
    const exp = Math.min(this.backoffMaxMs, this.backoffBaseMs * 2 ** attempt);
    return Math.round(exp / 2 + (this.random() * exp) / 2);
  }

  async request<T = unknown>(pathOrUrl: string, options: RequestOptions): Promise<T> {
    const url = this.resolve(pathOrUrl);
    const method = options.method ?? "GET";
    for (let attempt = 0; ; attempt++) {
      throwIfAborted(this.opts.signal);
      const token = await this.token(options.scopes);
      const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json", ...options.headers };
      let body: BodyInit | undefined;
      if (options.body !== undefined) {
        if (typeof options.body === "string") body = options.body;
        else {
          body = JSON.stringify(options.body);
          headers["Content-Type"] ??= "application/json";
        }
      }
      this.requestCount++;
      // Hold a mailbox slot only while the request (and reading its body) is in flight, never while
      // waiting to retry, so a throttled source doesn't block the others.
      const lane = MAILBOX_PATH.test(new URL(url).pathname) ? this.mailboxLane : undefined;
      await lane?.acquire();
      let retryAfter: string | null | undefined;
      try {
        const res = await this.fetchImpl(url, { method, headers, body, signal: this.opts.signal });
        if (res.ok) {
          if (res.status === 204) return undefined as T;
          const text = await res.text();
          if (options.raw) return text as T;
          return (text ? JSON.parse(text) : undefined) as T;
        }
        if (!(RETRYABLE.has(res.status) && attempt < this.maxRetries)) throw await toGraphError(res, url);
        await res.text().catch(() => "");
        retryAfter = res.headers.get("Retry-After");
      } finally {
        lane?.release();
      }
      await this.sleep(this.retryDelay(attempt, retryAfter), this.opts.signal);
    }
  }

  /**
   * How many items a collection holds (GET {path}/$count, with an optional $filter). Returns
   * undefined when the service can't count them; only cancellation is ever thrown.
   */
  async count(path: string, filter: string | undefined, scopes: string[]): Promise<number | undefined> {
    const qs = filter ? `?$filter=${encodeURIComponent(filter).replace(/%24/g, "$")}` : "";
    try {
      const text = await this.request<string>(`${path}/$count${qs}`, { scopes, raw: true, headers: { ConsistencyLevel: "eventual" } });
      const n = Number(String(text).trim());
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    } catch (e) {
      if (isAbortError(e)) throw e;
      return undefined;
    }
  }

  get<T = unknown>(pathOrUrl: string, scopes: string[], headers?: Record<string, string>): Promise<T> {
    return this.request<T>(pathOrUrl, { scopes, headers });
  }

  /** Iterate @odata.nextLink pages. `start` may be a checkpoint cursor (absolute nextLink). */
  async *pages<T>(start: string, scopes: string[], headers?: Record<string, string>): AsyncGenerator<Page<T>> {
    let url: string | undefined = start;
    while (url) {
      const res: { value?: T[]; "@odata.nextLink"?: string } = await this.get(url, scopes, headers);
      const nextLink = res["@odata.nextLink"];
      yield { items: res.value ?? [], nextLink, url: this.resolve(url) };
      url = nextLink;
    }
  }

  /**
   * JSON batching. Splits into chunks of 20, retries individual 429/503/504 responses using their own
   * Retry-After (the outer $batch returns 200 even when inner requests are throttled), and returns
   * responses aligned with the input order.
   */
  async batch<T = unknown>(requests: BatchRequest[], scopes: string[]): Promise<BatchResponse<T>[]> {
    const withIds = requests.map((r, i) => ({ ...r, id: r.id ?? String(i + 1), method: r.method ?? "GET", url: this.relative(r.url) }));
    const results = new Map<string, BatchResponse<T>>();
    for (const group of chunk(withIds, MAX_BATCH_REQUESTS)) {
      let pending = group;
      for (let attempt = 0; pending.length > 0; attempt++) {
        const res = await this.request<{ responses?: Array<{ id: string; status: number; headers?: Record<string, string>; body?: T }> }>("/$batch", {
          scopes,
          method: "POST",
          body: {
            requests: pending.map((r) => ({
              id: r.id,
              method: r.method,
              url: r.url,
              ...(r.body !== undefined ? { body: r.body, headers: { "Content-Type": "application/json", ...r.headers } } : r.headers ? { headers: r.headers } : {}),
            })),
          },
        });
        const retry: typeof pending = [];
        let wait = 0;
        for (const r of res.responses ?? []) {
          const headers = lowerKeys(r.headers ?? {});
          if (RETRYABLE.has(r.status) && attempt < this.maxRetries) {
            const req = pending.find((p) => p.id === r.id);
            if (req) {
              retry.push(req);
              wait = Math.max(wait, this.retryDelay(attempt, headers["retry-after"]));
              continue;
            }
          }
          results.set(r.id, { id: r.id, status: r.status, headers, body: r.body as T });
        }
        // Any request the service did not answer is treated as a transient failure.
        for (const p of pending) if (!results.has(p.id) && !retry.includes(p)) retry.push(p);
        pending = attempt < this.maxRetries ? retry : [];
        if (pending.length) await this.sleep(wait || this.retryDelay(attempt, null), this.opts.signal);
        else for (const p of retry) if (!results.has(p.id)) results.set(p.id, { id: p.id, status: 503, headers: {}, body: undefined as T });
      }
    }
    return withIds.map((r) => results.get(r.id) ?? { id: r.id, status: 503, headers: {}, body: undefined as T });
  }
}

function lowerKeys(h: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
}

export async function toGraphError(res: Response, url: string): Promise<GraphError> {
  let code = `HTTP${res.status}`;
  let message = res.statusText || `Graph request failed with ${res.status}`;
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    if (body?.error?.code) code = body.error.code;
    if (body?.error?.message) message = body.error.message;
  } catch {
    /* non-JSON error body */
  }
  return new GraphError(res.status, code, message, url);
}

/** Map a failed batch item to a GraphError (for uniform coverage handling). */
export function batchItemError(item: BatchResponse, url: string): GraphError {
  const err = (item.body as { error?: { code?: string; message?: string } } | undefined)?.error;
  return new GraphError(item.status, err?.code ?? `HTTP${item.status}`, err?.message ?? `Batch item failed with ${item.status}`, url);
}
