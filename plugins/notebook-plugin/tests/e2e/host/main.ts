// Test-only host for tests/e2e/results-exploration.spec.ts. Mounts the REAL plugin
// entry (src/main.ts: single-spa lifecycles, Pinia, Vuetify, NotebookApp, the
// notebook editor with the real WebR kernel) without the sibyl shell, which needs
// a trex backend and the private @ohdsi/atlas-ui registry to run.
//
// It also exposes the vitest seeding helper (tests/helpers/seedResultsStore.ts) to
// the page so the spec can fill the browser's results library the same way the
// Studies plugin does.
import '@ohdsi/atlas-ui/style.css'
import { bootstrap, mount, type PluginProps } from '../../../src/main'
import { clearResultsStore, seedResultsStore, type SeedRecord } from '../../helpers/seedResultsStore'

interface SeedInput extends Omit<SeedRecord, 'blob'> {
  /** Base64 of the file's bytes (a Blob cannot cross page.evaluate). */
  base64: string
}

function toBlob(base64: string): Blob {
  const bin = atob(base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: 'application/zip' })
}

;(window as unknown as { __e2e: unknown }).__e2e = {
  seedResults: (inputs: SeedInput[]) =>
    seedResultsStore(inputs.map(({ base64, ...meta }) => ({ ...meta, blob: toBlob(base64) }))),
  clearResults: clearResultsStore,
}

const props = {
  name: 'notebook-plugin',
  domElementGetter: () => document.getElementById('notebook-e2e-root') as HTMLElement,
  authContext: { user: null, token: null, isAuthenticated: false, hasPermission: () => true },
  messageBus: { send: () => {}, request: async () => undefined, subscribe: () => () => {} },
} as unknown as PluginProps

await bootstrap(props)
await mount(props)
;(window as unknown as { __e2eMounted: boolean }).__e2eMounted = true
