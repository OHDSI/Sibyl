# Notebook browser tests

Run these commands in `plugins/notebook` with Node 22. Install the locked
dependencies with `npm ci`, then `npx playwright install --with-deps chromium`.
Set `PLAYWRIGHT_CHROMIUM_PATH` to use a local Chromium executable or
`NOTEBOOK_PORT` to use a port other than 5173.

| Job in quality.yml | Specs | When |
| --- | --- | --- |
| browser (plugins/notebook), chromium | cell-management, editor-smoke, kernel-smoke, notebook-workflow, success-criteria | Matching pull requests, nightly and manual |
| notebook-benchmark, benchmark | performance.benchmark | Nightly and manual |
| notebook-benchmark, ten cold starts | editor-smoke and kernel-smoke | Nightly and manual |

```sh
node tests/e2e/inventory.mjs
npx playwright test --project=chromium --workers=1 --retries=0 --timeout=60000 --reporter=list
npx playwright test --project=benchmark --workers=1 --retries=0 --reporter=list --output=test-results/benchmark
node tests/e2e/cold-start.mjs
```

Register new specs in `inventory.mjs` and update this table. The inventory
compares the files on disk with Playwright discovery for both CI projects.
When upgrading Playwright, update the benchmark image and its client version
check together with the npm lockfile.

Import `test` from `./fixtures`. Use `openNotebook` with `empty`, `seeded`,
`read-only` or `mixed` for editor tests. The test host wires New, Open and
Save to the component API and the real ipynb codecs. It has no persistence
service. Kernel tests use a separate host with real Python and R workers.

Each cold run starts a new browser and forces a fresh Vite dependency build.
Keep the port free. A second optimization or an unexpected page reload
fails the check. Inspect the per-run logs, failure traces, first browser
error (if emitted) and benchmark timings in `test-results/`. To replay a
trace, run `npx playwright show-trace path/to/trace.zip`.
