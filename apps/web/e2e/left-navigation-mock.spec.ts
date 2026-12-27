import { expect, test } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

test('fresh navigation exposes everyday views and remembers an expanded tree', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const left = page.locator('aside[data-region=left]')
  const tree = left.getByRole('button', { name: 'Shared worktrees' })
  await expect(tree).toHaveAttribute('aria-expanded', 'false')
  await expect(left.locator('.workspace-tree')).toHaveCount(0)
  await expect(left.locator('.ch-list')).toHaveCSS('max-height', 'none')
  await left.getByRole('button', { name: 'Add device' }).click()
  await expect(page.getByRole('dialog', { name: 'Add device' })).toBeVisible()
  await page.keyboard.press('Escape')
  await left.getByRole('button', { name: 'Work floor' }).click()
  await expect(page.getByRole('region', { name: 'Work floor' })).toBeVisible()
  await left.getByRole('button', { name: 'Tickets' }).click()
  await expect(page.locator('aside[data-region=right]').getByRole('tab', { name: /Tickets/ })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await tree.click()
  await page.reload()
  await expect(tree).toHaveAttribute('aria-expanded', 'true')
  await expect(left.locator('.workspace-tree')).toBeVisible()
  await left.getByRole('button', { name: 'Activity' }).click()
  await expect(left.getByText('Recent notifications and activity')).toBeVisible()
})

test('the short landscape drawer scrolls from chat actions to terminal rows', async ({ page }) => {
  await page.setViewportSize({ width: 874, height: 300 })
  await page.goto('/?mock=1&lang=en')
  const rail = page.getByRole('navigation', { name: 'App rail' })
  await rail.getByRole('button', { name: 'Work floor' }).click()
  await expect(page.getByRole('region', { name: 'Work floor' })).toBeVisible()
  await expect(page.locator('aside[data-region=left]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Open left panel' }).click()
  const left = page.locator('aside[data-region=left]')
  await left.getByRole('button', { name: 'Shared worktrees' }).click()
  const row = left.locator('[data-terminal-id=t1]')
  await row.scrollIntoViewIfNeeded()
  await expect(row).toBeInViewport()
  await left.getByRole('button', { name: 'Tickets' }).click()
  await expect(page.locator('aside[data-region=right]')).toBeVisible()
})
