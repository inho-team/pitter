import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { Sheet } from '../src/mobile/NewTabSheet.js'
import { NewTeamSheet } from '../src/mobile/TeamSheets.js'
import { Frame } from '../src/worktree/Frame.js'

afterEach(cleanup)

test('Esc closes the new team sheet without creating a team', () => {
  const onClose = vi.fn()
  const onCreate = vi.fn(async () => {})
  render(
    <I18nProvider lang="en">
      <NewTeamSheet members={[]} onCreate={onCreate} onClose={onClose} />
    </I18nProvider>,
  )
  const name = screen.getByLabelText('Team name')
  fireEvent.change(name, { target: { value: 'QA' } })
  fireEvent.keyDown(name, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(onCreate).not.toHaveBeenCalled()
})

test('Esc that cancels text composition keeps the sheet open', () => {
  const onClose = vi.fn()
  render(
    <Sheet title="Name" onClose={onClose}>
      <input aria-label="Name field" />
    </Sheet>,
  )
  const field = screen.getByLabelText('Name field')
  fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
})

test.each([true, false])('Esc closes only the worktree dialog above a sheet (phone: %s)', (phone) => {
  const back = vi.fn()
  const front = vi.fn()
  const screens = (open: boolean) => (
    <I18nProvider lang="en">
      <Sheet title="Back" onClose={back}>
        {open && (
          <Frame title="Front" phone={phone} onClose={front} footer={null}>
            text
          </Frame>
        )}
      </Sheet>
    </I18nProvider>
  )
  const view = render(screens(false))
  view.rerender(screens(true))
  fireEvent.keyDown(window, { key: 'Escape' })
  expect([back.mock.calls.length, front.mock.calls.length]).toEqual([0, 1])
  view.rerender(screens(false))
  fireEvent.keyDown(window, { key: 'Escape' })
  expect([back.mock.calls.length, front.mock.calls.length]).toEqual([1, 1])
})

test('a dialog keeps what was typed when the app root changes its layout', () => {
  const screens = (kr: string) => (
    <I18nProvider lang="en">
      <div className={kr}>
        <Frame title="Connection" phone={false} onClose={() => {}} footer={null}>
          <input aria-label="Host" />
        </Frame>
      </div>
    </I18nProvider>
  )
  const view = render(screens('kr'))
  fireEvent.change(screen.getByLabelText('Host'), { target: { value: 'db.example.com' } })
  view.rerender(screens('kr ch-mode'))
  expect(screen.getByLabelText<HTMLInputElement>('Host').value).toBe('db.example.com')
})
