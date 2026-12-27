// @vitest-environment jsdom
import React, { act, useImperativeHandle } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  advance,
  Button,
  button,
  click,
  content,
  findButton,
  input,
  insets,
  Modal,
  render,
  transition,
  type,
} from './native'
import { Live } from '../src/state/live'
import { EMPTY } from '../src/state/lists'

let web, control, connection
const injectJavaScript = vi.fn()
const reload = vi.fn()
const requestFocus = vi.fn()
const request = vi.fn()
const clipboard = vi.fn()
const sockets = []
class Socket {
  close = vi.fn()
  send = vi.fn()
  constructor(url, protocols, { headers } = {}) {
    this.url = url
    this.headers = headers
    sockets.push(this)
  }
}
function WebView({ ref, ...props }) {
  React.useLayoutEffect(() => {
    web = props
  }, [props])
  useImperativeHandle(ref, () => ({ injectJavaScript, reload, requestFocus }), [])
  return <div data-webview />
}
vi.mock('react-native-webview', () => ({ WebView }))
vi.mock('expo-clipboard', () => ({ getStringAsync: clipboard }))
vi.mock('../src/state/device-prefs', () => ({ terminalFont: () => 13 }))
vi.mock('../src/connection/provider', () => ({ useConnection: () => connection }))
vi.mock('../src/ui/key-row', () => ({ KeyButton: Button }))
vi.mock('../src/ui/file-sheet', () => ({ FileSheet: () => null }))
vi.mock('../src/ui/type-sink', () => ({ TypeSink: () => null }))
vi.mock('../src/ui/app-lock', () => ({ CoveredModal: Modal }))
vi.mock('../src/ui/columns', () => ({ useWindowInsets: () => insets }))
vi.mock('../src/ui/use-keyboard', () => ({ useKeyboardOpen: () => false }))

let ScreenView, useScreen, DeviceView, useDevice, TerminalView, useTerminal, LivePage
const target = { hostId: 'h', terminalId: 't' }
const chat = { hostId: 'h', sessionId: 's' }
const credentials = { origin: 'https://unit.invalid', token: 'private' }
const page = { id: 'page/1', url: 'https://example.invalid', canGoBack: false }
const current = () => sockets.at(-1)
const receive = (message) => act(async () => web.onMessage({ nativeEvent: { data: JSON.stringify(message) } }))
const ready = () => receive({ type: 'ready', h264: true })
const drawn = () => receive({ type: 'drawn' })
const lost = (code) => act(async () => current().onclose({ code }))
const hear = (value) =>
  act(async () => current().onmessage({ data: value instanceof ArrayBuffer ? value : JSON.stringify(value) }))
