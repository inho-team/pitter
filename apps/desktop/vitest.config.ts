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
    setupFiles: ['test/setup.ts'],
    // Electron tests share a running app. A retry can inherit a partially completed interaction.
    retry: 0,
    ...(process.env.CI ? { slowTestThreshold: 0 } : {}),
    // On CI macOS, page navigation can take longer than the default 1 second.
    expect: { poll: { timeout: 10_000 } },
  },
})
