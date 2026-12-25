import { afterEach, expect, it, vi } from 'vitest'
import { PluginRegistry } from '@/plugins/core/PluginRegistry'
import { createHostMessageBus, setupGlobalMessageHandler } from '@/plugins/messaging/HostMessageBus'
import type { AuthContext, PluginRegistration } from '@/models/PluginModels'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('isolates requests by plugin and expires unanswered calls', async () => {
  vi.useFakeTimers()
  const first = createHostMessageBus('first')
  const second = createHostMessageBus('second')
  const ids: string[] = []
  const record = (e: Event) => ids.push((e as CustomEvent).detail.callbackId)
  window.addEventListener('plugin-message', record)
  try {
    const result = first.request('save', {})
    const failed = second.request('save', {})
    const timeout = first.request('load', {})
    second.handleResponse(ids[0], 'unrelated')
    second.handleResponse(ids[1], null, new Error('denied'))
    first.handleResponse(ids[0], 'saved')
    await expect(result).resolves.toBe('saved')
    await expect(failed).rejects.toThrow('denied')
    vi.advanceTimersByTime(30000)
    await expect(timeout).rejects.toThrow('Request timeout for load')
  } finally {
    window.removeEventListener('plugin-message', record)
  }
})

it('delivers messages only to active subscribers', () => {
  const bus = createHostMessageBus('events')
  const listener = vi.fn()
  const stop = bus.subscribe('change', listener)
  bus.handleIncomingMessage('change', 1)
  stop()
  stop()
  bus.handleIncomingMessage('change', 2)
  expect(listener.mock.calls).toEqual([[1]])
})

it('routes host navigation, notifications and data responses', async () => {
  vi.useFakeTimers()
  const router = { push: vi.fn(), back: vi.fn() }
  const show = vi.fn()
  const listen = vi.spyOn(window, 'addEventListener')
  setupGlobalMessageHandler(router, { show })
  const bus = createHostMessageBus('studies')
  try {
    bus.send('navigation:request', { path: '/study' })
    bus.send('navigation:back', {})
    bus.send('notification:show', { text: 'saved' })
    expect(router.push).toHaveBeenCalledWith('/study')
    expect(router.back).toHaveBeenCalledOnce()
    expect(show).toHaveBeenCalledWith({ text: 'saved' })
    await expect(bus.request('data:request', {})).resolves.toEqual({ success: true, data: {} })
  } finally {
    window.removeEventListener('plugin-message', listen.mock.calls[0][1])
  }
})

it('tracks failures and drops stale observers when a plugin is replaced', () => {
  const registry = new PluginRegistry()
  const change = vi.fn()
  const state = vi.fn()
  const off = registry.onPluginChange(change)
  const fab = { id: 'create' }
  const register = () => registry.registerPlugin(
    { id: 'editor', fabMounts: [fab] } as PluginRegistration,
    {} as AuthContext,
    createHostMessageBus('editor')
  )
  const plugin = register()
  expect(register).toThrow('already registered')
  expect(registry.getFabPlugins('create')).toEqual([{ pluginId: 'editor', fab }])
  expect(registry.getFabPlugins('other')).toEqual([])
  registry.onStateChange('editor', state)
  registry.updatePluginState('editor', 'loading')
  registry.setPluginError('editor', new Error('offline'), false)
  expect(registry.getFailedPlugins()).toEqual([plugin])
  expect(plugin.error).toMatchObject({ message: 'offline', recoverable: false })
  registry.unregisterPlugin('editor')
  expect(registry.getAllPlugins()).toEqual([])
  off()
  register()
  registry.updatePluginState('editor', 'loading')
  expect(registry.getFailedPlugins()).toEqual([])
  expect(change.mock.calls).toEqual([['added', 'editor'], ['removed', 'editor']])
  expect(state.mock.calls).toEqual([['not-loaded'], ['loading'], ['error']])
})
