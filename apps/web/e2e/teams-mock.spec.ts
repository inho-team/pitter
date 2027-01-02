import { expect, test } from '@playwright/test'

const box = async (loc: import('@playwright/test').Locator) => (await loc.boundingBox())!

// Checks teams and members with the mock API (mockup sections 2.3, 4.1, 4.6, 4.10, 5.1, 5.9, 5.14).
test('agents tab member rows match mockup and open sessions', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Team', exact: true }).click()
  const release = page.getByRole('group', { name: 'Release' })
  await expect(release).toBeVisible()
  const row = release.locator('[data-member="m1"]')
  // Two lines sit on 7 above and below plus a 30 avatar.
  expect(Math.round((await box(row)).height)).toBeGreaterThanOrEqual(44)
  const avatar = row.locator('span[aria-hidden="true"]').first()
  expect(Math.round((await box(avatar)).width)).toBe(30)
  // One line for the name, and the badge does not cover the menu button (at width 260).
  const badge = row.getByText('In progress')
  const menu = row.getByRole('button', { name: 'More: 서하' })
  await expect(row.getByRole('button')).toHaveCount(2)
  const b = await box(badge)
  expect(b.x + b.width).toBeLessThanOrEqual((await box(menu)).x)
  await expect(badge).toBeVisible()
  await row.getByRole('button').first().click()
  await expect(page.getByRole('tab', { name: /서하/ })).toBeVisible()

  // The Needs you pill opens the first session that needs help.
  const pill = page.getByRole('button', { name: /Needs you/ }).first()
  await expect(pill).toBeVisible()
})

test('create a member and a team from the desktop dialogs', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Team', exact: true }).click()
  await page.getByRole('button', { name: 'Add bot' }).click()
  const dlg = page.getByRole('dialog', { name: 'New bot' })
  expect(Math.round((await box(dlg)).width)).toBeLessThanOrEqual(540)
  await dlg.getByLabel('Name').fill('보라')
  await dlg.getByLabel('Role').fill('Tester')
  await dlg.getByRole('button', { name: 'Auto-write' }).click()
  await expect(dlg.getByLabel('Instructions')).toHaveValue(/You are 보라, the Tester/)
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.locator('[data-member]', { hasText: '보라' })).toBeVisible()

  await page.getByRole('button', { name: 'New team' }).click()
  const team = page.getByRole('dialog', { name: 'New team' })
  await team.getByRole('textbox', { name: 'Team name' }).fill('QA')
  await team.getByRole('button', { name: /보라/ }).first().click()
  await team.getByRole('button', { name: 'Create team' }).click()
  await expect(team).toBeHidden()
  await expect(page.getByRole('group', { name: 'QA' }).locator('[data-member]', { hasText: '보라' })).toBeVisible()
})

test.describe('phone team deletion', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

  test('the team deletion question keeps Cancel and Delete in the same row', async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=ko&theme=light')
    await page.getByRole('button', { name: '더보기: Release' }).tap()
    await page.getByRole('menuitem', { name: '팀 설정' }).tap()
    const sheet = page.getByRole('dialog', { name: 'Release · 팀 설정' })
    const save = sheet.getByRole('button', { name: '저장', exact: true })
    await expect(save).toBeInViewport({ ratio: 1 })
    await sheet.getByRole('button', { name: '더보기', exact: true }).tap()
    await sheet.getByRole('menuitem', { name: '팀 삭제' }).tap()
    const question = sheet.getByText('Release 팀을 삭제할까요?')
    const cancel = sheet.getByRole('button', { name: '취소', exact: true })
    const remove = sheet.getByRole('button', { name: '삭제', exact: true })
    for (const part of [question, cancel, remove]) await expect(part).toBeInViewport({ ratio: 1 })
    await expect(save).toBeHidden()
    const [ask, back, submit] = await Promise.all([box(question), box(cancel), box(remove)])
    expect(ask.x + ask.width).toBeLessThanOrEqual(back.x)
    expect(back.x + back.width).toBeLessThanOrEqual(submit.x)
    expect(back.y).toBeCloseTo(submit.y, 0)
    expect(ask.y + ask.height / 2).toBeCloseTo(back.y + back.height / 2, 0)
    // Cancel only takes the question away. The team stays.
    await cancel.tap()
    await expect(save).toBeVisible()
    await cancel.tap()
    await expect(sheet).toBeHidden()
    await expect(page.getByRole('group', { name: 'Release' })).toBeVisible()
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('teams screen, member sheet and new team sheet', async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=en')
    await expect(page.getByRole('heading', { name: 'Bots' })).toBeVisible()
    // Usage stays in Settings until a limit is close.
    await expect(page.getByText(/limit \d+%/)).toHaveCount(0)
    const row = page.getByRole('group', { name: 'Release' }).locator('[data-member="m1"]')
    const avatar = row.locator('span[aria-hidden="true"]').first()
    expect(Math.round((await box(avatar)).width)).toBe(40)

    await row.getByRole('button').last().click()
    await page.getByRole('menuitem', { name: 'Bot settings' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.getByLabel('Name', { exact: true }).fill('서하')
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    await expect(sheet).toBeHidden()

    await page.getByRole('button', { name: '+ New team' }).click()
    const nt = page.getByRole('dialog', { name: 'New team' })
    await nt.getByLabel('Team name').press('Escape')
    await expect(nt).toBeHidden()
    await page.getByRole('button', { name: '+ New team' }).click()
    await nt.getByLabel('Team name').fill('QA')
    await nt.getByRole('button', { name: 'Choose bots' }).click()
    await nt.getByRole('button', { name: /^하린/ }).click()
    await expect(nt.getByRole('button', { name: '1 · 하린' })).toBeVisible()
    await nt.getByRole('button', { name: 'Create team' }).click()
    await expect(nt).toBeHidden()
    await expect(page.getByRole('group', { name: 'QA' })).toBeVisible()

    await row.getByRole('button').first().click()
    await expect(page.getByRole('button', { name: 'Back' })).toBeVisible()
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page.getByRole('heading', { name: 'Bots' })).toBeVisible()
    await page.getByRole('button', { name: 'Spaces' }).click()
    await expect(page.getByRole('heading', { name: 'Spaces' })).toBeVisible()
  })
})
