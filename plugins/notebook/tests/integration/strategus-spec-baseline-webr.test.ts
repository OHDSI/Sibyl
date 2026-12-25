import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebRKernel } from '@/kernels/webr/WebRKernel'
import type { KernelOutput } from '@/kernels/types'

import { checkReference } from '../fixtures/check-reference.mjs'

async function collect(iter: AsyncIterable<KernelOutput>): Promise<KernelOutput[]> {
  const out: KernelOutput[] = []
  for await (const o of iter) out.push(o)
  return out
}

// Requires a real WebR session (CDN download), which isn't available in the
// vitest/jsdom environment used here. Opt in with RUN_KERNEL_INTEGRATION=1 in
// an environment that has one.
describe.skipIf(!process.env.RUN_KERNEL_INTEGRATION)('Strategus spec baseline — WebR', () => {
  let kernel: WebRKernel

  beforeAll(async () => {
    kernel = new WebRKernel()
    await kernel.connect({ type: 'webr' } as any)
  }, 60000)

  afterAll(async () => {
    // If beforeAll threw (e.g. the known "Worker is not defined" blocker),
    // kernel may be unset or already unusable; don't let a second,
    // unrelated disconnect error mask the real failure.
    await kernel?.disconnect().catch(() => {})
  })

  it('matches the R baseline for CohortGenerator, CohortMethod, and PLP specs', async () => {
    const scenario = readFileSync(join(__dirname, '../fixtures/build-reference.R'), 'utf8')
    const code = `
# StrategusSpecBuilder.R's functions are already loaded into the global R
# environment by WebRKernel.connect() (see WebRKernel.ts), so no source() call
# is needed here. jsonlite is not preinstalled (only checkmate is, for
# StrategusSpecBuilder.R itself), so install it explicitly before use.
if (!requireNamespace("jsonlite", quietly = TRUE)) webr::install("jsonlite")

${scenario}`
    const outputs = await collect(kernel.execute(code, 'r'))

    // Surface any real R-side failure (error outputs, or stderr stream text)
    // before attempting to parse stdout as JSON, so a genuine failure reports
    // its actual message instead of an opaque "Unexpected end of JSON input".
    const errorOutputs = outputs.filter(
      (o: any) => o.type === 'error' || (o.type === 'stream' && o.name === 'stderr')
    )
    expect(errorOutputs).toEqual([])

    const stdout = outputs
      .filter((o) => o.type === 'stream' && o.name === 'stdout')
      .map((o: any) => o.text)
      .join('')
    const generated = JSON.parse(stdout.trim())

    checkReference(generated, 'r')
  }, 60000)
})
