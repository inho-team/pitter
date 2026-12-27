import { runtimeCoverage } from '../../scripts/runtime-coverage.js'
import { defineConfig } from 'vitest/config'

// Prepare the pinned adapter before loading server fixtures.
export default defineConfig({
  test: { ...runtimeCoverage(), globalSetup: ['./scripts/orca/global-setup.ts'], testTimeout: 15_000 },
})
