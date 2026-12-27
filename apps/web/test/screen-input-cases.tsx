import { SCREEN_CLOSE } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { ScreenPane } from '../src/screen/ScreenPane.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

import {
  live,
  deps,
  advance,
  mini,
  setup,
  state,
  pane,
  canvas,
  goLive,
  inputs,
  release,
} from './screen-pane-fixture.js'

export function registerScreenInputTests() {
  // ── Input ──

  test('Cmd+W and Ctrl+` go only to the remote when the screen has focus', async () => {
    const fake = fakeClient({ hosts: [connectedHost(), mini()], trees: { h1: sampleTree } })
    const store = createPitterStore(fake.client)
    const openTerminal = vi.spyOn(store, 'openTerminal')
    render(
      <I18nProvider lang="ko">
        <App
          store={store}
          version="0"
          renderTab={(tab, active) =>
            tab.kind === 'screen' && <ScreenPane store={store} tab={tab} active={active} deps={deps} />
          }
        />
      </I18nProvider>,
    )
    await advance(0)
    // Panel selection alone must not authorize a local terminal.
    act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
    fireEvent.keyDown(document.body, { key: '`', code: 'Backquote', ctrlKey: true })
    expect(openTerminal).not.toHaveBeenCalled()
    const location = screen.getByRole<HTMLSelectElement>('combobox', { name: '새 탭을 열 워크트리' })
    expect(location.value).toBe('')
    fireEvent.change(location, { target: { value: JSON.stringify(['h1', 'wt-tabs']) } })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    act(() => store.openScreen('h2'))
    const conn = fake.screenConns.at(-1)!
    goLive(conn)
    act(() => pane().focus())
    expect(screen.getByText('입력이 이 컴퓨터로 가요')).toBeTruthy()
    expect(fireEvent.keyDown(pane(), { key: '`', code: 'Backquote', ctrlKey: true })).toBe(false)
    expect(fireEvent.keyUp(pane(), { key: '`', code: 'Backquote', ctrlKey: true })).toBe(false)
    expect(openTerminal).not.toHaveBeenCalled()
    expect(fireEvent.keyDown(pane(), { key: 'w', code: 'KeyW', metaKey: true })).toBe(false)
    expect(inputs(conn)).toEqual([
      { type: 'key', code: 'Backquote', down: true, mods: 2 },
      { type: 'key', code: 'Backquote', down: false, mods: 2 },
      { type: 'key', code: 'KeyW', down: true, mods: 8 },
    ])
    // Without focus they are Pitter shortcuts.
    act(() => pane().blur())
    expect(screen.queryByText('입력이 이 컴퓨터로 가요')).toBeNull()
    fireEvent.keyDown(document.body, { key: '`', code: 'Backquote', ctrlKey: true })
    expect(openTerminal).toHaveBeenCalledOnce()
    expect(openTerminal.mock.calls[0]?.[0]).toEqual({ hostId: 'h1', worktreeId: 'wt-tabs' })
  })

  test('does not intercept keys when control is not possible, but does while reconnecting', async () => {
    const { conn, setHosts } = await setup()
    const onWindow = vi.fn()
    window.addEventListener('keydown', onWindow)
    const closeTab = () => fireEvent.keyDown(pane(), { key: 'w', code: 'KeyW', metaKey: true })
    const accent = () => pane().style.border.includes('--accent')
    try {
      act(() => pane().focus())
      // Opening: blocks keys but does not claim that input goes through.
      expect(closeTab()).toBe(false)
      expect(accent()).toBe(false)
      goLive(conn())
      expect(closeTab()).toBe(false)
      expect(accent()).toBe(true)
      act(() => conn().handlers.closed(1006))
      expect(closeTab()).toBe(false)
      expect(accent()).toBe(false)
      expect(onWindow).not.toHaveBeenCalled()
      await advance(500)
      // View only.
      goLive(conn(), { ...live, canControl: false })
      expect(closeTab()).toBe(true)
      expect(accent()).toBe(false)
      expect(onWindow).toHaveBeenCalledTimes(1)
      // Errors reported by the server and a stalled screen.
      act(() => conn().handlers.status({ type: 'status', state: 'error', code: 'helper_failed' }))
      expect(closeTab()).toBe(true)
      setHosts(mini({ state: 'connected', screen: { enabled: false } }))
      act(() => conn().handlers.closed(SCREEN_CLOSE.disabled))
      expect(closeTab()).toBe(true)
      expect(accent()).toBe(false)
      expect(screen.queryByText('입력이 이 컴퓨터로 가요')).toBeNull()
      expect(onWindow).toHaveBeenCalledTimes(3)
      expect(inputs(conn())).toEqual([])
    } finally {
      window.removeEventListener('keydown', onWindow)
    }
  })

  test('the element that takes focus is not a text field', async () => {
    await setup()
    expect(pane().matches('input, textarea, [contenteditable]')).toBe(false)
  })

  test('losing focus or blurring the window while a key is held sends release and keeps the connection', async () => {
    const { conn } = await setup()
    goLive(conn())
    act(() => pane().focus())
    fireEvent.keyDown(pane(), { key: 'a', code: 'KeyA' })
    act(() => pane().blur())
    expect(inputs(conn()).at(-1)).toEqual(release)
    conn().sent.length = 0
    fireEvent.blur(window)
    expect(inputs(conn())).toEqual([release])
    expect(conn().closed).toBe(false)
  })

  registerPointerAndToolbarTests()
}

