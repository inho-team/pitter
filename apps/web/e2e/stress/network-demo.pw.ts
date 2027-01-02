import { expect, type Page, type Route } from '@playwright/test'
import { checkSettled, SLOW_3G, throttle, watchRuntime } from '@pitter/qa-engine'
import { conclude, shoot, stress } from './conclude.js'
import { BUSY, checkDemo, CHAT, openDemo, TAB, view } from './demo.js'

// The demo talks to no server, so only its own files can be late or missing. network-server.pw.ts covers the rest.

/** Settings are one of the parts that load when they are first opened. */
const SETTINGS = /\/assets\/SettingsDialog-[^/]+\.js$/

async function openSettings(page: Page) {
  const frame = await openDemo(page, 'queue', view('any').size)
  await frame.locator(CHAT).first().waitFor()
  const settings = frame.getByRole('button', { name: 'Settings', exact: true })
  await settings.click()
  return { frame, settings, dialog: frame.getByRole('dialog', { name: 'Settings' }) }
}

const slow = view('demo-slow-3g')
stress(slow, async (page, info) => {
  const runtime = watchRuntime(page)
  // The files are served uncompressed here. The published site compresses them to about a third.
  const { latency, download, upload } = SLOW_3G
  await throttle(page, { latency, download: download * 3, upload })
  const started = Date.now()
  const frame = await openDemo(page, 'queue', slow.size)
  await frame.locator(CHAT).first().waitFor({ timeout: 100_000 })
  console.log(`demo-slow-3g: the chat showed after ${Math.round((Date.now() - started) / 1000)} s`)
  const findings = [...(await checkDemo(frame)), ...(await checkSettled(frame, { busy: BUSY })), ...runtime()]
  await shoot(page, slow)
  await conclude(info, slow, findings, ['Open the demo on slow 3G'])
})

const late = view('demo-part-five-seconds-late')
stress(late, async (page, info) => {
  const runtime = watchRuntime(page)
  await page.route(SETTINGS, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5000))
    await route.continue()
  })
  const { frame, dialog } = await openSettings(page)
  // The rest of the app keeps working while the part loads.
  const waiting = await checkDemo(frame)
  await frame.locator('[data-composer] textarea').fill('Typed while settings load')
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  const findings = [
    ...waiting,
    ...(await checkDemo(frame)),
    ...(await checkSettled(frame, { busy: BUSY })),
    ...runtime(),
  ]
  await shoot(page, late)
  await conclude(info, late, findings, ['Open settings while their file arrives 5 seconds late'])
})

const failures: Record<string, (route: Route) => Promise<void>> = {
  'cut-off': (route) => route.abort('connectionreset'),
  'error-500': (route) => route.fulfill({ status: 500 }),
}
for (const [name, fail] of Object.entries(failures)) {
  const of = view(`demo-part-${name}`)
  stress(of, async (page, info) => {
    const runtime = watchRuntime(page, [SETTINGS])
    await page.route(SETTINGS, fail)
    const { frame, dialog } = await openSettings(page)
    await expect(frame.getByText('Part of this page could not load.')).toBeVisible()
    await shoot(page, of)

    await page.unroute(SETTINGS)
    await frame.getByRole('button', { name: 'Reload' }).click()
    // The demo opens its first channel after a reload, not the scenario.
    await frame.locator(TAB).first().waitFor()
    await frame.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(dialog).toBeVisible()
    const findings = [...(await checkDemo(frame)), ...(await checkSettled(frame, { busy: BUSY })), ...runtime()]
    await conclude(info, of, findings, [
      `Open settings while their file fails (${name})`,
      'Reload as the notice says and open settings again',
    ])
  })
}
