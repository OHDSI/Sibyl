// Keep this pilot separate from the established Strategus score.
export default {
  testRunner: 'vitest',
  vitest: { configFile: 'vitest.mutation.mts' },
  coverageAnalysis: 'perTest',
  mutate: ['src/utils/serialization.ts', 'src/hooks/useCellExecution.ts'],
  reporters: ['clear-text', 'html', 'json'],
  concurrency: 2,
  thresholds: { high: 90, low: 70, break: 0 },
}
