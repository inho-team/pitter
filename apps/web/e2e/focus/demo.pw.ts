import { expect, test, type Locator } from '@playwright/test'
import { contrastOf } from '@pitter/protocol'

/** The ring and what it is drawn on, as a keyboard user sees them. */
async function ringOf(button: Locator) {
  // Leave and come back with the keyboard. A browser may hide the ring after a click.
  await button.press('Tab')
  await button.page().keyboard.press('Shift+Tab')
  await expect(button).toBeFocused()
  return button.evaluate((element) => {
    const hex = (color: string) => {
      const paint = document.createElement('canvas').getContext('2d')!
      paint.fillStyle = color
      paint.fillRect(0, 0, 1, 1)
      const [r, g, b] = paint.getImageData(0, 0, 1, 1).data
      return '#' + [r, g, b].map((part) => part!.toString(16).padStart(2, '0')).join('')
    }
    const style = getComputedStyle(element)
    return {
      visible: element.matches(':focus-visible') && style.outlineStyle === 'solid',
      color: hex(style.outlineColor),
      fill: hex(style.backgroundColor),
      /** How much of the fill is left between the ring and the edge. */
      margin: -parseFloat(style.outlineOffset) - parseFloat(style.outlineWidth),
    }
  })
}

for (const theme of ['light', 'dark'])
  test(`the focus ring stands out on filled buttons in the ${theme} theme`, async ({ page }) => {
    const open = async (scenario: string) => {
      await page.goto(`?demo=1&scenario=${scenario}&viewport=desktop&lang=en&theme=${theme}&skin=pitter`)
      return page.getByTestId('demo-frame').contentFrame()
    }
    const check = async (button: Locator) => {
      const ring = await ringOf(button)
      expect(ring.visible).toBe(true)
      expect(contrastOf(ring.color, ring.fill)).toBeGreaterThanOrEqual(3)
      // On the edge, half of the contrast would depend on what is behind the button.
      expect(ring.margin).toBeGreaterThan(0)
    }

    await check((await open('tour')).locator('.approval-actions button[data-primary]').first())

    const app = await open('questions')
    const surface = app.locator('.question-surface')
    await surface.locator('.question-option').first().click()
    await check(surface.locator('.question-footer button').last())
  })
