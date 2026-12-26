import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'

test('a failed chat can be retried without losing the tab or side panel', async ({ page }) => {
  await page.route('**/agent/AgentPane.tsx*', async (route) => {
    const response = await route.fetch()
    const source = await response.text()
    const body = source.replace(
      /function AgentPane\([^)]*\)\s*\{/,
      (match) => match + ' if (location.search.includes("crash=pane")) throw new Error("mock panel failure");',
    )
    await route.fulfill({ response, body })
  })
  await page.goto('/?mock=1&lang=en&crash=pane')
  await openMember(page, 1440)
  const retry = page.getByRole('button', { name: 'Retry this panel' })
  await expect(retry).toBeVisible()
  await expect(page.getByRole('tab').first()).toBeVisible()
  await expect(page.locator('[data-member="m1"]').first()).toBeVisible()
  await page.getByRole('tab', { name: 'release', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
  await page.getByRole('tab', { name: '서하' }).click()
  await expect(retry).toBeVisible()
  await page.evaluate(() => history.replaceState(null, '', '/?mock=1&lang=en'))
  await retry.click()
  await expect(retry).toHaveCount(0)
  await expect(page.locator('[data-tab-panel] [data-composer] textarea')).toBeVisible()
})
