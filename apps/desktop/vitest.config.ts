import { readdirSync, readFileSync } from 'node:fs'
import { runtimeCoverage } from '../../scripts/runtime-coverage.js'
import { configDefaults, defineConfig } from 'vitest/config'
import { opensWindow } from './test/screen-lock.js'

// Vitest applies the environment override after fileParallelism. Electron suites share OS focus.
if (process.env.VITEST_MAX_WORKERS) process.env.VITEST_MAX_WORKERS = '1'

const tests = new URL('test/', import.meta.url)
const windowTests = () =>
  readdirSync(tests, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.test\.\w+$/.test(name) && opensWindow(readFileSync(new URL(name, tests), 'utf8')))
    // With --dir, patterns are relative to that folder, not to the package.
    .map((name) => '**/' + name.replaceAll('\\', '/'))

export default defineConfig(({ mode }) => ({
  test: {
    // Commits run this mode. test/setup.ts fails a window test that is not left out here.
    exclude: [...configDefaults.exclude, ...(mode === 'quick' ? windowTests() : [])],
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
}))
