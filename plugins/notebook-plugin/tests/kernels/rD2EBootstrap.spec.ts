import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { RD2EReadyWebRKernel } from '../../src/kernels/rD2EReadyWebRKernel'
import { buildRD2EBootstrapCode } from '../../src/kernels/rD2EBootstrap'
import type { KernelOutput } from '@trex/notebook'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

async function collect(iter: AsyncIterable<KernelOutput>): Promise<KernelOutput[]> {
  const out: KernelOutput[] = []
  for await (const o of iter) out.push(o)
  return out
}

function errorsAndStderr(outputs: KernelOutput[]): KernelOutput[] {
  return outputs.filter(
    (o: any) => o.type === 'error' || (o.type === 'stream' && o.name === 'stderr')
  )
}

function stdout(outputs: KernelOutput[]): string {
  return outputs
    .filter((o: any) => o.type === 'stream' && o.name === 'stdout')
    .map((o: any) => o.text)
    .join('')
}

// These tests run the bootstrap against a real WebR session (no mocking) so
// they exercise the actual `library`/`require`/`::`/`:::` monkey-patches
// installed in the base environment — see the risk callout on
// rD2EBootstrap.ts's global bindings mutation.
describe('rD2E bootstrap — library/require/:: shims (real WebR)', () => {
  let kernel: RD2EReadyWebRKernel

  beforeAll(async () => {
    kernel = new RD2EReadyWebRKernel()
    await kernel.connect({ type: 'webr' } as any)
  }, 60000)

  afterAll(async () => {
    await kernel?.disconnect().catch(() => {})
  })

  async function run(code: string): Promise<{ outputs: KernelOutput[]; out: string }> {
    const outputs = await collect(kernel.execute(code, 'r'))
    return { outputs, out: stdout(outputs) }
  }

  it('library("rD2E") with a literal name succeeds without installing a real package', async () => {
    const { outputs } = await run(`library("rD2E")`)
    expect(errorsAndStderr(outputs)).toEqual([])
  })

  it('library(pkg, character.only = TRUE) resolves rD2E from a variable, not just a literal', async () => {
    const { outputs } = await run(`
pkg_name <- "rD2E"
library(pkg_name, character.only = TRUE)
cat("ok")
`)
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(stdout(outputs)).toContain('ok')
  })

  it('require("rD2E") with a literal name succeeds', async () => {
    const { outputs, out } = await run(`cat(require("rD2E"))`)
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toBe('TRUE')
  })

  it('require(pkg, character.only = TRUE) resolves rD2E from a variable', async () => {
    const { outputs, out } = await run(`
pkg_name <- "rD2E"
cat(require(pkg_name, character.only = TRUE))
`)
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toBe('TRUE')
  })

  it('library() on a normal base package still works unshimmed', async () => {
    const { outputs } = await run(`library(stats)`)
    expect(errorsAndStderr(outputs)).toEqual([])
  })

  it('library(pkg, character.only = TRUE) on a normal package still works unshimmed', async () => {
    const { outputs } = await run(`
pkg_name <- "stats"
library(pkg_name, character.only = TRUE)
cat("ok")
`)
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(stdout(outputs)).toContain('ok')
  })

  it(':: for a non-rD2E package still delegates to the original operator', async () => {
    const { outputs, out } = await run(`cat(stats::sd(c(1, 2, 3)))`)
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toBe('1')
  })

  it(':::  for a non-rD2E package still delegates to the original operator', async () => {
    const { outputs, out } = await run(`cat(tools:::file_ext("report.R"))`)
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toBe('R')
  })

  it('rD2E::create_options resolves the exported function', async () => {
    const { outputs, out } = await run(
      `cat(rD2E::create_options(source_token_study_code = "abc")$datasetId)`
    )
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toBe('abc')
  })

  it('create_options omits analysisResultsName when not given or blank', async () => {
    const { outputs, out } = await run(
      `cat(is.null(rD2E::create_options()$analysisResultsName), is.null(rD2E::create_options(analysis_results_name = "   ")$analysisResultsName))`
    )
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toBe('TRUE TRUE')
  })

  it('create_options trims and includes analysisResultsName', async () => {
    const { outputs, out } = await run(
      `cat(rD2E::create_options(analysis_results_name = "  My run ")$analysisResultsName)`
    )
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toBe('My run')
  })

  it('create_options rejects an analysis_results_name over 255 characters', async () => {
    const { outputs } = await run(
      `rD2E::create_options(analysis_results_name = strrep("a", 256))`
    )
    expect(JSON.stringify(errorsAndStderr(outputs))).toContain('at most 255 characters')
  })

  it('create_options rejects an NA analysis_results_name', async () => {
    const { outputs } = await run(`rD2E::create_options(analysis_results_name = NA)`)
    expect(JSON.stringify(errorsAndStderr(outputs))).toContain('must be a single string')
  })

  it('create_options rejects a non-character analysis_results_name', async () => {
    const { outputs } = await run(`rD2E::create_options(analysis_results_name = 5)`)
    expect(JSON.stringify(errorsAndStderr(outputs))).toContain('must be a single string')
  })

  it('create_options trims Unicode whitespace from analysis_results_name', async () => {
    const { outputs, out } = await run(
      `cat(is.null(rD2E::create_options(analysis_results_name = "\\u00a0\\u00a0")$analysisResultsName))`
    )
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toBe('TRUE')
  })

  it('create_options rejects control characters in analysis_results_name', async () => {
    const { outputs } = await run(`rD2E::create_options(analysis_results_name = "a\\nb")`)
    expect(JSON.stringify(errorsAndStderr(outputs))).toContain('must not contain control characters')
  })

  it("rD2E:::.rD2E_to_json resolves the internal (dot-prefixed) function", async () => {
    const { outputs, out } = await run(`cat(rD2E:::.rD2E_to_json(list(a = 1)))`)
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toContain('"a"')
  })
})

