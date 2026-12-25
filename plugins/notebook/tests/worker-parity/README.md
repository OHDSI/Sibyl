# Browser builder checks

Run from `plugins/notebook` with Node 22, curl and access to `repo.r-wasm.org`.

```sh
npm ci
npx playwright install chromium
npx playwright test -c playwright.parity.config.ts
```

The Notebook worker parity workflow runs on changes to these tests, the
kernel code, fixtures or related dependencies and configuration. It also runs
weekly and on manual dispatch. Failed runs retain Chromium traces.

Each test starts the real notebook kernel in a fresh browser context on the
isolated Vite page at port 5189. Both use the same input scripts and
`checkReference` comparison as `tests/check-native-builders.mjs`. This checks
the generated module settings and the shape and IDs of synthetic shared
cohorts. It does not execute a clinical study.

The npm lockfile supplies Pyodide and WebR runtime assets. WebR additionally
needs three binary R packages. The test downloads them with curl, checks
their SHA-256 digests and serves a small PACKAGES.gz index for WebR to
install them. The initial probe for PACKAGES.rds returns 404 by design.
When updating WebR, review the runtime URL, R binary repository version,
package dependencies and checksums together in `webR.ts`.
