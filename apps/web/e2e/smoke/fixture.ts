import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test as base, expect, type Page } from '@playwright/test'
import { startTestServer, TOKEN } from '../../../../packages/server/test/helpers.js'
import { startFakeImap } from '../../../../packages/mail/test/fake-imap.js'

async function start(dir: string, imap: Awaited<ReturnType<typeof startFakeImap>>) {
  const { server, auth, fake } = await startTestServer(
    {},
    {
      dataDir: dir,
      videoEngine: fileURLToPath(new URL('../../../../packages/video-engine/out/bin/vengine', import.meta.url)),
      externalPort: 0,
      webRoot: fileURLToPath(new URL('../../dist/', import.meta.url)),
      tailscale: async (args) =>
        args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : '',
      mail: {
        cleaner: {
          worker: fileURLToPath(new URL('../../../../packages/mail/src/clean-worker.ts', import.meta.url)),
          execArgv: ['--import', 'tsx'],
        },
        endpoints: { gmail: imap.endpoint },
      },
    },
  )
  fake.deps.speech.setup = async () => ({
    enabled: true,
    modelId: 'tiny',
    models: [{ id: 'tiny', label: 'Tiny', where: 'device', recommended: false, state: 'ready' }],
  })
  const local = async (path: string, body?: object, method = 'POST') => {
    const res = await fetch(server.url + '/api/v1/' + path, {
      method,
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) throw Error(path + ' ' + res.status + ' ' + (await res.text()))
    return res.json()
  }
  return { fake, server, local, dir, url: server.url + '/?lang=en' }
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
        await app.local('hosts/local', { name: 'Mac' })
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
