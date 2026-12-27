import { AdbError, OrcaRpcError, TunnelOpenError } from '../src/orca/client.js'
import { expect, test, vi } from 'vitest'
import { DeviceNotRunning } from '../src/devices/device-errors.js'
import { fakeJpeg, fakeViewer, until } from './device-fakes.js'
import { service, bootedAndroid, ios, frameOf, lastStatus } from './device-service-fixture.js'

test('list merges ios and android', async () => {
  const { f, svc } = service()
  f.state.devices = [
    { backend: 'ios', id: 'U1', name: 'iPhone 16', state: 'Shutdown' },
    { backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'shutdown' },
  ]
  f.state.adbDevices = [{ serial: 'emulator-5554', state: 'device' }]
  f.state.avdNames = { 'emulator-5554': 'Pixel_9' }
  const r = await svc.list('h1')
  expect(r.devices).toEqual([
    { hostId: 'h1', id: 'ios:U1', platform: 'ios', name: 'iPhone 16', state: 'shutdown' },
    { hostId: 'h1', id: 'android:Pixel_9', platform: 'android', name: 'Pixel 9', state: 'booted' },
  ])
  expect(r.ios.available).toBe(true)
  expect(r.android.available).toBe(true)
  // No session uses it after the list, so the tunnel is closed.
  expect(f.tunnels.every((t) => t.closed)).toBe(true)
})

test('booted adb-only android appears by serial', async () => {
  const { f, svc } = service()
  f.state.devices = []
  f.state.adbDevices = [
    { serial: 'emulator-5556', state: 'device' },
    { serial: 'emulator-5558', state: 'offline' },
  ]
  f.state.avdNames = { 'emulator-5556': 'Other_AVD' }
  const r = await svc.list('h1')
  expect(r.devices).toEqual([
    { hostId: 'h1', id: 'android:emulator-5556', platform: 'android', name: 'Other_AVD', state: 'booted' },
  ])
})

test('list on windows host hides ios', async () => {
  const { f, svc } = service()
  // Measured (orca on the Windows host): on Windows the whole message is the Android SDK text.
  const sdk = 'Android SDK not found. Install Android Studio and set ANDROID_HOME.'
  f.state.availability = {
    platform: 'win32',
    iosReady: false,
    android: { sdkFound: false, message: sdk },
    message: sdk,
  }
  f.state.devices = [{ backend: 'ios', id: 'U1', name: 'iPhone', state: 'booted' }]
  const r = await svc.list('h1')
  expect(r.devices).toEqual([])
  expect(r.ios.available).toBe(false)
  // The iOS section does not carry the Android text, and has no message so that the screen can hide the iOS group (design section 7).
  expect(r.ios.message).toBeUndefined()
  expect(r.android.message).toBe(sdk)
  expect(r.android.available).toBe(false)
  // Without the SDK it does not look for adb (and does not open a tunnel).
  expect(f.callsOf('openTunnel')).toHaveLength(0)
})

test('list without adb keeps orca android state', async () => {
  const { f, svc } = service()
  f.state.devices = [{ backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'booted' }]
  f.state.adbError = new TunnelOpenError('destination_error', 'closed')
  const r = await svc.list('h1')
  expect(r.devices).toEqual([
    { hostId: 'h1', id: 'android:Pixel_9', platform: 'android', name: 'Pixel 9', state: 'booted' },
  ])
})

test('same device shares one session', async () => {
  const { f, svc } = service()
  f.state.devices = [{ backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'shutdown' }]
  f.state.attach = async (p) => ({
    backend: 'android',
    deviceId: p.device,
    serial: 'emulator-5554',
    streamPort: null,
    streamPath: null,
    inputPath: null,
    codec: 'h264',
  })
  const a = await svc.open('h1', 'android:Pixel_9', false)
  const b = await svc.open('h1', 'android:Pixel_9', true)
  expect(b).toBe(a)
  await until(() => f.scrcpys.length === 1, 'scrcpy')
  expect(f.callsOf('attach')).toEqual([[{ device: 'Pixel_9', backend: 'android' }]])
  expect(f.callsOf('startScrcpy')).toHaveLength(1)
})

