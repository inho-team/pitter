import { SCREEN_CLOSE } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { type ReactNode } from 'react'
import { expect, test } from 'vitest'
import { takeFromChat } from '../src/screen/ScreenActivity.js'
import { App } from '../src/App.js'
import { createPitterStore, screenHosts, type Tab } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

import {
  config,
  key,
  delta,
  live,
  FakeDecoder,
  setVisibility,
  advance,
  mini,
  setup,
  state,
  canvas,
  draw,
  picture,
  goLive,
  inputs,
  release,
} from './screen-pane-fixture.js'
import { registerScreenInputTests } from './screen-input-cases.js'

// ── Menu and tabs ──

test('only devices with the screen on appear in the new tab menu, and a device has a single tab', async () => {
  const hosts = [
    connectedHost(),
    mini(),
    { ...mini({ state: 'connected', screen: { enabled: false } }), id: 'off', name: 'Off' },
    { ...mini({ state: 'disconnected', screen: { enabled: true } }), id: 'lost', name: 'Lost' },
  ]
  expect(screenHosts(hosts)).toEqual([{ hostId: 'h2', name: 'Mac mini' }])
  const store = createPitterStore(fakeClient({ hosts }).client)
  render(
    <I18nProvider lang="ko">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await advance(0)
  for (let i = 0; i < 2; i++) {
    fireEvent.click(screen.getByRole('button', { name: '새 탭' }))
    const items = screen.getAllByRole('menuitem', { name: /^화면 · / })
    expect(items.map((x) => x.textContent)).toEqual(['화면 · Mac mini'])
    fireEvent.click(items[0]!)
    expect(screen.queryByRole('menu')).toBeNull()
  }
  expect(store.get().tabs).toEqual([{ id: expect.any(String), kind: 'screen', hostId: 'h2', title: 'Mac mini' }])
  expect(store.get().activeTabId).toBe(store.get().tabs[0]!.id)
})

test('the new tab sheet on a phone opens the screen too', async () => {
  const store = createPitterStore(fakeClient({ hosts: [connectedHost(), mini()], trees: { h1: sampleTree } }).client)
  const renderTab = (tab: Tab): ReactNode => <div data-testid="body">{tab.kind}</div>
  render(
    <I18nProvider lang="ko">
      <MobileApp store={store} who={{ kind: 'local' }} lang="ko" onLang={() => {}} renderTab={renderTab} />
    </I18nProvider>,
  )
  await advance(0)
  act(() => {
    store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' })
    store.attachTerminal('h1', 'term-1', 'zsh')
  })
  fireEvent.click(screen.getByRole('button', { name: '스페이스' }))
  fireEvent.click(screen.getByRole('button', { name: /^zsh/ }))
  fireEvent.click(screen.getByRole('button', { name: '새 탭' }))
  fireEvent.click(screen.getByRole('menuitem', { name: '화면 · Mac mini' }))
  expect(store.get().tabs.at(-1)).toMatchObject({ kind: 'screen', hostId: 'h2' })
  expect(screen.getAllByTestId('body').at(-1)!.textContent).toBe('screen')
})

// ── Connection ──

test('does not look healthy before the first picture is drawn or after a disconnect', async () => {
  const { conns, conn } = await setup()
  expect(conn().hostId).toBe('h2')
  expect(state()).toBe('starting')
  expect(screen.getByText('화면을 여는 중…')).toBeTruthy()
  act(() => conn().handlers.status(live))
  expect(state()).toBe('starting')
  picture(conn())
  expect(state()).toBe('live')
  expect(screen.queryByRole('status')).toBeNull()
  act(() => conn().handlers.closed(SCREEN_CLOSE.retry))
  expect(state()).toBe('reconnecting')
  expect(screen.getByText('다시 연결하는 중…')).toBeTruthy()
  await advance(500)
  expect(conns).toHaveLength(2)
  act(() => conn().handlers.status({ type: 'status', state: 'starting' }))
  act(() => conn().handlers.status(live))
  expect(state()).toBe('reconnecting')
  picture(conn())
  expect(state()).toBe('live')
})

test('reconnects after 12 quiet seconds and is healthy again once it draws', async () => {
  const { conns, conn } = await setup()
  goLive(conn())
  await advance(11_000)
  act(() => conn().handlers.status(live))
  await advance(11_999)
  expect(state()).toBe('live')
  await advance(1)
  expect(state()).toBe('reconnecting')
  expect(conns[0]!.closed).toBe(true)
  await advance(500)
  goLive(conns[1]!)
  expect(state()).toBe('live')
})

test('reconnect delays are 0.5, 1, 2, 5 and 5 seconds, and start over once a picture appears', async () => {
  const { conns, conn } = await setup()
  const waits = async (ms: number) => {
    const before = conns.length
    act(() => conn().handlers.closed(1006))
    await advance(ms - 1)
    expect(conns).toHaveLength(before)
    await advance(1)
    expect(conns).toHaveLength(before + 1)
  }
  for (const ms of [500, 1000, 2000, 5000, 5000, 5000]) await waits(ms)
  goLive(conn())
  await waits(500)
})

test('stops and shows Reopen after the decoder breaks three times without a picture', async () => {
  const { conns, conn } = await setup()
  const fail = () => {
    act(() => {
      conn().handlers.status(live)
      conn().handlers.frame(config)
      FakeDecoder.last.init.error(new Error('x'))
    })
  }
  // Errors after a picture appears are counted afresh.
  fail()
  await advance(500)
  goLive(conn())
  fail()
  await advance(500)
  fail()
  expect(state()).toBe('reconnecting')
  await advance(1000)
  fail()
  expect(state()).toBe('decode_failed')
  const count = conns.length
  await advance(60_000)
  expect(conns).toHaveLength(count)
  fireEvent.click(screen.getByRole('button', { name: '다시 열기' }))
  expect(conns).toHaveLength(count + 1)
  goLive(conn())
  expect(state()).toBe('live')
})

test.each([
  [SCREEN_CLOSE.disabled, '이 컴퓨터의 화면이 꺼져 있어요. 서버 컴퓨터에서 Pitter 설정 > 기기 · 원격에서 켜세요.'],
  [
    SCREEN_CLOSE.unavailable,
    '이 컴퓨터의 화면을 볼 수 없어요. 설정 > 기기 · 원격에서 Pitter 백그라운드 앱 연결을 확인하세요.',
  ],
  [4401, '연결이 끊겼어요'],
])('close code %i is not retried and shows the reason', async (code, text) => {
  const { conns, conn, setHosts } = await setup()
  goLive(conn())
  // When turned off, the summary changes to off first.
  if (code !== 4401) setHosts(mini({ state: 'connected', screen: { enabled: false } }))
  act(() => conn().handlers.closed(code))
  expect(screen.getByText(text)).toBeTruthy()
  expect(state()).not.toBe('live')
  await advance(60_000)
  expect(conns).toHaveLength(1)
})

test('a stopped screen reconnects only once when the device state changes so that the screen can be viewed', async () => {
  const { conns, conn, setHosts } = await setup()
  const on = mini()
  setHosts(mini({ state: 'connected', screen: { enabled: false } }))
  act(() => conn().handlers.closed(SCREEN_CLOSE.disabled))
  // Does not reattach on changes unrelated to this device's screen.
  setHosts(connectedHost({ latencyMs: 3 }), {
    ...mini({ state: 'connected', screen: { enabled: false } }),
    latencyMs: 9,
  })
  expect(conns).toHaveLength(1)
  expect(conns).toHaveLength(1)
  setHosts(on)
  expect(conns).toHaveLength(2)
  expect(state()).toBe('starting')
  // If the server refuses again, waits until the next change.
  act(() => conn().handlers.closed(SCREEN_CLOSE.unavailable))
  setHosts({ ...on, latencyMs: 11 })
  await advance(60_000)
  expect(conns).toHaveLength(2)
  // The device was unpaired and paired again.
  setHosts(connectedHost({ id: 'h2' }))
  setHosts(mini({ state: 'connecting' }))
  expect(conns).toHaveLength(2)
  setHosts(on)
  expect(conns).toHaveLength(3)
  goLive(conn())
  // Changes while viewing do not touch the connection.
  setHosts(mini({ state: 'disconnected', screen: { enabled: true } }))
  setHosts(on)
  expect(conns).toHaveLength(3)
  expect(state()).toBe('live')
})

test.each([SCREEN_CLOSE.disabled, SCREEN_CLOSE.unavailable])(
  'reattaches once even if the summary turns on before close %i, and stops when refused again',
  async (code) => {
    const { conns, conn, setHosts } = await setup()
    // The summary (off→on) comes first and the close comes later.
    setHosts(mini({ state: 'connected', screen: { enabled: false } }))
    setHosts(mini())
    act(() => conn().handlers.closed(code))
    await advance(0)
    expect(conns).toHaveLength(2)
    expect(state()).toBe('starting')
    act(() => conn().handlers.closed(code))
    await advance(60_000)
    expect(conns).toHaveLength(2)
    expect(state()).toBe(code === SCREEN_CLOSE.disabled ? 'disabled' : 'unavailable')
    // Shows Reopen on the stopped screen.
    fireEvent.click(screen.getByRole('button', { name: '다시 열기' }))
    expect(conns).toHaveLength(3)
  },
)

test('on a normal turn-off, retries once and ends as disabled even if the close comes before the summary', async () => {
  const { conns, conn, setHosts } = await setup()
  act(() => conn().handlers.closed(SCREEN_CLOSE.disabled))
  await advance(0)
  expect(conns).toHaveLength(2)
  act(() => conn().handlers.closed(SCREEN_CLOSE.disabled))
  setHosts(mini({ state: 'connected', screen: { enabled: false } }))
  await advance(60_000)
  expect(conns).toHaveLength(2)
  expect(state()).toBe('disabled')
})

test('shows Reopen when a stopped screen is off or unavailable', async () => {
  const { conn, setHosts } = await setup()
  setHosts(mini({ state: 'connected', screen: { enabled: false } }))
  act(() => conn().handlers.closed(SCREEN_CLOSE.disabled))
  expect(screen.getByRole('button', { name: '다시 열기' })).toBeTruthy()
})

test('sends release and closes when the tab or document is hidden, and reconnects when visible again', async () => {
  const { conns, setActive } = await setup()
  goLive(conns[0]!)
  setActive(false)
  expect(inputs(conns[0]!)).toEqual([release])
  expect(conns[0]!.closed).toBe(true)
  await advance(60_000)
  expect(conns).toHaveLength(1)
  setActive(true)
  expect(conns).toHaveLength(2)
  expect(state()).toBe('starting')
  goLive(conns[1]!)
  act(() => setVisibility('hidden'))
  expect(inputs(conns[1]!)).toEqual([release])
  expect(conns[1]!.closed).toBe(true)
  act(() => setVisibility('visible'))
  expect(conns).toHaveLength(3)
})

test('stops trying when hidden or closed while waiting to reconnect', async () => {
  const { conns, conn, setActive, close } = await setup()
  act(() => conn().handlers.closed(1006))
  setActive(false)
  await advance(60_000)
  expect(conns).toHaveLength(1)
  setActive(true)
  expect(conns).toHaveLength(2)
  act(() => conn().handlers.closed(1006))
  close()
  await advance(60_000)
  expect(conns).toHaveLength(2)
})

test('keeps a single open connection even in StrictMode', async () => {
  const { conns, conn } = await setup({ strict: true })
  expect(conns.filter((c) => !c.closed)).toEqual([conn()])
  goLive(conn())
  expect(state()).toBe('live')
})

test('reports that H.264 cannot be decoded instead of connecting', async () => {
  const { conns, setHosts } = await setup({ deps: {} })
  expect(screen.getByText('이 브라우저에서는 컴퓨터 화면을 볼 수 없어요.')).toBeTruthy()
  setHosts(mini({ state: 'disconnected' }))
  setHosts(mini())
  await advance(60_000)
  expect(conns).toHaveLength(0)
})

// ── Errors reported by the server ──

test('shows the setting name instead of a black screen when screen permission is missing', async () => {
  const { conns, conn } = await setup()
  goLive(conn())
  act(() => {
    conn().handlers.frame(delta)
    conn().handlers.status({ type: 'status', state: 'error', code: 'no_screen_permission' })
  })
  // Old pictures left in the decoder are not counted.
  draw()
  expect(screen.getByRole('button', { name: '다시 열기' })).toBeTruthy()
  expect(screen.getByRole('status').textContent).toBe(
    '그 컴퓨터에서 화면 기록을 허용해야 해요. 시스템 설정 > 개인정보 보호 및 보안 > 화면 및 시스템 오디오 녹음에서 Pitter Screen을 켜세요.',
  )
  expect(conn().closed).toBe(false)
  // Once allowed, it recovers on the same connection.
  act(() => conn().handlers.status(live))
  expect(state()).toBe('starting')
  picture(conn())
  expect(state()).toBe('live')
  expect(conns).toHaveLength(1)
})

test('reports when the screen app keeps stopping, and Reopen makes a new connection', async () => {
  const { conns, conn } = await setup()
  goLive(conn())
  act(() => conn().handlers.status({ type: 'status', state: 'error', code: 'helper_failed' }))
  expect(screen.getByText('그 컴퓨터의 화면 앱이 거듭 멈췄어요.')).toBeTruthy()
  expect(conns[0]!.closed).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: '다시 열기' }))
  expect(conns[0]!.closed).toBe(true)
  expect(conns).toHaveLength(2)
})

