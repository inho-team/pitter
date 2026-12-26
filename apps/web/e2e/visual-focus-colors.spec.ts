import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = (file: string) => readFileSync(resolve('src', file + '.css'), 'utf8').replace(/@import[^;]+;/g, '')
const styles = [
  'theme/skins',
  'theme/tokens',
  'terminal/terminal-search',
  'terminal/pane-header',
  'terminal/fork-dialog',
  'terminal/quick-dialog',
  'agent/message-rail',
  'browser/browser',
  'chrome/tab-keys',
  'settings/quick-settings',
]
  .map(css)
  .join('\n')
for (const mode of ['dark', 'light']) {
  test('keyboard focus and error colors in ' + mode, async ({ page }) => {
    await page.setContent(`<html class="${mode}"><body class="kr">
 <div data-terminal-search><input></div>
 <div class="pane-header"><input></div>
 <div class="handoff-search"><input></div>
 <div class="rail-filter"><input></div>
 <div class="browser-strip"><input></div>
 <div class="browser-draw"><input></div>
 <input class="tab-rename">
 <div class="fork-dialog"><p role="alert">error</p></div>
 <div class="quick-dialog"><p role="alert">error</p></div>
 <div class="quick-remove"><button>remove</button></div>
 <span id="accent" style="color:var(--accent)"></span>
 </body></html>`)
    await page.addStyleTag({ content: styles })
    const accent = await page.locator('#accent').evaluate((el) => getComputedStyle(el).color)
    for (const field of await page.locator('input').all()) {
      await page.keyboard.press('Tab')
      await expect(field).toBeFocused()
      expect
        .soft(
          await field.evaluate((el) => {
            const style = getComputedStyle(el)
            return [style.outlineColor, style.outlineStyle, style.outlineWidth, style.outlineOffset]
          }),
        )
        .toEqual([accent, 'solid', '2px', '-2px'])
    }
    for (const element of await page.locator('[role=alert], .quick-remove button').all()) {
      expect
        .soft(await element.evaluate((el) => getComputedStyle(el).color))
        .toBe(mode === 'dark' ? 'rgb(248, 165, 158)' : 'rgb(179, 38, 30)')
    }
  })
}
