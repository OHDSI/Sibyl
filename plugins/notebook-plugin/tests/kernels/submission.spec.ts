import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

// Use the notebook's WebR runtime directly so offline tests need no package mirror.
it('checks mode on each submission and preserves manual and legacy paths', async () => {
  const notebook = createRequire(resolve('../notebook/package.json'))
  const { WebR } = notebook('webr')
  const r = new WebR()
  await r.init()
  try {
    await r.evalRVoid(readFileSync('src/kernels/rD2E.R', 'utf8'))
    await r.evalRVoid(`
      Sys.setenv(SIBYL_EXECUTION_PATH="/execution")
      .rD2E_GET <- function(...) list(mode = mode)
      .rD2E_POST <- function(url, ...) list(status=200, content=list(id=url))
      submit <- function() run_strategus_flow(list(name="test"), options=list(datasetId="site"),
                                               idempotency_key="cell1")
      mode <- "designer"
      stopifnot(inherits(try(submit(), silent=TRUE), "try-error"))
    `)
    expect(await r.evalRString('export_study_json(list(name="test"))')).toBe('{"name":"test"}')
    expect(await r.evalRString('mode <- "prefect"; submit()$id')).toBe('/execution/notebook')
    expect(await r.evalRString('mode <- "legacy"; submit()$id')).toContain('/jobplugins/prefect/jupyter-kernel/flow-run/strategus')
  } finally {
    r.close()
  }
}, 60000)
