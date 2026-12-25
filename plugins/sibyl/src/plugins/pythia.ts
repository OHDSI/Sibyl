import { shallowRef } from 'vue'
import type { FabMount, PluginManifest } from '@/models/PluginModels'

export const PYTHIA_ID = 'pythia-plugin'

interface PythiaConfig {
  fab: FabMount
  entryPoint: string
  stylesheet: string
  chatEndpoint: string
  permission: string
}

export const pythiaConfig = shallowRef<PythiaConfig>()

// Only deploy local bundles. Reject URL authorities, query strings and
// traversal rather than handing credentials to a configurable remote service.
function localPath(value: unknown): value is string {
  return typeof value === 'string' && /^\/[\w.-]+(?:\/[\w.-]+)*$/.test(value)
    && !value.split('/').some(part => part === '.' || part === '..')
}

export function configurePythia(manifest: PluginManifest) {
  const entry = manifest.plugins.find(plugin => plugin.id === PYTHIA_ID)
  const fab = entry?.fabMounts?.find(item => item.id === 'pythia.fab')
  const conditions = entry?.activationConditions
  const permission = conditions?.permission === undefined ? 'admin' : conditions.permission
  const chatEndpoint = conditions?.chatEndpoint === undefined ? '/trex/pythia/chat' : conditions.chatEndpoint
  const entryPoint = entry?.entryPoint.startsWith('/') ? entry.entryPoint
    : `${import.meta.env.BASE_URL}plugins/${entry?.entryPoint ?? ''}`

  const stylesheet = entryPoint.replace(/index\.system\.js$/, 'style.css').replace(/\.js$/, '.css')
  pythiaConfig.value = fab && !entry?.menuItems.length && localPath(entryPoint) && entryPoint.endsWith('.js')
    && localPath(chatEndpoint) && typeof permission === 'string' && permission.trim()
    ? { fab, entryPoint, stylesheet, chatEndpoint, permission }
    : undefined
}
