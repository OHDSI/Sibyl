import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

function compose(enabled) {
  const args = ['compose', '-f', 'docker-compose.yml']
  if (enabled) args.push('-f', 'docker-compose.pythia.yml')
  return JSON.parse(execFileSync('docker', [...args, 'config', '--format', 'json'], {
    env: { ...process.env, PYTHIA_MODEL: 'openai/example', OPENAI_API_KEY: 'synthetic-test-token' },
  })).services
}

test('default stack stays independent of the model provider', () => {
  const services = compose(false)
  assert.equal(services['trex-server'].image, 'sibyl-trex:local')
  assert.ok(!JSON.stringify(services).includes('synthetic-test-token'))
  assert.equal(services['trex-data'].build.target, undefined)
})

test('agent and data node share an image and only the serving node receives credentials', () => {
  const services = compose(true)
  const data = services['trex-data']
  const server = services['trex-server']
  assert.equal(data.build.target, 'sibyl-pythia')
  assert.equal(data.build.args.TREX_IMAGE, services['trex-init'].image)
  assert.equal(data.image, server.image)
  assert.equal(server.environment.TREX_AGENTS_DEFAULT_MODEL, 'openai/example')
  assert.equal(server.environment.PYTHIA_BLOCK_PATIENT_DATA, 'true')
  assert.equal(server.environment.OPENAI_API_KEY, 'synthetic-test-token')
  delete services['trex-server']
  assert.ok(!JSON.stringify(services).includes('synthetic-test-token'))
})

test('packaged Pythia assets match the signed-in shell and TREX agent', () => {
  const root = process.env.PYTHIA_ASSETS
  assert.ok(root, 'Provide PYTHIA_ASSETS from the pythia-assets Docker target')
  const json = path => JSON.parse(readFileSync(join(root, path)))
  const pkg = json('pythia/package.json')
  const [agent] = pkg.trex.agents
  assert.equal(agent.env.PYTHIA_BLOCK_PATIENT_DATA, 'true')
  assert.equal(pkg.name, '@ohdsi/pythia-agent')
  const { plugins } = json('sibyl/dist/config/plugins.json')
  const { plugins: original } = JSON.parse(readFileSync('plugins/sibyl/public/config/plugins.json'))
  const registration = plugins.pop()
  assert.deepEqual(plugins, original)
  assert.equal(registration.id, 'pythia-plugin')
  assert.equal(registration.activationConditions.chatEndpoint, '/plugins/ohdsi/' + agent.name + '/chat')
  assert.equal(registration.activationConditions.permission, 'user')
  assert.equal(registration.fabMounts[0].id, 'pythia.fab')
  for (const file of ['sibyl/dist/plugins/' + registration.entryPoint,
    'sibyl/dist/plugins/pythia-plugin/style.css', 'pythia/agent/tools/_build/tools.js',
    'pythia/agent/dynamic-tools.ts']) assert.ok(existsSync(join(root, file)), file)
  assert.match(readFileSync(join(root, 'pythia/agent/instructions.md'), 'utf8'), /sibyl_get_study/)
})
