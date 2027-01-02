import { FitAddon } from '@xterm/addon-fit'
import { act, cleanup, render } from '@testing-library/react'
import type { ClientMessage } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPitterStore, type PitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { TerminalPane } from '../src/terminal/TerminalPane.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const ref = { hostId: 'h1', terminalId: 'krill:a' }
const sink = { reset() {}, write() {}, ended() {} }
const START = { cols: 80, rows: 24 }
const snapshot = (size = { cols: 120, rows: 40 }) =>
  ({ v: 1, type: 'terminal.snapshot', ...ref, ...size, serialized: '% ', answered: true }) as const

async function connect() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  let offline = () => {}
  fake.client.onDisconnect = (lost) => {
    offline = lost
    return () => {}
  }
  const store = createPitterStore(fake.client)
  store.start()
  await vi.advanceTimersByTimeAsync(0)
  return { fake, store, offline: () => offline() }
}
const open = (store: PitterStore, opts: { phone?: boolean } = {}) =>
  store.connectPane(ref, START, sink, { ...opts, unsized: true })
const terminal = (sent: ClientMessage[]) => sent.filter((m) => m.type.startsWith('terminal.'))

/** Whether the pane has a place on the page, and the grid that fits there. */
let shown = false
let grid = { cols: 90, rows: 30 }
let observed: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers()
  shown = false
  grid = { cols: 90, rows: 30 }
  observed = []
  const length = { configurable: true, get: () => (shown ? 600 : 0) }
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', length)
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', length)
  // What the add-on really answers for an element without a place.
  vi.spyOn(FitAddon.prototype, 'proposeDimensions').mockImplementation(() => (shown ? grid : { cols: 2, rows: 1 }))
  const pen = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (t = '') =>
          name === 'measureText' && { width: t.length * 8 },
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never)
  const nothing = () => undefined
  const media = {
    matches: false,
    addListener: nothing,
    removeListener: nothing,
    addEventListener: nothing,
    removeEventListener: nothing,
  }
  vi.stubGlobal('matchMedia', () => media)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(changed: () => void) {
        observed.push(changed)
      }
      observe() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
async function pane(opts: { phone?: boolean } = {}) {
  const { fake, store } = await connect()
  const page = render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={store.get().hosts} notify={store.notify}>
        <TerminalPane store={store} pane={{ ...ref, title: 'zsh' }} active={false} focus={false} {...opts} />
      </SettingsProvider>
    </I18nProvider>,
  )
  await pass(0)
  act(() => fake.emit(snapshot()))
  await pass(20)
  return {
    fake,
    store,
    /** Gives the pane its place. The observer reports it, and the size follows a moment later. */
    show() {
      shown = true
      act(() => observed.forEach((changed) => changed()))
    },
    focus: () => act(() => page.container.querySelector<HTMLElement>('.xterm-helper-textarea')!.focus()),
  }
}

test('a pane that starts hidden attaches without choosing a size, and sends its real one when shown', async () => {
  const p = await pane()
  expect(terminal(p.fake.sent)).toMatchObject([{ type: 'terminal.attach', resumed: true, ...START }])
  p.fake.sent.length = 0
  p.show()
  await pass(200)
  expect(terminal(p.fake.sent)).toEqual([{ v: 1, type: 'terminal.resize', ...ref, ...grid }])
})

test('a hidden phone pane leaves the size alone until it is shown', async () => {
  const p = await pane({ phone: true })
  expect(terminal(p.fake.sent)).toMatchObject([{ type: 'terminal.attach', resumed: true, phone: true }])
  p.show()
  await pass(200)
  expect(p.fake.sent.at(-1)).toMatchObject({ type: 'terminal.resize', ...grid })
})

test('a pane focused as soon as it is shown sends its size first', async () => {
  const p = await pane()
  p.fake.sent.length = 0
  p.show()
  p.focus()
  await pass(200)
  expect(terminal(p.fake.sent).map((m) => m.type)).toEqual(['terminal.resize', 'terminal.focus'])
})

test('a pane in view from the start attaches at its size, and focus sends no size', async () => {
  shown = true
  const p = await pane()
  const [attach] = terminal(p.fake.sent)
  expect(attach).toMatchObject({ type: 'terminal.attach', ...grid })
  expect(attach).not.toHaveProperty('resumed')
  p.fake.sent.length = 0
  p.focus()
  await pass(200)
  expect(terminal(p.fake.sent).map((m) => m.type)).toEqual(['terminal.focus'])
})

test('a size that equals the starting one is still sent', async () => {
  const { fake, store } = await connect()
  open(store).resize(START.cols, START.rows)
  expect(fake.sent.at(-1)).toMatchObject({ type: 'terminal.resize', ...START })
})

test('a pane without a size answers neither a restored desktop size nor a reconnect with one', async () => {
  const { fake, store } = await connect()
  open(store)
  // The connection drops before any snapshot arrives.
  fake.reconnect()
  expect(fake.sent.at(-1)).toMatchObject({ type: 'terminal.attach', resumed: true })
  fake.emit(snapshot())
  fake.sent.length = 0
  fake.emit({ v: 1, type: 'terminal.fit', ...ref, mode: 'desktop', cols: 120, rows: 40 })
  expect(fake.sent).toEqual([])
  fake.emit({ v: 1, type: 'terminal.ended', ...ref, reason: 'slow-client' })
  expect(fake.sent).toMatchObject([{ type: 'terminal.attach', resumed: true }])
})

test('a pane sized before its first snapshot attaches again at that size', async () => {
  const { fake, store } = await connect()
  open(store).resize(90, 30)
  fake.reconnect()
  expect(fake.sent.at(-1)).toMatchObject({ type: 'terminal.attach', cols: 90, rows: 30 })
  expect(fake.sent.at(-1)).not.toHaveProperty('resumed')
})

test('a pane first shown while offline sends its size on the way back, then resumes quietly', async () => {
  const { fake, store, offline } = await connect()
  const session = open(store)
  fake.emit(snapshot())
  offline()
  session.resize(90, 30)
  fake.reconnect()
  expect(fake.sent.at(-1)).toMatchObject({ type: 'terminal.attach', cols: 90, rows: 30 })
  expect(fake.sent.at(-1)).not.toHaveProperty('resumed')
  fake.emit(snapshot({ cols: 90, rows: 30 }))
  fake.reconnect()
  expect(fake.sent.at(-1)).toMatchObject({ type: 'terminal.attach', resumed: true, cols: 90, rows: 30 })
})
