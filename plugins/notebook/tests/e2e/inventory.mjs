// Compare the checked-in browser inventory to Playwright discovery. A spec can
// exist on disk but still be omitted by a project filter, or contain no tests.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'

const projects = {
  'cell-management.spec.ts': 'chromium',
  'editor-smoke.spec.ts': 'chromium',
  'kernel-smoke.spec.ts': 'chromium',
  'notebook-workflow.spec.ts': 'chromium',
  'success-criteria.spec.ts': 'chromium',
  'performance.benchmark.spec.ts': 'benchmark',
}
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli')
const report = JSON.parse(execFileSync(process.execPath, [
  cli, 'test', '--list', '--project=chromium', '--project=benchmark', '--reporter=json',
], { encoding: 'utf8' }))
const discovered = new Map()
function visit(suite) {
  for (const spec of suite.specs) {
    for (const test of spec.tests) {
      const key = test.projectName + '/' + spec.file
      discovered.set(key, (discovered.get(key) ?? 0) + 1)
    }
  }
  for (const group of suite.suites ?? []) visit(group)
}
for (const suite of report.suites) visit(suite)

const files = readdirSync(new URL('.', import.meta.url), { recursive: true })
  .filter(file => /\.(spec|test)\.[cm]?[jt]sx?$/.test(file))
for (const file of files) {
  if (!projects[file]) throw new Error('Assign a notebook CI job to ' + file)
}
for (const [file, project] of Object.entries(projects)) {
  const key = project + '/' + file
  if (!discovered.has(key)) throw new Error('No browser tests discovered for ' + key)
  console.log(key, discovered.get(key))
  discovered.delete(key)
}
if (discovered.size) throw new Error('Unexpected browser assignments: ' + [...discovered.keys()].join(', '))