test('slow viewer does not delay fast viewer', async () => {
  const { svc, sim } = await ios()
  const id = await svc.open('h1', 'ios:U1', false)
  const slow = fakeViewer()
  const fast = fakeViewer()
  slow.buffered = 2 * 1024 * 1024
  svc.attachViewer(id, slow.viewer)
  svc.attachViewer(id, fast.viewer)
  await until(() => sim.clients.length > 0, 'MJPEG request')
  for (let i = 1; i <= 3; i++) {
    await sim.push(fakeJpeg(10, 20, i))
    await until(() => fast.frames.length === i, `fast screen frame ${i}`)
  }
  expect(slow.frames).toHaveLength(0)
  slow.buffered = 0
  await until(() => slow.frames.length > 0, 'slow screen released')
  await new Promise((r) => setTimeout(r, 120))
  expect(slow.frames).toHaveLength(1)
  expect(Buffer.from(frameOf(slow.frames[0]!).data).equals(fakeJpeg(10, 20, 3))).toBe(true)
})

const pkt = (kind: 'config' | 'key' | 'delta', size: number, tag: number) => ({
  kind,
  ptsMs: tag,
  data: new Uint8Array(size).fill(tag),
})

test('h264 drops deltas until next key when backlog exceeds 2MB', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const slow = fakeViewer()
  const fast = fakeViewer()
  svc.attachViewer(id, slow.viewer)
  svc.attachViewer(id, fast.viewer)
  const s = await until(() => f.scrcpys[0], 'scrcpy')
  slow.buffered = 2 * 1024 * 1024
  s.packet(pkt('config', 30, 1))
  s.packet(pkt('key', 100, 2))
  for (let i = 3; i <= 5; i++) s.packet(pkt('delta', 800 * 1024, i))
  s.packet(pkt('delta', 10, 6))
  s.packet(pkt('key', 100, 7))
  s.packet(pkt('delta', 10, 8))
  expect(fast.frames.map((b) => frameOf(b).kind)).toEqual([2, 3, 4, 4, 4, 4, 3, 4])
  expect(frameOf(fast.frames[0]!)).toMatchObject({ width: 576, height: 1280 })
  expect(slow.frames).toHaveLength(0)
  slow.buffered = 0
  await until(() => slow.frames.length >= 3, 'slow screen released')
  await new Promise((r) => setTimeout(r, 120))
  expect(slow.frames.map((b) => [frameOf(b).kind, frameOf(b).data[0]])).toEqual([
    [2, 1],
    [3, 7],
    [4, 8],
  ])
})

test('late viewer gets config, key and deltas since key at once', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const first = fakeViewer()
  svc.attachViewer(id, first.viewer)
  const s = await until(() => f.scrcpys[0], 'scrcpy')
  s.packet(pkt('config', 30, 1))
  s.packet(pkt('key', 100, 2))
  s.packet(pkt('delta', 10, 3))
  s.packet(pkt('key', 100, 4))
  s.packet(pkt('delta', 10, 5))
  s.packet(pkt('delta', 10, 6))
  const late = fakeViewer()
  svc.attachViewer(id, late.viewer)
  expect(late.frames.map((b) => [frameOf(b).kind, frameOf(b).data[0]])).toEqual([
    [2, 1],
    [3, 4],
    [4, 5],
    [4, 6],
  ])
  expect(lastStatus(late)?.state).toBe('live')
})

