// Exercise the built parcel through its public single-spa lifecycle. Stop at
// the iframe message boundary so this check requires no remote WebR assets.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from '../../plugins/results-viewer/node_modules/playwright/index.mjs'
import { readResults } from '../study-package/src/index.ts'

const [dist, ...files] = process.argv.slice(2)
if (!files.length) throw Error('Supply the built viewer directory and at least one packaged result')
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH })
try {
  for (const path of files) {
    const { payload, payloadName } = await readResults(new Blob([readFileSync(path)]))
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/payload') return route.fulfill({ body: data })
      if (url.pathname === '/plugins/results-viewer/style.css') return route.fulfill({ path: resolve(dist, 'style.css') })
      if (url.pathname.endsWith('/shinylive/index.html')) return route.fulfill({
        contentType: 'text/html',
        body: `<script>
          let chunks = 0
          addEventListener('message', ({data}) => {
            if (data.type.endsWith('_BEGIN')) chunks = 0
            if (data.type.endsWith('_CHUNK') && data.content) chunks++
            if (data.type.endsWith('_END') && chunks > 0 && chunks === data.total)
              parent.postMessage({type: 'DATA_RECEIVED', transport: data.type}, '*')
          })
          parent.postMessage({type: 'SHINYLIVE_READY'}, '*')
        </script>`,
      })
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' })
      return route.abort()
    })
    const data = Buffer.from(await payload.arrayBuffer())
    await page.goto('http://localhost/')
    await page.addScriptTag({ path: new URL('../../plugins/results-viewer/node_modules/vue/dist/vue.global.prod.js', import.meta.url).pathname })
    await page.evaluate(async name => {
      const blob = await (await fetch('/payload')).blob()
      const record = { id: 'test', name, blob, size: blob.size, addedAt: Date.now() }
      localStorage.setItem('results-viewer:index', JSON.stringify([record]))
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('results-viewer', 1)
        req.onupgradeneeded = () => req.result.createObjectStore('results', {keyPath: 'id'})
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const tx = req.result.transaction('results', 'readwrite')
          tx.objectStore('results').put(record)
          tx.oncomplete = resolve
          tx.onerror = () => reject(tx.error)
        }
      })
      window.parcel = {}
      window.System = {
        register(deps, prepare) {
          const module = prepare((key, value) => window.parcel[key] = value, { meta: {url: location.href} })
          module.setters[0](window.Vue)
          module.execute()
        },
      }
      addEventListener('message', ({ data }) => {
        if (data.type === 'DATA_RECEIVED') window.received = data.transport
      })
    }, payloadName)
    await page.addScriptTag({ path: resolve(dist, 'index.system.js') })
    await page.evaluate(async () => {
      const props = { name: 'results-viewer', embedded: true, openResultId: 'test', domElement: document.querySelector('#app'),
        authContext: {user:null}, messageBus: {} }
      await window.parcel.bootstrap(props)
      await window.parcel.mount(props)
    })
    const expected = payloadName === 'results.zip' ? 'RESULT_FILES_END' : 'RESULT_DB_END'
    await page.waitForFunction(type => window.received === type, expected, {timeout: 12000})
    if (errors.length) throw Error(errors.join('\n'))
    console.log(path, expected)
    await page.close()
  }
} finally {
  await browser.close()
}
