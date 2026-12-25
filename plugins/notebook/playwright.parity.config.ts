import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/worker-parity',
  testMatch: '**/*.pw.ts',
  workers: 1,
  forbidOnly: !!process.env.CI,
  timeout: 180_000,
  use: {
    baseURL: 'http://localhost:5189',
    trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH },
  },
  webServer: {
    command: 'npm run dev -- --port 5189 --strictPort',
    url: 'http://localhost:5189',
  },
})
