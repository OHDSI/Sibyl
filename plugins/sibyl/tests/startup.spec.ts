import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { loadSession, saveSession } from '@/services/auth/trexAuth'
import { initializePluginFramework } from '@/plugins/index'

vi.mock('@/plugins/index', () => ({ initializePluginFramework: vi.fn() }))
vi.mock('@/plugins/messaging/HostMessageBus', () => ({ setupGlobalMessageHandler: vi.fn() }))
vi.mock('@/components/NavBar.vue', () => ({ default: { template: '<nav>Menu</nav>' } }))
vi.mock('@/components/SettingsPanel.vue', () => ({ default: { template: '<aside />' } }))
vi.mock('@/plugins/components/PluginContainer.vue', () => ({ default: { template: '<div>Study</div>' } }))
vi.mock('@/views/LoginView.vue', () => ({ default: { template: '<div>Sign in</div>' } }))
vi.mock('@/views/HomeView.vue', () => ({ default: { template: '<div>Home</div>' } }))

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  document.body.replaceChildren()
  history.replaceState(null, '', '/')
})

it('validates a stored session before routing and starts plugins with the complete login context', async () => {
  const target = '/plugins/studies/detail?id=42'
  history.replaceState(null, '', target)
  document.body.innerHTML = '<div id="app"></div>'
  const session = { access_token: 'old', refresh_token: 'r', expires_at: Date.now() / 1000 + 3600 }
  saveSession(session)
  const validation = Promise.withResolvers<Response>()
  const profile = Promise.withResolvers<Response>()
  const request = vi.fn()
    .mockReturnValueOnce(validation.promise)
    .mockResolvedValueOnce(new Response(null, { status: 204 })) // logout
    .mockResolvedValueOnce(Response.json({ ...session, access_token: 'new' }))
    .mockReturnValueOnce(profile.promise)
  vi.stubGlobal('fetch', request)

  const { router } = await import('@/router')
  await import('@/main')
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1))
  validation.resolve(new Response(null, { status: 401 }))
  await router.isReady()
  await nextTick()
  expect(router.currentRoute.value.name).toBe('login')
  expect(router.currentRoute.value.query.redirect).toBe(target)
  expect(document.body.textContent).toContain('Sign in')
  expect(document.querySelector('nav')).toBeNull()
  expect(loadSession()).toBeNull()

  const auth = useAuthStore()
  const login = auth.login('test@example.org', 'pw')
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(4))
  expect(initializePluginFramework).not.toHaveBeenCalled()
  expect(loadSession()).toBeNull()
  profile.resolve(Response.json({ id: 'u1', email: 'test@example.org' }))
  await login
  await nextTick()
  expect(initializePluginFramework).toHaveBeenCalledTimes(1)
  expect(initializePluginFramework).toHaveBeenCalledWith(expect.objectContaining({
    isAuthenticated: true, token: 'new', user: expect.objectContaining({ id: 'u1' }),
  }))
  await router.push(target)
  expect(document.querySelector('nav')?.textContent).toBe('Menu')
  expect(document.body.textContent).toContain('Study')
}, 20000)
