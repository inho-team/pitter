import { expect, type Locator, type Page } from '@playwright/test'

/** Opens a select and picks an option. The list can be portaled outside the field. */
export async function pick(field: Locator, option: string | RegExp) {
  await field.click()
  await field.page().locator('.ui-pop').getByRole('option', { name: option }).click()
}

/** The select with exactly this name. Its role is button, and its accessible name starts with the current value. */
export const select = (at: Page | Locator, name: string) => at.locator(`.ui-pick[aria-label=${JSON.stringify(name)}]`)

/** Picks by value or position instead of by text. */
export async function pickValue(field: Locator, option: string | { index: number }) {
  await field.click()
  const list = field.page().locator('.ui-pop')
  await (
    typeof option === 'string'
      ? list.locator(`[data-key=${JSON.stringify('v:' + option)}]`)
      : list.getByRole('option').nth(option.index)
  ).click()
  await expect(list).toHaveCount(0)
}

/** Checks the picked value. */
export const expectValue = (field: Locator, value: string) => expect(field).toHaveAttribute('data-value', value)

/** Opens the list, checks its options and closes it without picking. */
export async function inList(field: Locator, check: (options: Locator) => Promise<void>) {
  await field.click()
  const list = field.page().locator('.ui-pop')
  await check(list.getByRole('option'))
  await field.page().keyboard.press('Escape')
  await expect(list).toHaveCount(0)
}

/** Opens every group in the settings list. The rarely used ones start closed. */
export async function showSettingsPages(dialog: Locator) {
  const groups = dialog.locator('.settings-links details')
  await groups.first().waitFor()
  await groups.evaluateAll((all) => {
    for (const group of all) (group as HTMLDetailsElement).open = true
  })
}

/** Opens a settings page from the list, whichever group it is in. */
export async function openPage(dialog: Locator, name: string) {
  await showSettingsPages(dialog)
  await dialog.locator('.settings-links').getByRole('button', { name, exact: true }).click()
}

/** Keeps AI usage in the status bar, which normally shows only an engine close to its limit. */
export async function showUsage(page: Page, lang: 'ko' | 'en') {
  const ko = lang === 'ko'
  await page
    .getByRole('button', { name: ko ? '설정' : 'Settings', exact: true })
    .first()
    .click()
  const dialog = page.getByRole('dialog', { name: ko ? '설정' : 'Settings' })
  await openPage(dialog, ko ? '데스크톱과 업데이트' : 'Desktop and updates')
  await dialog.getByLabel(ko ? '하단에 AI 사용량 항상 표시' : 'Always show AI usage at the bottom').check()
  await dialog.getByRole('button', { name: ko ? '닫기' : 'Close' }).click()
}
