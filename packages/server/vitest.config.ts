import { runtimeCoverage } from '../../scripts/runtime-coverage.js'
import { defineConfig } from 'vitest/config'

// The server imports @pitter/orca-client, so the orca bundle must exist first.
export default defineConfig({
  test: { ...runtimeCoverage(), globalSetup: ['../orca-client/test/global-setup.ts'], testTimeout: 15_000 },
})
