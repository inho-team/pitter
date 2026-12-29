import { defineConfig } from '@playwright/test'

// The regular suite starts Vite. This suite must exercise the static build under its deployment path.
const baseURL = process.env.PITTER_DEMO_URL
if (!baseURL || !/^https?:$/.test(new URL(baseURL).protocol))
  throw new Error('Set PITTER_DEMO_URL to the static demo URL.')

export default defineConfig({
  testDir: '.',
  testMatch: '**/demo.pw.ts',
  forbidOnly: true,
  workers: 1,
  use: {
    baseURL,
    browserName: 'chromium',
    viewport: { width: 1600, height: 1050 },
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
})
