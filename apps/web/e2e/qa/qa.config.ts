import { defineConfig } from '@playwright/test'
import { BASELINES, RESULTS } from './paths.js'

// Checks the static demo build. Serve it first, as docs/qa-engine.md describes.
const baseURL = process.env.PITTER_DEMO_URL
if (!baseURL || !/^https?:$/.test(new URL(baseURL).protocol))
  throw new Error('Set PITTER_DEMO_URL to the static demo URL.')

export default defineConfig({
  testDir: '.',
  testMatch: '*.pw.ts',
  outputDir: RESULTS,
  forbidOnly: true,
  fullyParallel: true,
  // A CI runner has four cores to itself. Elsewhere other work shares the computer.
  workers: process.env.CI ? 4 : 2,
  reporter: [['list'], ['./bundle-reporter.ts']],
  snapshotPathTemplate: `${BASELINES}/{arg}{ext}`,
  // A missing baseline must fail and never be accepted from the run that should have been compared with it.
  updateSnapshots: 'none',
  expect: {
    toHaveScreenshot: {
      // Repeated shots on one machine were byte-identical, so no pixel may differ. The threshold only absorbs
      // rounding between runner CPUs: 0.05 is about 13 of 255 gray levels, where the default 0.2 lets 53 pass.
      maxDiffPixels: 0,
      threshold: 0.05,
    },
  },
  use: {
    baseURL,
    browserName: 'chromium',
    // Large enough for the shell to show either frame size unscaled. An even height would centre it on half a pixel.
    viewport: { width: 1600, height: 1101 },
    reducedMotion: 'reduce',
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
})
