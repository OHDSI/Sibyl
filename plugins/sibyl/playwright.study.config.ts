import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: ['study.pw.ts', 'study-navigation.pw.ts'],
  timeout: 60000,
  expect: { timeout: 15000 },
  use: {
    baseURL: 'http://localhost:5176',
    trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH },
  },
  webServer: [{
    command: 'npm --prefix ../strategus run dev -- --port 5176 --strictPort',
    url: 'http://localhost:5176/tests/browser/editor.html',
  }, {
    command: 'npm --prefix ../studies run build:sibyl && npm --prefix ../strategus run build:sibyl && npm run dev -- --port 5177 --strictPort',
    url: 'http://localhost:5177',
    timeout: 120000,
  }],
})
