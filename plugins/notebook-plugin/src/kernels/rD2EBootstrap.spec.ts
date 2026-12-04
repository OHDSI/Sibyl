import { describe, it, expect } from 'vitest'
import { buildRD2EBootstrapCode, buildSchemaTextR, RESULTS_R_PACKAGES } from './rD2EBootstrap'

// Injected by vite `define` from src/kernels/rD2EResults.R (see vite.config.ts).
declare const __RD2E_RESULTS_SOURCE__: string

describe('buildRD2EBootstrapCode', () => {
  const code = buildRD2EBootstrapCode()

  it('inlines the rD2E R source', () => {
    // Injected by vite `define` from src/kernels/rD2E.R. If the define is
    // dropped the bootstrap silently degrades to defining nothing, and
    // library(rD2E) would "succeed" while every rD2E function is missing.
    expect(code).toContain('get_cohort_definition_set')
    expect(code).toContain('run_strategus_flow')
    expect(code.length).toBeGreaterThan(1000)
  })

  it('never emits a literal library(rD2E)/require(rD2E) call', () => {
    // The WebR kernel pre-scans code for library()/require() and tries to
    // webr::install() what it finds. rD2E is not installable, so a literal call
    // here would make every connect() attempt a doomed install.
    expect(code).not.toMatch(/\b(library|require)\s*\(\s*rD2E\s*\)/)
  })

  it('installs jsonlite, rD2E\'s only external dependency', () => {
    expect(code).toMatch(/\blibrary\s*\(\s*jsonlite\s*\)/)
  })

  it('does not rely on the scanner for tibble, DBI and duckdb (S7)', () => {
    // They are installed explicitly by RD2EReadyWebRKernel.connect() (see its spec), so the
    // bootstrap must not carry library()/require() calls for them: not as the old dead
    // `if (FALSE)` branch, and not anywhere else, where they would attach the package.
    for (const pkg of RESULTS_R_PACKAGES) {
      expect(code).not.toMatch(new RegExp(`\\b(library|require)\\s*\\(\\s*["']?${pkg}\\b`))
    }
    expect(code).not.toMatch(/if \(FALSE\)/)
  })

  it('lists exactly the packages rD2EResults.R uses through pkg:: calls', () => {
    // Keeps RESULTS_R_PACKAGES (what connect() installs) in step with the R source. jsonlite
    // is attached by the bootstrap itself; RSQLite is an optional engine that is never installed.
    const source = __RD2E_RESULTS_SOURCE__
    expect(source.length).toBeGreaterThan(1000)
    const used = new Set([...source.matchAll(/\b([A-Za-z][A-Za-z0-9.]*)::/g)].map((m) => m[1]))
    // (webr:: only appears in the hint text of an error message.)
    for (const ignored of ['base', 'utils', 'stats', 'jsonlite', 'RSQLite', 'webr']) used.delete(ignored)
    expect(used).toEqual(new Set(RESULTS_R_PACKAGES))
  })

  it('is scanned by the WebR kernel only for jsonlite', () => {
    // Same pattern as WebRKernel.execute() (plugins/notebook/src/kernels/webr/WebRKernel.ts).
    // jsonlite (attached, literal library call) is the one package still installed that way.
    const scan = /(?:library|require)\s*\(\s*(?:["']([^"']+)["']|(\w+))/g
    const found = [...code.matchAll(scan)].map((m) => m[1] || m[2])
    // Nothing else, in particular not rD2E (not installable) and not the user's packages.
    expect(new Set(found)).toEqual(new Set(['jsonlite']))
  })

  it('attaches the rD2E functions under the name "rD2E"', () => {
    expect(code).toContain('attach(e, name = "rD2E")')
    expect(code).toContain('"get_cohort_definition_set"')
  })

  it('short-circuits rD2E in the library/require/:: shims', () => {
    // Each shim must delegate non-rD2E packages to the previous binding,
    // otherwise installing the shim would break library(dplyr).
    for (const prev of ['prevLib', 'prevReq', 'prevDcolon', 'prevTcolon']) {
      expect(code).toContain(prev)
    }
    expect(code).toContain('identical(nm, "rD2E")')
  })
})

describe('buildSchemaTextR', () => {
  it('emits an empty character vector when there are no schemas', () => {
    expect(buildSchemaTextR({})).toBe('.rD2E_schema_text <- character(0)')
  })

  it('emits a named vector with raw strings, sorted by name', () => {
    const r = buildSchemaTextR({ b: 'x,y\n1,2\n', a: 'say "hi" \\ \'q\'' })
    expect(r.startsWith('.rD2E_schema_text <- c(')).toBe(true)
    expect(r.indexOf('"a" = ')).toBeLessThan(r.indexOf('"b" = '))
    // Content is embedded untouched (no escaping of quotes, backslashes, newlines).
    expect(r).toContain('r"---(say "hi" \\ \'q\')---"')
    expect(r).toContain('r"---(x,y\n1,2\n)---"')
  })

  it('grows the raw-string delimiter when the text contains the terminator', () => {
    const tricky = 'a)---"b )----" c'
    const r = buildSchemaTextR({ t: tricky })
    // `)---"` and `)----"` both occur in the text, so at least 5 dashes are needed.
    expect(r).toContain(`r"-----(${tricky})-----"`)
  })

  it('keeps the generated bootstrap free of literal library(rD2E) calls and well formed', () => {
    const code = buildRD2EBootstrapCode()
    expect(code).toContain('.rD2E_schema_text <-')
    expect(code.indexOf('.rD2E_schema_text <-')).toBeGreaterThan(code.indexOf('get_cohort_definition_set'))
  })
})
