import { describe, expect, it, vi } from "vitest";
import { GraphClient, GraphError } from "./client";
import { fakeGraph, fakeTokens, graphError, json, noSleep } from "./testing/fake-graph";

describe("GraphClient", () => {
  it("follows @odata.nextLink across pages", async () => {
    const g = fakeGraph([
      [
        "/me/messages",
        (r) =>
          r.url.searchParams.get("$skip") === "2"
            ? json({ value: [{ id: "c" }] })
            : json({ value: [{ id: "a" }, { id: "b" }], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/messages?$top=2&$skip=2" }),
      ],
    ]);
    const client = new GraphClient({ tokenProvider: fakeTokens(), fetchImpl: g.fetch, sleep: noSleep });
    const ids: string[] = [];
    for await (const page of client.pages<{ id: string }>("/me/messages?$top=2", ["Mail.ReadBasic"])) ids.push(...page.items.map((i) => i.id));
    expect(ids).toEqual(["a", "b", "c"]);
    expect(g.paths()).toEqual(["GET /me/messages?$top=2", "GET /me/messages?$top=2&$skip=2"]);
  });

  it("honours Retry-After on 429 then succeeds", async () => {
    let n = 0;
    const g = fakeGraph([["/me", () => (n++ === 0 ? graphError(429, "TooManyRequests", "throttled", { "Retry-After": "7" }) : json({ id: "me" }))]]);
    const sleep = vi.fn(noSleep);
    const client = new GraphClient({ tokenProvider: fakeTokens(), fetchImpl: g.fetch, sleep });
    await expect(client.get("/me", ["User.Read"])).resolves.toEqual({ id: "me" });
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep.mock.calls[0]?.[0]).toBe(7000);
  });

  it("uses exponential backoff with jitter for 503/504 without Retry-After, then gives up", async () => {
    const g = fakeGraph([["/me", () => graphError(503, "ServiceUnavailable")]]);
    const sleep = vi.fn(noSleep);
    const client = new GraphClient({ tokenProvider: fakeTokens(), fetchImpl: g.fetch, sleep, maxRetries: 3, backoffBaseMs: 1000, random: () => 1 });
    await expect(client.get("/me", ["User.Read"])).rejects.toMatchObject({ status: 503 });
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 2000, 4000]);
  });

  it("never sends the token to a non-Graph host", async () => {
    const client = new GraphClient({ tokenProvider: fakeTokens(), fetchImpl: fakeGraph([]).fetch, sleep: noSleep });
    await expect(client.get("https://evil.example.com/steal", ["User.Read"])).rejects.toThrow(/Refusing/);
  });

  it("maps 403 to a permission GraphError", async () => {
    const g = fakeGraph([["/me/chats", () => graphError(403, "Forbidden")]]);
    const client = new GraphClient({ tokenProvider: fakeTokens(), fetchImpl: g.fetch, sleep: noSleep });
    const err = await client.get("/me/chats", ["Chat.Read"]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GraphError);
    expect((err as GraphError).isPermissionError).toBe(true);
  });

  it("batches in chunks of 20 and retries throttled inner requests with their own Retry-After", async () => {
    const seen = new Map<string, number>();
    const g = fakeGraph([
      [
        /^\/items\//,
        (r) => {
          const n = (seen.get(r.path) ?? 0) + 1;
          seen.set(r.path, n);
          if (r.path === "/items/3" && n === 1) return graphError(429, "TooManyRequests", "slow down", { "Retry-After": "2" });
          return json({ path: r.path });
        },
      ],
    ]);
    const sleep = vi.fn(noSleep);
    const client = new GraphClient({ tokenProvider: fakeTokens(), fetchImpl: g.fetch, sleep });
    const reqs = Array.from({ length: 25 }, (_, i) => ({ url: `https://graph.microsoft.com/v1.0/items/${i}` }));
    const res = await client.batch<{ path: string }>(reqs, ["User.Read"]);
    expect(res).toHaveLength(25);
    expect(res.every((r) => r.status === 200)).toBe(true);
    expect(res[3]?.body.path).toBe("/items/3");
    expect(g.calls.filter((c) => c.path === "/$batch")).toHaveLength(3); // 20 + retry(1) + 5
    expect(sleep).toHaveBeenCalledWith(2000, undefined);
  });

  it("rejects with AbortError when the signal fires", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const client = new GraphClient({ tokenProvider: fakeTokens(), fetchImpl: fakeGraph([["/me", () => json({})]]).fetch, signal: ctrl.signal });
    await expect(client.get("/me", ["User.Read"])).rejects.toMatchObject({ name: "AbortError" });
  });

  it("never has more than 4 mailbox requests in flight", async () => {
    const inflight = { mailbox: 0, other: 0 };
    const peak = { mailbox: 0, other: 0 };
    const fetchImpl = async (input: string) => {
      const k = /\/me\/(messages|mailFolders|calendarView|events|calendar)\b/.test(input) ? "mailbox" : "other";
      inflight[k]++;
      peak[k] = Math.max(peak[k], inflight[k]);
      await new Promise((r) => setTimeout(r, 5));
      inflight[k]--;
      return new Response(JSON.stringify({ value: [] }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const client = new GraphClient({ tokenProvider: fakeTokens(), fetchImpl, sleep: noSleep });
    await Promise.all([
      ...Array.from({ length: 10 }, (_, i) => client.get(`/me/messages?$top=1&i=${i}`, ["Mail.ReadBasic"])),
      ...Array.from({ length: 3 }, (_, i) => client.get(`/me/chats?i=${i}`, ["Chat.Read"])),
    ]);
    expect(peak.mailbox).toBeLessThanOrEqual(4);
    expect(peak.mailbox).toBeGreaterThan(1);
    expect(peak.other).toBe(3);
  });
});