const commands = () => current().send.mock.calls.map(([raw]) => JSON.parse(raw))
beforeEach(async () => {
  sockets.length = 0
  request.mockReset()
  let issued = 0
  vi.stubGlobal('fetch', (url, init) => {
    if (!url.endsWith('/ws-ticket')) return request(url, init)
    expect(init.headers.authorization).toBe('Bearer private')
    return Promise.resolve(Response.json({ ticket: 'short' + ++issued }))
  })
  vi.stubGlobal('WebSocket', Socket)
  connection = {
    session: { kind: 'paired', credentials },
    live: new Live(),
    lists: { ...EMPTY, sessions: { h: [{ ...chat, title: 'Chat', agent: 'claude' }] } },
  }
  ;({ ScreenView, useScreen } = await import('../src/ui/screen-view'))
  ;({ DeviceView, useDevice } = await import('../src/ui/device-view'))
  ;({ TerminalView, useTerminal } = await import('../src/ui/terminal'))
  ;({ LivePage } = await import('../src/ui/browser-live'))
})
function Screen() {
  const value = useScreen('a/b')
  React.useLayoutEffect(() => {
    control = value
  }, [value])
  return (
    <>
      <ScreenView page={value.page} />
      {value.view.state}
    </>
  )
}
function Device({ id = 'ios:phone' }) {
  const value = useDevice('h', id)
  React.useLayoutEffect(() => {
    control = value
  }, [value])
  return (
    <>
      <DeviceView page={value.page} />
      {value.view.state}
    </>
  )
}
function Terminal() {
  const value = useTerminal(target)
  React.useLayoutEffect(() => {
    control = value
  }, [value])
  return (
    <>
      <TerminalView page={value.page} />
      {value.view.phase}
    </>
  )
}
test.each([Screen, Device, Terminal])(
  '%s WebView refuses external navigation and can recover a killed renderer',
  async (Component) => {
    await render(<Component />)
    expect(web.originWhitelist).toEqual(['about:*'])
    expect(web.onShouldStartLoadWithRequest({ url: 'about:blank' })).toBe(true)
    expect(web.onShouldStartLoadWithRequest({ url: 'https://other.invalid/' })).toBe(false)
    expect(web.setSupportMultipleWindows).toBe(false)
    expect(web.webviewDebuggingEnabled).toBe(false)
    expect(web.source.html).not.toContain(credentials.token)
    web.onRenderProcessGone()
    web.onContentProcessDidTerminate()
    expect(reload).toHaveBeenCalledTimes(2)
    expect(sockets).toHaveLength(0)
  },
)
test('desktop screen opens after decoder readiness, gates control on a draw and reconnects after a drop', async () => {
  await render(<Screen />)
  expect(web.source.baseUrl).toBe('https://pitter.invalid/')
  expect(content()).toBe('starting')
  await ready()
  expect(current().url).toBe('wss://unit.invalid/api/v1/screen-ws?host=a%2Fb&ticket=short1')
  expect(current().headers).toBeUndefined()
  await hear({ type: 'status', state: 'live', width: 640, height: 480 })
  const input = { type: 'pointer', x: 1, y: 2, buttons: 0 }
  control.send([input])
  expect(commands()).toEqual([])
  await hear(new Uint8Array([1, 2, 3]).buffer)
  expect(injectJavaScript).toHaveBeenCalledWith(expect.stringContaining('"data":"AQID"'))
  await drawn()
  expect(content()).toBe('live')
  control.send([input])
  expect(commands()).toEqual([input])
  await receive({ type: 'zoom', on: true })
  expect(control.view.zoomed).toBe(true)
  control.fit()
  expect(injectJavaScript).toHaveBeenLastCalledWith(expect.stringContaining('"type":"fit"'))
  await lost(1006)
  expect(content()).toBe('reconnecting')
  await advance(499)
  expect(sockets).toHaveLength(1)
  await advance(1)
  expect(sockets).toHaveLength(2)
  expect(current().url).toContain('ticket=short2')
  expect(control.view.control).toBe(false)
  await lost(4401)
  expect(content()).toBe('disconnected')
  await advance(10000)
  expect(sockets).toHaveLength(2)
})
test('view-only screen never forwards input even after rendering a live frame', async () => {
  await render(<Screen />)
  await ready()
  await hear({ type: 'status', state: 'live', canControl: false })
  await drawn()
  expect(control.view).toMatchObject({ viewOnly: true, control: false, state: 'live' })
  await receive({ type: 'send', input: { type: 'text', text: 'hidden' } })
  expect(commands()).toEqual([])
})
test('a page without H264 refuses Android device sessions before requesting a server session', async () => {
  await render(<Device id="android:device" />)
  await receive({ type: 'ready', h264: false })
  expect(content()).toBe('unsupported')
  expect(request).not.toHaveBeenCalled()
  expect(sockets).toHaveLength(0)
})
test('device open uses the returned session, requires the bridged status and detaches on background', async () => {
  request.mockImplementation(async () => Response.json({ session: 's/1' }))
  await render(<Device />)
  await ready()
  expect(request).toHaveBeenCalledWith(
    'https://unit.invalid/api/v1/hosts/h/devices/ios%3Aphone/open',
    expect.objectContaining({ method: 'POST' }),
  )
  expect(current().url).toBe('wss://unit.invalid/api/v1/device-ws?session=s%2F1&h264=1&ticket=short1')
  expect(current().headers).toBeUndefined()
  const status = { type: 'status', state: 'live' }
  await hear(status)
  expect(injectJavaScript).toHaveBeenLastCalledWith(
    expect.stringContaining('"status":{"type":"status","state":"live"}'),
  )
  await receive({ type: 'status', status })
  expect(content()).toBe('starting')
  await drawn()
  expect(content()).toBe('live')
  const rotate = { type: 'rotate' }
  await receive({ type: 'send', input: rotate })
  expect(commands()).toEqual([rotate])
  await transition('background')
  expect(current().close).toHaveBeenCalledOnce()
  await transition('active')
  expect(request).toHaveBeenCalledTimes(2)
  await lost(1006)
  expect(content()).toBe('reconnecting')
  await advance(500)
  expect(request).toHaveBeenCalledTimes(3)
  await lost(4401)
  expect(content()).toBe('disconnected')
  await render(null)
  await transition('active')
  expect(request).toHaveBeenCalledTimes(3)
})
const size = { cols: 80, rows: 24 }
const host = { type: 'hosts.changed', hosts: [{ id: 'h', state: 'connected' }] }
test('Android gives the native WebView focus when the terminal is ready', async () => {
  await render(<Terminal />)
  await receive({ type: 'ready', ...size })
  expect(requestFocus).toHaveBeenCalled()
})

