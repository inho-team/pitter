import type { DesktopUpdateBridge } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { UPDATE_ACT } from '../src/commands.js'

const fake = vi.hoisted(() => ({ exposeInMainWorld: vi.fn(), invoke: vi.fn(async () => true), on: vi.fn() }))
vi.mock('electron', () => ({ contextBridge: fake, ipcRenderer: fake, webUtils: {} }))
afterEach(() => vi.unstubAllGlobals())

test('remote preload exposes no settings and consumes each trusted click or card Escape only once', async () => {
  vi.stubGlobal('process', Object.create(process, { argv: { value: ['--pitter-remote=1'] } }))
  vi.stubGlobal('location', { protocol: 'https:' })
  const listen = vi.fn()
  vi.stubGlobal('window', { addEventListener: listen })
  class Button {
    constructor(readonly updateAction: string) {}
    closest(selector: string) {
      if (selector === '[data-update-dismissible]' && !this.updateAction) return null
      return { dataset: { updateAction: this.updateAction } }
    }
  }
  vi.stubGlobal('Element', Button)
  await import('../src/preload.js')
  const api = fake.exposeInMainWorld.mock.calls.find(([name]) => name === 'pitter')![1]
  expect(api.desktopOptions).toBeUndefined()
  const bridge: DesktopUpdateBridge = api.updates
  const click = listen.mock.calls.find(([name]) => name === 'click')![1]
  const keydown = listen.mock.calls.find(([name]) => name === 'keydown')?.[1]
  const escape = { key: 'Escape', target: new Button('download'), isTrusted: true, eventPhase: 2 }
  const later = () => bridge.act('later', '1.2.0')
  keydown?.(escape)
  expect(await later()).toBe(true)
  expect(await later()).toBe(false)
  keydown?.(escape)
  expect(await bridge.act('install', '1.2.0')).toBe(false)
  for (const event of [
    { ...escape, isTrusted: false },
    { ...escape, key: 'Enter' },
    { ...escape, target: null },
    { ...escape, target: new Button('') },
    { ...escape, repeat: true },
    { ...escape, isComposing: true },
    { ...escape, eventPhase: 0 },
  ]) {
    keydown?.(event)
    expect(await later()).toBe(false)
  }
  fake.invoke.mockClear()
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
