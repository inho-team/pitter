import type { EngineUsage } from '@pitter/protocol'
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { StatusBar } from '../src/chrome/StatusBar.js'
import { I18nProvider } from '../src/i18n/index.js'

test('shows the number of connected remote devices and no version', () => {
  render(
    <I18nProvider lang="en">
      <StatusBar remoteConnected={2} />
    </I18nProvider>,
  )
  expect(screen.queryByText(/v\d/)).toBeNull()
  expect(screen.getByLabelText('2 remote devices connected')).toBeTruthy()
})

test('shows a logo and usage per engine, or only the one close to its limit', () => {
  const engine = (name: EngineUsage['engine'], usedPercent: number): EngineUsage => ({
    engine: name,
    status: 'ok',
    windows: [{ kind: 'weekly', usedPercent }],
  })
  const bar = (showUsage: boolean, claude: number) => (
    <I18nProvider lang="en">
      <StatusBar
        remoteConnected={0}
        showUsage={showUsage}
        usage={{
          hostId: 'h1',
          engines: [engine('claude', claude), engine('codex', 56), engine('antigravity', 26)],
        }}
      />
    </I18nProvider>
  )
  const { container, rerender } = render(bar(true, 68))
  const marks = [...container.querySelectorAll('[data-engine]')]
  expect(marks.map((m) => m.getAttribute('data-engine'))).toEqual(['claude', 'codex', 'antigravity'])
  expect(marks.every((m) => m.querySelector('svg, img'))).toBe(true)
  expect([...container.querySelectorAll('[data-pct]')].map((p) => p.textContent)).toEqual(['68', '56', '26'])
  rerender(bar(false, 68))
  expect(container.querySelector('[data-pct]')).toBeNull()
  rerender(bar(false, 93))
  expect([...container.querySelectorAll('[data-pct]')].map((p) => p.textContent)).toEqual(['93'])
})
