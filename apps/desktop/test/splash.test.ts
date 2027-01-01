import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { pageUrl } from '../src/remote.js'
import { splashText } from '../src/splash.js'

vi.mock('electron', () => ({}))

const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
const page = fileURLToPath(new URL('../assets/splash.html', import.meta.url))
let app: ElectronApplication
let userData: string

beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'pitter-splash-'))
  app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1', PITTER_TEST_SPLASH: '1' },
  })
})
afterAll(async () => {
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
})

test('the start window comes before the server and leaves once the main window is ready', async () => {
  const read = () => {
    try {
      return JSON.parse(readFileSync(join(userData, 'startup-times.json'), 'utf8')) as {
        steps: Record<string, number>
      }[]
    } catch {
      return []
    }
  }
  await expect.poll(() => read().length, { timeout: 30_000 }).toBe(1)
  const { splash, server, painted } = read()[0]!.steps
  expect(splash).toBeLessThan(server!)
  expect(server).toBeLessThan(painted!)
  await expect.poll(() => app.windows().map((w) => new URL(w.url()).protocol)).toEqual(['http:'])
})

test('the start window shows the step, the progress and a way to go on', async () => {
  const opened = app.waitForEvent('window')
  await app.evaluate(
    ({ BrowserWindow }, url) => void new BrowserWindow({ show: false, width: 600, height: 338 }).loadURL(url),
    pageUrl(page, { lang: 'ko', version: 'v1.0.0', text: splashText(true, { step: 'starting' }).text }),
  )
  const w = await opened
  const text = w.getByRole('status')
  const bar = w.getByRole('progressbar')
  const skip = w.getByRole('button')
  await expect.poll(() => text.textContent()).toBe('Pitter 시작 중…')
  expect(await w.locator('#version').textContent()).toBe('v1.0.0')
  expect([await skip.count(), await bar.getAttribute('aria-valuenow')]).toEqual([0, null])
  const show = (step: Parameters<typeof splashText>[1]) =>
    w.evaluate((s) => (window as unknown as { show(s: unknown): void }).show(s), splashText(true, step))
  await show({ step: 'downloading', version: '1.1.0', progress: 42 })
  expect(await text.textContent()).toBe('새 버전 1.1.0 다운로드 중… 42%')
  expect(await bar.getAttribute('aria-valuenow')).toBe('42')
  expect(await skip.textContent()).toBe('건너뛰고 열기')
  await skip.click()
  expect(w.url()).toMatch(/#skip$/)
  await show({ step: 'starting' })
  expect([await skip.count(), await bar.getAttribute('aria-valuenow')]).toEqual([0, null])
  await w.close()
})
