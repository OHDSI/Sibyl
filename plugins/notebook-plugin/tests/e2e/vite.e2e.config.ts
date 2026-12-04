// Dev server for the notebook e2e tests: the plugin's own vite config (aliases, the
// embedded rD2E / results R sources and schemas, COOP/COEP headers for WebR's
// SharedArrayBuffer channel) with a fixed port. The page under test is
// /tests/e2e/host/ (served from the plugin root so Tailwind scans the same sources
// as in production).
import { defineConfig, mergeConfig } from 'vite'
import base from '../../vite.config'
import { E2E_PORT } from './host/port'

export default defineConfig((env) =>
  mergeConfig(base(env), {
    server: { port: E2E_PORT, strictPort: true, host: '127.0.0.1', fs: { strict: false } },
    // Crawl the host page up front so vite does not discover dependencies mid-run and
    // reload the page under the test.
    optimizeDeps: { entries: ['tests/e2e/host/index.html'] },
  })
)
