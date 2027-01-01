import { expect, test } from '@playwright/test'

// 시안 비교(01-design-mockup 5절, 390×844). 가짜 API에 등록한 폰처럼 붙는다.
test.use({ viewport: { width: 390, height: 844 } })

const box = async (loc: import('@playwright/test').Locator) => (await loc.boundingBox())!

test('bottom tabs float at mockup position', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=en')
  const tabs = page.locator('[data-bottom-tabs]')
  await expect(tabs).toBeVisible()
  const b = await box(tabs)
  expect(Math.round(b.y)).toBe(762)
  expect(Math.round(b.y + b.height)).toBe(828)
  expect(Math.round(b.x)).toBe(16)
})

test('session header, shortcut keys and bubble match mockup', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=en')
  // 첫 화면은 Teams(시안 5.1절)라 Spaces 탭으로 간다.
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page.getByRole('button', { name: /zsh · st/ }).click()
  const more = page.getByRole('button', { name: 'More', exact: true })
  await more.click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  const bounds = await box(menu)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(382)
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(more).toBeFocused()
  const keys = page.locator('[data-shortcut-keys]')
  await expect(keys).toBeVisible()
  const k = await box(keys)
  // padding 6/12 + 키 h44 + 위 경계선 1.
  expect(Math.round(k.height)).toBe(63)
  expect(Math.round(k.y + k.height)).toBe(844)
  const back = await box(page.getByRole('button', { name: 'Back' }))
  expect([Math.round(back.width), Math.round(back.height), Math.round(back.y)]).toEqual([44, 44, 12])
  // One tab: the header names it, and the new tab button sits beside More at the same height.
  await expect(page.getByRole('tablist')).toHaveCount(0)
  const add = await box(page.getByRole('button', { name: 'New tab', exact: true }))
  expect([Math.round(add.width), Math.round(add.height), Math.round(add.y)]).toEqual([44, 44, 12])
  await expect(page.getByText('Phone size · restores 5 min after you leave')).toBeVisible()

  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page
    .locator('[data-kind=host]')
    .getByRole('button', { name: /Summarize the 0.3.1/ })
    .click()
  const tab = await box(page.getByRole('tab').first())
  expect(Math.round(tab.height)).toBe(44)
  const bubble = page.locator('[data-item="user"] > div').first()
  await expect(bubble).toBeVisible()
  expect(await bubble.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('14px')
  expect(await page.locator('[data-item="answer"] [aria-hidden="true"]').count()).toBe(0)
})

test('폰에서도 표와 코드만 옆으로 스크롤한다', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=en&chat=markdown')
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page.getByRole('button', { name: /zsh · st/ }).click()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page
    .locator('[data-kind=host]')
    .getByRole('button', { name: /Summarize the 0.3.1/ })
    .click()
  await expect(page.locator('.md table')).toBeVisible()
  const over = (sel: string) =>
    page
      .locator(sel)
      .first()
      .evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(
    await page.getByRole('log').evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth),
  ).toBe(0)
  expect(await over('.md [data-scroll-x]')).toBeGreaterThan(0)
  expect(await over('.md pre')).toBeGreaterThan(0)
  // 표는 옆으로 스크롤되므로 짧은 값이 글자 중간에서 쪼개지지 않는다.
  const lines = (text: string) =>
    page.getByRole('cell', { name: text, exact: true }).evaluate((td) => {
      const r = document.createRange()
      r.selectNodeContents(td)
      return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size
    })
  expect(await lines('120,000')).toBe(1)
  expect(await lines('190ms')).toBe(1)
})

