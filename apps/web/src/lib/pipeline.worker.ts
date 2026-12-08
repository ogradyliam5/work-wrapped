/**
 * Builds a story off the main thread. A very large mailbox takes tens of seconds of analysis; here it
 * never freezes the page. Graph is called from this worker with tokens the page hands over
 * (token-bridge.ts); nothing leaves the browser except those Graph calls.
 */
import { runPipeline, type GenerationSettings } from "@workwrapped/pipeline";
import type { UserPreferences } from "@workwrapped/schema";
import { bridgedTokenProvider, type MessagePortLike } from "./token-bridge";

interface RunMessage {
  type: "run";
  settings: GenerationSettings;
  preferences: UserPreferences;
  demo: boolean;
}

const scope = self as unknown as MessagePortLike;
const tokens = bridgedTokenProvider(scope);

scope.addEventListener("message", (e: MessageEvent) => {
  const m = e.data as Partial<RunMessage> | undefined;
  if (m?.type !== "run" || !m.settings || !m.preferences) return;
  runPipeline({
    settings: m.settings,
    preferences: m.preferences,
    ...(m.demo ? { demo: true } : { tokenProvider: tokens }),
    onProgress: (p) => scope.postMessage({ type: "progress", p }),
  }).then(
    (report) => scope.postMessage({ type: "done", report }),
    (err: unknown) => {
      const e2 = err as { message?: string; name?: string } | undefined;
      scope.postMessage({ type: "error", message: e2?.message ?? String(err), name: e2?.name ?? "Error" });
    },
  );
});
