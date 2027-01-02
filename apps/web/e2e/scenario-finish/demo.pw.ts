import { expect, type Locator, type Page } from '@playwright/test'
import { contrastOf } from '@pitter/protocol'
import { test } from '../demo-fixture.js'

const open = async (page: Page, scenario: string, viewport: 'desktop' | 'mobile', lang: string, theme = 'dark') => {
  await page.goto(`?demo=1&scenario=${scenario}&viewport=${viewport}&lang=${lang}&theme=${theme}&skin=pitter`)
  return page.getByTestId('demo-frame').contentFrame()
}

const placeholderContrast = async (field: Locator) => {
  const [text, back] = await field.evaluate((el) =>
    [getComputedStyle(el, '::placeholder').color, getComputedStyle(el).backgroundColor].map(
      (rgb) =>
        '#' +
        rgb
          .match(/\d+/g)!
          .slice(0, 3)
          .map((n) => Number(n).toString(16).padStart(2, '0'))
          .join(''),
    ),
  )
  return contrastOf(text!, back!)
}

for (const lang of ['ko', 'en'])
  for (const theme of ['dark', 'light'])
    test(`phone registration has a readable example and a visible focus (${lang}, ${theme})`, async ({ page }) => {
      const app = await open(page, 'onboarding', 'mobile', lang, theme)
      const name = app.locator('form input').nth(1)
      expect(await placeholderContrast(name)).toBeGreaterThanOrEqual(4.5)
      await name.focus()
      await expect(name).toHaveCSS('outline-style', 'solid')
      await expect(name).not.toHaveCSS('box-shadow', 'none')
      expect((await name.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    })

for (const [lang, title, words] of [
  ['ko', '빠른 이동', ['자동화', '플러그인']],
  ['en', 'Go to', ['Automations', 'Plugins']],
] as const)
  test(`quick move fades out at the bottom edge and shows its last row whole (${lang})`, async ({ page }) => {
    const app = await open(page, 'queue', 'desktop', lang)
    await app.getByRole('button', { name: title, exact: true }).click()
    const list = app.locator('.move-list')
    for (const name of words) await expect(list.getByRole('option', { name, exact: true })).toHaveCount(1)
    await expect(list).toHaveCSS('mask-image', /linear-gradient/)
    await app.getByRole('combobox', { name: title }).press('ArrowUp')
    const last = list.getByRole('option').last()
    await expect(last).toHaveAttribute('aria-selected', 'true')
    // The last row stays above the 24px fade.
    await expect
      .poll(async () => {
        const [row, box] = [(await last.boundingBox())!, (await list.boundingBox())!]
        return Math.round(box.y + box.height - row.y - row.height)
      })
      .toBeGreaterThanOrEqual(23)
  })

for (const lang of ['ko', 'en'])
  test(`the reason a new tab is unavailable has room in its row (${lang})`, async ({ page }) => {
    const app = await open(page, 'queue', 'desktop', lang)
    await app.locator('[data-new-tab]').first().click()
    const row = app.getByRole('menuitem').filter({ has: app.locator('svg'), hasText: /Pitter/ })
    const space = await row.evaluate((el) => {
      const reason = el.querySelector('small')!.getBoundingClientRect()
      return el.getBoundingClientRect().bottom - reason.bottom
    })
    expect(space).toBeGreaterThanOrEqual(5)
  })
