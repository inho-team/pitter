import { OrcaRpcError, TunnelOpenError } from '../src/orca/client.js'
import { expect, test, vi } from 'vitest'
import { deviceFakes, fakeViewer, until } from './device-fakes.js'
import { BOOT_MESSAGE, service, bootedAndroid, lastStatus } from './device-service-fixture.js'

test('open android starts scrcpy with phone size', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  f.state.devices.push({ backend: 'android', id: 'Tablet', name: 'Tablet', state: 'shutdown' })
  f.state.adbDevices.push({ serial: 'emulator-5556', state: 'device' })
  f.state.avdNames['emulator-5556'] = 'Tablet'
  const a = await svc.open('h1', 'android:Pixel_9', true)
  const b = await svc.open('h1', 'android:Tablet', false)
  expect(a).not.toBe(b)
  await until(() => f.scrcpys.length === 2, 'two scrcpy')
  const bySerial = Object.fromEntries(f.scrcpys.map((s) => [s.serial, s.opts]))
  expect(bySerial['emulator-5554']).toMatchObject({ maxSize: 1024, bitRate: 4_000_000 })
  expect(bySerial['emulator-5556']).toMatchObject({ maxSize: 1600, bitRate: 4_000_000 })
  // A running device is not attached. One tunnel per host.
  expect(f.callsOf('attach')).toHaveLength(0)
  expect(f.tunnels.filter((t) => !t.closed)).toHaveLength(1)
})

test('scrcpy jar path option reaches startScrcpy', async () => {
  // The desktop install carries the jar in the app resources and passes its path.
  const { f, svc } = service({ scrcpyJarPath: '/app/Resources/scrcpy/scrcpy-server-v2.4' })
  bootedAndroid(f)
  await svc.open('h1', 'android:Pixel_9', false)
  await until(() => f.scrcpys.length === 1, 'scrcpy')
  expect(f.scrcpys[0]!.opts.jarPath).toBe('/app/Resources/scrcpy/scrcpy-server-v2.4')
  // When it is not passed there is no key either (the default vendor path of orca-client).
  const other = service()
  bootedAndroid(other.f)
  await other.svc.open('h1', 'android:Pixel_9', false)
  await until(() => other.f.scrcpys.length === 1, 'scrcpy')
  expect(other.f.scrcpys[0]!.opts).not.toHaveProperty('jarPath')
})

test('adb refused maps to adb_not_running', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  f.state.adbError = new TunnelOpenError('destination_error', 'Browser tunnel destination failed: destination_error')
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'error', 'error')
  expect(lastStatus(v)).toMatchObject({ code: 'adb_not_running', message: BOOT_MESSAGE })
})

test('android attach refused maps to android_boot_refused', async () => {
  const logs: string[] = []
  const { f, svc } = service({ log: (l) => logs.push(l) })
  f.state.devices = [{ backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'shutdown' }]
  f.state.attach = async () => {
    // Only what orca answers as a failure is a refusal.
    throw new OrcaRpcError('emulator.attach', 'emulator_not_supported', 'not supported')
  }
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'error', 'error')
  expect(lastStatus(v)).toMatchObject({ code: 'android_boot_refused', message: BOOT_MESSAGE })
  // Only the orca code is kept as the reason for the refusal.
  expect(logs).toContain('Android start refused: OrcaRpcError/emulator_not_supported')
})

test('android attach timeout is not reported as refusal', async () => {
  // Measured: Pitter's RPC limit is shorter than orca's wait for the boot, so android_boot_refused appeared after 16 seconds. No answer is not a refusal.
  const { f, svc } = service()
  f.state.devices = [{ backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'shutdown' }]
  f.state.attach = async () => {
    throw new Error('Timed out waiting for the remote Orca runtime to respond.')
  }
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'error', 'error')
  expect(lastStatus(v)?.code).toBe('open_failed')
})

/** An AVD that is booting: adb sees it but sys.boot_completed is still empty. */
function bootingAndroid(f: ReturnType<typeof deviceFakes>, readyAfter: number) {
  bootedAndroid(f)
  let polls = 0
  f.state.shellOut = (_serial, cmd) => {
    if (cmd !== 'getprop sys.boot_completed') return ''
    return ++polls > readyAfter ? '1\n' : '\n'
  }
  return { polls: () => polls }
}

test('android waits for boot_completed before scrcpy', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  const boot = bootingAndroid(f, 3)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(10)
  expect(boot.polls()).toBe(1)
  expect(f.callsOf('startScrcpy')).toHaveLength(0)
  expect(lastStatus(v)?.state).toBe('starting')
  // It looks again every second.
  await vi.advanceTimersByTimeAsync(2_000)
  expect(boot.polls()).toBe(3)
  expect(lastStatus(v)?.state).toBe('starting')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(boot.polls()).toBe(4)
  expect(f.callsOf('startScrcpy')).toHaveLength(1)
  expect(lastStatus(v)?.state).toBe('live')
  expect(v.statuses.some((s) => s.state === 'error')).toBe(false)
})

