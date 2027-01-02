import { expect, test } from '@playwright/test'

for (const lang of ['ko', 'en']) {
  test('the approved caption stays in the chat and the message stash is empty in ' + lang, async ({ page }) => {
    const ko = lang === 'ko'
    await page.goto('?demo=1&scenario=tour&viewport=desktop&lang=' + lang)
    const app = page.getByTestId('demo-frame').contentFrame()
    await expect(
      app.getByText(ko ? '이 대화에 영상 소개 초안을 남길까요?' : 'Keep this video caption draft in the chat?', {
        exact: true,
      }),
    ).toBeVisible()
    await app.getByRole('button', { name: ko ? '초안 승인' : 'Approve draft', exact: true }).click()
    const reply = app
      .getByRole('log')
      .locator('.md')
      .filter({ hasText: ko ? '이 대화에서 다시 볼 수 있어요' : 'in this chat' })
    await expect(reply).toContainText(ko ? '해가 지고 파도 소리만 남는 시간' : 'After sunset, only the waves remain.')
    await app.getByRole('button', { name: ko ? '추가' : 'Add', exact: true }).click()
    await app.getByRole('button', { name: ko ? '초안 보관함' : 'Draft stash', exact: true }).click()
    await expect(app.getByText(ko ? '보관한 초안이 없어요' : 'No saved drafts', { exact: true })).toBeVisible()
  })
}
