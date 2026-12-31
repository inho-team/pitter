import { expect, test, type Locator, type Page } from '@playwright/test'

// Connects an assistant with the mock API, in the settings window. Phones do not offer it.
const text = {
  ko: {
    access: '연결한 어시스턴트가',
    start: '어시스턴트 연결',
    next: '다음',
    connect: '피클 연결',
    copy: '메시지 복사',
    key: '키 복사',
  },
  en: {
    access: 'Let connected assistants',
    start: 'Connect assistant',
    next: 'Next',
    connect: 'Connect Pickle',
    copy: 'Copy message',
    key: 'Copy key',
  },
}
const unlock = async (page: Page) => {
  await page.getByRole('button', { name: 'Unlock to manage' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Unlock remote management' })
  await sheet.getByLabel('PIN').fill('123456')
  await sheet.getByRole('button', { name: 'Unlock' }).tap()
  await expect(sheet).toHaveCount(0)
}
const overflow = (root: Locator) =>
  root.evaluate((el) =>
    [el, ...el.querySelectorAll('*')]
      .filter((e) => {
        // Selects keep a hidden native twin outside the view.
        if (e.closest('[aria-hidden=true]')) return false
        const { left, right } = e.getBoundingClientRect()
        return left < 0 || right > innerWidth + 1
      })
      .map((e) => e.outerHTML.slice(0, 80)),
  )

for (const lang of ['ko', 'en'] as const)
  test(`connects an assistant in settings (${lang})`, async ({ page }, info) => {
    await page.goto(`/?mock=1&lang=${lang}`)
    await page.getByRole('button', { name: lang === 'ko' ? '설정' : 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: lang === 'ko' ? '설정' : 'Settings' })
    const nav = dialog.locator('nav')
    await nav.getByRole('button', { name: lang === 'ko' ? '서비스 연동' : 'Integrations', exact: true }).click()
    const root = dialog.locator('[data-setting=assistants]')
    const say = text[lang]
    await root.getByRole('button', { name: say.start }).click()
    const guide = page.getByRole('dialog', { name: say.connect })
    const button = (name: string) => guide.getByRole('button', { name, exact: true })
    const shot = async (name: string) => {
      await guide.screenshot({ path: info.outputPath(`guide-${lang}-${name}.png`) })
      expect(await overflow(guide)).toEqual([])
    }
    await guide.getByRole('checkbox', { name: say.access }).check()
    await shot('ready')
    await button(say.next).click()
    await guide.getByRole('radio').first().check()
    await shot('project')
    await button(say.connect).click()
    await expect(button(say.copy)).toBeVisible()
    await expect(guide.getByText('mac.example.ts.net:10000')).toBeVisible()
    await shot('message')
    await button(say.next).click()
    await expect(button(say.key)).toBeVisible()
    await shot('key')
    await page.setViewportSize({ width: 660, height: 800 })
    await shot('key-narrow')
    await page.setViewportSize({ width: 1440, height: 900 })
    await button(say.next).click()
    await shot('waiting')
    // Escape closes only the guide.
    await page.keyboard.press('Escape')
    await expect(guide).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await expect(root.getByRole('article')).toHaveCount(1)
    expect(await overflow(root)).toEqual([])
  })

test.describe('phone', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })
  test('leaves connecting assistants to the computer', async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=en')
    await page.getByRole('button', { name: 'Settings', exact: true }).tap()
    await page.getByRole('button', { name: 'Phone access' }).tap()
    await unlock(page)
    await expect(page.getByRole('button', { name: 'Unlock to manage' })).toHaveCount(0)
    await expect(page.locator('[data-setting=assistants]')).toHaveCount(0)
  })
})
