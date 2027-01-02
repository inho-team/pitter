import { expect, test } from '@playwright/test'
import { openView } from './open-view.js'

for (const viewport of ['desktop', 'mobile']) {
  test(`guided approval keeps unrelated sample requests out of the ${viewport} frame`, async ({ page }) => {
    await page.goto(`/?demo=1&scenario=approval&viewport=${viewport}&lang=en`)
    const app = page.getByTestId('demo-frame').contentFrame()
    const approve = app.getByRole('button', { name: 'Approve edits', exact: true })
    await expect(approve).toBeVisible()
    await expect(app.getByRole('region', { name: 'Agent activity' })).toHaveCount(0)
    await approve.click()
    await expect(app.getByRole('log')).toContainText('I added the steps for starting a chat to both guides.')
  })
}

for (const name of ['Approve once', 'Deny']) {
  test(`live activity answers a simple mock request with ${name}`, async ({ page }) => {
    await page.goto('/?mock=1&lang=en')
    const feed = page.getByRole('region', { name: 'Agent activity' })
    await feed.locator('header button').focus()
    const decision = feed.getByRole('button', { name, exact: true })
    await decision.click()
    await expect(decision).toHaveCount(0)
    await openView(page, 'Work floor')
    const pane = page.getByRole('region', { name: 'Work floor' })
    await expect(pane.locator('.work-card').first()).toBeVisible()
    await expect(pane.locator('.work-card[data-state=attention]')).toHaveCount(0)
  })
}

