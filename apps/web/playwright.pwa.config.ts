import { defineConfig } from '@playwright/test'

// PWA tests. The service worker registers only in a build, so this uses vite preview (5175). The tests define the API with page.route.
const port = process.env.PITTER_E2E_PORT ? Number(process.env.PITTER_E2E_PORT) + 3 : 5175
const url = `http://127.0.0.1:${port}`
export default defineConfig({
  testDir: 'e2e-pwa',
  workers: 1,
  use: { baseURL: url, viewport: { width: 390, height: 844 } },
  webServer: {
    command: `pnpm build >/dev/null && pnpm preview --port ${port}`,
    url,
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
