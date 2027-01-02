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
    await expect(area.getByRole('button')).toHaveCount(0)
    await page.getByRole('searchbox').fill('language')
    await tap('General')
    await expect(area.getByText('Language', { exact: true })).toBeVisible()
    await tap('Back')
    await expect(page.getByRole('searchbox')).toHaveValue('language')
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
    await expect(area.getByRole('button')).toHaveCount(0)
    await page.getByRole('searchbox').clear()
    await tap('Notifications')
    await area.locator('summary').click()
    await fits()
    await tap('Back')
  })
}

for (const theme of ['다크', '라이트']) {
  test('Korean phone settings in ' + theme, async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=ko')
    const tap = (name: string) => page.getByRole('button', { name, exact: true }).tap()
    await tap('설정')
    await page.getByRole('searchbox').fill('language')
    await tap('일반')
    await tap(theme)
    await tap('뒤로')
    await page.getByRole('searchbox').clear()
    const area = page.locator('.phone-page')
    await expect(area).not.toContainText(/컴퓨터에서 바꾸는 설정|새 탭 메뉴|연결된 AI|프로젝트 설정|에이전트 시작 메뉴/)
    await tap('알림')
    await expect(page.getByRole('heading', { name: '알림', exact: true, level: 1 })).toBeVisible()
    expect(await area.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  })
}
