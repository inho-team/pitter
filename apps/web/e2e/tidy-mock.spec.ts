import { expect, test } from '@playwright/test'

for (const width of [820, 1440])
  test(`알림과 겹치지 않는 카드에서 고른 것만 정리한다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/?mock=1&lang=ko&tidy=1')
    const view = page.getByRole('button', { name: '살펴보기' })
    await expect(view).toBeVisible()
    const card = (await page.locator('.tidy-card').boundingBox())!
    // The bar reaches both edges of the window. An empty strip beside it looks cut off.
    expect(card.x).toBe(0)
    expect(card.x + card.width).toBe(width)
    // Notices are 360 wide and 16 from the right edge. They must not cover the text or the buttons.
    for (const part of [page.locator('.tidy-card p'), view]) {
      const box = (await part.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(width - 16 - 360)
    }

    await view.click()
    const dialog = page.getByRole('dialog', { name: '병합된 작업 정리' })
    const dirty = dialog.getByRole('checkbox', { name: /feat\/pitter-desktop-workspace/ })
    await expect(dirty).toBeDisabled()
    await dialog.getByRole('button', { name: /^\d+개 정리$/ }).click()
    await expect(dialog.getByRole('status').first()).toHaveText('정리했어요')
    await expect(dialog.getByRole('button', { name: '닫기' }).last()).toBeVisible()
    await dialog.getByRole('button', { name: '닫기' }).last().click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.tidy-card')).toHaveCount(0)
  })

test('a completed thread opens archive review and its notice leaves DM Send clickable', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const compose = page.locator('.room-compose textarea')
  const send = page.locator('.room-send')
  await compose.fill('Check release')
  await send.click()
  const review = page.getByRole('button', { name: /Archive candidate/ })
  await expect(review).toHaveCount(1)
  await page.locator('.ch-row').filter({ hasText: '하린' }).first().click()
  await expect(review).toHaveCount(0)
  await expect(page.locator('.tidy-card')).toBeVisible()
  await compose.fill('Confirm release')
  await send.click()
  await expect(compose).toHaveValue('')
  await expect(review).toHaveCount(0)
  await page.locator('.ch-row').filter({ hasText: 'release' }).first().click()
  await page.locator('.room-thread').click()
  await review.click()
  const dialog = page.getByRole('dialog', { name: 'Tidy up merged work' })
  await expect(dialog).toContainText('Completed threads: 1')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
})
