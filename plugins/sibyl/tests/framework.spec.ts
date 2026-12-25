import { afterEach, expect, it, vi } from 'vitest'
import type { AuthContext } from '@/models/PluginModels'

const spa = vi.hoisted(() => ({ registerApplication: vi.fn(), start: vi.fn(),
  getAppStatus: vi.fn(), getAppNames: vi.fn(), triggerAppChange: vi.fn() }))
vi.mock('single-spa', () => spa)
vi.mock('@/plugins/core/PluginIsolation', () => ({ setupPluginIsolation: vi.fn() }))

afterEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, '__pluginLoader')
  Reflect.deleteProperty(window, '__pluginRegistry')
})

it('registers each manifest entry once before starting single-spa', async () => {
  vi.useFakeTimers()
  const plugins = ['alpha', 'beta'].map(id => ({
    id, name: id, version: '1.0.0', entryPoint: id + '/index.system.js', menuItems: [],
  }))
  const request = vi.fn().mockResolvedValue(Response.json({ version: '1.0', plugins }))
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('System', { import: vi.fn().mockResolvedValue({
    bootstrap: vi.fn(), mount: vi.fn(), unmount: vi.fn(),
  }) })
  const framework = await import('@/plugins')
  const auth = { token: 'fixture' } as AuthContext
  await framework.initializePluginFramework(auth)
  await framework.initializePluginFramework(auth)
  expect(request).toHaveBeenCalledOnce()
  expect(framework.getPluginRegistry().getAllPlugins().map(p => p.state)).toEqual(['loaded', 'loaded'])
  expect(spa.registerApplication.mock.calls.map(([config]) => config.name)).toEqual(['alpha', 'beta'])
  expect(spa.start).toHaveBeenCalledOnce()
  expect(window.__pluginLoader).toBe(framework.getPluginLoader())
  vi.advanceTimersByTime(100)
  expect(spa.triggerAppChange).toHaveBeenCalledOnce()
})

it.each([404, 503])('keeps the shell available without plugins on HTTP %i', async status => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status })))
  const framework = await import('@/plugins')
  await framework.initializePluginFramework({} as AuthContext)
  expect(framework.getPluginLoader()).toBeNull()
  expect(framework.getPluginRegistry().getAllPlugins()).toEqual([])
  expect(spa.start).not.toHaveBeenCalled()
})

it('keeps Pythia out of routed plugins and defers importing the parcel', async () => {
  const entry = {
    id: 'pythia-plugin', name: 'Pythia', version: '0.1.0', entryPoint: 'pythia-plugin/index.system.js',
    menuItems: [], fabMounts: [{ id: 'pythia.fab', icon: 'mdi-chat', label: 'Assistant' }],
  }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ version: '1.0', plugins: [entry] })))
  const load = vi.fn()
  vi.stubGlobal('System', { import: load })
  const framework = await import('@/plugins')
  const { pythiaConfig } = await import('@/plugins/pythia')
  await framework.initializePluginFramework({} as AuthContext)
  expect(pythiaConfig.value?.permission).toBe('admin')
  expect(framework.getPluginRegistry().hasPlugin(entry.id)).toBe(false)
  expect(load).not.toHaveBeenCalled()
  expect(spa.registerApplication).not.toHaveBeenCalled()
})