for (const width of [390, 1440]) {
  test(`live activity keeps controls accessible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/?mock=1&lang=en&workSample=1' + (width === 390 ? '&device=1' : ''))
    const feed = page.getByRole('region', { name: 'Agent activity' })
    await expect(feed).toBeVisible()
    await feed.locator('header button').focus()
    await expect(feed.getByRole('button', { name: 'Fold' })).toBeVisible()
    await expect(feed.locator('.activity-state').first()).toHaveCSS('animation-name', 'none')
    for (const button of await feed.getByRole('button').all()) {
      const box = await button.boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(44)
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(width)
    }
    expect(
      await feed.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        return Array.from(document.querySelectorAll('[data-composer],[role=tablist],.phone-screen')).every((other) => {
          const r = other.getBoundingClientRect()
          return (
            !r.height ||
            !r.width ||
            r.top >= rect.bottom ||
            r.bottom <= rect.top ||
            r.left >= rect.right ||
            r.right <= rect.left
          )
        })
      }),
    ).toBe(true)
    await feed.locator('header button').press('Escape')
    await expect(feed.getByRole('button', { name: 'Show all' })).toBeVisible()
  })
}

// 가짜 API로 작업 현장을 확인한다(+ 메뉴, 바뀌는 카드, 거르기, 답하러 가기).
test('work floor shows live cards and opens the chat that needs an answer', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&workSample=1')
  await openView(page, 'Work floor')
  const pane = page.getByRole('region', { name: 'Work floor' })
  await expect(pane.locator('.work-card')).toHaveCount(3)
  const files = pane.locator('.work-card[data-state=working] .work-files').first()
  await expect(files).toContainText('src/Header.tsx')
  await expect(files).toContainText('2 more files')
  const paths = files.locator('li > span[title]')
  const order = await paths.allTextContents()
  const before = await files.textContent()
  await expect.poll(() => files.textContent()).not.toBe(before)
  expect(await paths.allTextContents()).toEqual(order)
  await pane.getByRole('button', { name: 'Needs you 1' }).click()
  await expect(pane.locator('.work-card')).toHaveCount(1)
  const card = pane.locator('.work-card')
  await expect(card.getByText('master', { exact: true })).toBeVisible()
  await card.getByRole('button', { name: /: Open chat$/ }).click()
  await expect(pane).toHaveCount(0)
  await expect(page.locator('[data-agent-pane]:visible')).toHaveCount(1)
  await page.getByRole('button', { name: '← Work floor' }).click()
  await expect(pane.locator('.work-card').first()).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Work floor' })).toHaveAttribute('aria-selected', 'true')
})

test('an approval is decided on the work floor without opening the chat', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await openView(page, 'Work floor')
  const pane = page.getByRole('region', { name: 'Work floor' })
  await expect(pane.getByText('pnpm test --filter upload')).toBeVisible()
  await pane.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(pane.getByRole('button', { name: 'Allow', exact: true })).toHaveCount(0)
  await expect(pane.locator('.work-card[data-state=attention]')).toHaveCount(0)
})

test('a render started by hand gets its own card and opens in the videos tab', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await openView(page, 'Videos')
  const dlg = page.getByRole('region', { name: 'Videos' })
  await dlg.getByRole('button', { name: 'New render' }).click()
  await dlg.getByLabel('Episode file').fill('/projects/videos/hello/episode.json')
  await dlg.getByRole('button', { name: 'Check' }).click()
  await dlg.getByRole('button', { name: 'Start render' }).click()
  await openView(page, 'Work floor')
  await page.getByRole('button', { name: 'Videos: Open video' }).click()
  await expect(dlg).toBeVisible()
})

test('작업 현장에 다녀온 뒤 일반 채널에서 다시 연 채팅은 그 채널로 돌아간다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await openView(page, '작업 현장')
  await page.locator('.work-card[data-state=attention] .work-foot button').click()
  await page.getByRole('button', { name: '← 작업 현장' }).click()
  await page.locator('.ch-row').filter({ hasText: '하린' }).click()
  await page.locator('[data-session]').first().click()
  await page.getByRole('button', { name: '← 하린' }).click()
  await expect(page.locator('.room-compose')).toBeVisible()
})

test('long titles leave room for elapsed time across work grid widths', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await openView(page, '작업 현장')
  const card = page.locator('.work-card[data-state=working]').first()
  await expect(card.locator('.work-time')).toBeVisible()
  for (const width of [1024, 1440, 2048]) {
    await page.setViewportSize({ width, height: 900 })
    // Measure the real card styles with four worst-case titles without editing live React nodes.
    const fits = await card.evaluate((source) => {
      const grid = document.createElement('ul')
      grid.className = 'work-grid'
      for (const time of ['59:59', '2h 12m', '59:59', '2h 12m']) {
        const copy = source.cloneNode(true) as HTMLElement
        copy.querySelector('.work-who strong')!.textContent = 'https://example.com/' + 'x'.repeat(100)
        copy.querySelector('.work-time')!.textContent = ' ' + time
        grid.append(copy)
      }
      source.parentElement!.after(grid)
      const ok =
        [...grid.children].every((el) => {
          const status = el.querySelector('.work-state')!
          const box = status.getBoundingClientRect()
          const bounds = el.getBoundingClientRect()
          return box.left >= bounds.left && box.right <= bounds.right && status.scrollWidth <= status.clientWidth
        }) && grid.scrollWidth <= grid.clientWidth
      grid.remove()
      return ok
    })
    expect(fits).toBe(true)
  }
})

test('answer opens the originating thread even when two devices share a session ID', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&workThread=1')
  await openView(page, 'Work floor')
  const card = page.locator('.work-card[data-state=attention]')
  await expect(card.getByRole('button', { name: '#release · master' })).toBeVisible()
  await card.getByRole('button', { name: /: Open chat$/ }).click()
  await expect(page.locator('.room-compose')).toBeVisible()
  await expect(page.getByText('upload request', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('other request', { exact: true })).toHaveCount(0)
  await expect(page.locator('.room-thread')).toHaveCount(0)
})

test('rail cards show a delegated ticket and Answer returns to the assigned thread', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('pitter.rail.tools.v1', JSON.stringify({ work: true })))
  await page.goto('/?mock=1&lang=en&workThread=1&workTicket=1')
  await page.getByRole('navigation', { name: 'App rail' }).getByRole('button', { name: 'Work floor' }).click()
  const card = page.locator('.work-card[data-state=attention]')
  await expect(card.getByRole('button', { name: '#release · PIT-40 · master' })).toBeVisible()
  await card.getByRole('button', { name: /: Open chat$/ }).click()
  await expect(page.getByText('upload request', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('other request', { exact: true })).toHaveCount(0)
})