test('does not look healthy until a new picture appears when the screen app restarts during viewing', async () => {
  const { conn } = await setup()
  goLive(conn())
  act(() => conn().handlers.status({ type: 'status', state: 'starting' }))
  act(() => conn().handlers.status(live))
  expect(state()).toBe('starting')
  picture(conn())
  expect(state()).toBe('live')
})

test('does not look healthy when a picture received before the screen app restarted comes out late', async () => {
  const { conn } = await setup()
  goLive(conn())
  // The app restarts with two pictures inside the decoder.
  act(() => {
    conn().handlers.frame(delta)
    conn().handlers.frame(delta)
    conn().handlers.status({ type: 'status', state: 'starting' })
  })
  draw()
  act(() => conn().handlers.status(live))
  expect(state()).toBe('starting')
  draw()
  expect(state()).toBe('starting')
  fireEvent.pointerDown(canvas(), { pointerId: 1, clientX: 10, clientY: 10, buttons: 1 })
  expect(inputs(conn())).toEqual([release])
  picture(conn())
  expect(state()).toBe('live')
})

test('counts pictures newly received while the monitor turns on (starting)', async () => {
  const { conn } = await setup()
  goLive(conn())
  act(() => {
    conn().handlers.frame(delta)
    conn().handlers.status({ type: 'status', state: 'starting' })
    conn().handlers.frame(key)
  })
  draw()
  draw()
  expect(state()).toBe('starting')
  act(() => conn().handlers.status(live))
  expect(state()).toBe('live')
})

