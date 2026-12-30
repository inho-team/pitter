import { Hono } from 'hono'
import { afterEach, expect, test, vi } from 'vitest'
import { mountDeviceRoutes } from '../src/devices/device-routes.js'
import { DeviceService, IDLE_CLOSE_MS } from '../src/devices/devices.js'
import { fakeViewer } from './device-fakes.js'
import { defaultScrcpyJarPath } from '../src/devices/scrcpy-asset.js'

const tools = vi.hoisted(() => ({ run: vi.fn(), launch: vi.fn(), boot: vi.fn(), dial: vi.fn() }))
vi.mock('../src/devices/local-tools.js', () => tools)
const log = vi.fn()
const service = new DeviceService({ local: (id) => id === 'here', log, scrcpyJarPath: defaultScrcpyJarPath() })
afterEach(() => {
  service.closeAll()
  vi.useRealTimers()
  vi.resetAllMocks()
})

test('an unknown host cannot discover, open or shut down local devices', async () => {
  const app = new Hono()
  mountDeviceRoutes(app, service, { phoneClient: false })
  for (const path of ['', '/android:demo/open', '/android:demo/shutdown']) {
    const response = await app.request('/api/v1/hosts/away/devices' + path, { method: path ? 'POST' : 'GET' })
    expect(response.status).toBe(404)
  }
  expect((await app.request('/api/v1/hosts/here/devices/invalid/open', { method: 'POST' })).status).toBe(400)
  expect(tools.run).not.toHaveBeenCalled()
})

test('multiple viewers keep a single session until the last viewer has left for a minute', async () => {
  vi.useFakeTimers()
  const pending = Promise.withResolvers<string>()
  tools.run.mockReturnValue(pending.promise)
  const open = () => service.open('here', 'android:demo', false)
  const id = await open()
  const one = service.attachViewer(id, fakeViewer().viewer)
  const two = service.attachViewer(await open(), fakeViewer().viewer)
  expect(await open()).toBe(id)
  one()
  await vi.advanceTimersByTimeAsync(IDLE_CLOSE_MS)
  expect(service.status(id)?.state).toBe('starting')
  two()
  await vi.advanceTimersByTimeAsync(IDLE_CLOSE_MS)
  expect(service.status(id)).toBeUndefined()
  pending.resolve('emulator-5554 device')
  await vi.advanceTimersByTimeAsync(1)
  expect(tools.launch).not.toHaveBeenCalled()
})

test('device errors expose neither a serial nor tool diagnostics', async () => {
  tools.run.mockRejectedValue(new Error('emulator-5554 private diagnostic'))
  const id = await service.open('here', 'android:demo', false)
  const screen = fakeViewer()
  service.attachViewer(id, screen.viewer)
  await vi.waitFor(() => expect(screen.statuses.at(-1)).toMatchObject({ state: 'error', code: 'open_failed' }))
  expect(JSON.stringify([screen.statuses, log.mock.calls])).not.toMatch(/emulator-5554|private/)
})
