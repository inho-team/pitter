import { pickValue, select } from './pick.js'
import { expect, test } from '@playwright/test'
import { registerTerminalForkTests } from './terminal-fork-cases.js'
import { registerTerminalHandoffTests } from './terminal-handoff-cases.js'

export function registerTerminalActionsTests() {
  registerPaneTitleTests()

  test('빠른 명령의 적용 범위와 입력 방식을 저장하고 선택한 터미널에만 넣는다', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=terminal-echo')
    await page.locator('[data-kind=terminal]').first().click()
    const panes = page.locator('[data-pane]')
    const term = panes.first().locator('[data-terminal]')
    const open = async () => {
      await term.click({ button: 'right' })
      const trigger = page.getByRole('menuitem', { name: 'Quick Commands', exact: true })
      await trigger.focus()
      await trigger.press('ArrowRight')
    }
    const add = page.getByRole('menuitem', { name: /Add Quick Command/ })
    const dialog = page.getByRole('dialog', { name: 'Add Quick Command' })
    const save = dialog.getByRole('button', { name: 'Save' })
    await open()
    await expect(add).toBeFocused()
    await add.click()
    await dialog.getByLabel('Label').fill('첫 명령')
    const command = dialog.getByRole('textbox', { name: 'Command', exact: true })
    await command.fill('echo first\n  \n echo second')
    await dialog.getByRole('button', { name: 'Agent Prompt' }).click()
    await dialog.getByRole('textbox', { name: 'Prompt' }).fill('별도 요청')
    await dialog.getByRole('button', { name: 'Terminal Command' }).click()
    await expect(command).toHaveValue('echo first\n  \n echo second')
    await dialog.getByRole('switch').click()
    await save.click()
    await expect(dialog).toHaveCount(0)
    await expect(term).not.toContainText('echo first')
    await open()
    await add.click()
    await dialog.getByLabel('Label').fill('전역 명령')
    await command.fill('echo global')
    await dialog.locator('summary').click()
    await pickValue(select(dialog, 'Scope'), 'global')
    await save.click()
    await expect(dialog).toHaveCount(0)
    await panes.first().locator('.terminal-split').click()
    await expect(panes).toHaveCount(2)
    await open()
    const menu = page.getByRole('menu', { name: 'Quick Commands', exact: true })
    await expect(menu).toHaveCSS('width', '240px')
    await expect(menu.locator('h4')).toHaveText(['pitter', 'Global'])
    const first = menu.getByRole('menuitem', { name: /첫 명령/ })
    await expect(first).toBeFocused()
    await expect(first).toContainText('Insert')
    await first.press('Enter')
    await expect(term).toContainText('echo first; echo second')
    await expect(panes.nth(1).locator('[data-terminal]')).not.toContainText('echo first')
    await expect(term.locator('textarea')).toBeFocused()
    await open()
    await menu.getByRole('menuitem', { name: '전역 명령' }).click()
    await expect(term).toContainText('echo global')
  })

  test('에이전트 빠른 명령은 선택한 뒤에만 새 탭에서 요청을 시작한다', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=terminal-echo')
    await page.locator('[data-kind=terminal]').first().click()
    const term = page.locator('[data-terminal]').first()
    // Resolving the terminal's chat target dismisses any menu opened before it was ready.
    await expect(page.getByRole('button', { name: 'Switch to chat' })).toBeVisible()
    const open = async () => {
      await term.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Quick Commands' }).click()
    }
    await open()
    await page.getByRole('menuitem', { name: /Add Quick Command/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Add Quick Command' })
    await expect(dialog.getByLabel('Label')).toBeFocused()
    await dialog.getByLabel('Label').fill('검토')
    await dialog.getByRole('button', { name: 'Agent Prompt' }).click()
    await dialog.getByRole('textbox', { name: 'Prompt' }).fill('변경한 부분을 검토해 주세요.')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(term).toBeVisible()
    await open()
    await page.getByRole('menuitem', { name: '검토' }).click()
    await expect(page.getByText('변경한 부분을 검토해 주세요.', { exact: true }).first()).toBeVisible()
    await page.locator('[data-kind=terminal]').first().click()
    await expect(term).not.toContainText('검토')
  })

  registerTerminalForkTests()
  registerTerminalHandoffTests()
  for (const kind of ['paths-cwd', 'paths-osc', 'paths-root'])
    test('터미널 경로에서 읽기 화면과 편집기의 같은 열로 이동한다 ' + kind, async ({ page }) => {
      await page.goto('/?mock=1&lang=en&chat=' + kind)
      await page.locator('[data-kind="terminal"]').first().click()
      const term = page.locator('[data-terminal]').first()
      const name = kind === 'paths-cwd' ? 'mac mini.md' : 'mac-mini.md'
      await expect(term).toContainText(name)
      const screen = term.locator('.xterm-screen')
      const row = term.locator('.xterm-rows > div').first()
      const position = { x: kind === 'paths-cwd' ? 204 : 166, y: (await row.boundingBox())!.height / 2 }
      await screen.hover({ position })
      await screen.click({
        position,
        modifiers: [(await page.evaluate(() => navigator.platform.startsWith('Mac'))) ? 'Meta' : 'Control'],
      })
      const file = page.locator('[data-file-view="docs/install/' + name + '"]')
      await expect(file.locator('[data-column="4"]')).toHaveCount(1)
      await file.getByRole('button', { name: 'Edit', exact: true }).click()
      await expect(file.locator('.cm-content')).toBeFocused()
      await page.keyboard.type('ZZ')
      await expect(file.locator('.cm-line').first()).toHaveText('# dZZocs/install/' + name)
    })

  test('웹 링크 메뉴는 드래그를 무시하고 OSC 8과 일반 주소에 설정을 바로 반영한다', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=url-actions')
    await page.evaluate(() => {
      window.open = (url) => {
        document.body.dataset.opened = String(url)
        return null
      }
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            document.body.dataset.copied = text
          },
        },
      })
    })
    await page.locator('[data-kind="terminal"]').first().click()
    const term = page.locator('[data-terminal]').first()
    await expect(term).toContainText('Open report')
    const screen = term.locator('.xterm-screen')
    const original = await screen.elementHandle()
    const height = (await term.locator('.xterm-rows > div').first().boundingBox())!.height
    const position = { x: 192, y: height / 2 }
    const link = page.getByRole('dialog', { name: 'https://example.org/report' })
    const body = page.locator('body')
    await screen.hover({ position })
    await page.mouse.down()
    await screen.hover({ position: { ...position, x: 235 } })
    await screen.hover({ position })
    await page.mouse.up()
    await expect(link).toHaveCount(0)
    await screen.click({ position: { x: 415, y: height / 2 } })
    await screen.hover({ position })
    await screen.click({ position })
    await link.getByRole('button', { name: 'Copy link' }).click()
    await expect(body).toHaveAttribute('data-copied', 'https://example.org/report')
    await expect(body).not.toHaveAttribute('data-opened', /.+/)
    await link.getByRole('button', { name: 'Open in browser' }).click()
    await expect(body).toHaveAttribute('data-opened', 'https://example.org/report')
    const change = async (value: string) => {
      await page.getByRole('button', { name: 'Settings' }).click()
      const dialog = page.getByRole('dialog', { name: 'Settings' })
      await dialog.getByRole('button', { name: 'Browser and links', exact: true }).click()
      await pickValue(select(dialog, 'Click a chat or terminal link'), value)
      await dialog.getByRole('button', { name: 'Close' }).click()
      await expect.poll(() => screen.evaluate((el, old) => el === old, original)).toBe(true)
    }
    await change('none')
    const osc = { x: 30, y: height * 1.5 }
    await screen.hover({ position: osc })
    await screen.click({ position: osc })
    await expect(page.locator('.link-action-menu')).toHaveCount(0)
    await expect(body).toHaveAttribute('data-opened', 'https://example.org/report')
    await change('open')
    await screen.hover({ position: osc })
    await screen.click({ position: osc })
    await expect(body).toHaveAttribute('data-opened', 'https://example.org/osc')
  })
}

