import { readFileSync } from 'node:fs'

// Keep mutation ranges on the intended code as imports and interfaces move.
// The second declaration is the first one outside the range.
function range(file, first, next) {
  const lines = readFileSync(new URL(file, import.meta.url), 'utf8').split('\n')
  const start = lines.findIndex(line => line.trimStart().startsWith(first))
  const end = lines.findIndex(line => line.trimStart().startsWith(next))
  if (start < 0 || end <= start) throw new Error(`Check mutation range in ${file} from ${first} to ${next}`)
  return `${file}:${start + 1}-${end}`
}

// Focus on deterministic validation, import and serialization helpers.
export default {
  testRunner: 'vitest',
  vitest: { configFile: 'vitest.mutation.mts' },
  coverageAnalysis: 'perTest',
  mutate: [
    'src/services/mergeSettings.ts',
    'src/services/PlpModelDefaults.ts',
    'src/services/parseManualCohort.ts',
    range('src/store/validation.ts', 'const outcomesStatus =', 'const cohortDiagnosticsStatus ='),
    range('src/store/validation.ts', 'const cohortIncidenceStatus =', 'const cohortMethodStatus ='),
    range('src/services/SpecSerializer.ts', 'function isoToYyyymmdd(', 'const SHORT_TO_LONG:'),
  ],
  reporters: ['clear-text', 'html', 'json'],
  concurrency: 2,
  thresholds: { high: 95, low: 90, break: 90 },
}
