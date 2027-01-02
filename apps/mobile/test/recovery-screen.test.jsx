// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { NativeRecovery } from '../src/ui/error-boundary'

const copy = vi.hoisted(() => vi.fn(async () => true))
const ask = vi.hoisted(() => vi.fn())
vi.mock('expo-clipboard', () => ({ setStringAsync: copy }))
const openURL = vi.hoisted(() => vi.fn())
const back = vi.hoisted(() => vi.fn())
vi.mock('expo-router', () => ({ router: { canGoBack: () => true, back } }))
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '1.0.0' } } }))
vi.mock('expo-file-system', () => ({
  Paths: { document: '' },
  File: class {
    textSync() {
      return '[]'
    }
    writeSync() {}
  },
}))
vi.mock('../src/i18n', () => ({ t: (key) => key }))
vi.mock('react-native', () => ({
  View: ({ children }) => <div>{children}</div>,
  ScrollView: ({ children }) => <div>{children}</div>,
  Text: ({ children }) => <span>{children}</span>,
  Button: ({ onPress, title, disabled }) => (
    <button disabled={disabled} onClick={onPress}>
      {title}
    </button>
  ),
  Platform: { OS: 'ios' },
  Alert: { alert: ask },
  Linking: { openURL },
  TextInput: ({ onChangeText }) => <button onClick={() => onChangeText('bug test@example.com')}>type</button>,
  Switch: ({ onValueChange }) => <button onClick={onValueChange}>consent</button>,
}))

test('native navigation remains available while retrying the screen', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container, { onCaughtError: () => {} })
  let broken = true
  function Screen() {
    if (broken) throw Error('test')
    return <span>working</span>
  }
  try {
    await act(() =>
      root.render(
        <>
          <input />
          <NativeRecovery>
            <Screen />
          </NativeRecovery>
        </>,
      ),
    )
    const nav = container.querySelector('input')
    const button = (label) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)
    button('common.back').click()
    expect(back).toHaveBeenCalledOnce()
    broken = false
    await act(() => button('errors.retry').click())
    expect(container.textContent).toBe('working')
    expect(container.querySelector('input')).toBe(nav)
  } finally {
    await act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

test('the error screen keeps the log actions in one dialog and says when copying fails', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container, { onCaughtError: () => {} })
  function Broken() {
    throw Error('test')
  }
  const press = (label) =>
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === label).click())
  try {
    await act(() =>
      root.render(
        <NativeRecovery>
          <Broken />
        </NativeRecovery>,
      ),
    )
    await press('errors.view')
    for (const key of ['errors.copy', 'errors.share', 'errors.clear']) expect(container.textContent).not.toContain(key)
    await press('errors.actions')
    const actions = ask.mock.calls[0][2]
    expect(actions.map((a) => a.text)).toEqual(['errors.copy', 'errors.share', 'errors.clear', 'settings.cancel'])
    await act(async () => actions[0].onPress())
    expect(copy).toHaveBeenCalledOnce()
    expect(container.textContent).not.toContain('errors.failed')
    copy.mockRejectedValueOnce(Error('no clipboard'))
    await act(async () => actions[0].onPress())
    expect(container.textContent).toContain('errors.failed')
  } finally {
    await act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

test('quiet chrome keeps its slot and retries without taking over the screen', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container, { onCaughtError: () => {} })
  let broken = true
  function Banner() {
    if (broken) throw Error('test')
    return <span>banner</span>
  }
  try {
    await act(() =>
      root.render(
        <>
          <input />
          <NativeRecovery quiet>
            <Banner />
          </NativeRecovery>
        </>,
      ),
    )
    const nav = container.querySelector('input')
    expect(container.textContent).toContain('errors.panel')
    expect(container.textContent).not.toContain('Pitter')
    expect(container.textContent).not.toContain('errors.view')
    broken = false
    const retry = [...container.querySelectorAll('button')].find((b) => b.textContent === 'errors.retry')
    await act(() => retry.click())
    expect(container.textContent).toBe('banner')
    expect(container.querySelector('input')).toBe(nav)
  } finally {
    await act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

test('root fallback can review and confirm without navigation or a connection provider', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const container = document.createElement('div')
  const root = createRoot(container, { onCaughtError: () => {} })
  function Broken() {
    throw Error('private')
  }
  const click = async (label, index = 0) =>
    act(() => {
      ;[...container.querySelectorAll('button')].filter((b) => b.textContent === label)[index].click()
    })
  try {
    await act(() =>
      root.render(
        <NativeRecovery root>
          <Broken />
        </NativeRecovery>,
      ),
    )
    await click('report.start')
    await click('type')
    await click('type', 1)
    await click('report.preview')
    expect(container.textContent).toContain('report.warning')
    expect(container.textContent).toContain('report.email × 2')
    expect(container.textContent).not.toContain('example.com')
    await click('report.open')
    expect(fetch).not.toHaveBeenCalled()
    expect(openURL).not.toHaveBeenCalled()
    await click('consent')
    await click('report.open')
    const url = new URL(openURL.mock.calls[0][0])
    expect(url.searchParams.get('title')).toBe('bug <redacted:email>')
    expect(url.searchParams.get('body')).toContain('"area": "root"')
    expect(container.textContent).toContain(url.searchParams.get('body'))
  } finally {
    await act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
