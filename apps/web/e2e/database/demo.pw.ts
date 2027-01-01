import { expect, test } from '@playwright/test'
import { contrastOf } from '@pitter/protocol'

for (const theme of ['dark', 'light']) {
  test(`database connection form stays readable in ${theme}`, async ({ page }) => {
    await page.goto(`?demo=1&scenario=questions&viewport=desktop&lang=ko&theme=${theme}&skin=pitter`)
    const app = page.getByTestId('demo-frame').contentFrame()
    await app.getByRole('button', { name: '설정', exact: true }).click()
    const settings = app.getByRole('dialog', { name: '설정', exact: true })
    await settings.getByRole('button', { name: '일반', exact: true }).click()
    await settings.getByRole('checkbox', { name: '데이터베이스', exact: true }).check()
    await page.keyboard.press('Escape')
    await app.getByRole('button', { name: '데이터베이스', exact: true }).click()
    await app.getByRole('button', { name: 'DB 연결 추가' }).first().click()
    const dialog = app.getByRole('dialog', { name: 'DB 연결 추가' })
    await expect(dialog).toBeVisible()
    const colors = await dialog.evaluate((el) => {
      const hex = (rgb: string) =>
        '#' +
        rgb
          .match(/\d+/g)!
          .map((n) => Number(n).toString(16).padStart(2, '0'))
          .join('')
      const background = hex(getComputedStyle(el).backgroundColor)
      const ink = (selector: string) => hex(getComputedStyle(el.querySelector(selector)!).color)
      return { background, title: ink('h2'), label: ink('.cn-field'), help: ink('.cn-hint') }
    })
    for (const ink of [colors.title, colors.label, colors.help]) {
      expect(contrastOf(ink, colors.background)).toBeGreaterThanOrEqual(4.5)
    }
    await dialog.getByText('그룹 · 색', { exact: true }).click()
    const picker = dialog.locator('input[type=color]')
    await picker.fill('#43aabb')
    await expect(dialog.locator('input[name=color]')).toHaveValue('#43aabb')
  })
}
