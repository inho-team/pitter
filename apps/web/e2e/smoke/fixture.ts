import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test as base, expect, type Page } from '@playwright/test'
import { E2E_TOKEN as TOKEN } from '../real-env.js'
import { startFakeImap } from '../../../../packages/mail/test/fake-imap.js'

async function start(dir: string, imap: Awaited<ReturnType<typeof startFakeImap>>) {
  const { startPitterServer } = await import('../../../../packages/server/src/index.js')
  const requests: string[] = []
  const decisions: string[] = []
  const gate = Promise.withResolvers<void>()
  const server = await startPitterServer({
    sessionToken: TOKEN,
    port: 0,
    cliPort: 0,
    cloudflarePort: 0,
    browsersHome: join(dir, 'browser'),
    localProviders: [
      {
        id: 'claude',
        available: async () => true,
        run: async (turn) => {
          requests.push(turn.text)
          turn.connected('thread')
          turn.started('turn')
          if (turn.text === 'Smoke approval') {
            decisions.push(
              await turn.approve({
                id: 'approval',
                revision: 1,
                kind: 'approval',
                approval: {
                  state: 'pending',
                  title: 'Review smoke change',
                  options: [
                    { id: 'ok', label: 'Allow', intent: 'allow_once' },
                    { id: 'no', label: 'Deny', intent: 'reject_once' },
                  ],
                },
              }),
            )
          } else await gate.promise
          turn.item({ id: 'reply', revision: 1, kind: 'assistant', text: 'Smoke response' })
        },
      },
    ],
    dataDir: dir,
    videoEngine: fileURLToPath(new URL('../../../../packages/video-engine/out/bin/vengine', import.meta.url)),
    externalPort: 0,
    webRoot: fileURLToPath(new URL('../../dist/', import.meta.url)),
    tailscale: async (args) => (args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : ''),
    mail: {
      cleaner: {
        worker: fileURLToPath(new URL('../../../../packages/mail/src/clean-worker.ts', import.meta.url)),
        execArgv: ['--import', 'tsx'],
      },
      endpoints: { gmail: imap.endpoint },
    },
  })
  const local = async (path: string, body?: object, method = 'POST') => {
    const res = await fetch(server.url + '/api/v1/' + path, {
      method,
      headers: { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) throw Error(path + ' ' + res.status + ' ' + (await res.text()))
    return res.json()
  }
  return { requests, decisions, respond: gate.resolve, server, local, dir, url: server.url + '/?lang=en' }
}
type App = Awaited<ReturnType<typeof start>>
export const test = base.extend<{ app: App }>({
  app: async ({ page: _page }, runTest) => {
    const dir = mkdtempSync(join(tmpdir(), 'pitter-smoke-'))
    const imap = await startFakeImap([
      {
        uid: 1,
        at: new Date(),
        subject: 'Smoke inbox',
        body: {
          type: 'text/html',
          body: Buffer.from('<p>Message content</p><img src="https://tracker.invalid/pixel">'),
        },
      },
    ])
    try {
      const app = await start(dir, imap)
      try {
        await app.server.openLocalProject?.(realpathSync(mkdtempSync(join(dir, 'project-'))))
        await _page.context().addInitScript(
          ({ base, token }) => {
            if (location.origin === base)
              Object.defineProperty(window, 'pitter', {
                value: { sessionToken: token, platform: 'darwin', appVersion: 'test' },
              })
          },
          { base: app.server.url, token: TOKEN },
        )
        await runTest(app)
      } finally {
        app.respond()
        await app.server.close()
      }
    } finally {
      await imap.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  },
})

export async function openChat(page: Page, app: App) {
  await page.addInitScript(() => localStorage.setItem('pitter.advancedMode', 'true'))
  await page.goto(app.url)
  await page.getByRole('button', { name: 'Shared worktrees', expanded: false }).click()
  await page.locator('[data-kind="worktree"]').first().click()
  await page.locator('[data-new-tab]').click()
  await page.getByRole('menuitem', { name: /Claude Code/ }).click()
  const box = page.locator('[data-composer] textarea')
  await expect(box).toBeVisible()
  return box
}
