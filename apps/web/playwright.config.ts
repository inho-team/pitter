import { randomUUID } from 'node:crypto'
import { defineConfig } from '@playwright/test'
import { E2E_TOKEN, E2E_PORT, E2E_URL } from './e2e/real-env.js'

// Screen tests. By default, opens a Vite dev server with the mock API (?mock=1) at 1440×900.
// With PITTER_E2E_HOST, also starts a real Pitter server with a temporary local project and runs the terminal tests.
const real = process.env.PITTER_E2E_HOST
// If another worktree is testing too, PITTER_E2E_PORT separates the dev server as well. Reusing someone else's server would test their code.
if (real) process.env.PITTER_E2E_RUN ??= randomUUID()
const own = process.env.PITTER_E2E_PORT !== undefined
const devPort = own ? E2E_PORT + 2 : 5174
const devUrl = `http://127.0.0.1:${devPort}`
export default defineConfig({
  testDir: 'e2e',
  testIgnore: '**/smoke/**',
  workers: 1,
  use: {
    // Existing terminal and workspace suites start with a returning user's expanded tree.
    storageState: {
      cookies: real
        ? [
            {
              name: 'pitter_session',
              value: E2E_TOKEN,
              domain: '127.0.0.1',
              path: '/api/v1',
              httpOnly: true,
              secure: false,
              expires: -1,
              sameSite: 'Strict' as const,
            },
          ]
        : [],
      origins: [devUrl, ...(real ? [new URL(E2E_URL).origin] : [])].map((origin) => ({
        origin,
        localStorage: [{ name: 'pitter.sharedWorktreesOpen', value: 'true' }],
      })),
    },
    baseURL: devUrl,
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    // Chat, terminal switching, remote management and knowledge are also checked in WebKit.
    {
      name: 'webkit',
      use: { browserName: 'webkit' },
      testMatch: /(visual-.*|admin-mock|agent-empty|agent-mock|knowledge-mock|terminal-chat-mock)\.spec\.ts/,
    },
  ],
  webServer: [
    { command: `pnpm dev --port ${devPort}`, url: devUrl, reuseExistingServer: !own, timeout: 60_000 },
    ...(real
      ? [
          {
            // Replaces the shell with exec so SIGTERM reaches the server (it cleans up the test worktree on exit).
            command:
              'pnpm --filter @pitter/daemon bundle >/dev/null && pnpm build >/dev/null && exec ../../node_modules/.bin/tsx e2e/real-server.ts',
            wait: { stdout: /e2e server ready/ },
            ignoreHTTPSErrors: true,
            reuseExistingServer: false,
            timeout: 120_000,
            gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 20_000 },
            stdout: 'pipe' as const,
          },
        ]
      : []),
  ],
})