test('idle session closes 60s after last viewer', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  const detach = svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(10)
  expect(f.scrcpys).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(120_000)
  expect(f.scrcpys[0]!.closed).toBe(false)
  detach()
  await vi.advanceTimersByTimeAsync(59_000)
  expect(f.scrcpys[0]!.closed).toBe(false)
  // Attaching again and leaving restarts the clock.
  const again = svc.attachViewer(id, v.viewer)
  again()
  await vi.advanceTimersByTimeAsync(59_000)
  expect(f.scrcpys[0]!.closed).toBe(false)
  await vi.advanceTimersByTimeAsync(1_500)
  expect(f.scrcpys[0]!.closed).toBe(true)
  expect(f.tunnels[0]!.closed).toBe(true)
  expect(() => svc.attachViewer(id, v.viewer)).toThrow()
})

test('reconnects after tunnel close', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(10)
  expect(lastStatus(v)?.state).toBe('live')
  f.tunnels[0]!.drop()
  f.scrcpys[0]!.end(new Error('stream closed'))
  expect(lastStatus(v)?.state).toBe('reconnecting')
  await vi.advanceTimersByTimeAsync(2_000)
  expect(lastStatus(v)?.state).toBe('live')
  expect(f.tunnels).toHaveLength(2)
  expect(f.scrcpys).toHaveLength(2)
  expect(f.scrcpys[0]!.closed).toBe(true)

  // Second drop: when the tunnel does not come back, disconnected after 30 seconds.
  f.state.tunnelError = new Error('orca is off')
  f.tunnels[1]!.drop()
  expect(lastStatus(v)?.state).toBe('reconnecting')
  await vi.advanceTimersByTimeAsync(29_000)
  expect(lastStatus(v)?.state).toBe('reconnecting')
  await vi.advanceTimersByTimeAsync(1_500)
  expect(lastStatus(v)?.state).toBe('disconnected')
  const tries = f.callsOf('openTunnel').length
  await vi.advanceTimersByTimeAsync(30_000)
  expect(f.callsOf('openTunnel')).toHaveLength(tries)
})

test('stream end marks disconnected', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  const s = await until(() => f.scrcpys[0], 'scrcpy')
  await until(() => lastStatus(v)?.state === 'live', 'live')
  s.end()
  expect(lastStatus(v)?.state).toBe('disconnected')
  // Reopening a dropped session gives a new session.
  const again = await svc.open('h1', 'android:Pixel_9', false)
  expect(again).not.toBe(id)
})

test('shutdown calls emulator.shutdown for ios', async () => {
  const { f, svc } = service()
  await svc.shutdown('h1', 'ios:U1')
  expect(f.callsOf('shutdown')).toEqual([['U1']])
  expect(f.calls.some((c) => c.method === 'kill')).toBe(false)
})

test('shutdown asks orca to power off android', async () => {
  // orca emulator.shutdown turns it off on that device with `adb emu kill`. Measured: turning it off with `reboot -p` over the tunnel adb made quickboot
  // save the state in the middle of shutting down, and the next boot read that snapshot and got stuck at adb offline.
  const { f, svc } = service()
  bootedAndroid(f)
  await svc.shutdown('h1', 'android:Pixel_9')
  expect(f.callsOf('shutdown')).toEqual([['Pixel_9']])
  expect(f.callsOf('shell')).toEqual([])
})

test('android shutdown falls back to adb reboot -p when orca refuses', async () => {
  const logs: string[] = []
  const { f, svc } = service({ log: (l) => logs.push(l) })
  bootedAndroid(f)
  f.state.shutdownError = new OrcaRpcError('emulator.shutdown', 'emulator_sdk_not_found', 'Android SDK not found')
  await svc.shutdown('h1', 'android:Pixel_9')
  expect(f.callsOf('shell')).toEqual([['emulator-5554', 'reboot -p']])
  expect(logs).toContain(
    'Android off: orca refused (OrcaRpcError/emulator_sdk_not_found), turned off with adb over the tunnel',
  )
})

