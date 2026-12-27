import { expect, test } from '@playwright/test'

for (const lang of ['en', 'ko']) {
  for (const left of [220, 280]) {
    test(`bot names fit the ${left}px sidebar in ${lang}`, async ({ page }) => {
      await page.addInitScript((left) => localStorage.setItem('pitter.panelWidths', JSON.stringify({ left })), left)
      await page.goto(`/?mock=1&lang=${lang}`)
      await page.locator('[data-screen=bots]').click()
      const panel = page.locator('[data-region=left]')
      await expect(panel.locator('[data-member]')).toHaveCount(6)
      await page.evaluate(() => document.fonts.ready)
      expect(await panel.evaluate((el) => el.clientWidth)).toBe(left)
      for (const name of [
        '서하',
        '태오',
        '하린',
        '민재',
        '도윤',
        '지안',
        lang === 'en' ? 'Pitter assistant' : 'Pitter 비서',
      ]) {
        const label = panel.getByText(name, { exact: true })
        await expect(label).toBeVisible()
        const fits = await label.evaluate((el) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          const clip = getComputedStyle(el).overflow === 'hidden' ? el : el.parentElement!
          return range.getBoundingClientRect().right <= clip.getBoundingClientRect().right + 1
        })
        expect(fits, name).toBe(true)
      }
    })
  }
}
