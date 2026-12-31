import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'

test('chat diff opens independently of the turn summary and scrolls inside the card', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&chat=activity')
  await openMember(page, 1440)
  const card = page.locator('.chat-diff')
  const toggle = card.getByRole('button', { name: 'Changed src/index.ts' })
  const patch = card.locator('pre')
  await expect(patch).toHaveCount(0)
  await toggle.click()
  await expect(patch).toContainText('+after')
  await expect(page.locator('.turn-activity pre')).toHaveCount(0)
  const addition = patch.locator('[data-tone="add"]')
  const removal = patch.locator('[data-tone="remove"]')
  const background = await removal.evaluate((el) => getComputedStyle(el).backgroundColor)
  await expect(addition).not.toHaveCSS('background-color', background)
  await addition
    .locator('span')
    .last()
    .evaluate((el) => (el.textContent = '+long'.repeat(500)))
  expect(await patch.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await toggle.click()
  await expect(patch).toHaveCount(0)
})