describe('rD2E bootstrap — interrupt and reconnect (real WebR)', () => {
  it('rD2E still resolves after interrupt(), once the interrupted eval slot is consumed', async () => {
    const kernel = new RD2EReadyWebRKernel()
    await kernel.connect({ type: 'webr' } as any)
    try {
      await kernel.interrupt()
      // WebR's interrupt() only takes effect on the next evaluation (there is
      // no in-flight eval to cancel here), so the first post-interrupt
      // execute() absorbs an "UnwindProtectException" from webR itself —
      // reproducible with the plain (non-rD2E) WebRKernel too, so it is not
      // an rD2E bootstrap defect. What matters for the bootstrap is that
      // rD2E survives the interrupt and resolves again right after.
      await collect(kernel.execute('1+1', 'r'))

      const outputs = await collect(
        kernel.execute(`cat(rD2E::create_options(source_token_study_code = "x")$datasetId)`, 'r')
      )
      expect(errorsAndStderr(outputs)).toEqual([])
      expect(stdout(outputs)).toBe('x')
    } finally {
      await kernel.disconnect().catch(() => {})
    }
  }, 60000)

  it('rD2E is re-bootstrapped after a full disconnect/reconnect cycle', async () => {
    const kernel = new RD2EReadyWebRKernel()
    await kernel.connect({ type: 'webr' } as any)
    try {
      await kernel.disconnect()
      await kernel.connect({ type: 'webr' } as any)
      const outputs = await collect(
        kernel.execute(`cat(rD2E::create_options(source_token_study_code = "y")$datasetId)`, 'r')
      )
      expect(errorsAndStderr(outputs)).toEqual([])
      expect(stdout(outputs)).toBe('y')
    } finally {
      await kernel.disconnect().catch(() => {})
    }
  }, 60000)
})

