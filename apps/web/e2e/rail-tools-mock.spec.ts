import { expect, test } from '@playwright/test'

test('the menu stays usable while the rail hides itself', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Auto-hide app rail' }).check()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Show app rail' }).click()
  const rail = page.getByRole('navigation', { name: 'App rail' })
  await rail.getByRole('button', { name: 'Add tools' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Videos' }).click()
  await expect(rail.getByRole('button', { name: 'Videos' })).toBeVisible()
})
