import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { WorkspaceMode, WorkspaceModeRow } from '../src/settings/WorkspaceMode.js'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.removeItem('pitter.advancedMode')
  localStorage.removeItem('pitter.sharedWorktreesOpen')
})
function setup() {
  const ui = render(
    <I18nProvider lang="ko">
      <WorkspaceMode>
        <WorkspaceModeRow />
      </WorkspaceMode>
    </I18nProvider>,
  )
  return { ...ui, toggle: screen.getByRole<HTMLInputElement>('checkbox', { name: '고급 모드' }) }
}
test('an explicit mode overrides a legacy expanded tree without changing its expansion preference', () => {
  localStorage.setItem('pitter.sharedWorktreesOpen', 'true')
  const first = setup()
  expect(first.toggle.checked).toBe(true)
  fireEvent.click(first.toggle)
  first.unmount()
  expect(setup().toggle.checked).toBe(false)
  expect(localStorage.getItem('pitter.sharedWorktreesOpen')).toBe('true')
})
test('collapsing a previously expanded tree does not turn off advanced mode after reload', () => {
  localStorage.setItem('pitter.sharedWorktreesOpen', 'true')
  const first = setup()
  expect(first.toggle.checked).toBe(true)
  localStorage.setItem('pitter.sharedWorktreesOpen', 'false')
  first.unmount()
  expect(setup().toggle.checked).toBe(true)
})
test('the current window can switch modes when storage is unavailable', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw Error('blocked')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('blocked')
  })
  const { toggle } = setup()
  expect(toggle.checked).toBe(false)
  fireEvent.click(toggle)
  expect(toggle.checked).toBe(true)
})

test('the board capture enables advanced mode without changing the saved preference', () => {
  const url = window.location.href
  localStorage.setItem('pitter.advancedMode', 'false')
  try {
    history.replaceState(null, '', '/?mock=1&advanced=1')
    const capture = setup()
    expect(capture.toggle.checked).toBe(true)
    capture.unmount()
    expect(localStorage.getItem('pitter.advancedMode')).toBe('false')
    history.replaceState(null, '', '/?advanced=1')
    expect(setup().toggle.checked).toBe(false)
  } finally {
    history.replaceState(null, '', url)
  }
})
