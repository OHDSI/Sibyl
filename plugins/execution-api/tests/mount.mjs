import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { executionClient } from '../../../packages/study-package/src/index.ts'

// Use the production bundle with no parent directory for relative imports.
// The mock supplies only the TREX runner boundary and verified identity.
test('the browser reaches the authenticated, self-contained execution worker', async t => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url)))
  const [scope] = manifest.name.split('/')
  assert.equal(scope, '@ohdsi')
  const [mount] = manifest.trex.functions.api
  const prefix = '/plugins/' + scope.slice(1) + mount.source
  const source = await readFile(new URL('../dist' + mount.function + '/index.ts', import.meta.url))
  let handle
  const settings = {
    SIBYL_EXECUTION_MODE: 'designer',
    SIBYL_DATASETS: JSON.stringify([{ id: 'test', name: 'Synthetic', users: ['owner'] }]),
  }
  globalThis.Deno = {
    env: { get: key => settings[key] },
    serve: fn => { handle = fn },
  }
  t.after(() => { delete globalThis.Deno })
  await import('data:text/javascript;base64,' + source.toString('base64'))
  assert.equal(typeof handle, 'function')
  const url = 'http://trex' + prefix + '/capabilities'
  assert.equal((await handle(new Request(url))).status, 401)
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, prefix + '/capabilities')
    const request = new Request('http://trex' + path, init)
    assert.equal(request.headers.has('x-user-id'), false)
    assert.equal(request.headers.get('authorization'), 'Bearer synthetic')
    request.headers.set('x-user-id', 'owner')
    return handle(request)
  })
  const client = executionClient(() => ({ authorization: 'Bearer synthetic' }))
  const result = await client.capabilities()
  assert.equal(result.mode, 'designer')
  assert.deepEqual(result.datasets, [{ id: 'test', name: 'Synthetic' }])
})
