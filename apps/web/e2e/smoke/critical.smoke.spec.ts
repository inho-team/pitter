import { proof } from '../../../../packages/server/test/socket-ticket.js'
import { expect } from '@playwright/test'
import { test, openChat } from './fixture.js'

test('a new session streams a reply and returns to idle', async ({ page, app }) => {
  const box = await openChat(page, app)
  await box.fill('hello')
  await box.press('Enter')
  await expect.poll(() => app.fake.agentStreams.length).toBeGreaterThan(0)
  const stream = app.fake.agentStreams.at(-1)!
  expect(app.fake.agentCalls.find((c) => c.method === 'create')?.args).toEqual(
    expect.arrayContaining([expect.objectContaining({ text: 'hello' })]),
  )
  stream.sink.onPage({ fence: 1, working: true, items: [{ id: 'q', revision: 0, kind: 'user', text: 'hello' }] })
  await expect(page.getByRole('button', { name: 'Stop Claude Code', exact: true })).toBeVisible()
  stream.sink.onBatch({
    items: [{ id: 'a', revision: 0, kind: 'assistant', text: 'Smoke response' }],
    removed: [],
    working: false,
  })
  await expect(page.locator('[data-item="answer"]')).toContainText('Smoke response')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
})

test('voice inserts at the caret and cancellation leaves the draft intact', async ({ page, app }) => {
  const box = await openChat(page, app)
  await box.fill('before  after')
  await box.evaluate((node) => (node as HTMLTextAreaElement).setSelectionRange(7, 7))
  const composer = page.locator('[data-composer]')
  const mic = composer.getByRole('button', { name: 'Voice input', exact: true })
  await mic.click()
  await expect.poll(() => app.fake.agentCalls.filter((c) => c.method === 'speech.chunk').length).toBeGreaterThan(0)
  await composer.getByRole('button', { name: 'Finish voice input' }).click()
  await expect(box).toHaveValue('before hello there after')
  await mic.click()
  await expect.poll(() => app.fake.agentCalls.filter((c) => c.method === 'speech.start').length).toBe(2)
  await composer.getByRole('button', { name: 'Cancel voice input' }).click()
  await expect(box).toHaveValue('before hello there after')
  await expect
    .poll(() =>
      app.fake.agentCalls
        .map((c) => c.method)
        .filter((m) => ['speech.start', 'speech.finish', 'speech.cancel'].includes(m)),
    )
    .toEqual(['speech.start', 'speech.finish', 'speech.start', 'speech.cancel'])
  expect(app.fake.agentCalls.some((c) => ['send', 'create'].includes(c.method))).toBe(false)
})

test('mail blocks tracking until requested', async ({ page, app }) => {
  await app.local('mail/accounts', {
    provider: 'gmail',
    address: 'me@example.com',
    password: 'app-pass',
    label: 'Home',
    color: '#112233',
  })
  const requests: string[] = []
  await page.route('https://tracker.invalid/**', (route) => {
    requests.push(route.request().url())
    return route.fulfill({ status: 204 })
  })
  await page.goto(app.url)
  await page.locator('[data-new-tab]').click()
  await page.getByRole('menuitem', { name: 'Mail', exact: true }).click()
  await page.getByText('Smoke inbox').first().click()
  const frame = page.getByTitle('Message text')
  await expect(frame).toHaveAttribute('sandbox', 'allow-popups')
  await expect(frame.contentFrame().getByText('Message content')).toBeVisible()
  expect(requests).toHaveLength(0)
  const images = page.waitForResponse(
    (r) => r.url().includes('/messages/') && new URL(r.url()).searchParams.get('images') === '1',
  )
  await page.getByRole('button', { name: 'Show images' }).click()
  expect((await images).ok()).toBe(true)
  await expect.poll(() => requests).toEqual(['https://tracker.invalid/pixel'])
})