test('휴대폰에서 알림을 바꾸고 다시 열면 선택이 유지된다', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=ko')
  const open = () => page.getByRole('button', { name: '설정', exact: true }).click()
  await open()
  const tap = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await tap('알림')
  const alerts = page.locator('.mobile-prefs').filter({ has: page.getByText('추가 알림', { exact: true }) })
  await alerts.locator('summary').click()
  await alerts.getByLabel('일이 끝나면 알림').uncheck()
  const usageAlert = page.getByLabel('한도 80%에 알림', { exact: true })
  const originalAlert = await usageAlert.isChecked()
  await usageAlert.setChecked(!originalAlert)
  await page.getByRole('button', { name: '뒤로', exact: true }).click()
  await tap('뒤로')
  await open()
  await tap('알림')
  await alerts.locator('summary').click()
  await expect(alerts.getByLabel('일이 끝나면 알림')).not.toBeChecked()
  await expect(usageAlert).toBeChecked({ checked: !originalAlert })
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 })
    expect(await alerts.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
})

test('팀에 넣은 기본 비서는 맨 위에 한 번만 보이고 팀 인원에 포함된다', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=ko')
  await page.getByRole('button', { name: '+ 새 팀', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: '새 팀' })
  await sheet.getByLabel('팀 이름').fill('콘텐츠팀')
  await sheet.getByRole('button', { name: 'Pitter', exact: true }).click()
  await sheet.getByRole('button', { name: '팀 만들기' }).click()
  const group = page.getByRole('group', { name: '콘텐츠팀' })
  await expect(group.getByText('1', { exact: true })).toBeVisible()
  await expect(group.locator('[data-member="assistant"]')).toHaveCount(0)
})

test('the phone can reveal and customize a large start agent menu', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=en&manyAgents=1')
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page.getByRole('button', { name: /zsh · st/ }).click()
  const open = page.getByRole('button', { name: 'New tab', exact: true })
  await open.click()
  const sheet = page.getByRole('dialog')
  const hidden = sheet.locator('[data-engine=opencode]')
  await expect(hidden).toHaveCount(0)
  await sheet.getByText('Show 22 hidden agents').click()
  await expect(hidden).toHaveCount(1)
  await sheet.getByText('Collapse hidden agents').click()
  await expect(hidden).toHaveCount(0)
  await page.screenshot({ path: 'test-results/agent-menu-mobile.png' })
  await sheet.getByText('Edit in Settings').click()
  const editor = page.locator('[data-setting=startAgentMenu]')
  await expect(page.getByRole('heading', { name: 'Start agent menu', level: 1 })).toBeInViewport()
  await editor.getByRole('button', { name: 'Move Codex up' }).click()
  await editor.getByLabel('Antigravity', { exact: true }).uncheck()
  await page.screenshot({ path: 'test-results/agent-settings-mobile.png' })
  await page
    .getByRole('dialog', { name: 'Start agent menu' })
    .getByRole('button', { name: 'Back', exact: true })
    .click()
  await open.click()
  await expect(sheet.locator('[data-engine]')).toHaveCount(2)
  await expect(sheet.locator('[data-engine]').first()).toHaveAttribute('data-engine', 'codex')
  await sheet.getByText('Show 23 hidden agents').click()
  await sheet.getByRole('menuitem', { name: 'Antigravity' }).click()
  await expect(sheet).toHaveCount(0)
})

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true })

  // iOS Safari zooms the page into a focused field under 16px and stays zoomed in.
  test('chat and thread composers use text large enough to avoid the iOS zoom', async ({ page }) => {
    const size = (field: import('@playwright/test').Locator) =>
      field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    await page.goto('/?mock=1&device=1&lang=en&sessionHost=mac&session=a1')
    const composer = page.locator('[data-composer] textarea')
    await expect(composer).toBeVisible()
    expect(await size(composer)).toBeGreaterThanOrEqual(16)

    await page.goto('/?mock=1&device=1&lang=en&workThread=1&workTicket=1&workReview=1')
    await page.getByRole('button', { name: 'Tickets', exact: true }).tap()
    await page
      .getByRole('button', { name: /PIT-40/ })
      .first()
      .tap()
    await page.getByRole('button', { name: 'Thread', exact: true }).tap()
    const reply = page.locator('.room-compose textarea')
    await expect(reply).toBeVisible()
    expect(await size(reply)).toBeGreaterThanOrEqual(16)
  })
})
