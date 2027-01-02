import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

test('dialogs and drawers enter once and respect reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setContent(
    '<div class="ui-backdrop"><section class="ui-dialog"></section></div><aside data-region="left"></aside>',
  )
  await page.addStyleTag({ content: '* { animation-play-state: paused !important }' })
  await page.addStyleTag({ content: readFileSync('src/theme/tokens.css', 'utf8').replace(/^@import.*$/gm, '') })
  const animations = () => page.evaluate(() => document.getAnimations().map((a) => (a as CSSAnimation).animationName))
  expect(await animations()).toEqual(expect.arrayContaining(['ui-reveal', 'ui-panel']))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(animations).toEqual([])
})

test('switching tabs fades the visible pane without replaying on text updates or terminal output', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setContent(
    '<div class="tab-area-panel" hidden></div><div class="tab-area-panel"><div data-terminal></div></div>',
  )
  await page.addStyleTag({ content: '* { animation-play-state: paused !important }' })
  await page.addStyleTag({ content: readFileSync('src/theme/tokens.css', 'utf8').replace(/^@import.*$/gm, '') })
  const result = await page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>('[hidden]')!
    const before = document.getAnimations().length
    pane.hidden = false
    const [fade] = pane.getAnimations()
    pane.textContent = 'Updated'
    return [before, (fade as CSSAnimation)?.animationName, pane.getAnimations()[0] === fade]
  })
  expect(result).toEqual([0, 'ui-fade', true])
})
