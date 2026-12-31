import { expect, test } from '@playwright/test'

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

for (const theme of ['dark', 'light']) {
  test('phone settings search and touch targets in ' + theme, async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=en&theme=' + theme)
    const tap = (name: string) => page.getByRole('button', { name, exact: true }).tap()
    await tap('Settings')
    const area = page.locator('.phone-page')
    const fits = async () => {
      expect(await area.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
      expect(await area.evaluate((el) => el.scrollHeight / el.clientHeight)).toBeLessThanOrEqual(2.5)
      expect(
        await area
          .locator('button:visible, select:visible')
          .evaluateAll((nodes) =>
            nodes.filter((n) => n.getBoundingClientRect().height < 44).map((n) => n.outerHTML.slice(0, 120)),
          ),
      ).toEqual([])
    }
    await fits()
    await page.getByRole('searchbox').fill('Lead bot')
    await tap('Project settings')
    await expect(area.getByLabel('Lead bot')).toBeVisible()
    await tap('Notes')
    await expect(area.getByRole('button', { name: 'Notes' })).toHaveAttribute('aria-pressed', 'true')
    await fits()
    await tap('Back')
    await expect(page.getByRole('searchbox')).toHaveValue('Lead bot')
    await page.getByRole('searchbox').clear()
    await tap('General')
    await tap(theme === 'dark' ? 'Dark' : 'Light')
    await expect
      .poll(() => page.locator('html').evaluate((el) => el.classList.contains('light')))
      .toBe(theme === 'light')
    await fits()
    const toggle = page.getByLabel('Queue follow-ups while working')
    await expect(toggle).toHaveRole('switch')
    await expect(toggle).toHaveCSS('border-radius', '16px')
    expect(await toggle.evaluate((el) => getComputedStyle(el, '::before').clipPath)).toBe('none')
    const checked = await toggle.isChecked()
    await page.getByText('Queue follow-ups while working').tap()
    await expect(toggle).toBeChecked({ checked: !checked })
    expect(await toggle.evaluate((el) => getComputedStyle(el, '::before').width)).toBe('18px')
    await tap('Back')
    await page.getByRole('searchbox').fill('mouse')
    await tap('Sidebars and mouse')
    await expect(page.getByText('Confirmations', { exact: true })).toHaveCount(0)
    await fits()
    await tap('Back')
    await page.getByRole('searchbox').clear()
    for (const name of ['Terminal', 'Chat', 'Editor', 'Git & review', 'Browser and links', 'Agent launch']) {
      await page.getByText('Computer settings', { exact: true }).tap()
      await tap(name)
      const groups = area.locator('details.prefs-group > summary')
      await expect(groups.first()).toBeVisible()
      for (const group of await groups.all()) {
        await group.tap()
        await fits()
      }
      await tap('Back')
    }
    for (const name of ['Notifications', 'New tab menu', 'Start agent menu', 'Fonts', 'Connected AI']) {
      await tap(name)
      if (name === 'Fonts') {
        for (const summary of await area.locator('details.prefs-group > summary').all()) {
          await summary.tap()
          await fits()
        }
      }
      if (name === 'Connected AI') {
        await page.locator('.phone-usage summary').first().tap()
        await expect(area).not.toContainText('401 Unauthorized')
      }
      await fits()
      await tap('Back')
    }
  })
}

for (const theme of ['다크', '라이트']) {
  test('Korean phone settings and usage in ' + theme, async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=ko')
    const tap = (name: string) => page.getByRole('button', { name, exact: true }).tap()
    await tap('설정')
    await page.getByRole('searchbox').fill('language')
    await tap('일반')
    await tap(theme)
    await tap('뒤로')
    await page.getByRole('searchbox').clear()
    const area = page.locator('.phone-page')
    for (const name of [
      '알림',
      '새 탭 메뉴',
      '에이전트 시작 메뉴',
      '글꼴',
      '채팅',
      '터미널',
      '편집기',
      'Git 및 리뷰',
      '브라우저와 링크',
      '에이전트 실행',
      '사이드바와 마우스',
    ]) {
      if ((await area.getByRole('button', { name, exact: true }).count()) === 0)
        await area.getByText('컴퓨터에서 바꾸는 설정', { exact: true }).tap()
      await tap(name)
      await expect(page.getByRole('heading', { name, exact: true, level: 1 })).toBeVisible()
      expect(await area.evaluate((el) => el.scrollWidth - el.clientWidth), name).toBeLessThanOrEqual(1)
      await tap('뒤로')
    }
    await tap('연결된 AI')
    await area.getByText('Mac mini', { exact: true }).tap()
    await expect(area.getByText('사용량을 확인하려면 다시 로그인해 주세요.', { exact: true }).first()).toBeVisible()
    await expect(area).not.toContainText(/GET usage|401 Unauthorized/)
    expect(await area.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    for (const card of await area.locator('.phone-usage[open] .usage-card').all()) {
      expect((await card.boundingBox())!.height).toBeLessThan(300)
    }
    const noData = area.locator('.phone-usage[open] .usage-slot:not(:empty)')
    await expect(noData).toHaveCSS('min-height', '0px')
    expect((await noData.boundingBox())!.height).toBeLessThan(32)
    await area.getByText('Windows PC', { exact: true }).tap()
    await expect(area.locator('.phone-usage[open]')).toContainText('46%')
    await expect(area.locator('.phone-usage[open]')).not.toContainText('23%')
  })
}
