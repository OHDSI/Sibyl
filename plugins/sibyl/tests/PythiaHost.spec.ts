import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import { useAuthStore } from '@/stores/auth'
import { configurePythia, pythiaConfig } from '@/plugins/pythia'
import PythiaHost from '@/plugins/components/PythiaHost.vue'
import type { PluginRegistration } from '@/models/PluginModels'

const mount = vi.hoisted(() => vi.fn())
vi.mock('single-spa', () => ({ mountRootParcel: mount }))

const pythia: PluginRegistration = {
  id: 'pythia-plugin', name: 'Pythia', version: '0.1.0', menuItems: [],
  entryPoint: 'pythia-plugin/index.system.js',
  fabMounts: [{ id: 'pythia.fab', icon: 'mdi-chat', label: 'Study assistant' }],
}

const load = vi.fn()
const unmount = vi.fn()
const fab = () => document.querySelector<HTMLButtonElement>('#sibyl-pythia-fab')
const open = () => window.dispatchEvent(new Event('sibyl:pythia-open'))
const configure = (...plugins: PluginRegistration[]) => configurePythia({ version: '1.0', plugins })
function study(studySession?: string) {
  window.__pythiaClientTools = { studySession }
  window.dispatchEvent(new Event('sibyl:context'))
}

let app: App
let auth: ReturnType<typeof useAuthStore>
beforeEach(() => {
  vi.stubGlobal('visualViewport', undefined)
  vi.stubGlobal('System', { import: load.mockReset().mockResolvedValue({}) })
  mount.mockReset().mockImplementation(() => ({
    mountPromise: Promise.resolve(), unmount: unmount.mockResolvedValue(undefined),
  }))
  unmount.mockClear()
  const pinia = createPinia()
  setActivePinia(pinia)
  auth = useAuthStore()
  auth.session = { access_token: 'valid', refresh_token: 'refresh', expires_at: Math.floor(Date.now() / 1000) + 3600 }
  auth.user = { id: 'u', email: 'user@example.com', app_metadata: { trex_role: 'admin' } }
  app = createApp(PythiaHost).use(pinia).use(createVuetify())
  app.mount(document.createElement('div'))
})