test('terminal bridge waits for a snapshot after reconnect, without replaying offline input', async () => {
  const live = connection.live
  const send = vi.fn(() => true)
  const connect = () => {
    live.opened(send)
    live.receive(host)
  }
  connect()
  await render(<Terminal />)
  const post = (data) => receive({ type: 'input', data })
  const snapshot = () =>
    act(async () => live.receive({ type: 'terminal.snapshot', ...target, ...size, serialized: 'initial' }))
  await receive({ type: 'ready', ...size })
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'terminal.attach', ...target, ...size }))
  await snapshot()
  expect(content()).toBe('live')
  expect(injectJavaScript).toHaveBeenCalledWith(expect.stringContaining('"data":"initial"'))
  await post('first')
  await act(async () => live.closed())
  expect(content()).toBe('loading')
  await post('offline')
  await act(async () => connect())
  await post('waiting')
  await snapshot()
  await post('second')
  const inputs = send.mock.calls.flat().filter((m) => m.type === 'terminal.input')
  expect(inputs.map((m) => m.data)).toEqual(['first', 'second'])
  await receive({ type: 'size', cols: 88, rows: 30 })
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'terminal.resize', cols: 88, rows: 30 }))
  await render(null)
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'terminal.detach', ...target }))
})
test('changing terminal font sends a look message without reloading or discarding text readers', async () => {
  await render(<Terminal />)
  const source = web.source
  expect(source.html).not.toContain('__LOOK__')
  const first = control.text()
  const second = control.text()
  await act(async () => control.setFontSize(14))
  expect(web.source).toBe(source)
  expect(injectJavaScript).toHaveBeenLastCalledWith(expect.stringContaining('"fontSize":14'))
  await receive({ type: 'text', text: 'visible output' })
  expect(await Promise.all([first, second])).toEqual(['visible output', 'visible output'])
})
const browser = (control) =>
  render(
    <LivePage
      control={control}
      page={page}
      chat={chat}
      typing={false}
      onTyping={vi.fn()}
      onBack={vi.fn()}
      onReload={vi.fn()}
    />,
  )