function registerPointerAndToolbarTests() {
  test('pointer: presses, drags and releases; ignores a second finger and a pointer that enters already pressed', async () => {
    const { conn } = await setup()
    const at = (pointerId: number, clientX: number, buttons: number) => ({ pointerId, clientX, clientY: 50, buttons })
    const sent = (x: number, buttons: number) => ({ type: 'pointer', x, y: 0.5, buttons, clicks: 1 })
    // A press before the first picture is not sent.
    fireEvent.pointerDown(canvas(), at(1, 100, 1))
    goLive(conn())
    fireEvent.pointerMove(canvas(), at(1, 100, 1))
    fireEvent.pointerDown(canvas(), at(1, 100, 1))
    expect(document.activeElement).toBe(pane())
    fireEvent.pointerDown(canvas(), at(2, 20, 1))
    fireEvent.pointerMove(canvas(), at(2, 40, 1))
    fireEvent.pointerMove(canvas(), at(1, 150, 1))
    fireEvent.pointerUp(canvas(), at(1, 150, 0))
    await advance(45)
    expect(inputs(conn())).toEqual([sent(0.5, 0), sent(0.5, 1), sent(0.75, 1), sent(0.75, 0)])
    conn().sent.length = 0
    // If the window loses focus during a drag, treat it as released.
    fireEvent.pointerDown(canvas(), at(1, 20, 2))
    fireEvent.blur(window)
    fireEvent.pointerMove(canvas(), at(1, 40, 2))
    expect(inputs(conn())).toEqual([sent(0.1, 2), release, sent(0.2, 0)])
    conn().sent.length = 0
    fireEvent.pointerDown(canvas(), at(3, 150, 1))
    fireEvent.pointerCancel(canvas(), at(3, 150, 0))
    expect(inputs(conn())).toEqual([sent(0.75, 1), release])
  })

  test('sends the wheel without scrolling the page', async () => {
    const { conn } = await setup()
    goLive(conn())
    expect(fireEvent.wheel(canvas(), { deltaY: 12 })).toBe(false)
    expect(inputs(conn())).toEqual([{ type: 'wheel', dx: 0, dy: 12 }])
  })

  test('shortcut buttons leave no key held and return focus to the screen', async () => {
    const { conn } = await setup()
    const bar = within(screen.getByRole('toolbar'))
    const names = ['한/영', '앱 전환', 'Spotlight', 'Mission Control']
    expect(bar.getAllByRole('button').map((b) => b.textContent)).toEqual(names)
    const button = (name: string) => bar.getByRole('button', { name }) as HTMLButtonElement
    expect(button('한/영').disabled).toBe(true)
    goLive(conn())
    // Pressing the button does not move focus to it.
    expect(fireEvent.mouseDown(button('앱 전환'))).toBe(false)
    fireEvent.click(button('앱 전환'))
    expect(document.activeElement).toBe(pane())
    expect(inputs(conn())).toEqual([
      { type: 'key', code: 'MetaLeft', down: true, mods: 8 },
      { type: 'key', code: 'Tab', down: true, mods: 8 },
      { type: 'key', code: 'Tab', down: false, mods: 8 },
      { type: 'key', code: 'MetaLeft', down: false, mods: 0 },
    ])
  })

  test('view only sends acks but no input', async () => {
    const { conn, setActive } = await setup()
    goLive(conn(), { ...live, canControl: false })
    expect(state()).toBe('live')
    expect(
      screen.getByText(
        '보기만 돼요. 조작하려면 그 컴퓨터의 시스템 설정 > 개인정보 보호 및 보안 > 손쉬운 사용에서 Pitter Screen을 켜세요.',
      ),
    ).toBeTruthy()
    for (const b of within(screen.getByRole('toolbar')).getAllByRole('button'))
      expect((b as HTMLButtonElement).disabled).toBe(true)
    act(() => pane().focus())
    expect(screen.queryByText('입력이 이 컴퓨터로 가요')).toBeNull()
    fireEvent.keyDown(pane(), { key: 'a', code: 'KeyA' })
    fireEvent.pointerDown(canvas(), { pointerId: 1, clientX: 10, clientY: 10, buttons: 1 })
    fireEvent.wheel(canvas(), { deltaY: 30 })
    fireEvent.blur(window)
    setActive(false)
    expect(conn().sent).toEqual([{ type: 'ack', frames: 1 }])
  })

  test('on a phone, one finger presses and drags, with no shortcut buttons', async () => {
    const { conn } = await setup({ mobile: true })
    goLive(conn())
    expect(screen.queryByRole('button')).toBeNull()
    expect(pane()).toBeNull()
    expect(canvas().style.touchAction).toBe('none')
    fireEvent.pointerDown(canvas(), { pointerId: 5, clientX: 20, clientY: 50, buttons: 1 })
    fireEvent.pointerUp(canvas(), { pointerId: 5, clientX: 20, clientY: 50, buttons: 0 })
    expect(inputs(conn())).toEqual([
      { type: 'pointer', x: 0.1, y: 0.5, buttons: 1, clicks: 1 },
      { type: 'pointer', x: 0.1, y: 0.5, buttons: 0, clicks: 1 },
    ])
  })

  test('a fast drag and drop moves to the last position while pressed, then releases', async () => {
    const { conn } = await setup()
    goLive(conn())
    const at = (clientX: number, buttons: number) => ({ pointerId: 1, clientX, clientY: 50, buttons })
    fireEvent.pointerDown(canvas(), at(10, 1))
    fireEvent.pointerMove(canvas(), at(20, 1))
    fireEvent.pointerUp(canvas(), at(200, 0))
    expect(inputs(conn()).at(-1)).toMatchObject({ x: 1, buttons: 1 })
    await advance(45)
    expect(inputs(conn())).toEqual([
      { type: 'pointer', x: 0.05, y: 0.5, buttons: 1, clicks: 1 },
      { type: 'pointer', x: 0.1, y: 0.5, buttons: 1, clicks: 1 },
      { type: 'pointer', x: 1, y: 0.5, buttons: 1, clicks: 1 },
      { type: 'pointer', x: 1, y: 0.5, buttons: 0, clicks: 1 },
    ])
  })

  test('pressing the Korean/English button 40 times presses and releases Ctrl+Space in order every time', async () => {
    const { conn } = await setup()
    goLive(conn())
    const button = within(screen.getByRole('toolbar')).getByRole('button', { name: '한/영' })
    for (let i = 0; i < 40; i++) fireEvent.click(button)
    await advance(120)
    expect(inputs(conn())).toEqual(
      Array.from({ length: 40 }, () => [
        { type: 'key', code: 'Space', down: true, mods: 2 },
        { type: 'key', code: 'Space', down: false, mods: 0 },
      ]).flat(),
    )
  })

  test('the Korean/English button queues keys in order while the input source switches and drops the queue when focus is lost', async () => {
    const { conn } = await setup()
    goLive(conn())
    const press = () => fireEvent.click(screen.getByRole('button', { name: '한/영' }))
    press()
    expect(inputs(conn())).toHaveLength(2)
    press()
    fireEvent.keyDown(pane(), { key: 'a', code: 'KeyA' })
    fireEvent.keyUp(pane(), { key: 'a', code: 'KeyA' })
    await advance(150)
    expect(inputs(conn()).at(-1)).toMatchObject({ code: 'Space', down: false })
    await advance(60)
    expect(inputs(conn()).slice(-3)).toEqual([
      { type: 'key', code: 'Space', down: false, mods: 0 },
      { type: 'key', code: 'KeyA', down: true, mods: 0 },
      { type: 'key', code: 'KeyA', down: false, mods: 0 },
    ])
    press()
    fireEvent.keyDown(pane(), { key: 'b', code: 'KeyB' })
    fireEvent.blur(window)
    await advance(250)
    expect(inputs(conn()).at(-1)).toEqual(release)
  })

  test('a drag continues until release even if captured moves report buttons 0, and releases before the next click', async () => {
    const { conn } = await setup()
    goLive(conn())
    const at = (clientX: number, buttons: number) => ({ pointerId: 4, clientX, clientY: 50, buttons })
    fireEvent.pointerDown(canvas(), at(10, 1))
    fireEvent.lostPointerCapture(canvas(), at(100, 0))
    fireEvent.pointerMove(canvas(), at(150, 0))
    fireEvent.pointerUp(canvas(), at(150, 0))
    expect(inputs(conn()).at(-1)).toMatchObject({ x: 0.75, buttons: 1 })
    fireEvent.pointerDown(canvas(), at(100, 1))
    expect(inputs(conn()).slice(-2)).toMatchObject([
      { x: 0.75, buttons: 0 },
      { x: 0.5, buttons: 1 },
    ])
    fireEvent.pointerUp(canvas(), at(200, 0))
    fireEvent.blur(window)
    await advance(150)
    expect(inputs(conn()).at(-1)).toEqual(release)
  })

  test('releases the remote button when pointerup never arrives after capture is lost', async () => {
    const { conn } = await setup()
    goLive(conn())
    const at = { pointerId: 4, clientX: 10, clientY: 50, buttons: 1 }
    fireEvent.pointerDown(canvas(), at)
    fireEvent.lostPointerCapture(canvas(), at)
    await advance(110)
    expect(inputs(conn()).at(-1)).toEqual(release)
  })
}
