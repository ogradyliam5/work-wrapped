import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.{ts,tsx}", "apps/*/src/**/*.test.{ts,tsx}", "infra/**/*.test.ts"],
    environment: "node",
    testTimeout: 20000,
  },
});
