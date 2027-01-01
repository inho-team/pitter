import { expect, test, type Page } from '@playwright/test'

const TABS = 10
const ROWS = 5000

/** Vite serves the harness as a module, so the real panes run without the rest of the app. */
async function open(page: Page, tabs: number, rows: number) {
  await page.route('**/terminal-parking', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><body style="margin:0"><div id="root"></div>
        <script type="module">
          import refresh from '/@react-refresh'
          refresh.injectIntoGlobalHook(window)
          window.$RefreshReg$ = () => {}
          window.$RefreshSig$ = () => (type) => type
          window.__vite_plugin_react_preamble_installed__ = true
          await import('/e2e/terminal-parking/harness.tsx')
        </script>`,
    }),
  )
  await page.clock.install()
  await page.goto('/terminal-parking')
  await page.waitForFunction(() => 'parkingStart' in window)
  await page.evaluate(
    async ([tabs, rows]) => {
      window.parking = await window.parkingStart(tabs!, rows!)
    },
    [tabs, rows],
  )
  await expect.poll(() => page.evaluate(() => window.parking.counts().rows)).toBeGreaterThanOrEqual(tabs * rows)
}

async function heap(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('HeapProfiler.enable')
  // Typed arrays behind the scrollback are freed a little after the objects that own them.
  for (let i = 0; i < 4; i++) {
    await cdp.send('HeapProfiler.collectGarbage')
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  const use: { usedSize: number; backingStorageSize?: number } = await cdp.send('Runtime.getHeapUsage')
  await cdp.detach()
  const mb = (n = 0) => Math.round(n / 1024 / 102.4) / 10
  return { heapMB: mb(use.usedSize), buffersMB: mb(use.backingStorageSize) }
}

const counts = (page: Page) => page.evaluate(() => window.parking.counts())
const MINUTE = 60_000
const wait = (page: Page, minutes: number) => page.clock.runFor(minutes * MINUTE)

test('hidden terminals leave the page after ten minutes and give their memory back', async ({ page }, info) => {
  await open(page, TABS, ROWS)
  /** 100 chunks of output to every terminal. */
  const talk = () =>
    page.evaluate(async () => {
      const before = window.parking.counts()
      for (let i = 0; i < 100; i++) for (const id of window.parking.ids) window.parking.output(id, `tick ${i}\r\n`)
      const after = window.parking.counts()
      return { dataMessages: after.dataMessages - before.dataMessages, writes: after.writes - before.writes }
    })
  const mounted = { ...(await counts(page)), ...(await heap(page)), talk: await talk() }
  await wait(page, 12)
  const parked = { ...(await counts(page)), ...(await heap(page)), talk: await talk() }
  await info.attach('measurements', { body: JSON.stringify({ mounted, parked }, null, 2) })
  console.log(JSON.stringify({ mounted, parked }, null, 2))

  expect(mounted).toMatchObject({ opened: TABS, attached: TABS })
  expect(parked).toMatchObject({ opened: 1, attached: TABS })
  expect(parked.rows).toBeLessThan(mounted.rows / 5)
  expect(parked.heapMB + parked.buffersMB).toBeLessThan((mounted.heapMB + mounted.buffersMB) / 2)
})

test('showing a parked terminal draws the same text, cursor and size without resizing the shell', async ({ page }) => {
  await open(page, 2, 300)
  const look = () => page.evaluate(() => window.parking.screen())
  await page.evaluate(() => window.parking.show(0))
  await page.clock.runFor(500)
  const before = await look()
  expect(before!.top).toBeGreaterThan(200)
  await page.evaluate(() => window.parking.show(1))
  await wait(page, 12)
  expect((await counts(page)).opened).toBe(1)
  const sent = await page.evaluate(() => window.parking.sent.length)
  await page.evaluate(() => window.parking.show(0))
  await page.clock.runFor(500)
  await expect.poll(look).toEqual(before)
  const after = await page.evaluate((from) => window.parking.sent.slice(from), sent)
  const messages = after.filter((m) => 'terminalId' in m && m.terminalId === 'krill:shell-1')
  const [cols, rows] = [before!.cols, before!.rows]
  expect(messages.filter((m) => m.type === 'terminal.attach')).toMatchObject([{ cols, rows }])
  expect(messages.map((m) => m.type).filter((type) => /resize|close|input/.test(type))).toEqual([])
})

test('a scrolled, selected or illustrated terminal stays on the page', async ({ page }) => {
  await open(page, 4, 300)
  for (const index of [0, 1, 2]) {
    await page.evaluate((i) => window.parking.show(i), index)
    await page.clock.runFor(200)
    await page.evaluate((i) => {
      const term = window.parking.visible()
      if (i === 0) term.scrollLines(-20)
      if (i === 1) term.select(0, term.buffer.active.viewportY, 5)
      if (i === 2) window.parking.output(window.parking.ids[2]!, '\x1bPq#1;2;100;0;0#1!32~\x1b\\')
    }, index)
    await page.clock.runFor(200)
  }
  await page.evaluate(() => window.parking.show(3))
  await wait(page, 25)
  expect((await counts(page)).opened).toBe(4)
})
