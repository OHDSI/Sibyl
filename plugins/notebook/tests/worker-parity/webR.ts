import type { Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

const repo = 'https://repo.r-wasm.org/bin/emscripten/contrib/4.5/'
const packages = [
  { name: 'backports', version: '1.5.1', sha256: '6137d186e86962594710d2c43437be9ba92663f7673d836702421bddf9606888' },
  { name: 'checkmate', version: '2.3.4', sha256: '4bb73454187048f0c8b59d3056a00b2d42fd02ba68ee224823b984965645e047', imports: 'backports (>= 1.1.0), utils' },
  { name: 'jsonlite', version: '2.0.0', sha256: '7a1764890b93e67a40266f2976c9a859ce78915c5fdc97483a220df3cb4792e4' },
]
const headers = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' }

export async function serveWebR(page: Page) {
  const base = 'https://webr.r-wasm.org/v0.5.8/'
  await page.route(base + '**', route => {
    const name = route.request().url().slice(base.length)
    return route.fulfill({ path: 'node_modules/webr/dist/' + name, headers })
  })

  // Serve a minimal fixed repository index. WebR still installs and loads
  // the real binaries, including checkmate's dependency on backports.
  const index = packages.map(({ name, version, imports }) =>
    'Package: ' + name + '\nVersion: ' + version + (imports ? '\nImports: ' + imports : '') + '\n'
  ).join('\n')
  await page.route(repo + 'PACKAGES.rds', route => route.fulfill({ status: 404, headers }))
  await page.route(repo + 'PACKAGES.gz', route => route.fulfill({ body: gzipSync(index), headers }))
  for (const { name, version, sha256 } of packages) {
    const url = repo + name + '_' + version + '.tgz'
    const body = execFileSync('curl', ['-fsSL', '--max-time', '30', url], { maxBuffer: 5_000_000 })
    if (createHash('sha256').update(body).digest('hex') !== sha256) throw new Error('Checksum mismatch: ' + url)
    await page.route(url, route => route.fulfill({ body, headers }))
  }
}
