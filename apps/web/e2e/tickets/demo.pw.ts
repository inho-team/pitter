import { expect, test } from '@playwright/test'

test('a new demo ticket stays visible when opening release', async ({ page }) => {
  await page.goto('?demo=1&scenario=questions&viewport=desktop&lang=en')
  const app = page.getByTestId('demo-frame').contentFrame()
  await app.getByRole('button', { name: 'Right panel' }).click()
  await app.getByRole('button', { name: 'New ticket' }).click()
  const dialog = app.getByRole('dialog', { name: 'New ticket' })
  await dialog.getByLabel('Title').fill('Review the first draft')
  await dialog.getByRole('button', { name: 'Create ticket' }).click()
  const ticket = app.locator('[data-ticket="k47"]')
  await expect(ticket).toContainText('Review the first draft')
  await app.locator('.ch-row').filter({ hasText: 'release' }).first().click()
  await expect(app.getByRole('tab', { name: /Tickets/ })).toHaveAccessibleName('Tickets 8')
  await expect(ticket).toContainText('Review the first draft')
})
