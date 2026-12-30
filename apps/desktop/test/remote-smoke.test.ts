import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startPitterServer, type PitterServer } from '@pitter/server'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { expectNoTitleBar } from './title-bar.js'

// Launches remote mode (the Windows app) on a Mac with PITTER_REMOTE=1 and connects it to a Pitter server started in the test.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
const TOKEN = 'remote-smoke-token-0000000000000000000000000000000000'
let server: PitterServer
let ext: string
let code: string
let userData: string
let dataDir: string
let app: ElectronApplication | undefined

const local = (p: string, init: RequestInit = {}) =>
  fetch(`${server.url}${p}`, {
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
  }).then((r) => r.json())

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'krill-remote-server-'))
  userData = mkdtempSync(join(tmpdir(), 'krill-remote-app-'))
  server = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    webRoot: fileURLToPath(new URL('../../web/dist', import.meta.url)),
    log: () => {},
    tailscale: async (args) =>
      args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.example.ts.net.' } }) : '',
  })
  const st = (await local('/api/v1/remote', { method: 'PATCH', body: JSON.stringify({ enabled: true }) })) as {
    port: number
  }
  ext = `http://127.0.0.1:${st.port}`
  code = ((await local('/api/v1/remote/code', { method: 'POST' })) as { code: string }).code
})

afterAll(async () => {
  await app?.close()
  await server?.close()
  rmSync(userData, { recursive: true, force: true })
  rmSync(dataDir, { recursive: true, force: true })
})

const launch = () =>
  electron.launch({
    // Fix the screen language to English (regardless of the OS language).
    args: [main, '--lang=en-US'],
    env: { ...process.env, PITTER_REMOTE: '1', PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })

test('remote mode: takes an address, registers the computer, and opens Pitter on the local Mac', async () => {
  app = await launch()
  const win = await app.firstWindow()
  await win.getByRole('heading', { name: 'Connect to another Pitter server' }).waitFor({ timeout: 20_000 })
  // Screens without a header can also be dragged by the top to move the window.
  await expectNoTitleBar(win, ['#url', '#go'])
  await win.getByLabel('Pitter address').fill('http://example.com')
  await win.getByRole('button', { name: 'Connect' }).click()
  await expect.poll(() => win.getByRole('alert').textContent()).toBe('Only https addresses work.')
  await win.getByLabel('Pitter address').fill(ext)
  await win.getByRole('button', { name: 'Connect' }).click()
  await win.getByRole('heading', { name: 'Add this computer' }).waitFor({ timeout: 20_000 })
  await expectNoTitleBar(win, ['input', 'button'])
  await win.getByLabel('Code').fill(code)
  await win.getByLabel('Name of this computer').fill('Office PC')
  await win.getByRole('button', { name: 'Add this computer' }).click()
  await win.waitForSelector('.titlebar-left', { timeout: 20_000 })
  expect(new URL(win.url()).origin).toBe(ext)
  // The ticket panel starts closed without advanced mode.
  await expectNoTitleBar(win, ['.titlebar-left .brand-mark', '.rail button', '[data-opener="right"]'])
  await win.locator('[data-opener="right"]').click()
  await win.locator('[data-region="right"] [role="tab"]').first().waitFor()
  await expectNoTitleBar(win, ['[data-region="right"] [role="tab"]'])
  const k = await win.evaluate(() => {
    const w = (window as unknown as { pitter?: Record<string, unknown> }).pitter
    return { remote: w?.remote, token: w?.sessionToken, caffeinate: 'caffeinate' in (w ?? {}) }
  })
  expect(k).toEqual({ remote: true, token: '', caffeinate: false })
})

test('remote emergency stop uses the paired page and acknowledges a real server pause', async () => {
  const win = await app!.firstWindow()
  const pause = win.waitForResponse((r) => r.url() === ext + '/api/v1/computer/pause', { timeout: 5000 })
  const reply = app!.evaluate(({ BrowserWindow, MessageChannelMain }, origin) => {
    const { port1, port2 } = new MessageChannelMain()
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        port1.close()
        resolve(false)
      }, 4000)
      port1.once('message', ({ data }) => {
        clearTimeout(timer)
        port1.close()
        resolve(data === true)
      })
      port1.start()
      BrowserWindow.getAllWindows()[0]!.webContents.postMessage('pitter:remote:pause', origin, [port2])
    })
  }, ext)
  const [response, confirmed] = await Promise.all([pause, reply])
  expect(response.request().method()).toBe('POST')
  expect(await response.request().headerValue('dpop')).toBeTruthy()
  expect(response.status()).toBe(200)
  expect(confirmed).toBe(true)
  expect(await local('/api/v1/computer/resume', { method: 'POST' })).toEqual({ ok: true })
})

test('remote mode: shows server notifications as OS notifications', async () => {
  await app!.evaluate(({ Notification }) => {
    const g = globalThis as unknown as { shown: string[] }
    g.shown = []
    Notification.prototype.show = function (this: { title: string; body: string }) {
      g.shown.push(`${this.title}|${this.body}`)
    }
  })
  await local('/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ notify: { bell: true } }) })
  const { ticket } = (await local('/api/v1/ws-ticket', { method: 'POST' })) as { ticket: string }
  const socket = new WebSocket(server.url.replace(/^http/, 'ws') + '/api/v1/ws?ticket=' + encodeURIComponent(ticket))
  try {
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve()
      socket.onerror = () => reject(new Error('Could not open the local notification fixture.'))
    })
    socket.send(JSON.stringify({ v: 1, type: 'terminal.bell', hostId: 'local', terminalId: 'test-terminal' }))
    await expect
      .poll(() => app!.evaluate(() => (globalThis as unknown as { shown: string[] }).shown), { timeout: 10_000 })
      .toEqual(['Terminal bell|A terminal wants your attention.'])
  } finally {
    socket.close()
  }
})

test('remote mode: closing the window hides it, and relaunching connects to the saved address', async () => {
  // Call BrowserWindow.close(), the same as the user closing the window.
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await expect
    .poll(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible())))
    .toEqual([false])
  const proc = app!.process()
  const exited = proc.exitCode !== null ? Promise.resolve() : new Promise((r) => proc.once('exit', r))
  await app!.close()
  await exited
  // On Windows the helper processes release the single instance lock a little late.
  if (process.platform === 'win32') await new Promise((r) => setTimeout(r, 5000))
  app = await launch()
  const again = await app.firstWindow()
  await again.waitForSelector('.titlebar-left', { timeout: 20_000 })
  expect(new URL(again.url()).origin).toBe(ext)
})

test('remote mode: after a Windows shutdown or logoff (session-end), close closes the window, not hides it', async () => {
  await app!.firstWindow()
  await app!.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!
    w.emit('session-end')
    w.close()
  })
  await expect.poll(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)
})
