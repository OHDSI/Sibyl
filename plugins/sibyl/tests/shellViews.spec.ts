import Home from '@/views/HomeView.vue'
import { setupPluginIsolation } from '@/plugins/core/PluginIsolation'
import SettingsPanel from '@/components/SettingsPanel.vue'
import { VApp } from 'vuetify/components'
import { h } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App, type Component } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import { router } from '@/router'
import Login from '@/views/LoginView.vue'
import NavBar from '@/components/NavBar.vue'
import Environments from '@/components/settings/EnvironmentsSection.vue'
import NetworkSite from '@/components/settings/NetworkSiteSection.vue'
import WebApi from '@/components/settings/WebApiSection.vue'
import { useAuthStore } from '@/stores/auth'
import { useSettingsStore } from '@/stores/settings'
import { useSignupStore } from '@/stores/signup'
import { useEnvsStore } from '@/stores/envs'
import { useUiStore } from '@/stores/ui'
import { pluginRegistry } from '@/plugins/core/PluginRegistry'
import { createHostMessageBus } from '@/plugins/messaging/HostMessageBus'

let app: App
let root: HTMLElement
let pinia: ReturnType<typeof createPinia>

beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  vi.stubGlobal('visualViewport', undefined)
  root = document.createElement('div')
  document.body.appendChild(root)
})

