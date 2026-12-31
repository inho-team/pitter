import { expect, type Page } from '@playwright/test'

/** Opens a member's chat by the path that fits the screen width. */
export async function openMember(page: Page, width: number) {
  const korean = new URL(page.url()).searchParams.get('lang') === 'ko'
  if (width === 390) {
    await page.getByRole('button', { name: korean ? '봇' : 'Bots', exact: true }).click()
    const member = page.locator('[data-member="m1"]')
    await expect(member).toHaveCount(1)
    await member.click()
    return
  }
  // The left panel of a narrow window is a drawer, opened from the rail.
  const name = korean ? '팀' : 'Team'
  if (width === 820) await page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  else await page.getByRole('button', { name, exact: true }).click()
  await page.locator('[data-member="m1"] button').first().click()
}
