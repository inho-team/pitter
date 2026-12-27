import { expect, test } from '@playwright/test'
import { closeChannelTab } from './channel-tab.js'

export function registerTerminalForkTests() {
  test('문맥 복사는 화면 본문만 복사하고 세션 분기는 새 워크트리의 편집 가능한 초안을 연다', async ({ page }) => {
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            document.documentElement.dataset.copied = text
          },
        },
      }),
    )
    await page.goto('/?mock=1&lang=en&chat=markdown&restore=1')
    await closeChannelTab(page)
    await page.locator('[data-kind=terminal]').first().click()
    const term = page.locator('[data-terminal]').first()
    await expect(page.locator('.terminal-switch').first()).toBeVisible()
    const open = async () => {
      await term.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Fork Agent Session…' }).click()
    }
    await term.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Copy Context', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-copied', 'user@host st %')
    await open()
    const dialog = page.getByRole('dialog', { name: 'Fork Agent Session' })
    await expect(dialog).toHaveCSS('width', '520px')
    await dialog.getByRole('button', { name: 'Copy context' }).click()
    await expect(dialog).toHaveCount(0)
    const prompt = await page.locator('html').getAttribute('data-copied')
    expect(prompt).toContain('Original agent: codex')
    expect(prompt).toContain('user@host st %')
    await expect(page.locator('[data-tab]')).toHaveCount(1)
    await open()
    await dialog.getByRole('button', { name: 'Create fork' }).click()
    const editor = page.locator('[data-agent-pane] [data-composer] textarea')
    await expect(editor).toBeFocused()
    await expect(editor).toHaveValue(prompt!)
    await expect(page.locator('[data-kind=worktree]').filter({ hasText: 'main-fork' })).toHaveCount(1)
    await editor.fill('고친 초안')
    await page.locator('[data-tab]').first().getByRole('tab').click()
    await expect(term).toContainText('user@host st %')
    await expect(term).not.toContainText('고친 초안')
    await page.locator('[data-tab]').last().getByRole('tab').click()
    await expect(editor).toHaveValue('고친 초안')
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
      /고친 초안|user@host st %/,
    )
  })

  test('셸에서 세션 분기를 취소하면 원래 터미널로 돌아간다', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=terminal-compare')
    await page.locator('[data-kind=terminal]').first().click()
    const term = page.locator('[data-terminal]').first()
    await term.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Fork Agent Session…' }).click()
    await expect(page.getByRole('dialog')).toContainText('No agent is attached')
    await page.keyboard.press('Escape')
    await expect(term.locator('textarea')).toBeFocused()
    await expect(page.locator('[data-kind=worktree]').filter({ hasText: 'main-fork' })).toHaveCount(0)
  })

  test('셸 세션 분기 후 클립보드 쓰기가 실패해도 분기를 추가하지 않고 복사만 재시도한다', async ({ page }) => {
    await page.addInitScript(() => {
      let denied = true
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            if (denied) {
              denied = false
              throw new Error('denied')
            }
            document.documentElement.dataset.copied = text
          },
        },
      })
    })
    await page.goto('/?mock=1&lang=en&chat=terminal-compare')
    await page.locator('[data-kind=terminal]').first().click()
    const term = page.locator('[data-terminal]').first()
    await expect(term).toContainText('준비 완료')
    await term.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Fork Agent Session…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Fork Agent Session' })
    await dialog.getByRole('button', { name: 'Create fork' }).click()
    await expect(dialog.getByRole('alert')).toContainText('Could not copy')
    await expect(dialog.getByRole('button', { name: 'Create fork' })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Copy context' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-copied', /준비 완료/)
    await expect(page.locator('[data-kind=worktree]').filter({ hasText: 'main-fork' })).toHaveCount(1)
    await expect(term.locator('textarea')).toBeFocused()
  })
}
