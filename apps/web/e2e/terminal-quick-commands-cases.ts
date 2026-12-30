import { pickValue, select } from './pick.js'
import { expect, test } from '@playwright/test'

export function registerTerminalQuickCommandsTests() {
  test('tells quick commands with the same name apart in settings, and edits and deletes them per device', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            document.documentElement.dataset.copied = text
          },
        },
      })
    })
    await page.goto('/?mock=1&lang=en&chat=terminal-echo')
    await page.locator('[data-kind=terminal]').first().click()
    const term = page.locator('[data-terminal]').first()
    await page.getByRole('button', { name: 'Settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'Quick Commands' }).click()
    const add = settings.getByRole('button', { name: 'Add Quick Command' })
    const rows = settings.locator('.quick-row')
    for (const text of ['echo alpha', 'echo beta']) {
      await add.click()
      const form = page.getByRole('dialog', { name: 'Add Quick Command' })
      await form.getByLabel('Label').fill('Probe')
      await form.getByRole('textbox', { name: 'Command', exact: true }).fill(text)
      await form.getByRole('button', { name: 'Save' }).click()
      await expect(form).toHaveCount(0)
    }
    await expect(rows).toHaveCount(2)
    const host = select(settings, 'Saved on')
    await expect(settings.locator('.quick-host')).toHaveCSS('height', '32px')
    await expect(host).toHaveCSS('border-top-width', '0px')
    await rows.first().hover()
    await expect(rows.first().getByRole('button', { name: 'Edit Probe' })).toHaveCSS('opacity', '1')
    await pickValue(host, 'mini')
    await expect(settings.getByText('No quick commands')).toBeVisible()
    await pickValue(host, 'mac')
    const search = settings.getByLabel('Search commands')
    await search.fill('BETA')
    await expect(rows).toHaveCount(1)
    await rows.getByRole('button', { name: 'Copy Probe' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-copied', 'echo beta')
    await expect(rows.getByRole('button', { name: 'Copied' })).toBeVisible()
    await rows.getByRole('button', { name: 'Edit Probe' }).click()
    const edit = page.getByRole('dialog', { name: 'Edit Quick Command' })
    await expect(edit.getByRole('textbox', { name: 'Command', exact: true })).toHaveValue('echo beta')
    await edit.getByLabel('Label').fill('Renamed')
    await edit.getByRole('switch').click()
    await edit.locator('summary').click()
    await pickValue(select(edit, 'Scope'), { index: 0 })
    await edit.getByRole('button', { name: 'Save' }).click()
    await expect(edit).toHaveCount(0)
    await search.fill('')
    await expect(rows.first()).toContainText('echo alpha')
    await expect(rows.last()).toContainText('Insert')
    await settings.getByText('All scopes', { exact: true }).first().click()
    await settings.getByRole('checkbox', { name: 'Global' }).check()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('echo alpha')
    await settings.getByRole('checkbox', { name: 'All scopes' }).check()
    await expect(rows).toHaveCount(2)
    const remove = settings.getByRole('button', { name: 'Delete Probe' })
    await remove.click()
    await page.keyboard.press('Escape')
    await expect(remove).toBeVisible()
    await remove.click()
    await page.getByRole('dialog', { name: 'Delete', exact: true }).getByRole('button', { name: 'Delete' }).click()
    await settings.getByRole('button', { name: 'Reload' }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Renamed')
    await settings.getByRole('button', { name: 'Close' }).click()
    await expect(term).not.toContainText('echo beta')
    await term.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Quick Commands', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: /Renamed/ })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /Probe/ })).toHaveCount(0)
  })

  test('quick commands in a remote terminal show only local and running devices and type into the current pane', async ({
    page,
  }) => {
    await page.goto('/?mock=1&lang=en&chat=terminal-echo')
    await page.locator('[data-kind=worktree] [data-nav]').filter({ hasText: 'master' }).click()
    await page.getByRole('button', { name: 'New tab', exact: true }).first().click()
    await page.getByRole('menuitem', { name: /^Terminal/ }).click()
    const term = page.locator('[data-terminal]').first()
    // Resolving the terminal's chat target dismisses any menu opened before it was ready.
    await expect(page.getByRole('button', { name: 'Switch to chat' })).toBeVisible()
    const open = async () => {
      await term.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Quick Commands', exact: true }).click()
    }
    const menu = page.getByRole('menu', { name: 'Quick Commands', exact: true })
    for (const host of ['MacBook', 'Mac mini']) {
      await open()
      await expect(menu.getByText('Add to Windows PC…')).toHaveCount(0)
      await menu.getByRole('menuitem', { name: 'Add to ' + host + '…' }).click()
      const form = page.getByRole('dialog', { name: 'Add Quick Command' })
      await form.getByLabel('Label').fill(host + ' test')
      await form.getByRole('textbox', { name: 'Command', exact: true }).fill('echo ' + host)
      await form.getByRole('switch').click()
      await form.locator('summary').click()
      await expect(select(form, 'Scope')).toHaveText(host === 'MacBook' ? 'Global' : 'st')
      await form.getByRole('button', { name: 'Save' }).click()
      await expect(form).toHaveCount(0)
    }
    await open()
    await expect(menu.locator('h4')).toHaveText(['MacBook', 'Mac mini'])
    await expect(term).not.toContainText('echo MacBook')
    const local = menu.getByRole('menuitem', { name: /MacBook test/ })
    await expect(local).toBeFocused()
    await local.press('ArrowDown')
    await expect(menu.getByRole('menuitem', { name: /Mac mini test/ })).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(local).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(term).toContainText('echo MacBook')
    await expect(term).not.toContainText('echo Mac mini')
    await page.getByRole('button', { name: 'Settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'Quick Commands' }).click()
    const rows = settings.locator('.quick-row')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('MacBook test')
    await pickValue(select(settings, 'Saved on'), 'mini')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Mac mini test')
  })
}
