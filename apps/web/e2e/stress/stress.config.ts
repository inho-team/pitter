import { randomInt } from 'node:crypto'
import { defineConfig } from '@playwright/test'
import { RESULTS, WEB } from './paths.js'

// Stress runs. docs/qa-engine.md describes them. Build the app and the demo first.
const port = Number(process.env.PITTER_STRESS_PORT ?? 4191)
// Workers inherit both, so every part of one run uses the same seed.
process.env.PITTER_STRESS_SEED ||= String(randomInt(1, 2 ** 31))
process.env.PITTER_STRESS_SECONDS ||= '60'
for (const name of ['PITTER_STRESS_SEED', 'PITTER_STRESS_SECONDS'])
  if (!/^[1-9]\d*$/.test(process.env[name]!)) throw new Error(`${name} must be a positive whole number.`)
const seconds = Number(process.env.PITTER_STRESS_SECONDS)

export default defineConfig({
  testDir: '.',
  outputDir: RESULTS,
  forbidOnly: true,
  retries: 0,
  // Timing decides several checks, so nothing runs beside them.
  workers: 1,
  reporter: [['list'], ['./bundle-reporter.ts']],
  use: {
    baseURL: `http://127.0.0.1:${port}/pitter/`,
    browserName: 'chromium',
    // Large enough for the demo shell to show either frame size unscaled.
    viewport: { width: 1600, height: 1101 },
    locale: 'en-US',
    // A step that cannot be done should say so before the test runs out of time.
    actionTimeout: 10_000,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'self-proof', testMatch: 'self-proof.pw.ts' },
    // A trace of hundreds of pages is too large to open. Replaying one sequence is quicker.
    {
      name: 'monkey',
      testMatch: 'monkey.pw.ts',
      timeout: (seconds + 120) * 1000,
      // The default headless shell crashes when a page closes while a native select in a frame is open.
      use: { channel: 'chromium', trace: 'off' },
    },
    { name: 'network', testMatch: 'network*.pw.ts', timeout: 120_000 },
    // The headless shell draws at 60 Hz on any screen. Full Chromium pauses once to load its spelling checker.
    { name: 'perf', testMatch: 'perf.pw.ts', timeout: 600_000, use: { trace: 'off' } },
  ],
  webServer: {
    command: `node scripts/serve-demo.mjs --port ${port}`,
    cwd: WEB,
    url: `http://127.0.0.1:${port}/pitter/`,
    reuseExistingServer: false,
  },
})
