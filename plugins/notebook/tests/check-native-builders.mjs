import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { checkReference } from './fixtures/check-reference.mjs'

const cwd = new URL('../', import.meta.url)

test('Python builder matches the Strategus R reference', () => {
  const output = execFileSync('python3', ['tests/fixtures/build-reference.py'], {
    cwd, env: { ...process.env, PYTHONPATH: 'src/kernels/pyodide' }, encoding: 'utf8',
  })
  checkReference(JSON.parse(output), 'python')
})

test('R builder matches the Strategus R reference', () => {
  const output = execFileSync('Rscript', ['--vanilla', '-e',
    'source("src/kernels/webr/StrategusSpecBuilder.R"); source("tests/fixtures/build-reference.R")',
  ], { cwd, encoding: 'utf8' })
  checkReference(JSON.parse(output), 'r')
})
