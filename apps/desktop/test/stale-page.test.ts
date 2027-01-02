import { _electron as electron } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'

const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))

/** Takes the port that the app will take next: 47800, or the first free one after it. */
async function previousVersion() {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.setHeader('cache-control', 'max-age=3600')
    res.end('<!doctype html><title>Previous version</title>')
  })
  for (let port = 47800; ; port++) {
    const taken = await new Promise<boolean>((done, fail) => {
      server.once('error', (e: NodeJS.ErrnoException) => (e.code === 'EADDRINUSE' ? done(true) : fail(e)))
      server.listen(port, '127.0.0.1', () => done(false))
    })
    if (!taken) return server
    server.removeAllListeners('error')
  }
}

test('after an update the window does not open the cached page of the previous version', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-stale-page-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
  const userData = join(dir, 'data')
  const old = await previousVersion()
  const url = `http://127.0.0.1:${(old.address() as AddressInfo).port}/`
  // Fills the HTTP cache of the profile the way the previous version did.
  const visitor = join(dir, 'visitor.cjs')
  writeFileSync(
    visitor,
    `const { app, BrowserWindow } = require('electron')
app.setPath('userData', ${JSON.stringify(userData)})
app.whenReady().then(() => new BrowserWindow({ show: false }).loadURL(${JSON.stringify(url)}))`,
  )
  const before = await electron.launch({ args: [visitor] })
  const page = await before.firstWindow()
  await expect.poll(() => page.title()).toBe('Previous version')
  await before.close()
  old.closeAllConnections()
  await new Promise((done) => old.close(done))

  const app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  onTestFinished(() => app.close())
  const win = await app.firstWindow()
  await win.waitForLoadState()
  // Otherwise the app took another port and this test would prove nothing.
  expect(win.url()).toBe(url)
  expect(await win.title()).toBe('Pitter')
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
})
