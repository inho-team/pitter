import type { DesktopUpdateBridge } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { UPDATE_ACT } from '../src/commands.js'

const fake = vi.hoisted(() => ({ exposeInMainWorld: vi.fn(), invoke: vi.fn(async () => true), on: vi.fn() }))
vi.mock('electron', () => ({ contextBridge: fake, ipcRenderer: fake, webUtils: {} }))
afterEach(() => vi.unstubAllGlobals())

test('remote preload exposes no settings and consumes a matching trusted click only once', async () => {
  vi.stubGlobal('process', Object.create(process, { argv: { value: ['--pitter-remote=1'] } }))
  vi.stubGlobal('location', { protocol: 'https:' })
  const listen = vi.fn()
  vi.stubGlobal('window', { addEventListener: listen })
  class Button {
    constructor(readonly updateAction: string) {}
    closest() {
      return { dataset: { updateAction: this.updateAction } }
    }
  }
  vi.stubGlobal('Element', Button)
  await import('../src/preload.js')
  const api = fake.exposeInMainWorld.mock.calls.find(([name]) => name === 'pitter')![1]
  expect(api.desktopOptions).toBeUndefined()
  const bridge: DesktopUpdateBridge = api.updates
  const click = listen.mock.calls.find(([name]) => name === 'click')![1]
  const install = () => bridge.act('install', '1.2.0')
  expect(await install()).toBe(false)
  click({ target: new Button('install'), isTrusted: false, eventPhase: 2 })
  expect(await install()).toBe(false)
  click({ target: new Button('download'), isTrusted: true, eventPhase: 2 })
  expect(await install()).toBe(false)
  click({ target: new Button('install'), isTrusted: true, eventPhase: 0 })
  expect(await install()).toBe(false)
  click({ target: new Button('install'), isTrusted: true, eventPhase: 2 })
  expect(await install()).toBe(true)
  expect(await install()).toBe(false)
  expect(fake.invoke).toHaveBeenCalledExactlyOnceWith(UPDATE_ACT, 'install', '1.2.0')
})