test('android boot wait gives up after 180s with boot_timeout', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootingAndroid(f, Infinity)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(178_000)
  expect(lastStatus(v)?.state).toBe('starting')
  await vi.advanceTimersByTimeAsync(3_000)
  expect(lastStatus(v)).toMatchObject({
    state: 'error',
    code: 'boot_timeout',
    message: 'Timed out waiting for the emulator to start',
  })
  expect(f.callsOf('startScrcpy')).toHaveLength(0)
})

test('closing the session stops the boot wait', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  const boot = bootingAndroid(f, Infinity)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(2_500)
  const seen = boot.polls()
  svc.closeAll()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(boot.polls()).toBe(seen)
  expect(f.callsOf('startScrcpy')).toHaveLength(0)
  expect(v.statuses.some((s) => s.state === 'error')).toBe(false)
})

test('boot wait with adb server gone reports adb_not_running', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootingAndroid(f, Infinity)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(1_500)
  f.state.adbError = new TunnelOpenError('destination_error', 'closed')
  await vi.advanceTimersByTimeAsync(1_500)
  expect(lastStatus(v)).toMatchObject({ state: 'error', code: 'adb_not_running' })
})

test('android back uses keycode 4', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'live', 'live')
  const s = f.scrcpys[0]!
  await svc.input(id, { type: 'button', name: 'back' })
  await svc.input(id, { type: 'button', name: 'home' })
  await svc.input(id, { type: 'button', name: 'lock' })
  await svc.input(id, { type: 'key', key: 'enter' })
  await svc.input(id, { type: 'key', key: 'arrowLeft' })
  await svc.input(id, { type: 'text', text: 'hi' })
  await svc.input(id, { type: 'touch', phase: 'end', x: 0.1, y: 0.9 })
  await svc.input(id, { type: 'rotate' })
  expect(s.keys).toEqual([4, 3, 26, 66, 21])
  expect(s.texts).toEqual(['hi'])
  expect(s.touches).toEqual([['up', 0.1, 0.9]])
  expect(f.callsOf('shell').filter((c) => c[1] !== 'getprop sys.boot_completed')).toEqual([
    ['emulator-5554', 'settings put system accelerometer_rotation 0'],
    ['emulator-5554', 'settings put system user_rotation 1'],
  ])
})

test('lifts the finger when the last screen leaves while it is being turned off', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const [a, b] = [fakeViewer(), fakeViewer()]
  const [leaveA, leaveB] = [svc.attachViewer(id, a.viewer), svc.attachViewer(id, b.viewer)]
  await until(() => lastStatus(a)?.state === 'live', 'live')
  await svc.input(id, { type: 'touch', phase: 'begin', x: 0.5, y: 0.5 })
  await svc.input(id, { type: 'touch', phase: 'move', x: 0.5, y: 0.4 })
  leaveA()
  expect(f.scrcpys[0]!.touches).toHaveLength(2)
  leaveB()
  await until(() => f.scrcpys[0]!.touches.length === 3, 'lifted')
  expect(f.scrcpys[0]!.touches[2]).toEqual(['up', 0.5, 0.4])
})

test('tells the screen about text copied on the device, and whether it is a real phone', async () => {
  const { f, svc } = service()
  f.state.adbDevices = [{ serial: 'R3CX', state: 'device' }]
  f.state.attach = async (p) => ({
    backend: 'android',
    deviceId: p.device,
    serial: 'R3CX',
    streamPort: null,
    streamPath: null,
    inputPath: null,
    codec: 'h264',
  })
  const id = await svc.open('h1', 'android:R3CX', false)
  const v = fakeViewer()
  const copied: string[] = []
  svc.attachViewer(id, { ...v.viewer, copied: (t) => void copied.push(t) })
  await until(() => lastStatus(v)?.state === 'live', 'live')
  expect(lastStatus(v)).toMatchObject({ physical: true })
  f.scrcpys[0]!.copy('copied text')
  expect(copied).toEqual(['copied text'])
  await svc.input(id, { type: 'text', text: 'a\nb', paste: true })
  await svc.input(id, { type: 'key', key: 'home', shift: true })
  await svc.input(id, { type: 'button', name: 'recents' })
  expect(f.scrcpys[0]!.pasted).toEqual(['a\nb'])
  expect(f.scrcpys[0]!.keys).toEqual([[122, 'shift'], 187])
})

test('characters typed on the keyboard go to Android together with the pressed spot', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  await until(() => svc.status(id)?.state === 'live', 'live')
  await svc.input(id, { type: 'text', text: 'A', code: 'KeyA', shift: true })
  await svc.input(id, { type: 'text', text: '가' })
  await svc.input(id, { type: 'text', text: 'a', code: 'KeyA', paste: true })
  const s = f.scrcpys[0]!
  expect(s.typed).toEqual([['A', 'KeyA', true]])
  expect([s.texts, s.pasted]).toEqual([['가'], ['a']])
})
