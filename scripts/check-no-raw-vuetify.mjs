#!/usr/bin/env node
// Run from repository root after npm ci --prefix scripts/atlas.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { inspect, dependencies } from './atlas/controls.mjs'

const read = path => readFileSync(path, 'utf8')
const json = path => JSON.parse(read(path))
const version = json('plugins/sibyl/package-lock.json').packages['node_modules/@ohdsi/atlas-ui'].version
const packages = ['central/web', ...readdirSync('plugins').map(name => 'plugins/' + name)]
const failures = []

console.log('## Atlas component adoption\n')
console.log('Shared @ohdsi/atlas-ui version ' + version + '\n')
console.log('| Package | Atlas tags | Allowed exceptions | Violations | Color literals |')
console.log('| --- | ---: | ---: | ---: | ---: |')
for (const pkg of packages) {
  const files = []
  for (const root of [pkg + '/src', pkg + '/example/src']) {
    if (!existsSync(root)) continue
    for (const file of readdirSync(root, { recursive: true })) {
      if (file.endsWith('.vue')) files.push(root + '/' + file)
    }
  }
  if (!files.length) continue
  const results = files.map(file => inspect(file, read(file)))
  const issues = dependencies(pkg, json(pkg + '/package.json'), json(pkg + '/package-lock.json'), version)
  issues.push(...results.flatMap(r => r.violations))
  failures.push(...issues)
  const atlas = results.reduce((n, r) => n + r.atlas, 0)
  const allowed = results.flatMap(r => r.exceptions).length
  const colors = results.reduce((n, r) => n + r.colors, 0)
  console.log('| ' + [pkg, atlas, allowed, issues.length, colors].join(' | ') + ' |')
}
console.log('\nCounts are static Vue template occurrences. Color literals in styles are advisory.')
if (failures.length) {
  for (const issue of failures) console.log('- ' + issue)
  process.exitCode = 1
}