test('a real phone is not turned off even when orca refuses', async () => {
  const { f, svc } = service()
  f.state.adbDevices = [{ serial: 'R3CX', state: 'device' }]
  f.state.shutdownError = new OrcaRpcError('emulator.shutdown', 'emulator_error', 'not an emulator')
  await expect(svc.shutdown('h1', 'android:R3CX')).rejects.toMatchObject({ code: 'physical_device' })
  expect(f.callsOf('shell').some((c) => String(c[1]).includes('reboot'))).toBe(false)
  // An emulator attached over the network is recognized by the device values and turned off.
  f.state.shellOut = (_s, cmd) => (cmd.includes('qemu') ? '1\n\n' : '')
  await svc.shutdown('h1', 'android:R3CX')
  expect(f.callsOf('shell').at(-1)).toEqual(['R3CX', 'reboot -p'])
})

test('the list carries the OS, real phones, starting devices and the reason a device cannot be opened', async () => {
  const { f, svc } = service()
  f.state.devices = [
    { backend: 'ios', id: 'U1', name: 'iPhone', state: 'booting', os: 'iOS 27.2', lastUsedAt: '2026-12-01T00:00:00Z' },
    { backend: 'ios', id: 'U2', name: 'Old iPhone', state: 'shutdown', unavailable: 'no runtime' },
    { backend: 'android', id: 'R3CX', name: 'Phone', state: 'booted', physical: true },
  ]
  const { devices } = await svc.list('h1')
  expect(devices).toMatchObject([
    { state: 'booting', os: 'iOS 27.2', lastUsedAt: '2026-12-01T00:00:00Z' },
    { unavailable: 'no runtime' },
    { physical: true, state: 'booted' },
  ])
})

test('android shutdown timeout from orca is not retried through adb', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  f.state.shutdownError = new Error('Timed out waiting for the remote Orca runtime to respond.')
  await expect(svc.shutdown('h1', 'android:Pixel_9')).rejects.toThrow(/Timed out/)
  expect(f.callsOf('shell')).toEqual([])
})

test('shutdown of android that is not running fails', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  f.state.shutdownError = new OrcaRpcError('emulator.shutdown', 'emulator_device_not_found', 'not running')
  await expect(svc.shutdown('h1', 'android:Other_AVD')).rejects.toBeInstanceOf(DeviceNotRunning)
  expect(f.callsOf('shell')).toEqual([])
})

test('bad device id is rejected', async () => {
  const { svc } = service()
  await expect(svc.open('h1', 'windows:x', false)).rejects.toThrow(/device id/i)
})

test('tunnel drop during android start reconnects without error', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootedAndroid(f)
  let fail!: (e: Error) => void
  f.state.scrcpyHold = new Promise<void>((_ok, j) => (fail = j))
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(10)
  expect(f.callsOf('startScrcpy')).toHaveLength(1)
  f.tunnels[0]!.drop()
  expect(lastStatus(v)?.state).toBe('reconnecting')
  // A start over a broken tunnel that ends with an ordinary error is not overwritten with error.
  fail(new Error('stream closed'))
  await vi.advanceTimersByTimeAsync(10_000)
  expect(lastStatus(v)?.state).toBe('live')
  expect(v.statuses.some((s) => s.state === 'error')).toBe(false)
  expect(f.scrcpys.filter((s) => !s.closed)).toHaveLength(1)
  expect(f.callsOf('startScrcpy')).toHaveLength(2)
})

test('tunnel drop during held android start that later succeeds keeps one stream', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootedAndroid(f)
  let ok!: () => void
  f.state.scrcpyHold = new Promise<void>((r) => (ok = r))
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(10)
  f.tunnels[0]!.drop()
  ok()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(lastStatus(v)?.state).toBe('live')
  expect(v.statuses.some((s) => s.state === 'error')).toBe(false)
  expect(f.scrcpys.filter((s) => !s.closed)).toHaveLength(1)
})

