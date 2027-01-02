import { expect } from '@playwright/test'
import { test } from './fixture.js'

test('Settings fades on Escape and closes immediately with reduced motion', async ({ page, app }) => {
  await page.addInitScript(() => localStorage.setItem('pitter.advancedMode', 'true'))
  await page.goto(app.url)
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await expect(dialog).toBeVisible()
    const durations = await dialog.evaluate((el) => {
      const backdrop = el.closest('.ui-backdrop')!
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      return backdrop
        .getAnimations()
        .filter((a) => !(a instanceof CSSAnimation))
        .map((a) => a.effect?.getTiming().duration)
    })
    expect(durations).toEqual(reducedMotion === 'reduce' ? [] : [120])
    await expect(dialog).toHaveCount(0)
  }
})
