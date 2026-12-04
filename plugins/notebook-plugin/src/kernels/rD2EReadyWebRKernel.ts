import {
  WebRKernel,
  type KernelConfig,
  type KernelOutput,
} from '@trex/notebook'
import { buildRD2EBootstrapCode, RESULTS_R_PACKAGES } from './rD2EBootstrap'
import { createResultsMount, type WebRLike } from './resultsMount'

// Ported from plugins/ui/apps/webr-notebook/src/kernels/rD2EReadyWebRKernel.ts.
//
// WebRKernel subclass that loads d2e's rD2E as part of connect(). The upstream
// (generic) WebRKernel reports status='idle' once WebR + the Strategus spec
// builder are ready, but it no longer defines rD2E or shims `library(rD2E)`.
// Running the bootstrap inside connect() means connect() does not resolve until
// rD2E is available; execute() additionally awaits the bootstrap so a caller
// that doesn't await connect() (or a fast first cell) can't race it. Mirrors
// PyqeReadyPyodideKernel.
export class RD2EReadyWebRKernel extends WebRKernel {
  private rD2EReady: Promise<void> | null = null
  private isBootstrapping = false
  // Exposes the browser's results library to R (/d2e/results, see resultsMount.ts).
  // `webR` is a protected member of the generic kernel; it is null until
  // connect() has created the instance, which the mount treats as "nothing to do".
  private readonly resultsMount = createResultsMount(
    () => (this.webR as WebRLike | null | undefined) ?? null
  )

  async connect(config: KernelConfig): Promise<void> {
    await super.connect(config)
    // Packages first (they are only called, never attached, by the helpers), then the
    // bootstrap, then the mount, so execute() (which awaits rD2EReady) can never run a
    // cell before the results are visible. Neither install nor refresh() throws.
    this.rD2EReady = this.installResultsPackages()
      .then(() => this.runBootstrap())
      .then(() => this.resultsMount.refresh())
    try {
      await this.rD2EReady
    } catch (err) {
      // A failed bootstrap leaves rD2E undefined. Reset so a future reconnect
      // retries; re-throw so callers see the failure.
      this.rD2EReady = null
      throw err
    }
  }

  async disconnect(): Promise<void> {
    this.rD2EReady = null
    this.isBootstrapping = false
    // The WebR instance is about to be closed; a new one must be mounted again.
    this.resultsMount.reset()
    return super.disconnect()
  }

  async interrupt(): Promise<void> {
    // super.interrupt() may recreate the kernel via this.connect() (virtual
    // dispatch), which re-enters this override and re-runs the bootstrap. Clear
    // the old promise up front so any in-flight execute() doesn't proceed
    // against a dying session.
    this.rD2EReady = null
    return super.interrupt()
  }

  async *execute(
    code: string,
    language: 'python' | 'r'
  ): AsyncIterable<KernelOutput> {
    if (this.rD2EReady) {
      await this.rD2EReady
    }
    // A result downloaded or deleted in Studies since the last cell shows up
    // here (cheap no-op when the library's index string is unchanged). Only R
    // cells can use it, and it must never block or fail a cell.
    if (language === 'r' && !this.isBootstrapping) {
      await this.resultsMount.refresh()
    }
    yield* super.execute(code, language)
  }

  /**
   * Install tibble, DBI and duckdb (RESULTS_R_PACKAGES) when missing. Done here, through
   * webR.evalRVoid, and not by leaving library() calls in the bootstrap text for the generic
   * kernel's pre-install scanner: that depended on a regex matching dead code, and swallowed
   * install failures. A failure is logged with the package name and never fails connect();
   * the helpers then say "DuckDB is not installed ..." when a result is loaded.
   */
  private async installResultsPackages(): Promise<void> {
    const webR = this.webR as { evalRVoid?: (code: string) => Promise<void> } | null | undefined
    if (!webR?.evalRVoid) return
    for (const pkg of RESULTS_R_PACKAGES) {
      try {
        await webR.evalRVoid(
          `if (!requireNamespace("${pkg}", quietly = TRUE)) {\n` +
            `  webr::install("${pkg}")\n` +
            `  if (!requireNamespace("${pkg}", quietly = TRUE)) stop("package ${pkg} could not be installed")\n` +
            `}`
        )
      } catch (err) {
        console.warn(`[results] could not install the R package "${pkg}":`, err)
      }
    }
  }

  private async runBootstrap(): Promise<void> {
    this.isBootstrapping = true
    try {
      const code = buildRD2EBootstrapCode()
      // super.execute() bypasses our own override (which awaits rD2EReady and
      // would deadlock the bootstrap on itself).
      for await (const output of super.execute(code, 'r')) {
        if (output.type === 'error') {
          console.warn('rD2E bootstrap error:', output.evalue)
        }
      }
    } finally {
      this.isBootstrapping = false
    }
  }
}
