import { pathToFileURL } from "node:url";
import { credentialLogLine, loadConfig, type ServerConfig } from "./config";
import { createEntraTokenVerifier } from "./auth/entra";
import { OneDriveLedgerAdapter } from "./onedrive-store";
import { createHttpApp } from "./server";
import { createSetupPendingApp, isSetupPending } from "./setup-pending";
import { FileLedgerStore, MemoryLedgerStore, type LedgerStore } from "./store";
import { isPlayerBuilt } from "./ui-resource";

export * from "./config";
export * from "./identity";
export * from "./links";
export * from "./store";
export * from "./tools";
export { createHttpApp, createMcpServer, corsMiddleware, PLAYER_TOOL_META, PLAYER_RESOURCE_META, SERVER_INFO } from "./server";
export { createSetupPendingApp, isSetupPending } from "./setup-pending";
export { createEntraTokenVerifier } from "./auth/entra";
export { createOboTokenProvider, createJobTokenProvider, ConsentRequiredError, SignInExpiredError, asConsentError, qualifyScopes } from "./auth/obo";
export { JobManager, JobFailure, isActive, type JobState, type JobTask } from "./generation/jobs";
export { createJobStore, jobPartitionKey, MemoryJobStore, TableJobStore, type JobStore } from "./generation/job-store";
export { createJobRunner, buildScopes, SIGN_IN_EXPIRED, type JobRunner, type JobRequest } from "./generation/runner";
export { managedIdentityAssertion, managedIdentityToken, clientAuthFields, credentialStatus, CredentialUnavailableError, type ClientCredential } from "./auth/credential";
export { OneDriveLedgerAdapter } from "./onedrive-store";
export { buildMinimalReport } from "./minimal-report";
export { loadDemoReport } from "./demo";

export function createStore(config: ServerConfig): LedgerStore {
  switch (config.store) {
    case "memory":
      return new MemoryLedgerStore();
    case "onedrive":
      if (!config.entra) throw new Error("WW_STORE=onedrive requires WW_AUTH=entra.");
      return new OneDriveLedgerAdapter(config.entra);
    default:
      return new FileLedgerStore(config.dataDir);
  }
}

export async function main(): Promise<void> {
  if (isSetupPending()) {
    const host = process.env.WW_HOST ?? "127.0.0.1";
    const port = Number(process.env.WW_PORT ?? process.env.PORT ?? 3978);
    const app = createSetupPendingApp();
    const httpServer = app.listen(port, host, () => {
      console.log(`WorkWrapped setup pending on http://${host}:${port} (WW_ENTRA_CLIENT_ID is not set yet).`);
      console.log("  Paste nextStepCommand from your Azure deployment Outputs into Azure Cloud Shell (>_).");
    });
    const shutdown = () => httpServer.close(() => process.exit(0));
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    return;
  }

  const config = loadConfig();
  const store = createStore(config);
  const verifier = config.auth === "entra" && config.entra ? createEntraTokenVerifier(config.entra) : undefined;
  const app = createHttpApp({ config, service: { store }, verifier });

  const httpServer = app.listen(config.port, config.host, async () => {
    const ui = (await isPlayerBuilt()) ? "built" : "NOT BUILT (run: pnpm --filter @workwrapped/mcp-server build:app)";
    console.log(
      config.hosted
        ? `WorkWrapped hosted service on http://${config.host}:${config.port} (web app only: no MCP endpoints, no server builds)`
        : `WorkWrapped MCP server on http://${config.host}:${config.port}/mcp`,
    );
    console.log(`  auth=${config.auth} store=${store.kind} public=${config.publicUrl} web=${config.webOrigin} ui=${ui}`);
    const credential = credentialLogLine(config);
    if (credential) console.log(credential);
    if (config.auth === "dev") console.log("  DEV MODE: every caller is the fixed dev user. Do not expose this server publicly.");
  });

  const shutdown = () => httpServer.close(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

const isEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
