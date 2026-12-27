import { expect, test } from '@playwright/test'
import { closeChannelTab } from './channel-tab.js'
import { registerTerminalImagesTests } from './terminal-images-cases.js'
import { registerTerminalBodyMenuTests } from './terminal-body-menu-cases.js'
import { registerTerminalQuotesTests } from './terminal-quotes-cases.js'

export function registerTerminalPanesTests() {
  test('a long draft in a terminal split below scrolls inside its own pane', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.locator('[data-kind="terminal"]').first().click()
    await page.locator('[data-tab][data-active="true"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Split down' }).click()
    const first = page.locator('[data-pane]').first()
    await first.getByRole('button', { name: 'Switch to chat' }).click()
    const input = first.locator('.terminal-compose textarea')
    const draft = 'Check long input\n'.repeat(80)
    await input.fill(draft)
    for (const height of [900, 720, 1200]) {
      await page.setViewportSize({ width: 1440, height })
      const pane = (await first.locator('.terminal-chat').boundingBox())!
      const field = (await input.boundingBox())!
      expect(field.height).toBeCloseTo(Math.min(Math.max(168, pane.height / 2 - 100), pane.height * 0.6 - 100), 0)
      expect(field.y + field.height).toBeLessThan(pane.y + pane.height)
      expect((await first.locator('.transcript-viewport').boundingBox())!.height).toBeGreaterThan(100)
      expect(await input.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
      await expect(input).toHaveValue(draft)
    }
    await page.setViewportSize({ width: 1440, height: 820 })
    await first.locator('[data-attach-input]').setInputFiles(
      Array.from({ length: 16 }, (_, i) => ({
        name: 'file-' + i + '.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('sample'),
      })),
    )
    const files = first.locator('.draft-files')
    await expect(files.locator('li')).toHaveCount(16)
    expect(await files.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    await files.locator('.draft-remove').last().click()
    await expect(files.locator('li')).toHaveCount(15)
    expect((await first.locator('.transcript-viewport').boundingBox())!.height).toBeGreaterThan(72)
    await expect(input).toHaveValue(draft)
  })

  test('a view changed from the tab menu is restored only within the same run, and drafts and attachments are not saved', async ({
    page,
  }) => {
    // The app clears the chat parameter it has opened, so set the same test chat for the new document too.
    const url = '/?mock=1&lang=en&chat=markdown&restore=1'
    await page.goto(url)
    await closeChannelTab(page)
    await page.locator('[data-kind="terminal"]').first().click()
    const tab = page.locator('[data-tab][data-active="true"]')
    const chat = page.getByRole('button', { name: 'Switch to chat' })
    await expect(chat).toBeVisible()
    await tab.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Switch to chat' }).click()
    const input = page.locator('.terminal-compose textarea')
    await input.fill('Private draft')
    await page
      .locator('.terminal-compose [data-attach-input]')
      .setInputFiles({ name: 'private.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') })
    await expect(page.locator('.draft-files li')).toHaveCount(1)
    const key = 'pitter.spaces.layout.v1'
    const saved = await page.evaluate((k) => sessionStorage.getItem(k)!, key)
    expect(saved).toContain('incarnation')
    expect(saved).not.toMatch(/Private draft|private.pdf|서울/)
    await page.goto(url)
    await expect(input).toHaveValue('')
    await expect(page.locator('.draft-files li')).toHaveCount(0)
    await tab.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Switch to terminal' }).click()
    await expect(chat).toBeVisible()
    await page.evaluate(
      ([k, value]) => {
        const layout = JSON.parse(value!)
        layout.tabs[0].chats[0].incarnation = 'stale'
        sessionStorage.setItem(k!, JSON.stringify(layout))
      },
      [key, saved],
    )
    await page.goto(url)
    await expect(chat).toBeVisible()
    await expect(input).toHaveCount(0)
    await expect.poll(() => page.evaluate((k) => sessionStorage.getItem(k), key)).not.toContain('stale')
  })

  test("moving between split panes on a phone does not mix each run's draft and attachments", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.getByRole('button', { name: 'Spaces' }).click()
    await page.locator('[data-terminal-id]').first().click()
    const chat = page.getByRole('button', { name: 'Switch to chat' })
    await chat.click()
    const input = page.locator('.terminal-compose textarea')
    await input.fill('Original draft')
    await page
      .locator('.terminal-compose [data-attach-input]')
      .setInputFiles({ name: 'private.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') })
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByText('Split right', { exact: true }).click()
    const panes = page.locator('[data-pane-strip] button')
    await panes.last().click()
    await chat.click()
    await expect(input).toHaveValue('')
    await expect(page.locator('.draft-files li')).toHaveCount(0)
    await input.fill('New draft')
    await panes.first().click()
    await expect(input).toHaveValue('Original draft')
    await expect(page.locator('.draft-files li')).toHaveCount(1)
    await panes.last().click()
    await expect(input).toHaveValue('New draft')
  })

  test('the split button follows the longer side of the pane, and only the clicked pane splits', async ({ page }) => {
    await page.setViewportSize({ width: 1800, height: 670 })
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.locator('[data-kind=terminal]').first().click()
    const panes = page.locator('[data-pane]')
    const button = panes.first().locator('.terminal-split')
    await expect(button).toHaveAccessibleName('Split right')
    const toggle = panes.first().locator('.terminal-switch')
    await expect(toggle).toBeVisible()
    const icon = (await button.boundingBox())!
    const chat = (await toggle.boundingBox())!
    expect(icon.width).toBe(24)
    expect(icon.height).toBe(24)
    expect(chat.x + chat.width).toBeCloseTo(icon.x, 0)
    await button.click()
    await expect(panes).toHaveCount(2)
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(button).toHaveAccessibleName('Split down')
    await expect(panes.nth(1)).toHaveAttribute('data-selected', 'true')
    await button.hover()
    await expect(button).toHaveCSS('opacity', '1')
    await button.click()
    await expect(panes).toHaveCount(3)
    const box = async (i: number) => (await panes.nth(i).boundingBox())!
    const a = await box(0),
      b = await box(1),
      c = await box(2)
    expect(a.x).toBe(c.x)
    expect(c.y - a.y - a.height).toBeCloseTo(3, 0)
    expect(b.height).toBeCloseTo(a.height + c.height + 3, 0)
    await expect(panes.nth(2).locator('[data-terminal] textarea')).toBeFocused()
  })

  test('Orca shortcuts switch between chat and terminal, split, zoom, cycle and equalize sizes', async ({ page }) => {
    await page.setViewportSize({ width: 1800, height: 800 })
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.locator('[data-kind=terminal]').first().click()
    const panes = page.locator('[data-pane]')
    const terminal = (i: number) => panes.nth(i).locator('[data-terminal] textarea')
    const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'))
    const mod = mac ? 'Meta' : 'Control'
    const right = mac ? 'Meta+d' : 'Control+Shift+d'
    const toggle = mod + '+Shift+j'
    await expect(panes.first().locator('.terminal-switch')).toBeVisible()
    await terminal(0).focus()
    await page.keyboard.press(toggle)
    const input = panes.first().locator('.terminal-compose textarea')
    await expect(input).toBeFocused()
    await input.fill('Keyboard switch')
    await page.keyboard.press(right)
    await expect(terminal(1)).toBeFocused()
    await page.keyboard.press(right)
    await expect(terminal(2)).toBeFocused()
    await page.keyboard.press(mod + '+Shift+Enter')
    await expect(panes.first()).toBeHidden()
    await page.keyboard.press(mod + '+BracketRight')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('Keyboard switch')
    await page.keyboard.press(toggle)
    await expect(terminal(0)).toBeFocused()
    await page.keyboard.press(mod + '+BracketLeft')
    // Checks that the pane whose chat was closed does not take focus back on the next frame.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    await expect(terminal(2)).toBeFocused()
    await page.locator('[data-tab][data-active=true]').click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Split right', exact: true })).toContainText(
      mac ? '⌘D' : 'Ctrl+Shift+D',
    )
    await expect(page.getByRole('menuitem', { name: 'Switch to chat', exact: true })).toContainText(
      mac ? '⌘⇧J' : 'Ctrl+Shift+F11',
    )
    await page.getByRole('menuitem', { name: 'Equalize pane sizes' }).click()
    const widths = await panes.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width))
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(3)
    await terminal(2).focus()
    await page.keyboard.press(mac ? 'Meta+Shift+d' : 'Alt+Shift+d')
    await expect(terminal(3)).toBeFocused()
    expect((await panes.nth(2).boundingBox())!.x).toBe((await panes.nth(3).boundingBox())!.x)
    await panes.first().locator('.terminal-switch').click()
    await expect(panes.first()).toHaveAttribute('data-selected', 'true')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('Keyboard switch')
  })

  registerTerminalImagesTests()
  registerTerminalBodyMenuTests()
  registerTerminalQuotesTests()
}
