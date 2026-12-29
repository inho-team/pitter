import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('pitter.sharedWorktreesOpen'))
  await page.goto('/?mock=1&lang=en')
})

for (const screen of ['search', 'settings']) {
  test(`${screen} keeps keyboard navigation inside and restores focus on dismiss`, async ({ page }) => {
    const trigger = page.locator(`[data-screen=${screen}]`)
    await trigger.click()
    const dialog = page.getByRole('dialog')
    const start = dialog.locator('input').first()
    await expect(start).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(dialog.locator(':focus')).toHaveCount(1)
    await page.keyboard.press('Tab')
    await expect(start).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
  })
}

test('Go to offers worktrees only after enabling advanced mode', async ({ page }) => {
  const open = page.locator('[data-screen=search]')
  await open.click()
  const search = page.getByRole('dialog').getByRole('combobox')
  await expect(search).toHaveAttribute('placeholder', /Find chats/)
  await expect(search).not.toHaveAttribute('placeholder', /worktrees/)
  await search.press('Escape')
  await page.locator('[data-screen=settings]').click()
  const settings = page.getByRole('dialog').getByRole('searchbox')
  await settings.fill('Advanced mode')
  await settings.press('Enter')
  const toggle = page.getByRole('checkbox', { name: 'Advanced mode', exact: true })
  await expect(toggle).toBeFocused()
  await toggle.check()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('pitter.advancedMode'))).toBe('true')
  await page.reload()
  await open.click()
  await expect(search).toHaveAttribute('placeholder', /worktrees/)
})
