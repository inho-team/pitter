import { expect, test } from '@playwright/test'

test('a new demo ticket stays visible when opening release', async ({ page }) => {
  await page.goto('?demo=1&scenario=questions&viewport=desktop&lang=en')
  const app = page.getByTestId('demo-frame').contentFrame()
  const showTickets = () => app.getByRole('button', { name: 'Tickets', exact: true }).click()
  await showTickets()
  await app.getByRole('button', { name: 'New ticket' }).click()
  const dialog = app.getByRole('dialog', { name: 'New ticket' })
  await dialog.getByLabel('Title').fill('Review the first draft')
  await dialog.getByRole('button', { name: 'Create ticket' }).click()
  const ticket = app.locator('[data-ticket="k47"]')
  await expect(ticket).toContainText('Review the first draft')
  await app.getByRole('button', { name: 'Channels', exact: true }).click()
  await app.locator('.ch-row').filter({ hasText: 'release' }).first().click()
  await showTickets()
  await expect(app.getByRole('heading', { name: 'Tickets 8' })).toBeVisible()
  await expect(ticket).toContainText('Review the first draft')
})
