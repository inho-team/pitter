import { runtimeCoverage } from '../../scripts/runtime-coverage.js'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { ...runtimeCoverage(), testTimeout: 15_000 },
})
