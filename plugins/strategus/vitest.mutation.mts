import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/store.spec.ts', 'tests/serializer.spec.ts', 'tests/mergeSettings.spec.ts', 'src/services/parseManualCohort.test.ts'],
    environment: 'node',
  },
});