describe('rD2E bootstrap — multiple cells and repeated bootstrap attempts (real WebR)', () => {
  it('rD2E state persists across separate execute() calls (separate notebook cells)', async () => {
    const kernel = new RD2EReadyWebRKernel()
    await kernel.connect({ type: 'webr' } as any)
    try {
      const cell1 = await collect(kernel.execute(`assign("cellValue", 42, envir = .GlobalEnv)`, 'r'))
      expect(errorsAndStderr(cell1)).toEqual([])

      const cell2 = await collect(
        kernel.execute(`cat(cellValue, rD2E::create_options(source_token_study_code = "z")$datasetId)`, 'r')
      )
      expect(errorsAndStderr(cell2)).toEqual([])
      expect(stdout(cell2)).toBe('42 z')
    } finally {
      await kernel.disconnect().catch(() => {})
    }
  }, 60000)

  it('re-running the bootstrap code in the same session does not break library/::/rD2E behavior', async () => {
    const kernel = new RD2EReadyWebRKernel()
    await kernel.connect({ type: 'webr' } as any)
    try {
      // Simulates a second bootstrap attempt landing in an already-bootstrapped
      // session (e.g. a race between two connect() calls).
      const rerun = await collect(kernel.execute(buildRD2EBootstrapCode(), 'r'))
      expect(errorsAndStderr(rerun)).toEqual([])

      const afterRerun = await collect(
        kernel.execute(
          `cat(rD2E::create_options(source_token_study_code = "w")$datasetId, stats::sd(c(1, 2, 3)))`,
          'r'
        )
      )
      expect(errorsAndStderr(afterRerun)).toEqual([])
      expect(stdout(afterRerun)).toBe('w 1')
    } finally {
      await kernel.disconnect().catch(() => {})
    }
  }, 60000)
})

describe('WebR kernel — message() and warning() output (real WebR)', () => {
  let kernel: RD2EReadyWebRKernel

  beforeAll(async () => {
    kernel = new RD2EReadyWebRKernel()
    await kernel.connect({ type: 'webr' } as any)
  }, 60000)

  afterAll(async () => {
    await kernel?.disconnect().catch(() => {})
  })

  function stderr(outputs: KernelOutput[]): string {
    return outputs
      .filter((o: any) => o.type === 'stream' && o.name === 'stderr')
      .map((o: any) => o.text)
      .join('')
  }

  it('message() is surfaced as a stderr stream', async () => {
    const outputs = await collect(kernel.execute(`message("x-msg")`, 'r'))
    expect(stderr(outputs)).toContain('x-msg')
  }, 60000)

  it('warning() is surfaced as a stderr stream', async () => {
    const outputs = await collect(kernel.execute(`warning("y-warn")`, 'r'))
    expect(stderr(outputs)).toContain('y-warn')
  }, 60000)

  it('cat() still yields stdout', async () => {
    const outputs = await collect(kernel.execute(`cat("z-out\\n")`, 'r'))
    expect(stdout(outputs)).toContain('z-out')
  }, 60000)
})

