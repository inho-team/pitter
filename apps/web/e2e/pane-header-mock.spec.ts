import { expect, test, type Page } from '@playwright/test'
import { contrastOf, SKINS } from '@pitter/protocol'

/** Measures the text of the open pane header against what is painted behind it, including inherited opacity. */
const measure = (page: Page, selected: boolean) =>
  page.locator('.pane-header').evaluate((header, selected) => {
    header.setAttribute('data-selected', String(selected))
    // The canvas resolves every CSS color syntax and blends translucent layers.
    const canvas = document.createElement('canvas').getContext('2d')!
    const paint = (element: Element, property: 'color' | 'backgroundColor') => {
      const { opacity, [property]: color } = getComputedStyle(element)
      canvas.globalAlpha = Number(opacity)
      canvas.fillStyle = color
      canvas.fillRect(0, 0, 1, 1)
    }
    const ground = (element: Element) => {
      if (element.parentElement) ground(element.parentElement)
      paint(element, 'backgroundColor')
    }
    const hex = () =>
      '#' +
      Array.from(canvas.getImageData(0, 0, 1, 1).data.slice(0, 3), (c) => c.toString(16).padStart(2, '0')).join('')
    return [...header.querySelectorAll('.pane-name, .pane-labels span')].map((text) => {
      ground(text)
      const background = hex()
      paint(text, 'color')
      return { text: text.textContent!, ink: hex(), background }
    })
  }, selected)

for (const theme of ['dark', 'light'])
  for (const remote of [false, true])
    test(`pane header text is readable in every skin, ${remote ? 'remote' : 'local'} ${theme}`, async ({ page }) => {
      await page.goto(`/?mock=1&lang=en&theme=${theme}`)
      await expect(page.locator('html')).toHaveClass(theme === 'light' ? /light/ : /^(?!.*light)/)
      const title = remote ? 'PowerShell' : 'zsh · st'
      await page.locator('[data-kind="terminal"]').filter({ hasText: title }).first().click()
      const name = page.locator('.pane-header .pane-name')
      await expect(name).toHaveText(title)
      // A terminal on another computer cannot be renamed, so its title is not a control.
      await expect(name).toBeEnabled({ enabled: !remote })
      await expect(name).toHaveCSS('cursor', remote ? 'default' : 'pointer')
      for (const skin of SKINS) {
        await page.evaluate((skin) => (document.documentElement.dataset.skin = skin), skin)
        for (const selected of [true, false]) {
          const texts = await measure(page, selected)
          expect(texts.length).toBeGreaterThan(0)
          for (const { text, ink, background } of texts)
            expect
              .soft(
                contrastOf(ink, background),
                `${skin} ${selected ? 'selected' : 'idle'} ${text} ${ink} on ${background}`,
              )
              .toBeGreaterThanOrEqual(4.5)
        }
      }
    })
