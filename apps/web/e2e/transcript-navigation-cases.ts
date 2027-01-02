import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'

export function registerTranscriptNavigationTests() {
  test('scrolling the wheel on the question rail shows adjacent questions in the same place', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=rail')
    await openMember(page, 1440)
    const rail = page.locator('.message-rail')
    const last = rail.locator('[data-tick="39"]')
    await last.hover()
    await expect(rail.locator('.rail-before')).toHaveText('39')
    const position = await last.boundingBox()
    await last.dispatchEvent('wheel', { deltaMode: 1, deltaY: -3 })
    const lit = rail.locator('[data-lit=true]')
    await expect(lit).toHaveAttribute('data-tick', '38')
    expect(await lit.boundingBox()).toEqual(position)
    await expect(rail.locator('.rail-after')).toHaveText('1')
    await lit.dispatchEvent('wheel', { deltaMode: 2, deltaY: -1 })
    await expect(lit).toHaveAttribute('data-tick', '18')
    await lit.dispatchEvent('wheel', { deltaY: 1 })
    await expect(lit).toHaveAttribute('data-tick', '19')
    await lit.click()
    await expect(page.locator('[data-prompt-id="u19"]')).toBeInViewport()
  })

  test('moves between the first and last rail marks by keyboard, and focus returns after search closes', async ({
    page,
  }) => {
    await page.goto('/?mock=1&lang=en&chat=rail')
    await openMember(page, 1440)
    const last = page.locator('[data-tick="39"]')
    await last.focus()
    await page.locator('[data-tick="0"]').hover()
    await expect(last).toBeFocused()
    await expect(page.locator('[data-tick="0"]')).toHaveAttribute('data-lit', 'true')
    await page.keyboard.press('Home')
    await expect(page.locator('[data-tick="0"]')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('[data-tick="1"]')).toBeFocused()
    await page.keyboard.press('End')
    await expect(last).toBeFocused()
    await page.keyboard.press('Alt+ArrowDown')
    const input = page.getByRole('combobox', { name: 'Filter your messages' })
    await input.fill('Question 12')
    await input.press('Escape')
    await expect(input).toHaveValue('')
    await expect(input).toBeFocused()
    await input.press('Escape')
    await expect(last).toBeFocused()
    await expect(page.locator('.rail-preview')).toHaveCount(0)
  })

  test('searches my messages in a long chat and goes to that question', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=rail')
    await openMember(page, 1440)
    const rail = page.getByRole('group', { name: 'Your messages' })
    await expect(rail.locator('[data-tick]')).toHaveCount(20)
    const last = rail.locator('[data-tick="39"]')
    await last.hover()
    await expect(page.locator('.rail-preview')).toContainText('Answer 40')
    await page.getByRole('button', { name: 'Search your messages' }).click()
    const input = page.getByRole('combobox', { name: 'Filter your messages' })
    await input.fill('Question 12')
    await input.press('Enter')
    await expect(page.locator('[data-prompt-id="u11"]')).toBeInViewport()
    await expect(rail.locator('[aria-current=true]')).toHaveAttribute('data-tick', '11')
    await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible()
    const view = page.locator('.transcript-viewport')
    await view.evaluate((el) => {
      el.style.width = '511px'
    })
    await expect(rail).toHaveCount(0)
    await view.evaluate((el) => {
      el.style.width = '512px'
    })
    await expect(rail).toBeVisible()
  })

  test('keeps the spacing of user messages and copies the original text', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            document.body.dataset.copied = text
          },
        },
      })
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/?mock=1&lang=en&chat=rail')
    await openMember(page, 1440)
    const row = page.locator('[data-item=user]').last()
    await row.hover()
    expect((await row.boundingBox())!.height).toBe(64)
    expect((await row.locator('.ch-by + div').boundingBox())!.height).toBe(20)
    await row.getByRole('button', { name: 'Copy message' }).click()
    await expect(page.locator('body')).toHaveAttribute('data-copied', 'Question 40')
    await expect(row.getByRole('button', { name: 'Copied' })).toBeVisible()
  })

  for (const [kind, last] of [
    ['rail', 39],
    ['history', 999],
  ] as const) {
    test('shows only the buttons of the latest answer before the mouse hovers ' + kind, async ({ page }) => {
      await page.goto('/?mock=1&lang=en&chat=' + kind)
      await openMember(page, 1440)
      await page.mouse.move(0, 0)
      const actions = (index: number) => page.locator('[data-message-id="a' + index + '"] .message-actions')
      await expect(actions(last)).toBeInViewport()
      await expect(actions(last)).toHaveCSS('opacity', '1')
      const previous = actions(last - 1)
      await expect(previous).toHaveCSS('opacity', '0')
      await previous.locator('..').hover()
      await expect(previous).toHaveCSS('opacity', '1')
      await page.mouse.move(0, 0)
      await expect(previous).toHaveCSS('opacity', '0')
      await previous.locator('button').first().focus()
      await expect(previous).toHaveCSS('opacity', '1')
    })
  }

  test('in 1,000 turns, the question being read stays within 1px when earlier rows grow late', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=history')
    await openMember(page, 1440)
    const row = page.locator('[data-prompt-id="u720"]')
    const mounted = page.locator('[data-virtual-rows] > [data-index]')
    await expect(page.locator('[data-prompt-id="u999"]')).toBeInViewport()
    await expect(row).toHaveCount(0)
    expect(await mounted.count()).toBeLessThan(60)
    await page.evaluate(() => document.fonts.ready)
    await page.locator('[data-tick="999"]').hover()
    await page.getByRole('button', { name: 'Search your messages' }).click()
    const search = page.getByRole('combobox', { name: 'Filter your messages' })
    await search.fill('Question 721')
    await search.press('Enter')
    await expect(row).toBeInViewport()
    await expect(page.locator('[data-tick="720"]')).toHaveAttribute('aria-current', 'true')
    await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible()
    const before = (await row.boundingBox())!.y
    await page.locator('[data-prompt-id="u718"]').evaluate(async (el) => {
      el.style.paddingTop = '315px'
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    expect(Math.abs((await row.boundingBox())!.y - before)).toBeLessThanOrEqual(1)
    await page.getByRole('button', { name: 'Jump to latest' }).click()
    await expect(page.locator('[data-prompt-id="u999"]')).toBeInViewport()
    await expect(row).toHaveCount(0)
    expect(await mounted.count()).toBeLessThan(60)
  })

  test('a long chat opened again on a phone shows the same message within 1px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/?mock=1&lang=en&chat=history')
    await openMember(page, 390)
    const last = page.locator('[data-prompt-id="u999"]')
    await expect(last).toBeInViewport()
    await page.locator('[role=log]').hover()
    await page.mouse.wheel(0, -30_000)
    await expect(last).toHaveCount(0)
    await page.waitForTimeout(400)
    const reading = () =>
      page.locator('[data-message-id]').evaluateAll((rows) => {
        const edge = document.querySelector('.transcript-viewport')!.getBoundingClientRect().top
        const row = rows.find((el) => el.getBoundingClientRect().bottom > edge)!
        return { id: row.getAttribute('data-message-id')!, y: row.getBoundingClientRect().top }
      })
    const before = await reading()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page.locator('.transcript-viewport')).toHaveCount(0)
    await page.locator('[data-member="m1"]').click()
    const row = page.locator(`[data-message-id="${before.id}"]`)
    await expect(row).toBeInViewport()
    await expect.poll(async () => Math.abs((await row.boundingBox())!.y - before.y)).toBeLessThanOrEqual(1)
  })
}
