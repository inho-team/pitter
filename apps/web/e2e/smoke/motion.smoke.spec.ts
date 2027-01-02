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

test('the knowledge spinner stops with reduced motion and keeps its open ring', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setContent('<p class="kn-wait"><span class="kn-spin" aria-hidden="true"></span>Searching</p>')
  await page.addStyleTag({ content: ':root { --line4: rgb(200, 200, 200); --accent: rgb(0, 0, 200) }' })
  await page.addStyleTag({ content: readFileSync('src/knowledge/knowledge.css', 'utf8') })
  const spinner = page.locator('.kn-spin')
  const animations = () => spinner.evaluate((el) => el.getAnimations().length)
  expect(await animations()).toBe(1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(animations).toBe(0)
  await expect(spinner).toBeVisible()
  await expect(spinner).toHaveCSS('border-top-color', 'rgb(0, 0, 200)')
  await expect(spinner).toHaveCSS('border-bottom-color', 'rgb(200, 200, 200)')
})

for (const [name, file] of [
  ['work-bar', 'src/work/work.css'],
  ['video-bar', 'src/video/video.css'],
] as const)
  test(`${name} grows from the left without changing layout`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setContent(
      `<div class="kr" style="width: 200px"><div style="display: grid"><span class="${name}"><span></span></span></div></div>`,
    )
    await page.addStyleTag({ content: readFileSync(file, 'utf8') })
    const fill = page.locator(`.${name} > span`)
    const fillTo = (scale: number) =>
      fill.evaluate((el, value) => {
        el.style.transform = `scaleX(${value})`
        const box = el.getBoundingClientRect()
        const track = el.parentElement!.getBoundingClientRect()
        const moving = el.getAnimations().map((a) => (a as CSSTransition).transitionProperty)
        return { left: box.left - track.left, width: box.width, layout: el.clientWidth, moving }
      }, scale)
    for (const scale of [0, 0.5, 1])
      expect(await fillTo(scale)).toEqual({ left: 0, width: 200 * scale, layout: 200, moving: [] })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(fill).toHaveCSS('transition-duration', '0.3s')
    expect((await fillTo(0.25)).moving).toEqual(['transform'])
  })
