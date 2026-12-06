/**
 * In-memory fake of the Microsoft Graph HTTP surface for tests: route handlers + JSON $batch
 * dispatch + a call log. Never contacts a real tenant.
 */
export interface FakeRequest {
  method: string;
  url: URL;
  /** Path relative to the version root, with query, e.g. "/me/messages?$top=10". */
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

export type FakeReply = { status?: number; body?: unknown; headers?: Record<string, string> } | undefined;
export type Handler = (req: FakeRequest) => FakeReply | Promise<FakeReply>;

export interface FakeGraph {
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  calls: FakeRequest[];
  /** Non-$batch top-level + inner batch requests, as relative paths. */
  paths(): string[];
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): FakeReply {
  return { status, body, headers };
}

export function graphError(status: number, code: string, message = code, headers: Record<string, string> = {}): FakeReply {
  return { status, body: { error: { code, message } }, headers };
}

function relativePath(u: URL): string {
  return `${decodeURIComponent(u.pathname).replace(/^\/(v1\.0|beta)/, "")}${decodeURIComponent(u.search)}`;
}

export function fakeGraph(routes: Array<[RegExp | string, Handler]>, opts: { origin?: string } = {}): FakeGraph {
  const calls: FakeRequest[] = [];
  const match = async (req: FakeRequest): Promise<FakeReply> => {
    for (const [pattern, handler] of routes) {
      const hit = typeof pattern === "string" ? req.path.split("?")[0] === pattern : pattern.test(`${req.method} ${req.path}`) || pattern.test(req.path);
      if (hit) {
        const r = await handler(req);
        if (r) return r;
      }
    }
    return graphError(404, "itemNotFound", `No fake route for ${req.method} ${req.path}`);
  };

  const fetchImpl = async (input: string, init: RequestInit = {}): Promise<Response> => {
    if (init.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    const url = new URL(input);
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const rawBody = typeof init.body === "string" ? init.body : undefined;
    let body: unknown = rawBody;
    if (rawBody && headers["content-type"]?.includes("json")) body = JSON.parse(rawBody);
    const req: FakeRequest = { method: init.method ?? "GET", url, path: relativePath(url), headers, body };
    calls.push(req);
    if (opts.origin === undefined && url.origin !== "https://graph.microsoft.com") {
      const r = await match(req);
      return toResponse(r);
    }
    if (req.path === "/$batch" && req.method === "POST") {
      const reqs = (body as { requests: Array<{ id: string; method: string; url: string; body?: unknown; headers?: Record<string, string> }> }).requests;
      if (reqs.length > 20) return toResponse(graphError(400, "BadRequest", "Too many requests in batch"));
      const responses = [];
      for (const r of reqs) {
        const inner = new URL(`https://graph.microsoft.com/v1.0${r.url}`);
        const innerReq: FakeRequest = { method: r.method, url: inner, path: relativePath(inner), headers: r.headers ?? {}, body: r.body };
        calls.push(innerReq);
        const reply = (await match(innerReq)) ?? {};
        responses.push({ id: r.id, status: reply.status ?? 200, headers: reply.headers ?? {}, body: reply.body });
      }
      return toResponse(json({ responses }));
    }
    const reply = await match(req);
    // Like real fetch: a signal aborted while the request is in flight rejects the call.
    if (init.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    return toResponse(reply);
  };

  return {
    fetch: fetchImpl,
    calls,
    paths: () => calls.filter((c) => c.path !== "/$batch").map((c) => `${c.method} ${c.path}`),
  };
}

function toResponse(r: FakeReply): Response {
  const status = r?.status ?? 200;
  const hasBody = r?.body !== undefined && status !== 204;
  const body = hasBody ? (typeof r?.body === "string" ? r.body : JSON.stringify(r?.body)) : null;
  return new Response(body, { status, headers: { "content-type": "application/json", ...(r?.headers ?? {}) } });
}

/** A TokenProvider that records requested scopes and can refuse some. */
export function fakeTokens(refuse: (scopes: string[]) => boolean = () => false) {
  const requested: string[][] = [];
  return {
    requested,
    async getToken(scopes: string[]) {
      requested.push(scopes);
      if (refuse(scopes)) throw new Error("AADSTS65001: consent required");
      return "fake-token";
    },
  };
}

export const noSleep = async (_ms: number, signal?: AbortSignal) => {
  if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
};