async function startBrowser(control = true) {
  await browser(control)
  await ready()
  await act(async () => current().onopen())
  await hear(new ArrayBuffer(2))
  await drawn()
}
const touch = (phase) => receive({ type: 'send', input: { type: 'touch', phase, x: 0.2, y: 0.5 } })
const element = {
  selector: '#submit',
  ref: 'node:1',
  url: page.url,
  html: '<button>Send</button>',
  styles: {},
  image: 'YWJj',
}
async function pick(result) {
  request.mockResolvedValueOnce(Response.json({ element: result }))
  await touch('begin')
  await touch('end')
}
test('watchers cannot send touches and taking control exposes actions without a second socket', async () => {
  await startBrowser(false)
  expect(current().url).toBe('wss://unit.invalid/api/v1/browser-ws?page=page%2F1&files=1&ticket=short1')
  expect(findButton('pick.start')).toBeUndefined()
  await touch('begin')
  expect(commands()).toEqual([])
  await browser(true)
  expect(button('pick.start').disabled).toBe(false)
  expect(button('browser.back').disabled).toBe(true)
  await click('tab')
  expect(commands()).toContainEqual({ type: 'key', key: 'tab' })
  expect(sockets).toHaveLength(1)
})
test('browser reconnect cover disables controls until the first new frame and exposes manual reopen on final loss', async () => {
  await startBrowser()
  await lost(1006)
  expect(content()).toContain('browser.retrying')
  expect(button('browser.paste').disabled).toBe(true)
  await advance(1000)
  expect(sockets).toHaveLength(2)
  await lost(4404)
  expect(content()).toContain('browser.lost')
  await click('browser.reopen')
  expect(sockets).toHaveLength(3)
  await act(async () => current().onopen())
  await hear(new ArrayBuffer(2))
  await drawn()
  expect(content()).not.toContain('browser.lost')
  expect(button('browser.paste').disabled).toBe(false)
})
test('a missed pick stays active, then a hit previews and sends a note to the owning conversation', async () => {
  await startBrowser()
  await click('pick.start')
  await pick(null)
  expect(content()).toContain('pick.missed')
  expect(commands()).toEqual([])
  await advance(4000)
  expect(content()).toContain('pick.hint')
  await pick(element)
  expect(request).toHaveBeenLastCalledWith(
    credentials.origin + '/api/v1/browser/pages/page%2F1/pick/at',
    expect.objectContaining({ body: JSON.stringify({ x: 0.2, y: 0.5 }) }),
  )
  expect(content()).toContain('#submit')
  expect(button('pick.send').disabled).toBe(true)
  await type('pick.say', 'Make it wider')
  await click('pick.preview')
  expect(content()).toContain('Make it wider')
  request.mockResolvedValueOnce(Response.json({ ok: true }))
  await click('pick.send')
  const [url, init] = request.mock.calls.at(-1)
  expect(url).toBe(credentials.origin + '/api/v1/browser/send')
  expect(JSON.parse(init.body)).toMatchObject({ ...chat, text: expect.stringContaining('#submit'), images: ['YWJj'] })
  expect(content()).toContain('pick.sent')
  expect(findButton('pick.send')).toBeUndefined()
  await advance(4000)
  expect(content()).not.toContain('pick.sent')
})
test('walking back to a child uses the trail and cancel restores page touches without sending', async () => {
  await startBrowser()
  await click('pick.start')
  await pick(element)
  request.mockResolvedValueOnce(Response.json({ element: { ...element, selector: 'main', ref: 'node:2' } }))
  await click('pick.parent')
  expect(content()).toContain('main')
  await click('pick.child')
  expect(content()).toContain('#submit')
  expect(request).toHaveBeenCalledTimes(2)
  await act(async () => document.querySelector('section button[aria-label="browser.ask.cancel"]').click())
  expect(findButton('pick.send')).toBeUndefined()
  await touch('begin')
  expect(commands()).toContainEqual({ type: 'touch', phase: 'begin', x: 0.2, y: 0.5 })
})
test('a failed send keeps the note so the image can be excluded on retry', async () => {
  await startBrowser()
  await click('pick.start')
  await pick(element)
  await type('pick.say', 'Review')
  request.mockResolvedValueOnce(Response.json({ code: 'no_images' }, { status: 400 }))
  await click('pick.send')
  expect(content()).toContain('pick.fail.images')
  expect(input('pick.say').value).toBe('Review')
  await click('pick.withImage')
  request.mockResolvedValueOnce(Response.json({ ok: true }))
  await click('pick.send')
  expect(JSON.parse(request.mock.calls.at(-1)[1].body)).not.toHaveProperty('images')
})
test('pasting chunks Unicode by code point and gives brief feedback for an empty clipboard', async () => {
  await startBrowser()
  clipboard.mockResolvedValueOnce('')
  await click('browser.paste')
  expect(content()).toContain('browser.noPaste')
  await advance(4000)
  expect(content()).not.toContain('browser.noPaste')
  const text = 'a'.repeat(1999) + '😀end'
  clipboard.mockResolvedValueOnce(text)
  await click('browser.paste')
  expect(commands()).toEqual([
    { type: 'text', text: 'a'.repeat(1999) + '😀' },
    { type: 'text', text: 'end' },
  ])
})

test('localhost shows the routed device but only the controller can switch or clear it', async () => {
  const { BrowserVia } = await import('../src/ui/browser-via')
  const { browser } = await import('../src/connection/api')
  connection.lists.hosts = [
    { id: 'local', name: 'Mac', isLocal: true },
    { id: 'other', name: 'Mini', isLocal: false },
  ]
  const api = browser(request, credentials)
  const show = (control, url = 'http://localhost:3000', via = 'gone') =>
    render(
      <BrowserVia
        page={{ ...page, url, via }}
        control={control}
        disabled={false}
        choose={(host) => api.act(page.id, { do: 'via', host })}
      />,
    )
  await show(false)
  expect(content()).toContain('browser.viaGone')
  expect(findButton('browser.viaOpen Mini')).toBeUndefined()
  await show(true)
  request.mockResolvedValueOnce(Response.json({ ok: true }))
  await click('browser.viaOpen Mini')
  expect(request.mock.calls[0][0].toString()).toContain('/pages/page%2F1/act')
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ do: 'via', host: 'other' })
  await show(true, 'http://127.0.0.1:3000', 'other')
  expect(content()).toContain('browser.via Mini')
  request.mockResolvedValueOnce(Response.json({ ok: true }))
  await click('browser.viaHere')
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ do: 'via', host: null })
  await show(true, 'https://example.invalid', '')
  expect(content()).toBe('')
})
