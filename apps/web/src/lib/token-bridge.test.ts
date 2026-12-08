import { MessageChannel } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import { bridgedTokenProvider, serveTokens, type MessagePortLike } from "./token-bridge";

describe("token bridge (worker ↔ page)", () => {
  it("answers token requests across a message port, including failures", async () => {
    const { port1, port2 } = new MessageChannel();
    const page = port1 as unknown as MessagePortLike & { start(): void; close(): void };
    const worker = port2 as unknown as MessagePortLike & { start(): void; close(): void };
    page.start();
    worker.start();
    const stop = serveTokens(page, {
      getToken: async (scopes) => {
        if (scopes.includes("Needs.Consent")) throw Object.assign(new Error("Consent is required for Needs.Consent"), { name: "TokenAcquisitionError" });
        return `token-for:${scopes.join(",")}`;
      },
    });
    const provider = bridgedTokenProvider(worker);
    try {
      await expect(provider.getToken(["Mail.ReadBasic", "User.Read"])).resolves.toBe("token-for:Mail.ReadBasic,User.Read");
      const err = await provider.getToken(["Needs.Consent"]).then(() => undefined, (e: Error) => e);
      expect(err?.message).toBe("Consent is required for Needs.Consent");
      expect(err?.name).toBe("TokenAcquisitionError");
    } finally {
      stop();
      page.close();
      worker.close();
    }
  });
});
