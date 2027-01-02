import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { PickedElement } from '@pitter/protocol'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { startSite } from './site.js'

// A press picks what is at the pressed spot, whatever the page knows about the mouse. The window is hidden.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
const AREA = { x: 300, y: 200, width: 700, height: 500 }
type Bridge = { pitter: { sessionToken: string } }
let app: ElectronApplication
let win: Page
let userData: string
let site: Awaited<ReturnType<typeof startSite>>
let page: string

beforeAll(async () => {
  site = await startSite()
  userData = mkdtempSync(join(tmpdir(), 'pitter-browser-pick-press-'))
  app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
})

const js = <T>(code: string) =>
  app.evaluate(async ({ webContents }, c) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
    return (await wc.executeJavaScript(c)) as T
  }, code)
const attached = () =>
  app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .find((w) => w.getURL().endsWith('/pick'))!
      .debugger.isAttached(),
  )

beforeEach(async () => {
  await app.evaluate(() => {
    for (const p of globalThis.pitterBrowser.snapshot().pages) globalThis.pitterBrowser.closePage(p.id)
  })
  await expect
    .poll(() =>
      app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getURL().endsWith('/pick'))),
    )
    .toBe(false)
  page = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, `${site.url}/pick`)
  await expect
    .poll(() => js<string>('document.readyState + !!document.getElementById("low")').catch(() => ''))
    .toBe('completetrue')
  await win.evaluate(`window.pitter.browser.place(${JSON.stringify(page)}, ${JSON.stringify(AREA)})`)
  await js(
    "window.got = []; for (const t of ['mousedown', 'mouseup', 'click', 'touchstart', 'touchend']) addEventListener(t, () => got.push(t), true)",
  )
})

const pick = () =>
  win.evaluate(
    (id) =>
      fetch(`/api/v1/browser/pages/${id}/pick`, {
        method: 'POST',
        headers: { authorization: `Bearer ${(window as unknown as Bridge).pitter.sessionToken}` },
      }).then((r) => r.json() as Promise<{ element: PickedElement | null }>),
    page,
  )
/** Presses at a spot of the view, like the system does, without going through the debugger the picker uses. */
const press = async (x: number, y: number) => {
  // Give inspect mode time to turn on.
  await new Promise((r) => setTimeout(r, 500))
  await app.evaluate(
    ({ BrowserWindow, webContents }, { x, y, id }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
      const w = BrowserWindow.getAllWindows().find((w) =>
        w.contentView.children.some((v) => (v as Electron.WebContentsView).webContents?.id === wc.id),
      )
      if (!w) throw new Error(`The page is not in a window: ${id}`)
      const from = w.getContentBounds()
      const area = w.contentView.children
        .find((v) => (v as Electron.WebContentsView).webContents?.id === wc.id)!
        .getBounds()
      for (const type of ['mouseDown', 'mouseUp'] as const)
        wc.sendInputEvent({
          type,
          x,
          y,
          globalX: from.x + area.x + x,
          globalY: from.y + area.y + y,
          button: 'left',
          clickCount: 1,
        })
    },
    { x, y, id: page },
  )
}
/** The picked selector, or 'lost' if the press picked nothing. */
const picked = async (got: ReturnType<typeof pick>) => {
  const lost = new Promise<'lost'>((r) => setTimeout(() => r('lost'), 3000))
  const first = await Promise.race([got, lost])
  return first === 'lost' ? first : first.element?.selector
}

test('a press still picks when the mouse leaves the page right before it', async () => {
  for (const [y, selector] of [
    [70, '#buy'],
    [280, '#in'],
  ] as const) {
    const got = pick()
    await expect.poll(attached).toBe(true)
    await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
      const leave = () => wc.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 })
      const send = wc.debugger.sendCommand.bind(wc.debugger)
      // The mouse leaves after every move, including one that the picker sends itself.
      wc.debugger.sendCommand = async (method, params, sessionId) => {
        const reply: unknown = await send(method, params, sessionId)
        if ((params as { type?: string } | undefined)?.type === 'mouseMoved') leave()
        return reply
      }
      leave()
    })
    await press(100, y)
    expect(await picked(got)).toBe(selector)
    expect(await js('got')).toEqual([])
  }
})

test('picks inside a scaled cross-origin iframe', async () => {
  // At half its size from its top left corner, the button inside is at 50..110 and 250..270.
  await js(
    "Object.assign(document.querySelector('iframe').style, { transform: 'scale(.5)', transformOrigin: '0 0' }); undefined",
  )
  for (const [x, selector] of [
    [105, '#in'],
    [130, 'html'],
  ] as const) {
    const got = pick()
    await expect.poll(attached).toBe(true)
    await press(x, 260)
    expect(await picked(got)).toBe(selector)
  }
})

test('picks the pressed element on a page shown at a phone size', async () => {
  await app.evaluate((_e, id) => globalThis.pitterBrowser.act(id, { do: 'view', id: 'mobile-m' }), page)
  await expect.poll(attached).toBe(true)
  const shown = () =>
    app.evaluate(({ BrowserWindow, webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
      return BrowserWindow.getAllWindows()
        .flatMap((w) => w.contentView.children)
        .find((v) => (v as Electron.WebContentsView).webContents?.id === wc.id)!
        .getBounds()
    })
  await expect.poll(async () => (await shown()).width).toBeLessThan(AREA.width)
  await new Promise((r) => setTimeout(r, 500))
  const at = await js<{ x: number; y: number }>(
    "(() => { const r = document.getElementById('buy').getBoundingClientRect(); const v = visualViewport; return { x: (r.right - 5) / v.width, y: (r.bottom - 5) / v.height } })()",
  )
  const { width, height } = await shown()
  const got = pick()
  await press(Math.round(at.x * width), Math.round(at.y * height))
  expect(await picked(got)).toBe('#buy')
  expect(await js('got')).toEqual([])
})