test('tunnel drop while mjpeg response is pending reconnects', async () => {
  const { f, svc, sim } = await ios()
  sim.ctl.hold = true
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => sim.ctl.requests > 0, 'MJPEG request')
  f.tunnels[0]!.drop()
  expect(lastStatus(v)?.state).toBe('reconnecting')
  sim.ctl.hold = false
  await until(() => lastStatus(v)?.state === 'live', 'live')
  expect(v.statuses.some((s) => s.state === 'error')).toBe(false)
  expect(f.callsOf('attach')).toHaveLength(2)
})

test('ios start times out after 10s', async () => {
  const { svc, sim } = await ios()
  sim.ctl.hold = true
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  for (let i = 0; i < 2000 && sim.ctl.requests === 0; i++) await new Promise((r) => setImmediate(r))
  expect(sim.ctl.requests).toBe(1)
  await vi.advanceTimersByTimeAsync(9_000)
  expect(lastStatus(v)?.state).toBe('starting')
  await vi.advanceTimersByTimeAsync(1_500)
  expect(lastStatus(v)).toMatchObject({ state: 'error', code: 'open_failed' })
})

test('raw start error text does not reach the screen', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  f.state.scrcpyHold = Promise.reject(new Error('device emulator-5554 not found'))
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'error', 'error')
  expect(lastStatus(v)?.code).toBe('open_failed')
  expect(JSON.stringify(v.statuses)).not.toContain('emulator-5554')
})

test('open failure log names the cause kind but no raw text', async () => {
  const logs: string[] = []
  const causes: Error[] = [
    new AdbError("device 'emulator-5554' not found", 'FAIL'),
    Object.assign(new Error('ENOENT: no such file or directory, open /Users/someone/krill/vendor/jar'), {
      code: 'ENOENT',
    }),
    new OrcaRpcError('emulator.attach', 'emulator_not_found', 'No device U-SECRET'),
    new Error('emulator-5554 went away'),
  ]
  for (const cause of causes) {
    const { f, svc } = service({ log: (l) => logs.push(l) })
    bootedAndroid(f)
    f.state.scrcpyHold = Promise.reject(cause)
    const id = await svc.open('h1', 'android:Pixel_9', false)
    const v = fakeViewer()
    svc.attachViewer(id, v.viewer)
    await until(() => lastStatus(v)?.state === 'error', 'error')
  }
  const fails = logs.filter((l) => l.startsWith('could not open device screen'))
  expect(fails).toEqual([
    'could not open device screen: android open_failed (AdbError/FAIL)',
    'could not open device screen: android open_failed (Error/ENOENT)',
    'could not open device screen: android open_failed (OrcaRpcError/emulator_not_found)',
    'could not open device screen: android open_failed (Error)',
  ])
  for (const secret of ['emulator-5554', '/Users', 'U-SECRET']) expect(logs.join('\n')).not.toContain(secret)
})

test('ios input without input ws reports input_failed once', async () => {
  const { f, svc, sim } = await ios()
  f.state.attach = async (p) => ({ ...sim.attach(p.device), inputPath: null })
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'live', 'live')
  await expect(svc.input(id, { type: 'touch', phase: 'begin', x: 0, y: 0 })).rejects.toMatchObject({
    code: 'input_failed',
  })
  // The same state is told only once.
  await expect(svc.input(id, { type: 'touch', phase: 'end', x: 0, y: 0 })).resolves.toBeUndefined()
  await expect(svc.input(id, { type: 'key', key: 'enter' })).resolves.toBeUndefined()
})

test('passes iOS runtimes, their availability and the Android AVD distinction to the device picker', async () => {
  const { f, svc } = service()
  f.state.devices = [
    {
      backend: 'ios',
      id: 'U1',
      name: 'iPhone 16',
      state: 'shutdown',
      os: 'iOS 26.0',
      unavailable: '',
    },
    { backend: 'android', id: 'Pixel_9', name: 'Pixel_9', state: 'shutdown', avd: true },
  ]
  const list = await svc.list('h1')
  expect(list.devices[0]).toMatchObject({ unavailable: '', os: 'iOS 26.0' })
  expect(list.devices[1]).toMatchObject({ avd: true })
})
