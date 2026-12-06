import type { FetchLike, TokenProvider } from "./types";

export class ProviderHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ProviderHttpError";
  }
}

export interface JsonClientOptions {
  tokenProvider: TokenProvider;
  scopes: string[];
  fetchImpl?: FetchLike;
  /** Hosts this client may send the bearer token to. */
  allowedOrigins: string[];
  maxRetries?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(Object.assign(new Error("aborted"), { name: "AbortError" }))), { once: true });
  });

/** Tiny delegated JSON client for the Copilot APIs (Retry-After aware, origin-pinned). */
export class JsonClient {
  requests = 0;
  constructor(private readonly opts: JsonClientOptions) {}

  async post<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const origin = new URL(url).origin;
    if (!this.opts.allowedOrigins.includes(origin)) throw new Error(`Refusing to send a token to ${origin}`);
    const fetchImpl = this.opts.fetchImpl ?? ((i, init) => globalThis.fetch(i, init));
    const sleep = this.opts.sleep ?? defaultSleep;
    const max = this.opts.maxRetries ?? 3;
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      const token = await this.opts.tokenProvider.getToken(this.opts.scopes);
      this.requests++;
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
      if (res.ok) {
        const text = await res.text();
        return (text ? JSON.parse(text) : undefined) as T;
      }
      if ([429, 503, 504].includes(res.status) && attempt < max) {
        const ra = Number(res.headers.get("Retry-After"));
        await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1000 * 2 ** attempt, signal);
        continue;
      }
      let code = `HTTP${res.status}`;
      let message = res.statusText || "Request failed";
      try {
        const j = (await res.json()) as { error?: { code?: string; message?: string } };
        code = j.error?.code ?? code;
        message = j.error?.message ?? message;
      } catch {
        /* ignore */
      }
      throw new ProviderHttpError(res.status, code, message);
    }
  }
}

/** Extract the first JSON object from model output (tolerates ```json fences and surrounding prose). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced?.[1] ?? text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) throw new SyntaxError("No JSON object found in model output");
  return JSON.parse(candidate.slice(start, end + 1));
}
