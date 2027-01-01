import { runtimeCoverage } from '../../scripts/runtime-coverage.js'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// The macOS coverage job runs the desktop suite alongside the web suite.
// The runner reads this environment override after resolving maxWorkers.
if (process.platform === 'darwin' && process.env.GITHUB_ACTIONS === 'true' && process.env.PITTER_COVERAGE === '1')
  process.env.VITEST_MAX_WORKERS = '1'

export default defineConfig({
  plugins: [react()],
  test: { ...runtimeCoverage(), environment: 'jsdom', include: ['**/*.test.{ts,tsx}'], setupFiles: ['test/setup.ts'] },
})
