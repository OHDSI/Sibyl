import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli')
mkdirSync('test-results', { recursive: true })
for (let attempt = 1; attempt <= 10; attempt++) {
  console.log('Cold notebook run ' + attempt + '/10')
  const result = spawnSync(process.execPath, [
    cli, 'test', 'editor-smoke', 'kernel-smoke', '--project=chromium',
    '--workers=1', '--retries=0', '--reporter=list', '--timeout=60000',
    '--output=test-results/cold-' + attempt,
  ], { env: { ...process.env, NOTEBOOK_COLD: '1' }, encoding: 'utf8' })
  if (result.error) throw result.error
  const log = result.stdout + result.stderr
  writeFileSync('test-results/cold-' + attempt + '.log', log)
  console.log(log)
  if (result.status !== 0) process.exit(result.status ?? 1)
  if (/optimized dependencies changed|new dependencies optimized:.*pyodide/i.test(log)) {
    throw new Error('Vite optimized dependencies again after starting the notebook')
  }
}