function registerPaneTitleTests() {
  test('칸 제목은 첫 출력 줄을 가리지 않고 한글 조합 중에는 확정하지 않는다', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=markdown&restore=1')
    await page.locator('[data-kind=terminal]').first().click()
    const pane = page.locator('[data-pane]').first()
    const term = pane.locator('[data-terminal]')
    await expect(pane.locator('.terminal-switch')).toBeVisible()
    const header = pane.locator('.pane-header')
    const name = header.locator('.pane-name')
    const edit = header.getByRole('textbox', { name: 'Pane title' })
    const grid = term.locator('.xterm-rows')
    const rect = (await header.boundingBox())!
    expect(rect.height).toBe(24)
    expect((await grid.boundingBox())!.y - rect.y).toBeCloseTo(28, 0)
    await expect(name).toHaveCSS('font-size', '12px')
    // 칸 제목은 본문이라 스킨이 아니라 테마의 글자색을 따른다.
    const ink = await header.evaluate((el) => getComputedStyle(el).getPropertyValue('--ch-ink').trim())
    expect(ink).toBe('#fff8ef')
    await expect(name).toHaveCSS('color', 'rgb(255, 248, 239)')
    await name.click()
    await expect(edit).toBeFocused()
    await expect(edit).toHaveValue('zsh · st')
    await edit.fill('  작업 화면  ')
    await edit.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await expect(edit).toBeFocused()
    await edit.press('Enter')
    await expect(name).toHaveText('작업 화면')
    await expect(term.locator('textarea')).toBeFocused()
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('작업 화면')
    await name.click()
    await edit.fill('취소')
    await edit.press('Escape')
    await expect(name).toHaveText('작업 화면')
    await pane.locator('.terminal-switch').click()
    const chat = pane.locator('.terminal-chat')
    expect((await chat.boundingBox())!.y - rect.y).toBeCloseTo(24, 0)
    await name.click()
    await edit.fill('대화 검토')
    await edit.press('Tab')
    await expect(name).toHaveText('대화 검토')
    await expect(chat.locator('textarea')).toBeFocused()
    await header.getByRole('button', { name: 'Clear Pane Title' }).click()
    await expect(name).toHaveText('zsh · st')
    await expect(chat.locator('textarea')).toBeFocused()
  })

  test('본문 메뉴로 비활성 칸의 제목을 바꾸고 다른 칸의 제목을 유지한다', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.locator('[data-kind=terminal]').first().click()
    const panes = page.locator('[data-pane]')
    const first = panes.first(),
      second = panes.nth(1)
    await first.locator('.terminal-split').click()
    await expect(second.locator('.terminal-switch')).toBeVisible()
    await first.locator('[data-terminal]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Set Title…' }).click()
    const field = first.locator('.pane-header input')
    await expect(field).toBeFocused()
    await field.fill('첫 번째')
    await second.locator('[data-terminal]').click()
    await expect(first.locator('.pane-name')).toHaveText('첫 번째')
    await expect(second.locator('.pane-name')).toHaveText('zsh · st')
    await expect(second.locator('[data-terminal] textarea')).toBeFocused()
    await first.locator('.pane-name').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Clear Pane Title' }).click()
    await expect(first.locator('.pane-name')).toHaveText('zsh · st')
    await expect(panes).toHaveCount(2)
  })
}
