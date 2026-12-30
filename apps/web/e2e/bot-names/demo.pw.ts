import { expect, test } from '@playwright/test'
const labels = {
  en: [
    'Seoha - Release manager',
    'Taeo - Build engineer',
    'Harin - QA',
    'Minjae - Backend developer',
    'Doyun - Windows engineer',
    'Jian - Docs reviewer',
  ],
  ko: [
    '서하 - 릴리스 매니저',
    '태오 - 빌드 엔지니어',
    '하린 - 품질 관리',
    '민재 - 백엔드 개발자',
    '도윤 - Windows 엔지니어',
    '지안 - 문서 검토자',
  ],
}
for (const lang of ['en', 'ko'] as const)
  test('demo bot names and roles in ' + lang, async ({ page }) => {
    await page.goto('?demo=1&scenario=background&viewport=desktop&lang=' + lang)
    const frame = page.getByTestId('demo-frame').contentFrame()
    for (const label of labels[lang]) await expect(frame.locator('.ch-row[title="' + label + '"]')).toBeVisible()
    if (lang === 'en') {
      await expect(frame.getByRole('button', { name: 'Stop Seoha', exact: true })).toBeVisible()
      await expect(frame.locator('body')).not.toContainText(/서하|태오|하린|민재|도윤|지안/)
    }
  })

test('mobile demo shows the English name in the stop button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('?demo=1&scenario=background&viewport=mobile&lang=en')
  const frame = page.getByTestId('demo-frame').contentFrame()
  await expect(frame.getByRole('button', { name: 'Stop Seoha', exact: true })).toBeVisible()
  await expect(frame.locator('body')).not.toContainText(/서하|태오|하린|민재|도윤|지안/)
})
