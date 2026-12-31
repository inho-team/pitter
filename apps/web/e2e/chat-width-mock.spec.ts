import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'

for (const width of ['comfortable', 'wide', 'full'] as const) {
  test(`the ${width} conversation aligns its queue, approval and composer`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto(`/?mock=1&lang=en&chat=question-queue&chatWidth=${width}`)
    const room = page.locator('.room-log')
    const composer = page.locator('.room-compose')
    await expect(room).toBeVisible()
    const roomWidth = (await room.locator('..').boundingBox())!.width
    const limit = { comfortable: 768, wide: 1024, full: roomWidth }[width]
    await expect(room).toHaveCSS('max-width', width === 'full' ? '100%' : limit + 'px')
    expect((await room.boundingBox())!.width).toBe(Math.min(roomWidth, limit))
    expect((await composer.boundingBox())!.width).toBe(Math.min(roomWidth - 40, limit))
    await openMember(page, 1920)
    const pane = page.locator('[data-agent-pane]')
    await expect(pane.locator('.approval-dock')).toBeVisible()
    const outer = (await pane.boundingBox())!
    const expected = { comfortable: 768, wide: 1024, full: outer.width }[width]
    for (const selector of ['[role=log]', '[data-queue]', '.approval-dock', 'div:has(> [data-composer])']) {
      const box = (await pane.locator(selector).boundingBox())!
      expect(box.width).toBe(expected)
      expect(box.x).toBeCloseTo(outer.x + (outer.width - expected) / 2, 0)
    }
    await info.attach(width, { body: await pane.screenshot(), contentType: 'image/png' })
  })
}

test('the phone ticket thread inherits the selected column without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&device=1&lang=en&workThread=1&workTicket=1&chatWidth=wide')
  await page.getByRole('button', { name: 'Tickets', exact: true }).click()
  await page
    .getByText(/Record 0\.3\.1 release notes/)
    .first()
    .click()
  await page.getByRole('button', { name: 'Thread', exact: true }).click()
  await expect(page.getByRole('log').getByText('upload request', { exact: true })).toBeVisible()
  await expect(page.locator('.room-compose blockquote')).toContainText('upload request')
  for (const selector of ['.room-log', '.room-compose']) {
    const element = page.locator(selector)
    await expect(element).toHaveCSS('max-width', '1024px')
    expect(await element.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await page.getByRole('button', { name: 'Tickets', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Tickets' })).toBeVisible()
})

test('expanded live reasoning scrolls inside the chat and opens at the latest line', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=long-reasoning')
  await openMember(page, 1440)
  await page.locator('[data-item="reasoning"] button').click()
  const reasoning = page.locator('.reasoning-text')
  await expect(reasoning).toBeVisible()
  await expect(reasoning.locator('p').last()).toHaveText('Reviewing change 60 of 60.')
  expect((await reasoning.boundingBox())!.height).toBeLessThanOrEqual(288)
  expect(await reasoning.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await expect(reasoning.locator('p').last()).toBeInViewport()
  await reasoning.hover()
  await page.mouse.wheel(0, -300)
  await expect(reasoning.locator('p').last()).not.toBeInViewport()
})
