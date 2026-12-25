import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createVuetify } from 'vuetify'
import { createMemoryHistory, createRouter } from 'vue-router'
import PluginContainer from '@/plugins/components/PluginContainer.vue'
import { generatePluginRoutes, validatePluginRoute } from '@/plugins/navigation/PluginRoutes'
import { pluginRegistry } from '@/plugins/core/PluginRegistry'
import { createHostMessageBus } from '@/plugins/messaging/HostMessageBus'
import type { AuthContext, PluginRegistration } from '@/models/PluginModels'

vi.mock('@/plugins/index', async () => import('@/plugins/core/PluginRegistry'))

const router = createRouter({
  history: createMemoryHistory(),
  routes: generatePluginRoutes(),
})
let app: App
let root: HTMLElement

function register(id: string) {
  pluginRegistry.registerPlugin({ id, menuItems: [] } as PluginRegistration, {} as AuthContext, createHostMessageBus(id))
  pluginRegistry.updatePluginState(id, 'loaded')
}

beforeEach(async () => {
  vi.useFakeTimers()
  await router.push('/plugins/first')
  root = document.createElement('div')
  app = createApp(PluginContainer).use(router).use(createVuetify())
  app.mount(root)
})

afterEach(() => {
  app.unmount()
  for (const plugin of pluginRegistry.getAllPlugins()) pluginRegistry.unregisterPlugin(plugin.registration.id)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('ignores a late registration after navigating and retries only the visible plugin', async () => {
  expect(root.textContent).toContain('Loading')
  register('second')
  await router.push('/plugins/second')
  register('first')
  await vi.advanceTimersByTimeAsync(200)
  pluginRegistry.setPluginError('first', new Error('old failure'))
  await nextTick()
  expect(root.querySelector('#plugin-second')).toBeTruthy()
  expect(root.querySelector('.plugin-overlay')).toBeNull()

  const retryPlugin = vi.fn()
  vi.stubGlobal('__pluginLoader', { retryPlugin })
  pluginRegistry.setPluginError('second', new Error('offline'))
  await nextTick()
  expect(root.querySelector('[role=alert]')?.textContent).toContain('offline')
  root.querySelector('button')!.click()
  expect(retryPlugin.mock.calls).toEqual([['second']])
  pluginRegistry.updatePluginState('second', 'loaded')
  await nextTick()
  expect(root.querySelector('.plugin-overlay')).toBeNull()
})

it('ends polling with an explicit missing-plugin message', async () => {
  await vi.advanceTimersByTimeAsync(2000)
  expect(root.textContent).toContain('Plugin first not found')
  expect(vi.getTimerCount()).toBe(0)
})

it('protects deep links and rejects menu routes owned by another plugin', () => {
  const path = '/plugins/first/design/12'
  const route = router.resolve(path)
  expect(route.meta.requiresAuth).toBe(true)
  expect(route.params.pluginId).toBe('first')
  expect(validatePluginRoute('first', path)).toBe(true)
  expect(validatePluginRoute('first', '/plugins/first-copy/')).toBe(false)
  register('second')
  pluginRegistry.getPlugin('second')!.registration.menuItems.push({ id: 'item', name: 'Other', route: path })
  expect(validatePluginRoute('first', path)).toBe(false)
})
