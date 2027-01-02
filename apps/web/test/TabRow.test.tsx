import type { ReactNode } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { TabRow } from '../src/chrome/TabRow.js'
import { I18nProvider } from '../src/i18n/index.js'

const tabs = [
  { id: 'a', kind: 'terminal' as const, panes: [{ hostId: 'h', terminalId: '1', title: 'zsh · st' }], sizes: [1] },
  { id: 'b', kind: 'terminal' as const, panes: [{ hostId: 'h', terminalId: '2', title: 'cargo build' }], sizes: [1] },
]
const noop = () => undefined
const layOutTabs = (strip: HTMLElement, width: number) =>
  strip.querySelectorAll('[data-tab]').forEach((tab, i) => {
    tab.getBoundingClientRect = () => new DOMRect(i * width, 0, width, 26)
  })
const renderRow = () =>
  render(
    <I18nProvider lang="en">
      <TabRow tabs={tabs} activeTabId="a" onActivate={noop} onClose={noop} onNewTab={noop} menu={null} />
    </I18nProvider>,
  )

test('moves one selection marker without replacing the focused tab button', () => {
  const row = renderRow()
  const second = screen.getByRole('tab', { name: 'cargo build' })
  second.focus()
  row.rerender(
    <I18nProvider lang="en">
      <TabRow tabs={tabs} activeTabId="b" onActivate={noop} onClose={noop} onNewTab={noop} menu={null} />
    </I18nProvider>,
  )
  expect(document.activeElement).toBe(second)
  expect(row.container.querySelectorAll('.tab-indicator:not([hidden])')).toHaveLength(1)
  expect(second.closest('[data-tab]')?.querySelector('.tab-indicator:not([hidden])')).toBeTruthy()
})

test('gives the close buttons of inactive tabs an accessible name too', () => {
  renderRow()
  expect(screen.getByLabelText('Close zsh · st tab')).toBeTruthy()
  expect(screen.getByLabelText('Close cargo build tab')).toBeTruthy()
})

test('only the active tab is the starting point for keyboard tab movement', () => {
  renderRow()
  const active = screen.getByRole('tab', { name: 'zsh · st' })
  const inactive = screen.getByRole('tab', { name: 'cargo build' })
  expect(active.closest('[data-tab]')?.getAttribute('data-active')).toBe('true')
  expect(inactive.closest('[data-tab]')?.getAttribute('data-active')).toBe('false')
  const list = screen.getByRole('tablist')
  expect(list.querySelector('.tab-close')).toBeNull()
  expect(list.getAttribute('aria-owns')?.split(' ')).toEqual([active.id, inactive.id])
  expect(active.tabIndex).toBe(0)
  expect(inactive.tabIndex).toBe(-1)
})

test('More tabs dismisses the new tab menu and activates the selected tab', () => {
  const onActivate = vi.fn()
  const onMenuDismiss = vi.fn()
  render(
    <I18nProvider lang="en">
      <TabRow
        tabs={tabs}
        activeTabId="a"
        onActivate={onActivate}
        onClose={noop}
        onNewTab={noop}
        menu={<div role="menu" />}
        onMenuDismiss={onMenuDismiss}
      />
    </I18nProvider>,
  )
  const strip = screen.getByRole('tablist').parentElement!
  Object.defineProperty(strip, 'scrollWidth', { value: 500 })
  layOutTabs(strip, 250)
  fireEvent.scroll(strip)
  fireEvent.click(screen.getByRole('button', { name: 'More tabs' }))
  expect(onMenuDismiss).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('menuitem', { name: /cargo build/ }))
  expect(onActivate).toHaveBeenCalledWith('b')
  expect(screen.queryByRole('menuitem', { name: /cargo build/ })).toBeNull()
})

test('a selection marker that slides past the last tab does not bring up the scroll arrows', () => {
  renderRow()
  const strip = screen.getByRole('tablist').parentElement!
  Object.defineProperty(strip, 'clientWidth', { value: 200 })
  Object.defineProperty(strip, 'scrollWidth', { value: 260, configurable: true })
  layOutTabs(strip, 100)
  fireEvent.scroll(strip)
  expect(screen.queryByRole('button', { name: 'More tabs' })).toBeNull()
  Object.defineProperty(strip, 'scrollWidth', { value: 400 })
  layOutTabs(strip, 200)
  fireEvent.scroll(strip)
  expect(screen.getByRole('button', { name: 'More tabs' })).toBeTruthy()
})

test('the menu height comes from where the menu rests, not from where it is while sliding in', () => {
  const row = (menu: ReactNode) => (
    <I18nProvider lang="en">
      <TabRow tabs={tabs} activeTabId="a" onActivate={noop} onClose={noop} onNewTab={noop} menu={menu} />
    </I18nProvider>
  )
  const anchor = document.createElement('div')
  anchor.getBoundingClientRect = () => new DOMRect(0, 40, 40, 40)
  const place = (el: HTMLElement | null) => {
    if (!el) return
    Object.defineProperty(el, 'offsetParent', { value: anchor })
    Object.defineProperty(el, 'offsetTop', { value: 38 })
    el.getBoundingClientRect = () => new DOMRect(0, 84, 200, 300)
  }
  const { container } = render(row(<div role="menu" ref={place} />))
  const height = container.querySelector<HTMLElement>('.workspace-tabs')!.style.getPropertyValue('--menu-height')
  expect(height).toBe(`${window.innerHeight - 78 - 8}px`)
})

test('the sound button of a tab is the next Tab stop, and each press mutes once without switching tabs', async () => {
  const user = userEvent.setup()
  const onMute = vi.fn()
  const onActivate = vi.fn()
  const page = (id: string) => ({ id, url: 'https://example.com', title: id, loading: false, canGoBack: false })
  const row = (muted?: true) => (
    <I18nProvider lang="en">
      <TabRow
        tabs={[
          { id: 'x', kind: 'browser', pageId: 'quiet', title: 'Quiet' },
          { id: 'y', kind: 'browser', pageId: 'loud', title: 'Loud' },
        ]}
        activeTabId="y"
        onActivate={onActivate}
        onClose={noop}
        onNewTab={noop}
        menu={null}
        site={{
          api: { icon: async () => undefined } as never,
          pages: { quiet: page('quiet'), loud: { ...page('loud'), audible: true, ...(muted ? { muted } : {}) } },
        }}
        onMute={onMute}
      />
    </I18nProvider>
  )
  const view = render(row())
  const tab = screen.getByRole('tab', { name: /^Loud/ })
  tab.focus()
  await user.tab()
  const sound = screen.getByLabelText('Mute tab')
  expect(document.activeElement).toBe(sound)
  expect(sound.closest('[role=tab]')).toBeNull()
  await user.keyboard('{Enter}')
  expect(onMute.mock.calls).toEqual([['loud', true]])
  view.rerender(row(true))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Unmute tab' }))
  await user.keyboard(' ')
  expect(onMute.mock.calls).toEqual([
    ['loud', true],
    ['loud', false],
  ])
  await user.click(screen.getByRole('button', { name: 'Unmute tab' }))
  expect(onMute).toHaveBeenCalledTimes(3)
  await user.tab()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close Loud tab' }))
  expect(onActivate).not.toHaveBeenCalled()
})
