import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'e2e/smoke',
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 30000,
  use: {
    browserName: 'chromium',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    permissions: ['microphone'],
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
})