// The result-exploration helpers call tibble::, DBI:: and duckdb:: without
// attaching them. RD2EReadyWebRKernel.connect() installs them explicitly (see
// installResultsPackages); a fresh kernel used to fail list_results() with
// "there is no package called 'tibble'".
describe('rD2E bootstrap — results exploration dependencies (real WebR)', () => {
  let kernel: RD2EReadyWebRKernel

  beforeAll(async () => {
    kernel = new RD2EReadyWebRKernel()
    await kernel.connect({ type: 'webr' } as any)
  }, 120000)

  afterAll(async () => {
    await kernel?.disconnect().catch(() => {})
  })

  async function run(code: string): Promise<{ outputs: KernelOutput[]; out: string }> {
    const outputs = await collect(kernel.execute(code, 'r'))
    return { outputs, out: stdout(outputs) }
  }

  it('library(rD2E); tibble::tibble(a = 1) works in a fresh kernel', async () => {
    const { outputs, out } = await run(`library(rD2E); cat(tibble::tibble(a = 1)$a)`)
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toBe('1')
  }, 60000)

  it('tibble, DBI and duckdb are installed but not attached to the search path', async () => {
    const { outputs, out } = await run(
      `cat(vapply(c("tibble", "DBI", "duckdb"), requireNamespace, logical(1), quietly = TRUE), ` +
        `any(c("package:tibble", "package:DBI", "package:duckdb") %in% search()))`
    )
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toBe('TRUE TRUE TRUE FALSE')
  }, 60000)

  it('list_results() returns a tibble (no results service, no stored results)', async () => {
    const { outputs, out } = await run(
      `r <- suppressWarnings(list_results()); cat(inherits(r, "tbl_df"), nrow(r))`
    )
    expect(errorsAndStderr(outputs)).toEqual([])
    expect(out).toBe('TRUE 0')
  }, 60000)

  const examplePath = resolve(
    __dirname,
    '../../../results-viewer/examples/ohdsi-report-example-results.zip'
  )

  it.skipIf(!existsSync(examplePath))(
    'load_result() loads the example ZIP into DuckDB and leaves no temp files behind',
    async () => {
      const webR = (kernel as any).webR
      await webR.FS.mkdir('/tmp/d2e-results-test')
      await webR.FS.writeFile('/tmp/d2e-results-test/res-zip', new Uint8Array(readFileSync(examplePath)))
      await webR.FS.writeFile(
        '/tmp/d2e-results-test/index.json',
        new TextEncoder().encode(
          JSON.stringify([{ id: 'res-zip', name: 'example.zip', size: 1, addedAt: 1767225600000 }])
        )
      )
      const { outputs, out } = await run(`
options(rD2E.results_dir = "/tmp/d2e-results-test", rD2E.results_index = "/tmp/d2e-results-test/index.json")
r <- suppressWarnings(load_result(id = "res-zip"))
t <- list_result_tables()
cat("|", r$tables, sum(t$rows), .rD2E_results$backend, length(list.files(tempdir(), pattern = "^d2e-")))
`)
      expect(errorsAndStderr(outputs)).toEqual([])
      expect(out).toContain('Loaded "example.zip": 167 tables (0 skipped)')
      // 167 tables, 111,798 rows in total (research R4), DuckDB, no d2e-* temp entries left.
      expect(out).toContain('| 167 111798 duckdb 0')
    },
    120000
  )

  it.skipIf(!existsSync(examplePath))(
    'describe/get/query/connection work in WebR: plain numbers, read-only, no file access',
    async () => {
      const webR = (kernel as any).webR
      await webR.FS.mkdir('/tmp/d2e-results-test2').catch(() => {})
      await webR.FS.writeFile('/tmp/d2e-results-test2/res-zip', new Uint8Array(readFileSync(examplePath)))
      await webR.FS.writeFile(
        '/tmp/d2e-results-test2/index.json',
        new TextEncoder().encode(
          JSON.stringify([{ id: 'res-zip', name: 'example.zip', size: 1, addedAt: 1767225600000 }])
        )
      )
      const { outputs, out } = await run(`
options(rD2E.results_dir = "/tmp/d2e-results-test2", rD2E.results_index = "/tmp/d2e-results-test2/index.json")
invisible(suppressWarnings(load_result(id = "res-zip")))
g <- get_result_table("cd_incidence_rate", columns = c("cohort_id", "incidence_rate"),
                      filter = "cohort_id = 1 AND gender = 'Female'", limit = 3)
q <- query_result("SELECT COUNT(*) AS n, SUM(cohort_entries) AS s FROM cg_cohort_count")
ro <- tryCatch({ query_result("DROP TABLE cg_cohort_count"); "ran" }, error = function(e) "refused")
cp <- tryCatch({ DBI::dbExecute(result_connection(), "COPY cg_cohort_count TO '/tmp/d2e-x.csv'"); "ran" },
               error = function(e) "refused")
d <- capture.output(describe_result_table("ci_incidence_summary"))
cat("|", class(g)[1], nrow(g), ncol(g), typeof(q$n), typeof(q$s), inherits(q$n, "integer64"), ro, cp,
    file.exists("/tmp/d2e-x.csv"), nrow(get_result_table("cg_cohort_count")),
    max(nchar(d)) <= 120, any(grepl("more variable", d)), DBI::dbIsValid(result_connection()))
`)
      expect(errorsAndStderr(outputs)).toEqual([])
      expect(out).toContain('| tbl_df 3 2 double double FALSE refused refused FALSE 17 TRUE TRUE TRUE')
    },
    120000
  )
})

