import express, { type Express, type Request, type Response } from "express";
import { SERVER_INFO } from "./server";
import { securityHeaders } from "./web";

/**
 * True after an Azure portal deployment (`infra/portal.json`) before `nextStepCommand` has run in
 * Cloud Shell to create the Microsoft Entra app registration and set WW_ENTRA_CLIENT_ID.
 *
 * Starting in this fail-closed holding state instead of exiting with code 1 prevents App Service
 * Free (F1) from crash-looping and burning its 60 daily CPU minutes into HTTP 403 QuotaExceeded,
 * and shows the admin clear instructions when they open the app's URL.
 */
export function isSetupPending(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WW_AUTH === "entra" && !(env.WW_ENTRA_CLIENT_ID ?? "").trim();
}

const SETUP_PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>WorkWrapped — Finish setup</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      line-height: 1.6;
      background: #0d1025;
      color: #eef1ff;
      display: grid;
      place-items: center;
      min-height: 100vh;
      padding: 24px;
    }
    main {
      max-width: 640px;
      background: #171b38;
      border: 1px solid #2b3263;
      border-radius: 16px;
      padding: 32px;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.35);
    }
    .badge {
      display: inline-block;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: #93c5fd;
      background: rgba(59, 130, 246, 0.16);
      border: 1px solid rgba(147, 197, 253, 0.3);
      padding: 4px 10px;
      border-radius: 999px;
      margin-bottom: 12px;
    }
    h1 { margin: 0 0 12px; font-size: 26px; line-height: 1.25; }
    p { margin: 0 0 16px; color: #c7d0f4; }
    ol { margin: 0 0 20px; padding-left: 22px; }
    li { margin-bottom: 12px; color: #e2e8ff; }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.92em;
      background: rgba(255, 255, 255, 0.08);
      padding: 2px 6px;
      border-radius: 5px;
      color: #ffffff;
    }
    .note {
      font-size: 14px;
      color: #a5b4fc;
      border-top: 1px solid #2b3263;
      padding-top: 16px;
      margin-top: 20px;
      margin-bottom: 0;
    }
  </style>
</head>
<body>
  <main>
    <span class="badge">One step left</span>
    <h1>WorkWrapped is deployed to Azure</h1>
    <p>
      Your App Service is running, but Microsoft Entra sign-in hasn&rsquo;t been connected yet
      (the Azure portal cannot create Microsoft Graph app registrations directly).
    </p>
    <ol>
      <li>In the Azure portal, open your deployment&rsquo;s <strong>Outputs</strong> tab and copy <code>nextStepCommand</code>.</li>
      <li>Click the <strong>Cloud Shell</strong> (<code>&gt;_</code>) icon in the top bar of the Azure portal (PowerShell) and paste the command.</li>
      <li>Open the <code>adminConsentUrl</code> it prints to approve Microsoft Graph permissions, then refresh this page.</li>
    </ol>
    <p class="note">
      No user data or API endpoints are active until Microsoft Entra setup is complete.
    </p>
  </main>
</body>
</html>
`;

/** Fail-closed holding server shown until WW_ENTRA_CLIENT_ID is configured. */
export function createSetupPendingApp(): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeaders);

  app.get(["/healthz", "/health"], (_req: Request, res: Response) => {
    res.json({ status: "ok", setupPending: true, name: SERVER_INFO.name, version: SERVER_INFO.version });
  });

  const pendingJson = (_req: Request, res: Response) => {
    res
      .status(503)
      .set("Cache-Control", "no-store")
      .json({
        error: "setup_pending",
        message: "Finish Microsoft Entra setup by pasting nextStepCommand from your Azure deployment Outputs into Azure Cloud Shell.",
      });
  };

  app.get("/config.json", pendingJson);
  app.get("/teams-app.zip", (_req: Request, res: Response) => {
    res
      .status(503)
      .set("Cache-Control", "no-store")
      .type("text/plain")
      .send("Finish Microsoft Entra setup first by pasting nextStepCommand from your Azure deployment Outputs into Azure Cloud Shell.");
  });

  app.use((req: Request, res: Response) => {
    if (/^\/(mcp|api|\.well-known)(\/|$)/.test(req.path)) {
      pendingJson(req, res);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      pendingJson(req, res);
      return;
    }
    res.status(200).set("Cache-Control", "no-store").type("text/html; charset=utf-8").send(SETUP_PAGE_HTML);
  });

  return app;
}
