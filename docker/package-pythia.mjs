// Build-time only. Package the parcel and its matching, precompiled TREX agent
// from one immutable source revision. Never copy deployment credentials.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const json = path => JSON.parse(readFileSync(path, 'utf8'))
function write(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
}

export function stage(source, manifestPath, output) {
  const manifest = json(manifestPath)
  const agent = join(source, 'agent/plugin')
  const pkg = json(join(agent, 'package.json'))
  const parcel = json(join(source, 'package.json'))
  const entry = pkg.trex?.agents?.[0]
  if (pkg.name !== '@ohdsi/pythia-agent' || pkg.trex.agents.length !== 1 ||
      entry?.name !== 'pythia' || entry.dir !== 'agent' || parcel.name !== '@ohdsi/pythia-plugin') {
    throw Error('Unexpected Pythia package or mount')
  }
  for (const file of ['dist/index.system.js', 'dist/style.css', 'agent/plugin/agent/instructions.md',
    'agent/plugin/agent/dynamic-tools.ts', 'agent/plugin/agent/tools/_build/tools.js']) {
    if (!existsSync(join(source, file))) throw Error('Missing Pythia asset ' + file)
  }
  if (manifest.plugins.some(p => p.id === 'pythia-plugin' || p.fabMounts?.some(f => f.id === 'pythia.fab'))) {
    throw Error('Pythia already registered')
  }
  // Trusted @ohdsi agent mounts are authenticated by TREX. Match that
  // signed-in user policy in the shell. No WebAPI prefix on standalone TREX.
  manifest.plugins.push({
    id: 'pythia-plugin', name: 'Pythia', version: parcel.version,
    entryPoint: 'pythia-plugin/index.system.js', menuItems: [],
    fabMounts: [{ id: 'pythia.fab', label: 'Study assistant',
      icon: 'mdi-chat-processing-outline', position: 'bottom-right' }],
    activationConditions: { permission: 'user', chatEndpoint: '/plugins/ohdsi/pythia/chat' },
    metadata: { author: 'OHDSI', description: 'Study design assistant' },
  })
  // Restrict the packaged agent even when a client omits editor metadata.
  entry.env.PYTHIA_BLOCK_PATIENT_DATA = 'true'
  const dist = join(output, 'sibyl/dist')
  mkdirSync(join(dist, 'config'), { recursive: true })
  cpSync(join(source, 'dist'), join(dist, 'plugins/pythia-plugin'), { recursive: true })
  write(join(dist, 'config/plugins.json'), manifest)
  cpSync(join(agent, 'agent'), join(output, 'pythia/agent'), { recursive: true })
  write(join(output, 'pythia/package.json'), pkg)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  stage(...process.argv.slice(2))
}
