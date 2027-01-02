import { expect, test, type Locator } from '@playwright/test'
import { contrastOf } from '@pitter/protocol'

async function contrast(element: Locator) {
  const [ink, background] = await element.evaluate((el) => {
    const hex = (rgb: string) =>
      '#' +
      rgb
        .match(/\d+/g)!
        .slice(0, 3)
        .map((n) => Number(n).toString(16).padStart(2, '0'))
        .join('')
    let ground = el
    while (getComputedStyle(ground).backgroundColor === 'rgba(0, 0, 0, 0)') ground = ground.parentElement!
    return [hex(getComputedStyle(el).color), hex(getComputedStyle(ground).backgroundColor)] as const
  })
  return contrastOf(ink, background)
}

for (const theme of ['light', 'dark']) {
  test(`GitHub details stay with their conversation in ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1920, height: 900 })
    await page.goto(`/?mock=1&lang=en&theme=${theme}&chatWidth=wide`)
    const dm = (name: string) => page.locator('.ch-row').filter({ hasText: name }).first()
    const pull = theme === 'light'
    if (!pull) await dm('하린').click()
    const url = 'https://github.com/example/repo/' + (pull ? 'pull/42' : 'issues/43')
    const draft = page.locator('.room-compose:visible textarea')
    await draft.fill(url)
    await page.locator('.room-send:visible').click()
    const card = page.locator('.room-reference:visible').filter({ hasText: 'example/repo' }).first()
    const trigger = card.getByRole('button', { name: 'View link details' })
    await expect(trigger).toBeVisible()
    await draft.fill('Continue here')
    const log = page.locator('.room-log:visible')
    const width = async () => (await log.boundingBox())!.width
    const original = await width()
    await trigger.click()
    const panel = page.locator('.room-preview:visible')
    await expect(panel.getByRole('link', { name: 'Open on GitHub' })).toHaveAttribute('href', url)
    await expect(panel.getByText('View changes')).toHaveCount(pull ? 1 : 0)
    await expect(panel.getByRole('button')).toBeFocused()
    expect(await width()).toBe(Math.min(1024, (await log.locator('..').boundingBox())!.width))
    await expect(trigger).toBeInViewport()
    await page.screenshot({ path: info.outputPath('room-' + theme + '.png') })
    const ratios = []
    for (const item of [
      trigger,
      card.locator('a'),
      panel.locator('h3'),
      panel.locator('time'),
      panel.locator('a').first(),
    ]) {
      ratios.push(await contrast(item))
    }
    await info.attach('contrast', { body: JSON.stringify(ratios), contentType: 'application/json' })
    expect(Math.min(...ratios), JSON.stringify(ratios)).toBeGreaterThanOrEqual(4.5)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await expect(draft).toHaveValue('Continue here')
    expect(await width()).toBe(original)
    await trigger.click()
    await dm('태오').click()
    await expect(panel).toHaveCount(0)
    await expect(draft).toHaveValue('')
  })
}

test('opening a link above the latest message keeps the reading position', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 800 })
  await page.goto('/?mock=1&lang=en&chatWidth=comfortable')
  for (const number of [1, 2, 3]) {
    await page.locator('.room-compose textarea').fill('https://github.com/example/repo/issues/' + number)
    await page.locator('.room-send').click()
    await expect(page.locator('.room-reference')).toHaveCount(number)
  }
  const log = page.locator('.room-log')
  const trigger = log.getByRole('button', { name: 'View link details' }).first()
  await log.hover()
  await page.mouse.wheel(0, -2000)
  await expect(trigger).toBeInViewport()
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(0)
  await trigger.click()
  await expect(page.locator('.room-preview')).toBeVisible()
  await expect(trigger).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  expect(await log.evaluate((el) => el.scrollTop)).toBe(0)
  await page.setViewportSize({ width: 1100, height: 800 })
  await expect(trigger).toBeHidden()
  await expect(log.locator('.room-reference a').first()).toBeVisible()
})
