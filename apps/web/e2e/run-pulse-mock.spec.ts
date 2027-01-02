import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
for (const theme of ['light', 'dark']) {
  test(`chat activity fits a phone in ${theme} with motion reduced`, async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=en&chat=pulse&theme=' + theme)
    await page.getByRole('button', { name: 'Spaces' }).click()
    await page.getByRole('button', { name: /zsh · st/ }).click()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page
      .locator('[data-kind=host]')
      .getByRole('button', { name: /Summarize the 0.3.1/ })
      .click()
    const panel = page.getByRole('region', { name: 'Run activity' })
    await expect(panel).toBeVisible()
    const card = panel.getByRole('region', { name: 'Run steps' })
    await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '2 of 2 steps')
    await expect(card.locator('[data-done]').first()).toHaveCSS('transition-property', 'none')
    expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(panel).toHaveCSS('background-color', theme === 'light' ? 'rgb(248, 250, 252)' : 'rgb(26, 32, 42)')
    const contrast = await panel.evaluate((el) => {
      const light = (color: string) =>
        color
          .match(/\d+/g)!
          .slice(0, 3)
          .map((n) => Number(n) / 255)
          .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0)
      const bg = light(getComputedStyle(el).backgroundColor)
      return Array.from(el.querySelectorAll('strong,.pulse-summary span')).map((item) => {
        const fg = light(getComputedStyle(item).color)
        return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05)
      })
    })
    expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5)
    await expect(panel.getByRole('status')).toHaveText('Activity has paused')
    const tape = panel.getByRole('group')
    await tape.press('Home')
    await expect(panel.locator('.pulse-readout')).toContainText('Read')
    await tape.press('End')
    await expect(panel.locator('.pulse-readout')).toContainText('Edits')
    await expect(tape.locator('button').first()).toHaveCSS('transition-property', 'none')
    expect(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth),
    ).toBe(true)
    for (const name of ['Ask for an update', 'Stop']) {
      const box = await panel.getByRole('button', { name }).boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(44)
      expect(box!.x + box!.width).toBeLessThanOrEqual(390)
    }
  })
}
