import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const { files } = JSON.parse(readFileSync('reports/mutation/mutation.json', 'utf8'))
console.log('### Notebook mutation pilot (advisory score)')
console.log('| Target | Killed | Timeout | Survived | No coverage | Other |')
console.log('|---|---:|---:|---:|---:|---:|')
for (const file of ['src/utils/serialization.ts', 'src/hooks/useCellExecution.ts']) {
  const mutants = files[file]?.mutants
  assert.ok(mutants?.length, 'Missing mutation results for ' + file)
  const counts = ['Killed', 'Timeout', 'Survived', 'NoCoverage'].map(
    status => mutants.filter(m => m.status === status).length
  )
  const other = mutants.length - counts.reduce((a, b) => a + b, 0)
  console.log('| ' + [file, ...counts, other].join(' | ') + ' |')
  assert.ok(counts[0] + counts[2] > 0, 'No completed mutations for ' + file)
}
