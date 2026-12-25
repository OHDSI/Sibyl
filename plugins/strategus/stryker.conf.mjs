// Focus on deterministic validation, import and serialization helpers.
export default {
  testRunner: 'vitest',
  vitest: { configFile: 'vitest.mutation.mts' },
  coverageAnalysis: 'perTest',
  mutate: [
    'src/services/mergeSettings.ts',
    'src/services/PlpModelDefaults.ts',
    'src/services/parseManualCohort.ts',
    'src/store/validation.ts:40-61', // outcome and risk window eligibility
    'src/services/SpecSerializer.ts:229-238', // ISO date conversion
  ],
  reporters: ['clear-text', 'html', 'json'],
  concurrency: 2,
  thresholds: { high: 85, low: 70, break: 70 },
}
