import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PyodideKernel } from '@/kernels/pyodide/PyodideKernel'
import type { KernelOutput } from '@/kernels/types'

import { checkReference } from '../fixtures/check-reference.mjs'

async function collect(iter: AsyncIterable<KernelOutput>): Promise<KernelOutput[]> {
  const out: KernelOutput[] = []
  for await (const o of iter) out.push(o)
  return out
}

// Requires a real Worker, which jsdom (the vitest environment used here)
// doesn't provide. Opt in with RUN_KERNEL_INTEGRATION=1 in an environment
// that has one.
describe.skipIf(!process.env.RUN_KERNEL_INTEGRATION)('Strategus spec baseline — Pyodide', () => {
  let kernel: PyodideKernel

  beforeAll(async () => {
    kernel = new PyodideKernel()
    await kernel.connect({ type: 'pyodide' } as any)
  }, 60000)

  afterAll(async () => {
    // If beforeAll threw (e.g. the known "Worker is not defined" blocker),
    // kernel may be unset or already unusable; don't let a second,
    // unrelated disconnect error mask the real failure.
    await kernel?.disconnect().catch(() => {})
  })

  it('matches the R baseline for CohortGenerator, CohortMethod, and PLP specs', async () => {
    const code = readFileSync(join(__dirname, '../fixtures/build-reference.py'), 'utf8')
    const outputs = await collect(kernel.execute(code, 'python'))

    // Surface any real Python-side failure (error outputs, or stderr stream
    // text) before attempting to parse stdout as JSON, so a genuine failure
    // reports its actual message instead of an opaque "Unexpected end of
    // JSON input".
    const errorOutputs = outputs.filter(
      (o: any) => o.type === 'error' || (o.type === 'stream' && o.name === 'stderr')
    )
    expect(errorOutputs).toEqual([])

    const stdout = outputs
      .filter((o) => o.type === 'stream' && o.name === 'stdout')
      .map((o: any) => o.text)
      .join('')
    const generated = JSON.parse(stdout.trim())

    checkReference(generated, 'python')
  }, 60000)
})