test('a paired phone keeps its cookie until revocation closes the socket', async ({ page, app }) => {
  const { port } = await app.local('remote', { enabled: true }, 'PATCH')
  const { code } = await app.local('remote/code')
  const origin = 'http://127.0.0.1:' + port
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(origin + '/pair?code=' + code + '&lang=en')
  await page.getByLabel('Name of this phone').fill('Smoke phone')
  await page.getByRole('button', { name: 'Add this phone' }).click()
  await expect(page.locator('[data-layout="mobile"]')).toBeVisible()
  expect((await page.context().cookies(origin)).some((cookie) => cookie.httpOnly)).toBe(true)
  const replay = await page.request.post(origin + '/api/v1/pair', {
    headers: { dpop: proof(origin + '/api/v1/pair') },
    data: { name: 'Another phone', code },
  })
  expect(replay.status()).toBe(400)
  expect(await replay.json()).toMatchObject({ code: 'pairing_failed' })
  await page.reload()
  await expect(page.locator('[data-layout="mobile"]')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Add this phone' })).toHaveCount(0)
  const [device] = await app.local('devices', undefined, 'GET')
  await app.local('devices/' + device.id, undefined, 'DELETE')
  await expect(page.getByRole('heading', { name: 'Add this phone' })).toBeVisible()
})

test('approval resolves across desktop and phone widths and rejects replay', async ({ page, app }) => {
  const box = await openChat(page, app)
  await box.fill('approval')
  await box.press('Enter')
  await expect.poll(() => app.fake.agentStreams.length).toBeGreaterThan(0)
  const stream = app.fake.agentStreams.at(-1)!
  const review = page.getByText(/Review skills, templates and bot instructions/)
  await expect(review).toBeVisible()
  const status = app.fake.statusSubs[0]!
  status.sink.onSnapshot([
    {
      hostId: status.hostId,
      sessionId: stream.sessionId,
      agent: 'claude',
      worktreeId: 'wt-1',
      title: 'Smoke approval',
      updatedAt: Date.now(),
      status: 'attention',
    },
  ])
  const approval = { title: 'Review smoke change', options: [{ id: 'ok', label: 'Allow', intent: 'allow' }] }
  const pending = () =>
    app.fake.agentStreams.at(-1)!.sink.onPage({
      items: [{ id: 'approval', revision: 1, kind: 'approval', approval: { ...approval, state: 'pending' } }],
      fence: 1,
      working: true,
    })
  pending()
  const card = page.getByRole('group', { name: approval.title })
  await expect(card.getByRole('button', { name: 'Allow' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(review).toBeHidden()
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page
    .locator('section')
    .filter({ has: page.getByText('Needs you · 1', { exact: true }) })
    .getByRole('button', { name: /Smoke approval/ })
    .click()
  await expect.poll(() => app.fake.agentStreams.filter((s) => !s.closed).length).toBeGreaterThan(0)
  pending()
  await expect(card).toHaveAttribute('data-mobile', 'true')
  await card.getByRole('button', { name: 'Allow' }).click()
  const called = () => app.fake.agentCalls.filter((c) => c.method === 'approve')
  await expect.poll(() => called().length).toBe(1)
  app.fake.agentStreams.at(-1)!.sink.onBatch({
    items: [
      { id: 'approval', revision: 2, kind: 'approval', approval: { ...approval, state: 'resolved', selected: 'ok' } },
    ],
    removed: [],
    working: false,
  })
  await expect(card.locator('.approval-answer')).toContainText('Allow')
  const hostId = app.fake.statusSubs[0]!.hostId
  const reply = await page.evaluate(
    async ({ hostId, sessionId }) => {
      const { ticket } = await (
        await fetch('/api/v1/ws-ticket', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + window.pitter!.sessionToken },
        })
      ).json()
      const ws = new WebSocket('ws://' + location.host + '/api/v1/ws?ticket=' + ticket)
      return new Promise<string>((resolve) => {
        ws.onopen = () =>
          ws.send(
            JSON.stringify({
              v: 1,
              type: 'agent.approve',
              hostId,
              sessionId,
              itemId: 'approval',
              revision: 1,
              optionId: 'ok',
              reqId: 'replay',
            }),
          )
        ws.onmessage = (e) => {
          const data = JSON.parse(e.data)
          if (data.reqId === 'replay') {
            ws.close()
            resolve(data.code)
          }
        }
      })
    },
    { hostId, sessionId: stream.sessionId },
  )
  expect(reply).toBe('request_gone')
  expect(called()).toHaveLength(1)
})
