import { encodeDeviceFrame, type HostSummary, type ScreenStatus } from '@pitter/protocol'
import { act, fireEvent, render } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, vi } from 'vitest'
import { createPitterStore, type ScreenTab } from '../src/api/store.js'
import type { DeviceStreamDeps } from '../src/device/device-stream.js'
import { I18nProvider } from '../src/i18n/index.js'
import { ScreenPane } from '../src/screen/ScreenPane.js'
import { connectedHost, fakeClient, type FakeScreenConn } from './fake-client.js'

const bytes = (...b: number[]) => new Uint8Array([0, 0, 0, 1, ...b])
const frame = (kind: 2 | 3 | 4, data: Uint8Array) => encodeDeviceFrame(kind, 1920, 1080, 0, data).buffer as ArrayBuffer
export const config = frame(2, bytes(0x67, 0x64, 0x00, 0x28, 0xac))
export const key = frame(3, bytes(0x65, 1))
export const delta = frame(4, bytes(0x41, 1))
export const live: ScreenStatus = { type: 'status', state: 'live', width: 1920, height: 1080, canControl: true }

/** A decoder that emits pictures only when the test tells it to. */
export class FakeDecoder {
  static last: FakeDecoder
  state = 'unconfigured'
  decodeQueueSize = 0
  constructor(readonly init: { output(f: unknown): void; error(e: Error): void }) {
    FakeDecoder.last = this
  }
  configure() {
    this.state = 'configured'
  }
  decode() {}
  reset() {}
  close() {
    this.state = 'closed'
  }
}
export const deps: DeviceStreamDeps = { VideoDecoder: FakeDecoder as never, EncodedVideoChunk: class {} as never }

const drawImage = vi.fn()
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage }) as never)
vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
  left: 0,
  top: 0,
  width: 200,
  height: 100,
} as DOMRect)

let visibility: DocumentVisibilityState = 'visible'
vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
export const setVisibility = (v: DocumentVisibilityState) => {
  visibility = v
  fireEvent(document, new Event('visibilitychange'))
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  visibility = 'visible'
  drawImage.mockClear()
})
export const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

export const mini = (
  daemon: HostSummary['daemon'] = { state: 'connected', terminals: false, screen: { enabled: true } },
): HostSummary => ({ ...connectedHost({ id: 'h2', name: 'Mac mini', isLocal: false }), ...(daemon ? { daemon } : {}) })

export async function setup(opts: { deps?: DeviceStreamDeps; mobile?: boolean; strict?: boolean } = {}) {
  const fake = fakeClient({ hosts: [connectedHost(), mini()] })
  const store = createPitterStore(fake.client)
  const stop = store.start()
  await advance(0)
  act(() => store.openScreen('h2'))
  const tab = store.get().tabs[0] as ScreenTab
  const ui = (active: boolean) => {
    const pane = (
      <I18nProvider lang="ko">
        <ScreenPane
          store={store}
          tab={tab}
          active={active}
          deps={opts.deps ?? deps}
          {...(opts.mobile ? { mobile: true } : {})}
        />
      </I18nProvider>
    )
    return opts.strict ? <StrictMode>{pane}</StrictMode> : pane
  }
  const view = render(ui(true))
  const conns = fake.screenConns
  return {
    fake,
    store,
    conns,
    conn: () => conns.at(-1)!,
    setActive: (a: boolean) => view.rerender(ui(a)),
    setHosts: (...hosts: HostSummary[]) => act(() => fake.emit({ v: 1, type: 'hosts.changed', hosts })),
    close: () => {
      view.unmount()
      stop()
    },
  }
}
export const state = () => document.querySelector('[data-screen-state]')!.getAttribute('data-screen-state')
export const pane = () => document.querySelector<HTMLElement>('[data-screen-pane] [tabindex="0"]')!
export const canvas = () => document.querySelector('canvas')!
export const draw = () =>
  act(() => FakeDecoder.last.init.output({ displayWidth: 1920, displayHeight: 1080, close: () => undefined }))
/** Receives the config and a keyframe and draws one picture. */
export const picture = (c: FakeScreenConn) => {
  act(() => {
    c.handlers.frame(config)
    c.handlers.frame(key)
  })
  draw()
}
export const goLive = (c: FakeScreenConn, s: ScreenStatus = live) => {
  act(() => c.handlers.status(s))
  picture(c)
}
export const inputs = (c: FakeScreenConn) => c.sent.filter((i) => i.type !== 'ack')
export const release = { type: 'release' }
