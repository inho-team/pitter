import { expect, type Page, type TestInfo, type WebSocketRoute } from '@playwright/test'
import { checkAlive, checkKept, checkSettled, viewId, watchRuntime, type QaCheckFinding } from '@pitter/qa-engine'
import { openChat, test } from '../smoke/fixture.js'
import { conclude, shoot, type StressView } from './conclude.js'
import { BUSY, COMPOSER, CRASHED, DESKTOP, TAB } from './demo.js'

// A bad network between the built app and a real Pitter server. Only the model that answers is replaced.

test.use({ viewport: DESKTOP })

const LOST = 'Reconnecting. Task status is unavailable.'
const API = '**/api/v1/**'
/** The failures that a test causes on purpose. */
const OWN = [/\/api\/v1\//]
const DRAFT = 'A draft that must not get lost'

const declare = (screen: string) => {
  const view: StressView = { screen, size: DESKTOP, theme: 'dark', lang: 'en' }
  return { view, details: { annotation: { type: 'view', description: JSON.stringify(view) } } }
}

/** Recovered means that nothing loads, nothing crashed and the text the person was writing is still there. */
async function recovered(page: Page, info: TestInfo, view: StressView, runtime: QaCheckFinding[], steps: string[]) {
  const frame = page.mainFrame()
  const findings = [
    ...(await checkAlive(frame, { root: '#root', crashed: CRASHED })),
    ...(await checkSettled(frame, { busy: BUSY })),
    ...(await checkKept(frame, [{ what: 'draft', selector: COMPOSER, value: DRAFT }])),
    ...runtime,
  ]
  await shoot(page, view)
  await conclude(info, view, findings, steps)
}

/** Lets the test cut the live connection and hold back new ones. */
async function controlSocket(page: Page) {
  let live: WebSocketRoute | undefined
  let down = false
  await page.routeWebSocket(/\/api\/v1\/ws\?/, (socket) => {
    if (down) return void socket.close({ code: 1011 })
    live = socket
    socket.connectToServer()
  })
  return {
    cut: async () => {
      down = true
      await live!.close({ code: 1011 })
    },
    restore: () => (down = false),
  }
}

const cut = declare('server-socket-cut')
test(viewId(cut.view), cut.details, async ({ page, app }, info) => {
  const runtime = watchRuntime(page, OWN)
  const socket = await controlSocket(page)
  const box = await openChat(page, app)
  await box.fill('hello')
  await box.press('Enter')
  await expect.poll(() => app.requests).toEqual(['hello'])
  await box.fill(DRAFT)

  await socket.cut()
  await expect(page.getByText(LOST)).toBeVisible()
  // The answer arrives while nobody is connected.
  app.respond()
  await page.waitForTimeout(3000)
  await expect(page.getByText(LOST)).toBeVisible()
  await expect(box).toHaveValue(DRAFT)

  socket.restore()
  await expect(page.getByText(LOST)).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('[data-item="answer"]')).toHaveText(/Smoke response/)
  await expect(page.locator('[data-item="user"]')).toHaveCount(1)
  await expect(page.locator('[data-tab]')).toHaveCount(1)
  expect(app.requests).toEqual(['hello'])
  await recovered(page, info, cut.view, runtime(), [
    'Send a message and type a draft',
    'Cut the WebSocket and refuse new ones for 3 seconds. The answer is finished meanwhile',
    'Allow WebSockets again',
  ])
})

const offline = declare('server-offline')
test(viewId(offline.view), offline.details, async ({ page, app, context }, info) => {
  const runtime = watchRuntime(page, OWN)
  const socket = await controlSocket(page)
  const box = await openChat(page, app)
  await box.fill('hello')
  await box.press('Enter')
  await expect.poll(() => app.requests).toEqual(['hello'])
  app.respond()
  await expect(page.locator('[data-item="answer"]')).toHaveText(/Smoke response/)
  await box.fill(DRAFT)

  for (let round = 0; round < 3; round++) {
    await context.setOffline(true)
    await socket.cut()
    await expect(page.getByText(LOST)).toBeVisible()
    await expect(box).toHaveValue(DRAFT)
    socket.restore()
    await context.setOffline(false)
    await expect(page.getByText(LOST)).toHaveCount(0, { timeout: 15_000 })
  }
  await expect(page.locator('[data-item="answer"]')).toHaveCount(1)
  // The browser may want a font while it is offline. Only this outage causes that error.
  const others = runtime().filter(({ actual }) => actual !== 'net::ERR_INTERNET_DISCONNECTED')
  await recovered(page, info, offline.view, others, [
    'Send a message, wait for the answer and type a draft',
    'Go offline and online again three times',
  ])
})

const late = declare('server-five-seconds-late')
test(viewId(late.view), late.details, async ({ page, app }, info) => {
  const runtime = watchRuntime(page)
  const box = await openChat(page, app)
  const answers = page.locator('[data-item="answer"]')
  await box.fill('hello')
  await box.press('Enter')
  await expect.poll(() => app.requests).toEqual(['hello'])
  app.respond()
  await expect(answers).toHaveText(/Smoke response/)

  await page.route(API, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5000))
    await route.continue().catch(() => {})
  })
  await page.reload()
  await expect(answers).toHaveCount(1, { timeout: 60_000 })
  await expect(page.locator(TAB)).toHaveCount(1)
  await box.fill('again')
  await box.press('Enter')
  await expect.poll(() => app.requests, { timeout: 30_000 }).toEqual(['hello', 'again'])
  app.respond()
  await expect(answers).toHaveCount(2, { timeout: 60_000 })
  await box.fill(DRAFT)
  await recovered(page, info, late.view, runtime(), [
    'Send a message, then delay every API request by 5 seconds',
    'Reload, send another message and wait for the answer',
  ])
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

for (const [name, fail] of Object.entries({
  500: 'answers with HTTP 500',
  aborted: 'is cut off',
})) {
  const broken = declare(`server-${name}`.replace('500', 'error-500'))
  test(viewId(broken.view), broken.details, async ({ page, app }, info) => {
    const runtime = watchRuntime(page, OWN)
    const box = await openChat(page, app)
    await box.fill(DRAFT)
    await page.getByRole('button', { name: 'Tickets', exact: true }).click()
    let failed = 0
    await page.route(API, (route) => {
      failed++
      if (name === 'aborted') return route.abort('connectionreset')
      return route.fulfill({ status: 500, json: { code: 'internal', message: 'Internal error' } })
    })
    await page.getByRole('button', { name: 'New ticket' }).click()
    const dialog = page.getByRole('dialog', { name: 'New ticket' })
    const title = dialog.getByLabel('Title')
    const save = dialog.getByRole('button', { name: 'Create ticket' })
    await title.fill('Written while the server fails')
    await save.click()
    // The person learns about it, keeps the text and can try again.
    await expect(page.locator('.notice[role=alert]').first()).toBeVisible()
    expect(failed).toBeGreaterThan(0)
    await expect(title).toHaveValue('Written while the server fails')
    await expect(save).toBeEnabled()

    await page.unroute(API)
    await save.click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-ticket]').filter({ hasText: 'Written while the server fails' })).toHaveCount(1)
    await recovered(page, info, broken.view, runtime(), [
      `Every API request ${fail}`,
      'Create a ticket, see the notice, and create it again once the server works',
    ])
  })
}
