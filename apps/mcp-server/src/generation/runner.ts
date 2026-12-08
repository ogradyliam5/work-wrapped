import { GRAPH_SCOPES, scopesFor, type FetchLike } from "@workwrapped/graph";
import { runPipeline, type GenerationSettings } from "@workwrapped/pipeline";
import { SourceType, type UserPreferences, type WrappedReport } from "@workwrapped/schema";
import type { EntraConfig, ServerConfig } from "../config";
import type { Identity } from "../identity";
import type { UserLedger } from "../store";
import { asConsentError, createJobTokenProvider, type JobTokenProvider, type TokenProvider } from "../auth/obo";
import { CANCELLED_MESSAGE, JobFailure, type JobTask } from "./jobs";

/** What a person sees when their sign-in can't be renewed during a long build. */
export const SIGN_IN_EXPIRED = "Your sign-in expired during the build. Start again.";

/** Permissions only an administrator can grant: never asked for up front, so a missing one marks its source "denied" instead of blocking. */
const ADMIN_ONLY = new Set<string>(GRAPH_SCOPES.teamsChannel);

/** The run's sources as preferences, for `scopesFor`. */
export function runPreferences(preferences: UserPreferences, settings: GenerationSettings): UserPreferences {
  return {
    ...preferences,
    contentAccess: settings.contentAccess,
    sources: Object.fromEntries(SourceType.options.map((s) => [s, settings.sources.includes(s)])) as UserPreferences["sources"],
  };
}

/**
 * Delegated Graph permissions a server build asks for up front: profile and time zone, each chosen
 * source's permission (`scopesFor`), and OneDrive when the story is saved there. Admin-only
 * permissions are left out (see ADMIN_ONLY).
 */
export function buildScopes(preferences: Pick<UserPreferences, "contentAccess" | "sources">, opts: { includeStore: boolean }): string[] {
  return scopesFor(preferences, opts).filter((s) => !ADMIN_ONLY.has(s));
}

export interface JobRequest {
  /** The caller, from the validated token. Its access token is the on-behalf-of assertion. */
  identity: Identity;
  settings: GenerationSettings;
  preferences: UserPreferences;
}

/** Turns a request into the build the JobManager runs. */
export type JobRunner = (request: JobRequest) => JobTask;

export interface JobRunnerDeps {
  config: ServerConfig;
  /** Defaults to config.entra. */
  entra?: EntraConfig;
  /** The caller's ledger; `tokens` are the build's own Graph tokens (OneDrive saves use them). */
  ledgerFor: (identity: Identity, tokens?: TokenProvider) => UserLedger;
  /** Graph fetch (tests). */
  fetchImpl?: FetchLike;
  /** Entra token endpoint fetch (tests). */
  tokenFetch?: typeof fetch;
  now?: () => Date;
}

/**
 * Builds a story on the server, on behalf of the caller:
 *  1. when the build is accepted (before it can wait in the queue), the on-behalf-of exchange of the
 *     caller's token, asking for offline_access, so the build renews from it for its whole lifetime
 *     instead of exchanging a token that may have expired while it waited;
 *  2. `runPipeline` with the chosen sources and the scopes from `scopesFor`;
 *  3. `builtOn: "server"`;
 *  4. `ledger.saveReport` (the caller's own OneDrive in production);
 *  5. everything else (dataset, tokens) is dropped when the build ends.
 * With WW_ALLOW_DEMO=true the build uses the synthetic sample year instead of Microsoft 365.
 */
export function createJobRunner(deps: JobRunnerDeps): JobRunner {
  const { config } = deps;
  const entra = deps.entra ?? config.entra;
  const now = deps.now ?? (() => new Date());
  const demo = config.allowDemo;

  return ({ identity, settings, preferences }) => {
    const prefs = runPreferences(preferences, settings);
    // The build's own Graph tokens, in memory from acceptance until the build ends.
    let tokens: JobTokenProvider | undefined;
    // Stops the running build when its sign-in can't be renewed.
    let stopRunning: (() => void) | undefined;

    const task: JobTask = async ({ signal, onProgress, checkIn }) => {
      // The build stops on cancel (the job's signal) or when the sign-in can't be renewed.
      const stop = new AbortController();
      const relay = () => stop.abort(signal.reason);
      if (signal.aborted) relay();
      else signal.addEventListener("abort", relay, { once: true });
      stopRunning = () => stop.abort();
      try {
        if (!demo) {
          if (!entra) throw new JobFailure("failed", "Building stories here needs Microsoft Entra sign-in, which this server doesn't have.");
          if (!tokens || tokens.expired) throw new JobFailure("sign_in_expired", SIGN_IN_EXPIRED);
          onProgress({ stage: "connecting", percent: 1, message: "Connecting to Microsoft 365 as you" });
        }
        const report = await runPipeline({
          settings,
          preferences: prefs,
          ...(tokens ? { tokenProvider: tokens } : {}),
          demo,
          builtOn: "server",
          signal: stop.signal,
          onProgress,
          now,
          ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
        });
        if (tokens?.expired) throw new JobFailure("sign_in_expired", SIGN_IN_EXPIRED);
        if (stop.signal.aborted) throw new JobFailure("cancelled", CANCELLED_MESSAGE);
        onProgress({ stage: "saving", percent: 92, message: config.store === "onedrive" ? "Saving to your OneDrive (/WorkWrapped)" : "Saving your story" });
        const built: WrappedReport = { ...report, builtOn: "server" };
        // The last moment to stop: a cancel here, or delete_my_data on another instance, saves nothing.
        // Once the save has started it finishes, and the job reports the story saved.
        await checkIn();
        if (stop.signal.aborted) throw new JobFailure("cancelled", CANCELLED_MESSAGE);
        await deps.ledgerFor(identity, tokens).saveReport(built);
        return { reportId: built.reportId };
      } catch (err) {
        if (err instanceof JobFailure) throw err;
        if (tokens?.expired) throw new JobFailure("sign_in_expired", SIGN_IN_EXPIRED);
        if (signal.aborted) throw new JobFailure("cancelled", CANCELLED_MESSAGE);
        const consent = asConsentError(err);
        if (consent) throw new JobFailure("consent_required", "WorkWrapped needs your permission to read your profile, time zone or OneDrive folder.", consent.scopes);
        throw err;
      } finally {
        stopRunning = undefined;
        signal.removeEventListener("abort", relay);
        task.dispose?.();
      }
    };

    task.accept = async () => {
      // Without Entra or the caller's token there is nothing to exchange; the build says so when it runs.
      if (demo || !entra || !identity.accessToken) return;
      tokens = createJobTokenProvider(entra, identity.accessToken, {
        tenantId: identity.tenantId,
        now: () => now().getTime(),
        onExpired: () => stopRunning?.(),
        ...(deps.tokenFetch ? { fetch: deps.tokenFetch } : {}),
      });
      // One exchange for everything the run needs, so later reads renew from it.
      await tokens.getToken(buildScopes(prefs, { includeStore: config.store === "onedrive" }));
    };

    task.dispose = () => {
      tokens?.dispose();
      tokens = undefined;
    };

    return task;
  };
}