test('a late picture after an error does not reset the reconnect delay', async () => {
  const { conns, conn } = await setup()
  act(() => conn().handlers.closed(1006))
  await advance(500)
  act(() => {
    conn().handlers.status(live)
    conn().handlers.frame(config)
    conn().handlers.frame(key)
    conn().handlers.status({ type: 'status', state: 'error', code: 'helper_failed' })
  })
  draw()
  act(() => conn().handlers.closed(1006))
  await advance(999)
  expect(conns).toHaveLength(2)
  await advance(1)
  expect(conns).toHaveLength(3)
})

registerScreenInputTests()

test('masked window and secure input indicators preserve the human viewer', async () => {
  const { conn } = await setup()
  goLive(conn())
  act(() => conn().handlers.status({ ...live, masked: 2, secure: true }))
  expect(state()).toBe('live')
  expect(screen.getByRole('status').textContent).toContain('민감한 창 2개')
  expect(screen.getByRole('status').textContent).toContain('보안 입력')
  act(() => conn().handlers.status(live))
  expect(screen.queryByRole('status')).toBeNull()
})

test('the remote viewer waits for ownership before sending input and can return control', async () => {
  const { conn, close } = await setup()
  const c = conn()
  const control = { state: 'ai' as const, app: 'Preview', action: 'click', target: 'button Save', x: 0.25, y: 0.75 }
  goLive(c, { ...live, control })
  expect(screen.getByRole('status').textContent).toContain('Preview')
  expect(screen.getByRole('status').textContent).toContain('button Save')
  const ring = document.querySelector<HTMLElement>('[data-screen-pointer]')!
  expect([ring.style.left, ring.style.top, ring.style.display]).toEqual(['25%', '75%', 'block'])
  fireEvent.click(screen.getByRole('button', { name: '개입하기' }))
  expect(inputs(c)).toEqual([{ type: 'takeover' }])
  act(() => c.handlers.status({ ...live, control: { state: 'user' } }))
  fireEvent.click(screen.getByRole('button', { name: 'AI에게 돌려주기' }))
  expect(inputs(c).at(-1)).toEqual({ type: 'handover' })
  act(() => c.handlers.status({ ...live, control: { state: 'other' } }))
  expect(screen.queryByRole('button', { name: '개입하기' })).toBeNull()
  act(() => c.handlers.status({ ...live, canControl: false, control: { state: 'waiting' } }))
  expect(screen.queryByRole('button', { name: '개입하기' })).toBeNull()
  close()
})

test('a matching request from chat takes over once, only after a picture is drawn', async () => {
  const { store, fake, conn, close } = await setup()
  const item = {
    state: 'waiting' as const,
    hostId: 'h2',
    session: { hostId: 'h1', sessionId: 's1' },
    reason: 'Confirm sign-in',
  }
  const c = conn()
  const status = { ...live, control: { state: item.state, reason: item.reason } }
  act(() => {
    fake.emit({ v: 1, type: 'computer.changed', asks: [], uses: [], controls: [item] })
    takeFromChat(store, item)
    c.handlers.status(status)
  })
  expect(inputs(c)).toEqual([])
  picture(c)
  act(() => c.handlers.status(status))
  expect(inputs(c)).toEqual([{ type: 'takeover' }])
  close()
})
