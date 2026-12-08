/**
 * Sign-in tokens for a Web Worker. MSAL lives on the page (it needs the window for sign-in); the
 * worker that builds the story asks the page for each Graph token over the worker's message channel.
 * Tokens stay in memory and travel only between this page and its own worker.
 */

/** The part of a Worker, a worker's `self` or a MessagePort that the bridge needs. */
export interface MessagePortLike {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (e: MessageEvent) => void): void;
  removeEventListener(type: "message", listener: (e: MessageEvent) => void): void;
}

export interface TokenProviderLike {
  getToken(scopes: string[]): Promise<string>;
}

interface TokenRequest {
  type: "token";
  id: number;
  scopes: string[];
}
interface TokenResult {
  type: "token-result";
  id: number;
  token?: string;
  error?: string;
  name?: string;
}

/** Page side: answer the worker's token requests with `provider`. Returns a function that stops answering. */
export function serveTokens(port: MessagePortLike, provider: TokenProviderLike): () => void {
  const onMessage = (e: MessageEvent) => {
    const m = e.data as Partial<TokenRequest> | undefined;
    if (m?.type !== "token" || typeof m.id !== "number" || !Array.isArray(m.scopes)) return;
    const id = m.id;
    provider.getToken(m.scopes).then(
      (token) => port.postMessage({ type: "token-result", id, token } satisfies TokenResult),
      (err: unknown) => {
        const e2 = err as { message?: string; name?: string } | undefined;
        port.postMessage({ type: "token-result", id, error: e2?.message ?? String(err), name: e2?.name ?? "Error" } satisfies TokenResult);
      },
    );
  };
  port.addEventListener("message", onMessage);
  return () => port.removeEventListener("message", onMessage);
}

/** Worker side: a token provider that asks the page. Failures arrive with the page's message and name. */
export function bridgedTokenProvider(port: MessagePortLike): TokenProviderLike {
  let seq = 0;
  const pending = new Map<number, { resolve: (token: string) => void; reject: (err: Error) => void }>();
  port.addEventListener("message", (e: MessageEvent) => {
    const m = e.data as Partial<TokenResult> | undefined;
    if (m?.type !== "token-result" || typeof m.id !== "number") return;
    const waiter = pending.get(m.id);
    if (!waiter) return;
    pending.delete(m.id);
    if (m.error !== undefined || typeof m.token !== "string") waiter.reject(Object.assign(new Error(m.error ?? "No token was returned."), { name: m.name ?? "Error" }));
    else waiter.resolve(m.token);
  });
  return {
    getToken: (scopes) =>
      new Promise<string>((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        port.postMessage({ type: "token", id, scopes: [...scopes] } satisfies TokenRequest);
      }),
  };
}