afterEach(() => {
  app?.unmount()
  root.remove()
  pluginRegistry.unregisterPlugin('design')
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function render(component: Component) {
  app = createApp(component)
  app.use(pinia).use(router).use(createVuetify())
  app.mount(root)
  await nextTick()
}

const element = (id: string) => root.querySelector<HTMLElement>('[data-test="' + id + '"]')!
const field = (id: string) => element(id).querySelector('input')!
function fill(id: string, value: string) {
  field(id).value = value
  field(id).dispatchEvent(new Event('input', { bubbles: true }))
}
function submit() {
  root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

it('returns to the original deep link after a failed login and retry', async () => {
  const auth = useAuthStore()
  const login = vi.spyOn(auth, 'login').mockRejectedValueOnce(new Error('Invalid credentials'))
    .mockImplementationOnce(async () => {
      auth.session = { access_token: 'test', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600 }
    })
  const path = '/plugins/design/?study=one'
  await router.push(path)
  expect(router.currentRoute.value.query.redirect).toBe(path)
  await render(Login)
  fill('login-email', 'demo@example.org')
  fill('login-password', 'fixture')
  submit()
  await vi.waitFor(() => expect(element('login-error')?.textContent).toContain('Invalid credentials'))
  expect(login).toHaveBeenCalledWith('demo@example.org', 'fixture')
  submit()
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(path))
  await router.push('/login')
  expect(router.currentRoute.value.path).toBe('/')
})

it('refreshes navigation after registration and opens settings', async () => {
  await render(NavBar)
  expect(element('nav-empty')).toBeTruthy()
  pluginRegistry.registerPlugin({
    name: 'Design', id: 'design', version: '1.0.0', entryPoint: 'index.js',
    menuItems: [{ id: 'home', name: 'Design studies', route: '/plugins/design/' }],
  }, useAuthStore().authContext, createHostMessageBus('design'))
  await nextTick()
  expect(element('nav-design').getAttribute('href')).toBe('/plugins/design/')
  expect(element('nav-empty')).toBeNull()
  element('nav-settings').click()
  expect(useUiStore().settingsOpen).toBe(true)
  pluginRegistry.unregisterPlugin('design')
  await nextTick()
  expect(element('nav-empty')).toBeTruthy()
})

it('keeps provisioning input after errors and clears it on success', async () => {
  const store = useEnvsStore()
  vi.spyOn(store, 'fetchEnvs').mockResolvedValue()
  const provision = vi.spyOn(store, 'provision')
    .mockImplementationOnce(async () => { store.error = 'Permission denied' })
    .mockImplementationOnce(async () => { store.error = null })
  await render(Environments)
  fill('env-name', 'trial')
  fill('lock-path', '/study/renv.lock')
  submit()
  await vi.waitFor(() => expect(root.textContent).toContain('Permission denied'))
  expect(field('env-name').value).toBe('trial')
  submit()
  await vi.waitFor(() => expect(field('lock-path').value).toBe(''))
  expect(provision.mock.calls).toEqual(Array(2).fill(['trial', '/study/renv.lock']))
})

it('tests an edited WebAPI URL before persisting it', async () => {
  const settings = useSettingsStore()
  vi.spyOn(settings, 'load').mockResolvedValue()
  const save = vi.spyOn(settings, 'save').mockResolvedValue()
  vi.spyOn(settings, 'testConnection').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await render(WebApi)
  await nextTick()
  fill('webapi-url', 'https://example.org/api')
  element('webapi-test').click()
  await vi.waitFor(() => expect(root.textContent).toContain('Unreachable'))
  expect(save).not.toHaveBeenCalled()
  element('webapi-test').click()
  await vi.waitFor(() => expect(root.textContent).toContain('Connected'))
  element('webapi-save').click()
  expect(save).toHaveBeenCalledWith('https://example.org/api')
})

it('stops polling when the coordinator approves the site', async () => {
  vi.useFakeTimers()
  const store = useSignupStore()
  vi.spyOn(store, 'refreshState').mockResolvedValue()
  const signup = vi.spyOn(store, 'signup').mockImplementation(async () => { store.status = 'pending' })
  const poll = vi.spyOn(store, 'poll').mockImplementation(async () => { store.status = 'active' })
  await render(NetworkSite)
  fill('network-name', 'Site')
  fill('network-contact', 'admin@example.org')
  await nextTick()
  element('network-register').click()
  await vi.advanceTimersByTimeAsync(1)
  expect(signup).toHaveBeenCalledWith({ name: 'Site', contact: 'admin@example.org' })
  element('network-check').click()
  await vi.advanceTimersByTimeAsync(12000)
  expect(poll).toHaveBeenCalledOnce()
  expect(root.textContent).toContain('registered and connected')
})

it('closes the settings drawer through the shell store', async () => {
  vi.spyOn(useEnvsStore(), 'fetchEnvs').mockResolvedValue()
  const ui = useUiStore()
  ui.openSettings()
  await render({ render: () => h(VApp, {}, { default: () => h(SettingsPanel) }) })
  element('settings-close').click()
  expect(ui.settingsOpen).toBe(false)
})

it('explains why the home page has no plugin navigation', async () => {
  await render(Home)
  expect(element('no-plugins').textContent).toContain('No plugins are currently registered')
})

it('contains uncaught plugin errors without suppressing shell errors', () => {
  const events = new EventTarget()
  vi.stubGlobal('window', events)
  setupPluginIsolation()
  const report = (filename: string) => {
    const event = new ErrorEvent('error', { filename, error: new Error('load failed'), cancelable: true })
    events.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect(report('/plugins/design/main.js')).toBe(true)
  expect(report('/assets/shell.js')).toBe(false)
})

it('deletes only the environment selected in the Atlas dialog', async () => {
  const store = useEnvsStore()
  vi.spyOn(store, 'fetchEnvs').mockResolvedValue()
  const remove = vi.spyOn(store, 'deleteEnv').mockResolvedValue()
  store.envs = [{ envName: 'trial', path: '/trial' }, { envName: 'keep', path: '/keep' }]
  await render(Environments)
  element('env-delete-trial').click()
  const confirm = () => document.querySelector<HTMLElement>('[data-test="env-delete-confirm"]')
  await vi.waitFor(() => expect(confirm()).toBeTruthy())
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('trial')
  expect(remove).not.toHaveBeenCalled()
  confirm()!.click()
  await nextTick()
  expect(remove.mock.calls).toEqual([['trial']])
})
