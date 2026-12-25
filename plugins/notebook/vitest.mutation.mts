import { defineConfig } from 'vitest/config'
import config from './vite.config'

export default defineConfig({
  ...config,
  test: {
    ...config.test,
    include: ['tests/unit/utils/serialization.test.ts', 'tests/unit/hooks/useCellExecution.test.ts'],
  },
})
