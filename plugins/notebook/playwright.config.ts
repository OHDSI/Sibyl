import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.NOTEBOOK_PORT || 5173)
const baseURL = 'http://localhost:' + port
const cold = process.env.NOTEBOOK_COLD === '1'
const chromium = {
  ...devices['Desktop Chrome'],
  launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH },
}
const benchmarks = '**/*.benchmark.spec.ts'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', testIgnore: benchmarks, use: chromium },
    { name: 'firefox', testIgnore: benchmarks, use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', testIgnore: benchmarks, use: { ...devices['Desktop Safari'] } },
    { name: 'benchmark', testMatch: benchmarks, use: chromium },
  ],
  webServer: {
    command: 'npm run dev -- --port ' + port + ' --strictPort' + (cold ? ' --force' : ''),
    url: baseURL,
    reuseExistingServer: !process.env.CI && !cold,
    stdout: cold ? 'pipe' : 'ignore',
  },
})
