import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  reporter: [["list"]],
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173", trace: "retain-on-failure" },
  webServer: process.env.E2E_BASE_URL ? undefined : [
    {
      command: "pnpm --filter @workwrapped/web dev",
      url: "http://localhost:5173",
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      // Sign-in enabled with a fake app registration; e2e/signin-journey.spec.ts stubs Entra ID and Graph.
      command: "pnpm --filter @workwrapped/web dev --port 5174 --bypass-lock",
      url: "http://localhost:5174",
      reuseExistingServer: false,
      timeout: 120_000,
      env: { VITE_WW_CLIENT_ID: "0e2e0000-0000-4000-8000-0000000c11e7", VITE_WW_TENANT_ID: "0e2e0000-0000-4000-8000-00000007e4a7", VITE_WW_ENABLE_COPILOT_APIS: "false" },
    },
  ],
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});
