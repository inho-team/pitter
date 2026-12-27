import { expect, test } from '@playwright/test'

export function registerTerminalNavigationTests() {
  test('splits the selected pane down and keeps the original terminal after zoom and restore', async ({ page }) => {
    await page.goto('/?mock=1&lang=en')
    await page.locator('[data-kind="terminal"]').first().click()
    const panes = page.locator('[data-pane]')
    const first = await panes.first().locator('[data-terminal]').elementHandle()
    await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Split right' }).click()
    await expect(panes).toHaveCount(2)
    await panes.first().locator('textarea').focus()
    await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Split down' }).click()
    await expect(panes).toHaveCount(3)
    const box = async (i: number) => (await panes.nth(i).boundingBox())!
    const a = await box(0),
      b = await box(1),
      c = await box(2)
    expect(a.x).toBe(c.x)
    expect(c.y - a.y - a.height).toBeCloseTo(3, 0)
    expect(b.x - a.x - a.width).toBeCloseTo(3, 0)
    expect(b.height).toBeCloseTo(a.height + c.height + 3, 0)
    await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Zoom pane' }).click()
    await expect(panes.nth(0)).toBeHidden()
    await expect(panes.nth(2)).toBeVisible()
    await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Restore panes' }).click()
    await expect(panes.nth(0)).toBeVisible()
    expect(
      await panes
        .first()
        .locator('[data-terminal]')
        .evaluate((el, old) => el === old, first),
    ).toBe(true)
    expect(await box(0)).toEqual(a)
  })

  test('reopening a long chat returns to the reading position', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=rail')
    await page.locator('[data-kind="terminal"]').first().click()
    const open = page.getByRole('button', { name: 'Switch to chat' })
    await open.click()
    const log = page.getByRole('log')
    await expect(log).toContainText('Answer 40')
    const scroll = log.locator('..')
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(700)
    await scroll.evaluate((el) => el.scrollTo(0, 520))
    await expect(page.locator('.chat-jump')).toHaveAttribute('aria-hidden', 'false')
    await page.getByRole('button', { name: 'Switch to terminal' }).click()
    await open.click()
    await expect(log).toContainText('Answer 40')
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(520)
    await page.locator('.chat-jump').click()
    await expect
      .poll(() => scroll.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
      .toBeLessThanOrEqual(1)
  })

  test('a modifier click on a terminal file path opens that line and keeps the original shell', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=paths')
    await page.locator('[data-kind="terminal"]').first().click()
    const terminal = page.locator('[data-terminal]').first()
    const original = await terminal.elementHandle()
    await expect(terminal).toContainText('mac-mini.md:2:4')
    const screen = terminal.locator('.xterm-screen')
    const row = terminal.locator('.xterm-rows > div').first()
    const pos = { x: 215, y: (await row.boundingBox())!.height / 2 }
    await screen.hover({ position: pos })
    await screen.click({ position: pos })
    const file = page.locator('[data-file-view="docs/install/mac-mini.md"]')
    await expect(file).toHaveCount(0)
    const menu = page.getByRole('dialog', { name: 'docs/install/mac-mini.md:2:4' })
    await expect(menu.getByRole('button', { name: 'Open file' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(terminal.locator('textarea')).toBeFocused()
    await screen.click({
      position: pos,
      modifiers: [(await page.evaluate(() => navigator.platform.startsWith('Mac'))) ? 'Meta' : 'Control'],
    })
    await expect(file.locator('[data-line="2"]')).toHaveCount(1)
    await page.locator('[data-kind="terminal"]').first().click()
    await expect(terminal).toBeVisible()
    expect(await terminal.evaluate((el, old) => el === old, original)).toBe(true)
  })

  test('keeps a quote when moving between terminal and chat and clears it after sending', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=compare')
    await page.locator('[data-kind="terminal"]').first().click()
    const chat = page.getByRole('button', { name: 'Switch to chat' })
    await chat.click()
    const pane = page.locator('.terminal-chat')
    await pane.getByRole('button', { name: 'Reply', exact: true }).last().click()
    const box = pane.locator('textarea')
    await box.fill('Please check again.')
    await page.getByRole('button', { name: 'Switch to terminal' }).click()
    await chat.click()
    await expect(pane.locator('.chat-reply')).toContainText('한글을 조합')
    await expect(box).toHaveValue('Please check again.')
    await pane.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(pane.locator('.chat-reply')).toHaveCount(0)
    await expect(pane.locator('.chat-quoted')).toContainText('한글을 조합')
    await expect(box).toHaveValue('')
  })

  test("the terminal body and search box keep Orca's widths and wrap to two lines when narrow", async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=terminal-compare')
    await page.locator('[data-kind="terminal"]').first().click()
    const terminal = page.locator('[data-terminal]').first()
    await expect(terminal).toContainText('준비 완료')
    const pane = terminal.locator('../../..')
    await pane.evaluate(
      (el) => (el.style.cssText += ';position:fixed;inset:0 auto auto 0;width:800px;height:440px;z-index:99999;'),
    )
    const rows = terminal.locator('.xterm-rows')
    const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'))
    if (mac) {
      await expect(rows.locator(':scope > div')).toHaveCount(25)
      await expect.poll(() => rows.boundingBox()).toEqual({ x: 4, y: 28, width: 784, height: 400 })
    }
    await pane.evaluate((el) => (el.style.height = '464px'))
    if (mac) {
      await expect(rows.locator(':scope > div')).toHaveCount(27)
      await expect
        .poll(async () => {
          const b = (await rows.boundingBox())!
          return [b.width, b.height]
        })
        .toEqual([784, 432])
    } else {
      // Cell width and height differ per default font.
      await expect
        .poll(async () => {
          const b = (await rows.boundingBox())!
          return b.width > 770 && b.width <= 785 && b.height > 408 && b.height <= 432
        })
        .toBe(true)
    }
    await terminal.locator('textarea').focus()
    await page.keyboard.press(mac ? 'Meta+f' : 'Control+Shift+f')
    const panel = pane.getByRole('search')
    const card = panel.locator(':scope > div')
    await panel.getByRole('textbox').fill('Ready')
    await expect(panel.getByRole('status')).toHaveText('1/2')
    const box = (await card.boundingBox())!
    expect([box.width, box.height]).toEqual([372, 34])
    await pane.evaluate((el) => (el.style.width = '300px'))
    await expect(card).toHaveCSS('height', '62px')
    const next = panel.getByRole('button', { name: 'Next match' })
    await next.click()
    await expect(panel.getByRole('status')).toHaveText('2/2')
    await panel.getByRole('button', { name: 'Close' }).click()
    await expect(terminal.locator('textarea')).toBeFocused()
  })
}
