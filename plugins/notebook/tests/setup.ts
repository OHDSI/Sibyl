import '@testing-library/jest-dom'
import { config } from '@vue/test-utils'
import { createVuetify } from 'vuetify'

// jsdom does not supply the resize observer used by Vuetify overlays.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (!('visualViewport' in globalThis)) Object.defineProperty(globalThis, 'visualViewport', { value: undefined })
config.global.plugins = [createVuetify()]
