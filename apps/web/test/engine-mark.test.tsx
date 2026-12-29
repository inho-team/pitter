import { fireEvent, render } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { EngineMark, engineOf } from '../src/agent/EngineMark.js'
import { I18nProvider } from '../src/i18n/index.js'
import { NewTabSheet } from '../src/mobile/NewTabSheet.js'
import { NewTabMenu } from '../src/terminal/NewTabMenu.js'

const names = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  grok: 'Grok',
  opencode: 'OpenCode',
  opencode2: 'OpenCode 2',
  omp: 'OMP',
  copilot: 'GitHub Copilot',
  kimi: 'Kimi',
  cursor: 'Cursor',
  hermes: 'Hermes',
  kiro: 'Kiro',
  goose: 'Goose',
  aug: 'Auggie',
  kilo: 'Kilocode',
  'mimo-code': 'MiMo Code',
  droid: 'Droid',
  'qwen-code': 'Qwen Code',
  cline: 'Cline',
  devin: 'Devin',
  codebuddy: 'CodeBuddy',
  muse: 'Muse',
  dsh: 'DeepSeek Harness',
  'qoder-cn': 'Qoder CLI China',
}

test('known engines use display names and share marks across aliases', () => {
  for (const [id, name] of Object.entries(names)) {
    expect(engineOf(id).name).toBe(name)
    expect(engineOf(id).icon).toBeTruthy()
  }
  expect(engineOf('opencode2').icon).toBe(engineOf('opencode').icon)
  expect(engineOf('qoder-cn').icon).toBe(engineOf('qoder').icon)
})

test.each([{ Menu: NewTabMenu }, { Menu: NewTabSheet }])(
  '$Menu.name renders decorative logos for every available engine',
  ({ Menu }) => {
    const { container, getByRole } = render(
      <I18nProvider lang="en">
        <Menu
          available={[...Object.keys(names), 'gemini']}
          onTerminal={vi.fn()}
          onStartAgent={vi.fn()}
          onClose={vi.fn()}
        />
      </I18nProvider>,
    )
    expect(container.querySelector('[data-engine="antigravity"]')).toBeTruthy()
    fireEvent.click(getByRole('button', { name: /^Show \d+ hidden agents$/ }))
    expect(container.querySelector('[data-engine="gemini"]')).toBeNull()
    for (const [id, name] of Object.entries(names)) {
      const mark = container.querySelector(`[data-engine="${id}"][aria-hidden="true"]`)
      expect(mark?.querySelector('svg[viewBox="0 0 24 24"], img[alt=""][src]'), id).toBeTruthy()
      expect(container.textContent).toContain(name)
    }
  },
)

test('unknown engines retain their id and muted initial', () => {
  const { container } = render(<EngineMark agent="unlisted" size={12} />)
  expect(engineOf('constructor')).toEqual({ name: 'constructor' })
  expect(engineOf('unlisted')).toEqual({ name: 'unlisted' })
  const mark = container.querySelector<HTMLElement>('[data-engine="unlisted"]')
  expect(mark?.textContent).toBe('U')
  expect(mark?.style.background).toBe('var(--taggray)')
})
