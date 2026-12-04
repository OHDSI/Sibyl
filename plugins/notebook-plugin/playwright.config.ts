import { defineConfig } from "@playwright/test";
import { E2E_PORT } from "./tests/e2e/host/port";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  use: {
    baseURL: process.env.SIBYL_URL ?? "http://localhost:5174",
    headless: true,
  },
  // Dev server for tests/e2e/results-exploration.spec.ts (plugin mounted by a test-only host
  // page). The notebook-crud spec does not use it: it is skipped unless NOTEBOOK_E2E=1 and
  // targets a running sibyl + trex at SIBYL_URL.
  webServer: {
    command: "npx vite --config tests/e2e/vite.e2e.config.ts",
    url: `http://127.0.0.1:${E2E_PORT}/tests/e2e/host/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
