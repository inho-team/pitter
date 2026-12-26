import { expect, test } from '@playwright/test'
import { openView } from './open-view.js'

for (const theme of ['dark', 'light']) {
  for (const motion of ['reduce', 'no-preference'] as const) {
    test(`mail search feedback in ${theme} with motion set to ${motion}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: motion })
      await page.goto(`/?mock=1&lang=en&theme=${theme}`)
      await openView(page, 'Mail')
      await expect(page.getByRole('option').first()).toBeVisible()
      // The mock resolves immediately. Read the loading frame before React replaces it.
      await page.evaluate(() => {
        const observer = new MutationObserver(() => {
          const spinner = document.querySelector('[role="status"] .ui-spinner')
          if (!spinner) return
          const style = getComputedStyle(spinner)
          document.body.dataset.spinner = style.animationName
          document.body.dataset.spinnerColor = style.borderTopColor
          observer.disconnect()
        })
        observer.observe(document.body, { childList: true, subtree: true })
      })
      const search = page.getByRole('searchbox', { name: 'Search mail' })
      await search.fill('unmatched-test-query')
      await search.press('Enter')
      const empty = page.getByText('No messages match.')
      await expect(empty).toBeVisible()
      await expect(empty.locator('.ui-spinner')).toHaveCount(0)
      await expect(page.locator('body')).toHaveAttribute('data-spinner', motion === 'reduce' ? 'none' : 'ui-spin')
      await expect(page.locator('body')).toHaveAttribute(
        'data-spinner-color',
        await empty.evaluate((el) => getComputedStyle(el).color),
      )
    })
  }
}