afterEach(() => {
  app.unmount()
  configure()
  delete window.__pythiaClientTools
  delete window.__sibylPythiaEnabled
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('requires explicit configuration, permission and an active editor before importing any code', async () => {
  auth.user!.app_metadata!.trex_role = 'user'
  study('active')
  open()
  expect(window.__sibylPythiaEnabled).toBeFalsy()
  configure(pythia)
  open()
  expect(window.__sibylPythiaEnabled).toBeFalsy()
  study()
  configure({ ...pythia, activationConditions: { permission: 'user' } })
  expect(window.__sibylPythiaEnabled).toBe(true)
  open()
  await nextTick()
  expect(fab()).toBeNull()
  expect(load).not.toHaveBeenCalled()
  study('allowed')
  await nextTick()
  expect(fab()?.getAttribute('aria-label')).toBe('Study assistant')
  expect(load).not.toHaveBeenCalled()
})

it.each([
  { entryPoint: '//remote/pythia.js' },
  { entryPoint: 'https://remote/pythia.js' },
  { entryPoint: '../other.js' },
  { fabMounts: [] },
  { activationConditions: { permission: '' } },
  { activationConditions: { permission: false } },
  { activationConditions: { chatEndpoint: '//remote/chat' } },
  { activationConditions: { chatEndpoint: '/path/../chat' } },
  { activationConditions: { chatEndpoint: '/\\remote/chat' } },
])('rejects unsafe or incomplete registration %j', bad => {
  configure({ ...pythia, ...bad })
  expect(pythiaConfig.value).toBeUndefined()
  expect(window.__sibylPythiaEnabled).toBeFalsy()
})

it('mounts one parcel, limits bus context, and revokes the token on permission loss', async () => {
  configure(pythia)
  study('active')
  await nextTick()
  fab()!.click()
  open()
  await vi.waitFor(() => expect(mount).toHaveBeenCalledOnce())
  expect(load).toHaveBeenCalledWith('/plugins/pythia-plugin/index.system.js')
  expect(document.head.querySelector('link[href="/plugins/pythia-plugin/style.css"]')).toBeTruthy()
  const props = mount.mock.calls[0]![1]
  expect(props.chatEndpoint).toBe('/trex/pythia/chat')
  expect(await props.getToken()).toBe('valid')
  expect(await props.messageBus.request('app.getContext')).toEqual({ sourceKey: null, cohort: null })
  await expect(props.messageBus.request('patient.read')).rejects.toThrow()
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Close assistant')
  auth.user!.app_metadata!.trex_role = 'user'
  expect(window.__sibylPythiaEnabled).toBe(false)
  expect(await props.getToken()).toBe('')
  expect(document.head.querySelector('link[href="/plugins/pythia-plugin/style.css"]')).toBeNull()
  await nextTick()
  expect(fab()).toBeNull()
  expect(unmount).toHaveBeenCalledOnce()
})

it('preserves chat when collapsed, restores focus and disposes on switching studies', async () => {
  configure({ ...pythia, entryPoint: '/local/chat.js', activationConditions: { chatEndpoint: '/other/chat' } })
  study('one')
  open()
  await vi.waitFor(() => expect(mount).toHaveBeenCalledOnce())
  expect(load).toHaveBeenCalledWith('/local/chat.js')
  expect(mount.mock.calls[0]![1].chatEndpoint).toBe('/other/chat')
  expect(mount.mock.calls[0]![1].hostMode).toBe('sibyl')
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await nextTick()
  expect(document.activeElement).toBe(fab())
  expect(unmount).not.toHaveBeenCalled()
  const panel = document.querySelector<HTMLElement>('[role="dialog"]')!
  expect(panel.style.display).toBe('none')
  open()
  await nextTick()
  expect(panel.style.display).not.toBe('none')
  expect(mount).toHaveBeenCalledOnce()
  study('two')
  await nextTick()
  expect(unmount).toHaveBeenCalledOnce()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  study()
  await nextTick()
  expect(fab()).toBeNull()
})

it('discards a late import after logout and never forwards credentials', async () => {
  const pending = Promise.withResolvers<unknown>()
  load.mockReturnValueOnce(pending.promise)
  configure(pythia)
  study('one')
  open()
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce())
  auth.session = null
  expect(window.__sibylPythiaEnabled).toBe(false)
  pending.resolve({})
  await nextTick()
  expect(mount).not.toHaveBeenCalled()
})

it('unmounts a late parcel when the manifest disables Pythia', async () => {
  const pending = Promise.withResolvers<void>()
  mount.mockReturnValueOnce({ mountPromise: pending.promise, unmount })
  configure(pythia)
  study('one')
  open()
  await vi.waitFor(() => expect(mount).toHaveBeenCalledOnce())
  configure()
  expect(window.__sibylPythiaEnabled).toBe(false)
  pending.resolve()
  await vi.waitFor(() => expect(unmount).toHaveBeenCalledOnce())
})

it('expires even while idle and notifies the editor of capability loss', () => {
  vi.useFakeTimers()
  auth.session!.expires_at = Math.floor(Date.now() / 1000) + 120
  const changes: boolean[] = []
  const observe = (event: Event) => changes.push((event as CustomEvent).detail)
  window.addEventListener('sibyl:pythia-enabled', observe)
  try {
    configure(pythia)
    vi.advanceTimersByTime(3600_000)
    expect(changes).toEqual([true, false])
    expect(window.__sibylPythiaEnabled).toBe(false)
  } finally {
    window.removeEventListener('sibyl:pythia-enabled', observe)
  }
})

it('lets the user retry a failed import without exposing error details', async () => {
  load.mockRejectedValueOnce(new Error('private server response'))
  configure(pythia)
  study('one')
  open()
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeTruthy())
  expect(document.body.textContent).not.toContain('private server response')
  document.querySelector<HTMLButtonElement>('[role="alert"] button')!.click()
  await vi.waitFor(() => expect(mount).toHaveBeenCalledOnce())
  document.querySelector<HTMLButtonElement>('[aria-label="Close assistant"]')!.click()
  await nextTick()
  expect(fab()?.getAttribute('aria-expanded')).toBe('false')
  study()
  await nextTick()
  expect(unmount).toHaveBeenCalledOnce()
})
