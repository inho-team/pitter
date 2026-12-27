import { runtimeCoverage } from '../../scripts/runtime-coverage.js'
import { defineConfig } from 'vitest/config'

// Vitest applies the environment override after fileParallelism. Electron suites share OS focus.
if (process.env.VITEST_MAX_WORKERS) process.env.VITEST_MAX_WORKERS = '1'

export default defineConfig({
  test: {
    ...runtimeCoverage(),
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    // The macOS runners on CI are slow, so Electron tests sometimes time out (four different tests in one day on 12-24).
    // Counts as a failure only when the same test fails twice in a row. Not retried locally.
    retry: process.env.CI ? 1 : 0,
    // On CI macOS, page navigation can take longer than the default 1 second.
    expect: { poll: { timeout: 10_000 } },
  },
})
