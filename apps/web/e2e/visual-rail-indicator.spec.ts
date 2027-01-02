import { expect, test } from '@playwright/test'
import { contrastOf, SKINS } from '@pitter/protocol'

for (const theme of ['dark', 'light'])
  test('the bar beside the open panel stands out in every skin, ' + theme, async ({ page }) => {
    for (const skin of SKINS) {
      await page.goto(`/?mock=1&lang=en&skin=${skin}&theme=${theme}`)
      await expect(page.locator('html')).toHaveAttribute('data-skin', skin)
      const open = page.locator('.rail-button[aria-pressed=true]')
      await expect(open).toHaveCount(1)
      const [bar, rail] = await open.evaluate((button) => {
        // The canvas resolves every CSS color syntax to plain RGB.
        const canvas = document.createElement('canvas').getContext('2d')!
        return [
          getComputedStyle(button, '::before').backgroundColor,
          getComputedStyle(button.closest('.rail')!).backgroundColor,
        ].map((color) => {
          canvas.fillStyle = color
          canvas.fillRect(0, 0, 1, 1)
          const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data
          return '#' + [r!, g!, b!].map((part) => part.toString(16).padStart(2, '0')).join('')
        })
      })
      // WCAG 2.1 asks for 3:1 on graphics that show the state of a control.
      expect.soft(contrastOf(bar!, rail!), `${skin} ${bar} on ${rail}`).toBeGreaterThanOrEqual(3)
    }
  })
