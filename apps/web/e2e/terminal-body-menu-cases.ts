import { expect, test } from '@playwright/test'

export function registerTerminalBodyMenuTests() {
  test('adds output selected in the terminal body menu to the existing draft without sending', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            document.documentElement.dataset.copied = text
          },
        },
      })
    })
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.locator('[data-kind=terminal]').first().click()
    const term = page.locator('[data-terminal]').first()
    const menu = page.getByRole('menu', { name: 'Terminal actions' })
    const open = () => term.click({ button: 'right' })
    const item = (name: string) => menu.getByRole('menuitem', { name, exact: true })
    await page.getByRole('button', { name: 'Switch to chat' }).click()
    const input = page.locator('.terminal-compose textarea')
    await input.fill('Draft')
    await page.getByRole('button', { name: 'Switch to terminal' }).click()
    await open()
    await expect(item('Add to chat')).toBeDisabled()
    await page.keyboard.press('ArrowDown')
    await expect(item('Select All')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(term.locator('textarea')).toBeFocused()
    await open()
    await item('Copy').click()
    await expect(page.locator('html')).toHaveAttribute('data-copied', /user@host st %/)
    await open()
    await item('Add to chat').click()
    await menu.getByRole('menuitem', { name: /zsh/ }).click()
    await expect(input).toHaveValue(/^Draft\n\n> .+\n> ```\n> user@host st %\n> ```\n\n$/)
    await expect(input).toBeFocused()
  })
  test('keeps the terminal body menu inside the window and zooms or splits an inactive pane', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.locator('[data-kind=terminal]').first().click()
    const panes = page.locator('[data-pane]')
    const term = panes.first().locator('[data-terminal]')
    const menu = page.getByRole('menu', { name: 'Terminal actions' })
    const open = () => term.click({ button: 'right' })
    const item = (name: string) => menu.getByRole('menuitem', { name, exact: true })
    await expect(panes.first().locator('.terminal-switch')).toBeVisible()
    const bounds = (await term.boundingBox())!
    await page.mouse.click(bounds.x + bounds.width - 12, bounds.y + bounds.height - 10, { button: 'right' })
    await expect(menu).toBeInViewport({ ratio: 1 })
    expect((await menu.boundingBox())!.width).toBeGreaterThanOrEqual(240)
    expect((await item('Select All').boundingBox())!.height).toBe(26)
    await page.evaluate(() => document.documentElement.classList.remove('light'))
    await expect(menu).toHaveCSS('background-color', 'rgb(13, 19, 32)')
    await expect(item('Select All').locator('svg')).toHaveCSS('color', 'rgb(163, 171, 186)')
    await page.evaluate(() => document.documentElement.classList.add('light'))
    await expect(menu).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(item('Select All').locator('svg')).toHaveCSS('color', 'rgb(92, 99, 114)')
    await page.keyboard.press('Escape')
    await expect(term.locator('textarea')).toBeFocused()
    await open()
    await item('Split Terminal Right').click()
    await expect(panes).toHaveCount(2)
    await expect(panes.last()).toHaveAttribute('data-selected', 'true')
    await open()
    await item('Expand Pane').click()
    await expect(panes.last()).toBeHidden()
    await open()
    await item('Collapse Pane').click()
    await expect(panes.last()).toBeVisible()
    await open()
    await item('Split Terminal Down').click()
    await expect(panes).toHaveCount(3)
    const first = (await panes.first().boundingBox())!
    const last = (await panes.last().boundingBox())!
    expect(last.x).toBe(first.x)
    expect(last.y - first.y - first.height).toBeCloseTo(3, 0)
  })
  test('the terminal body menu does not send a delayed paste to another pane or chat', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          readText: () =>
            new Promise<string>((resolve) => {
              document.documentElement.dataset.pending = '1'
              window.addEventListener(
                'mock-clipboard',
                () => {
                  delete document.documentElement.dataset.pending
                  resolve('PASTE_CHECK')
                },
                { once: true },
              )
            }),
        },
      })
    })
    await page.goto('/?mock=1&lang=en&chat=terminal-echo')
    await page.locator('[data-kind=terminal]').first().click()
    const panes = page.locator('[data-pane]')
    const term = panes.first().locator('[data-terminal]')
    await expect(panes.first().locator('.terminal-switch')).toBeVisible()
    const paste = async () => {
      await term.locator('textarea').focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Paste', exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute('data-pending', '1')
    }
    const finish = () => page.evaluate(() => window.dispatchEvent(new Event('mock-clipboard')))
    await paste()
    await finish()
    await expect(term.locator('.xterm-rows')).toContainText('PASTE_CHECK')
    await paste()
    await panes.first().locator('.terminal-split').click()
    await expect(panes).toHaveCount(2)
    await expect(panes.last().locator('textarea').first()).toBeFocused()
    await term.click()
    await finish()
    await page.keyboard.type('END_CHECK')
    await expect(term.locator('.xterm-rows')).toContainText('PASTE_CHECKEND_CHECK')
    await expect(panes.last().locator('.xterm-rows')).not.toContainText('PASTE_CHECK')
    await paste()
    await panes.first().locator('.terminal-switch').click()
    await expect(panes.first().locator('.terminal-compose textarea')).toBeFocused()
    await finish()
    await expect(panes.first().locator('.terminal-compose textarea')).toHaveValue('')
    await panes.first().locator('.terminal-switch').click()
    await page.keyboard.type('DONE')
    await expect(term.locator('.xterm-rows')).toContainText('END_CHECKDONE')
  })
}
