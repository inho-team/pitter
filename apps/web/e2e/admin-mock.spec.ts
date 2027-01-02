import { expect, test, type Locator, type Page } from '@playwright/test'

// 폰과 태블릿의 원격 관리(원격 동등화 설계 7절). 가짜 API의 PIN은 123456이다.
test.use({ hasTouch: true })

const open = async (page: Page, width: number, height: number) => {
  await page.setViewportSize({ width, height })
  await page.goto('/?mock=1&device=1&lang=en')
}
const unlock = async (page: Page) => {
  await page.getByRole('button', { name: 'Unlock to manage' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Unlock remote management' })
  await sheet.getByLabel('PIN').fill('1234')
  await expect(sheet.getByRole('button', { name: 'Unlock' })).toBeDisabled()
  await expect(sheet.getByRole('button', { name: 'Unlock' })).toHaveCSS('opacity', '1')
  await expect(sheet.getByText('Enter 6 to 12 digits to unlock.')).toBeVisible()
  await sheet.getByLabel('PIN').fill('123456')
  await sheet.getByRole('button', { name: 'Unlock' }).tap()
  await expect(sheet).toHaveCount(0)
}
/** Opens a device from the list. */
const openDevice = async (page: Page, name: string) => {
  await page.locator('button.device-row').filter({ hasText: name }).tap()
  const dialog = page.getByRole('dialog', { name, exact: true })
  await expect(dialog).toBeVisible()
  return dialog
}
const closeDevice = async (dialog: Locator) => {
  await dialog.getByRole('button', { name: 'Close' }).tap()
  await expect(dialog).toHaveCount(0)
}
const appControl = (page: Page) =>
  page.getByRole(page.viewportSize()?.width === 390 ? 'switch' : 'checkbox', { name: 'Allow app control' })
const checkAppControl = async (page: Page) => {
  await expect(page.locator('.device-row').first()).toBeVisible()
  await expect(page.locator('button.device-row')).toHaveCount(0)
  await unlock(page)
  const mini = await openDevice(page, 'Mac mini')
  await expect(mini.getByText('You can turn this on only in Pitter settings on this computer.')).toBeVisible()
  await expect(appControl(page)).toHaveCount(0)
  await closeDevice(mini)
  const mac = await openDevice(page, 'MacBook')
  await expect(appControl(page)).toBeChecked()
  await closeDevice(mac)
  await expect(page.getByLabel('Pairing code', { exact: true })).toHaveCount(0)
}
/** 가로로 넘치지 않고, 보이는 단추가 모두 손가락 크기다. */
const fits = async (page: Page, root: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  const bad = await page.locator(root).evaluate((el) => {
    const wide = [...el.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1)
    // The layout height, because a button that was just pressed is briefly drawn smaller.
    const small = [...el.querySelectorAll('button')].filter((b) => b.getClientRects().length && b.offsetHeight < 44)
    return [...wide, ...small].map((e) => e.outerHTML.slice(0, 120))
  })
  expect(bad).toEqual([])
}

test('390: unlock to update the background app without inviting a computer', async ({ page }) => {
  await open(page, 390, 844)
  await page.getByRole('button', { name: 'Settings', exact: true }).tap()
  await page.getByRole('button', { name: 'Manage devices' }).tap()
  await checkAppControl(page)
  await fits(page, '[data-admin]')
  // The phone can only add a computer with a code, so + opens that at once.
  await page.getByRole('button', { name: 'Add a computer with a code' }).tap()
  const add = page.getByRole('dialog', { name: 'Add a computer with a code' })
  await expect(add.getByLabel('Pairing code')).toBeVisible()
  await closeDevice(add)
  const banner = page.getByRole('button', { name: 'Update available for Windows PC' })
  await banner.tap()
  const sheet = page.getByRole('dialog', { name: 'Windows PC' })
  // It rises from the bottom edge.
  await expect
    .poll(async () => Math.round((await sheet.boundingBox())!.y + (await sheet.boundingBox())!.height))
    .toBe(844)
  await fits(page, '[data-admin]')
  await sheet.getByRole('button', { name: 'Update', exact: true }).tap()
  await closeDevice(sheet)
  await expect(banner).toHaveCount(0)
})

test('390: 잠금을 풀고 새 폰을 등록할 QR을 띄운다', async ({ page }) => {
  await open(page, 390, 844)
  await page.getByRole('button', { name: 'Settings', exact: true }).tap()
  await page.getByRole('button', { name: 'Phone access' }).tap()
  await unlock(page)
  await page.getByRole('button', { name: 'Add phone' }).tap()
  await expect(page.getByRole('img', { name: 'QR code' })).toBeVisible()
  await fits(page, '[data-admin]')
})

test('390: 화면 자판이 올라와도 PIN 칸과 단추가 보인다', async ({ page }) => {
  await open(page, 390, 844)
  await page.getByRole('button', { name: 'Settings', exact: true }).tap()
  await page.getByRole('button', { name: 'Phone access' }).tap()
  await page.getByRole('button', { name: 'Unlock to manage' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Unlock remote management' })
  // iPhone 숫자 자판은 약 340px이다.
  const box = (await sheet.boundingBox())!
  expect(box.y + box.height).toBeLessThan(844 - 340)
})

test('820: 태블릿 설정에서 잠금을 풀고 관리한다', async ({ page }) => {
  await open(page, 820, 1180)
  await page.getByRole('button', { name: 'Settings', exact: true }).tap()
  await page.getByRole('button', { name: 'Devices · remote' }).tap()
  await checkAppControl(page)
  await fits(page, '[role=dialog]')
  await page.getByRole('button', { name: 'Add a device' }).tap()
  await page.getByRole('menuitem', { name: 'Show pairing QR' }).tap()
  await page.getByRole('button', { name: 'Add phone' }).tap()
  await expect(page.getByRole('img', { name: 'QR code' })).toBeVisible()
  await fits(page, '[role=dialog]')
})

for (const [width, height] of [
  [390, 844],
  [820, 1180],
] as const) {
  test(`${width}: 관리 인증 만료 후 앱 조작 변경을 취소하고 다시 인증한다`, async ({ page }) => {
    await open(page, width, height)
    await page.getByRole('button', { name: 'Settings', exact: true }).tap()
    await page.getByRole('button', { name: width === 390 ? 'Manage devices' : 'Devices · remote' }).tap()
    const control = appControl(page)
    await expect(control).toHaveCount(0)
    await unlock(page)
    const mac = await openDevice(page, 'MacBook')
    await expect(control).toBeChecked()
    await page.clock.setFixedTime(Date.now() + 601_000)
    await control.tap()
    const sheet = page.getByRole('dialog', { name: 'Unlock remote management' })
    await sheet.getByRole('button', { name: 'Cancel' }).tap()
    await expect(control).toBeChecked()
    await control.tap()
    await sheet.getByLabel('PIN').fill('123456')
    await sheet.getByRole('button', { name: 'Unlock' }).tap()
    await expect(sheet).toHaveCount(0)
    // It can only be turned back on at the computer itself.
    await expect(control).toHaveCount(0)
    await expect(mac.getByText('You can turn this on only in Pitter settings on this computer.')).toBeVisible()
  })
}

for (const theme of ['다크', '라이트']) {
  test('Korean device controls and phone access in ' + theme, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/?mock=1&device=1&lang=ko')
    const tap = (name: string) => page.getByRole('button', { name, exact: true }).tap()
    await tap('설정')
    await tap('일반')
    await tap(theme)
    await tap('뒤로')
    await tap('기기 관리')
    const admin = page.locator('[data-admin]')
    await expect(admin).not.toContainText('1.4.310')
    await tap('잠금 풀고 관리하기')
    const unlock = page.getByRole('dialog', { name: '관리 잠금 풀기' })
    const pin = unlock.getByLabel('PIN', { exact: true })
    await pin.fill('12345')
    await expect(unlock.getByRole('button', { name: '잠금 풀기', exact: true })).toBeDisabled()
    await pin.fill('123456')
    await unlock.getByRole('button', { name: '잠금 풀기', exact: true }).tap()
    await expect(unlock).toBeHidden()
    const devices = admin.locator('button.device-row')
    await expect(devices.first()).toBeVisible()
    // Notices line up with the device rows, and Korean wraps between words.
    const left = async (target: Locator) => Math.round((await target.boundingBox())!.x)
    const hint = admin.locator('.device-hint')
    expect(await left(hint)).toBe(await left(devices.first().locator('.device-name')))
    expect(await left(admin.locator('div:has(> .computer-pause) > span'))).toBe(await left(hint))
    await expect(hint).toHaveCSS('word-break', 'keep-all')
    for (const device of await devices.all()) {
      await device.tap()
      const sheet = admin.getByRole('dialog')
      await expect(sheet).toHaveCount(1)
      await fits(page, '[data-admin]')
      await sheet.getByRole('button', { name: '닫기' }).tap()
      await expect(sheet).toHaveCount(0)
    }
    await admin.getByRole('button', { name: '뒤로', exact: true }).tap()
    await tap('폰 접속')
    await expect(admin.getByRole('heading', { level: 1, name: '폰 접속' })).toBeVisible()
    const pairing = admin.locator('[data-setting=phonePairing]')
    const address = pairing.getByText(/^https:\/\//)
    await expect(address).toBeHidden()
    await pairing.getByText('주소', { exact: true }).tap()
    await expect(address).toBeVisible()
    await expect(admin.getByRole('button', { name: 'iPhone 해제' })).toHaveCSS('min-width', '44px')
    await fits(page, '[data-admin]')
    // Turned-off controls stay readable.
    const muted = await admin.getByText(/^마지막 접속/).evaluate((el) => getComputedStyle(el).color)
    await pairing.getByLabel('Tailscale로 폰 접속 허용').tap()
    await admin.getByLabel('폰 크기 유지').tap()
    for (const off of [
      admin.getByRole('button', { name: '폰 추가', exact: true }),
      admin.locator('label').filter({ hasText: '데스크톱 크기로 복원까지' }),
    ]) {
      await expect(off).toHaveCSS('opacity', '1')
      await expect(off).toHaveCSS('color', muted)
    }
  })
}