// Pure string checks on the generated bootstrap (no WebR): results-exploration
// registration. The R source itself is owned by src/kernels/rD2EResults.R.
describe('rD2E bootstrap — results exploration registration', () => {
  const code = buildRD2EBootstrapCode()
  const resultsPath = resolve(__dirname, '../../src/kernels/rD2EResults.R')

  it('inlines the rD2EResults.R source', () => {
    expect(existsSync(resultsPath)).toBe(true)
    const source = readFileSync(resultsPath, 'utf-8')
    expect(source.length).toBeGreaterThan(100)
    // Injected verbatim by the __RD2E_RESULTS_SOURCE__ define.
    expect(code).toContain(source)
  })

  it('sources rD2EResults.R after rD2E.R', () => {
    const rd2e = readFileSync(resolve(__dirname, '../../src/kernels/rD2E.R'), 'utf-8')
    const results = readFileSync(resultsPath, 'utf-8')
    const iBase = code.indexOf(rd2e)
    const iResults = code.indexOf(results)
    expect(iBase).toBeGreaterThanOrEqual(0)
    expect(iResults).toBeGreaterThan(iBase)
  })

  const RESULT_FUNCTIONS = [
    'list_results',
    'load_result',
    'list_result_tables',
    'describe_result_table',
    'get_result_table',
    'query_result',
    'result_connection',
  ]

  it.each(RESULT_FUNCTIONS)('registers %s on the rD2E search-path entry', (fn) => {
    // It must be inside the c(...) vector of the attach step, i.e. before attach().
    const fns = code.match(/fns <- c\(([^)]*)\)/)
    expect(fns).not.toBeNull()
    expect(fns![1]).toContain(`"${fn}"`)
    expect(code.indexOf(`"${fn}"`)).toBeLessThan(code.indexOf('attach(e, name = "rD2E")'))
  })

  it.each(RESULT_FUNCTIONS)('defines %s at top level of rD2EResults.R', (fn) => {
    const source = readFileSync(resultsPath, 'utf-8')
    expect(source).toMatch(new RegExp(`^${fn} <- function\\(`, 'm'))
  })

  it('registers each result function exactly once', () => {
    const fns = code.match(/fns <- c\(([^)]*)\)/)![1]
    for (const fn of RESULT_FUNCTIONS) {
      expect(fns.split(`"${fn}"`).length - 1).toBe(1)
    }
  })

  it('does not attach the internal helpers (only the contract functions)', () => {
    const fns = code.match(/fns <- c\(([^)]*)\)/)![1]
    // Internal .rD2E_* helpers of rD2EResults.R stay in the global environment, not on the
    // search-path entry (the existing .rD2E_* names registered from rD2E.R are unchanged).
    expect(fns).not.toMatch(/"\.rD2E_(check_|run_read|as_tibble|lock_)/)
  })

  it('defines .rD2E_schema_text before rD2EResults.R is sourced', () => {
    const results = readFileSync(resultsPath, 'utf-8')
    const iSchema = code.indexOf('.rD2E_schema_text <-')
    expect(iSchema).toBeGreaterThanOrEqual(0)
    expect(iSchema).toBeLessThan(code.indexOf(results))
  })

  it('embeds every schema CSV verbatim, keyed by base name', () => {
    const dir = resolve(__dirname, '../../src/kernels/schemas')
    const csvs = readdirSync(dir).filter((f: string) => f.endsWith('.csv'))
    expect(csvs.length).toBeGreaterThan(0)
    for (const f of csvs) {
      expect(code).toContain(`"${f.replace(/\.csv$/, '')}" = `)
      expect(code).toContain(readFileSync(resolve(dir, f), 'utf-8'))
    }
  })

  it('still contains no literal library(rD2E)/require(rD2E) call', () => {
    expect(code).not.toMatch(/\b(library|require)\s*\(\s*rD2E\s*\)/)
  })
})
