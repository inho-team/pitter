import { OrcaRpcError, TunnelOpenError } from '../src/orca/client.js'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, vi } from 'vitest'
import { INPUT_CHECK_MS } from '../src/devices/device-ios.js'
import { avcc, fakeJpeg, fakeServeSim, fakeViewer, until } from './device-fakes.js'
import { cleanup, service, ios, frameOf, lastStatus } from './device-service-fixture.js'

test('open ios attaches without worktree and streams jpeg', async () => {
  const { f, svc, sim } = await ios()
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => sim.clients.length > 0, 'MJPEG request')
  await sim.push(fakeJpeg(300, 600, 1), true)
  await sim.push(fakeJpeg(300, 600, 2))
  await until(() => v.frames.length >= 2, 'two frames')
  expect(f.callsOf('attach')).toEqual([[{ device: 'U1', backend: 'ios' }]])
  expect(Object.keys(f.callsOf('attach')[0]![0] as object)).not.toContain('worktree')
  expect(f.tunnels[0]!.opened.every((p) => p === sim.port)).toBe(true)
  const fr = frameOf(v.frames[1]!)
  expect(fr).toMatchObject({ kind: 1, width: 300, height: 600 })
  expect(Buffer.from(fr.data).equals(fakeJpeg(300, 600, 2))).toBe(true)
  // It is live only once the input connection is done, and the JPEG size seen before that is told along with it.
  await until(() => lastStatus(v)?.state === 'live', 'live')
  expect(lastStatus(v)).toMatchObject({ width: 300, height: 600 })
})

test('remote iOS is received through the tunnel instead of attaching to streamPort directly', async () => {
  const { f, svc } = service()
  const sim = await fakeServeSim()
  cleanup.unshift(sim.close)
  // A port of the remote device: nobody listens on it on this device (ECONNREFUSED if attached directly).
  const probe = createServer()
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()))
  const remotePort = (probe.address() as AddressInfo).port
  await new Promise<void>((r) => probe.close(() => r()))
  f.state.openPort = async (p) => {
    if (p !== remotePort) throw new TunnelOpenError('destination_error', `another port ${p}`)
    return sim.openPort(sim.port)
  }
  f.state.attach = async (p) => ({ ...sim.attach(p.device), streamPort: remotePort })
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => sim.clients.length > 0, 'MJPEG request')
  await sim.push(fakeJpeg(300, 600, 1))
  await until(() => v.frames.length >= 1, 'frame')
  await until(() => lastStatus(v)?.state === 'live', 'live')
})

test('ios touch goes to serve-sim ws as 0x03+json', async () => {
  const { svc, sim } = await ios()
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => v.statuses.some((s) => s.state === 'live'), 'live')
  await svc.input(id, { type: 'touch', phase: 'begin', x: 0.5, y: 0.25 })
  await svc.input(id, { type: 'key', key: 'enter' })
  await until(() => sim.inputs.length >= 3, 'input messages')
  expect(sim.inputs[0]![0]).toBe(0x03)
  expect(JSON.parse(sim.inputs[0]!.subarray(1).toString())).toEqual({ type: 'begin', x: 0.5, y: 0.25 })
  // Special keys go as serve-sim keyboard frames (0x06 + HID usage, down and up).
  expect(sim.inputs[1]![0]).toBe(0x06)
  expect(JSON.parse(sim.inputs[1]!.subarray(1).toString())).toEqual({ type: 'down', usage: 40 })
  expect(JSON.parse(sim.inputs[2]!.subarray(1).toString())).toEqual({ type: 'up', usage: 40 })
})

test('ios keys wait for earlier text so typing order holds', async () => {
  const { f, svc, sim } = await ios()
  // orca emulator.type is slow (it runs serve-sim and pastes), and key frames go over WS at once. In a measurement "7", "8", delete became "78".
  const typed: [string, number][] = []
  f.deps.emulator.type = async (_c, _d, text) => {
    await new Promise((r) => setTimeout(r, 150))
    typed.push([text, sim.inputs.length])
  }
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => v.statuses.some((s) => s.state === 'live'), 'live')
  // Passes them one after another without waiting for the earlier input, as device-ws does.
  const sent = [
    svc.input(id, { type: 'text', text: '7' }),
    svc.input(id, { type: 'text', text: '8' }),
    svc.input(id, { type: 'key', key: 'backspace' }),
  ]
  await Promise.all(sent)
  await until(() => sim.inputs.length >= 2, 'delete frames')
  // Delete (0x06) goes out only after both characters are typed. Characters typed in a row are sent together.
  expect(typed).toEqual([['78', 0]])
  expect(sim.inputs[0]![0]).toBe(0x06)
})

async function liveIos(orientation?: string) {
  const t = await ios()
  t.sim.ctl.orientation = orientation
  const id = await t.svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  t.svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'live', 'live')
  return { ...t, id, v }
}

test('Korean and pasted text on iOS go as a paste, and text that piled up is collected', async () => {
  const { f, svc, id } = await liveIos()
  let go = () => {}
  f.state.pasteHold = new Promise((r) => (go = r))
  const first = svc.input(id, { type: 'text', text: '안' })
  await until(() => f.callsOf('paste').length === 1, 'first paste')
  const rest = [
    svc.input(id, { type: 'text', text: '녕' }),
    svc.input(id, { type: 'text', text: '😀' }),
    svc.input(id, { type: 'text', text: 'a\r\nb', paste: true }),
    svc.input(id, { type: 'text', text: 'ok' }),
  ]
  go()
  await Promise.all([first, ...rest])
  expect(f.callsOf('paste')).toEqual([
    ['U1', '안'],
    ['U1', '녕😀'],
    ['U1', 'a\nb'],
  ])
  expect(f.callsOf('type')).toEqual([['U1', 'ok']])
})

test('pastes English too when the simulator keyboard is not an English layout', async () => {
  const { f, svc, id } = await liveIos()
  f.state.typeError = new OrcaRpcError('emulator.type', 'emulator_no_active', 'No active emulator stream')
  await svc.input(id, { type: 'text', text: 'hi' })
  expect(f.callsOf('paste')).toEqual([['U1', 'hi']])
  f.state.typeError = new OrcaRpcError('emulator.type', 'emulator_error', 'x')
  await expect(svc.input(id, { type: 'text', text: 'hi' })).rejects.toThrow()
})

test('tells the iOS orientation as the angle to turn the picture, and the rotate button turns to the next orientation', async () => {
  const { f, svc, sim, id, v } = await liveIos('landscape_left')
  await sim.push(fakeJpeg(300, 600, 1))
  await until(() => lastStatus(v)?.turn === 90, '90 degrees')
  await svc.input(id, { type: 'rotate' })
  expect(f.callsOf('rotate')).toEqual([['U1', 'portrait']])
  sim.turn('portrait')
  await until(() => lastStatus(v)?.turn === undefined, 'portrait')
  sim.turn('landscape_right')
  await until(() => lastStatus(v)?.turn === -90, '-90 degrees')
  // A picture that arrives in landscape is already upright.
  await sim.push(fakeJpeg(600, 300, 1))
  await until(() => lastStatus(v)?.width === 600, 'landscape picture')
  expect(lastStatus(v)?.turn).toBeUndefined()
})

test('sends iOS edge drags, sound buttons and the Shift key in the serve-sim format', async () => {
  const { svc, sim, id } = await liveIos()
  await svc.input(id, { type: 'touch', phase: 'begin', x: 0.5, y: 0.98, edge: 3 })
  await svc.input(id, { type: 'button', name: 'volumeUp' })
  await svc.input(id, { type: 'key', key: 'end', shift: true })
  await until(() => sim.inputs.length === 6, 'input')
  expect(sim.inputs.map((b) => [b[0], JSON.parse(b.subarray(1).toString())])).toEqual([
    [0x03, { type: 'begin', x: 0.5, y: 0.98, edge: 3 }],
    [0x04, { button: 'volumeUp', page: 12, usage: 233 }],
    [0x06, { type: 'down', usage: 225 }],
    [0x06, { type: 'down', usage: 77 }],
    [0x06, { type: 'up', usage: 77 }],
    [0x06, { type: 'up', usage: 225 }],
  ])
})

test('ios home uses emulator.button', async () => {
  const { f, svc } = await ios()
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => v.statuses.some((s) => s.state === 'live'), 'live')
  await svc.input(id, { type: 'button', name: 'home' })
  await svc.input(id, { type: 'button', name: 'lock' })
  await svc.input(id, { type: 'button', name: 'back' })
  await svc.input(id, { type: 'text', text: 'hi' })
  await svc.input(id, { type: 'rotate' })
  await svc.input(id, { type: 'rotate' })
  expect(f.callsOf('button')).toEqual([
    ['U1', 'home'],
    ['U1', 'side_button'],
  ])
  expect(f.callsOf('type')).toEqual([['U1', 'hi']])
  expect(f.callsOf('rotate')).toEqual([
    ['U1', 'landscape_right'],
    ['U1', 'portrait_upside_down'],
  ])
})

test('ios stream end marks disconnected', async () => {
  const { svc, sim } = await ios()
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'live', 'live')
  sim.endStreams()
  await until(() => lastStatus(v)?.state === 'disconnected', 'disconnected')
})

/** Opens an iOS session up to live on a fake clock (the serve-sim fake is a real socket, so it runs with setImmediate). */
async function liveIosWithFakeClock() {
  const r = await ios()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  r.f.state.devices = [{ backend: 'ios', id: 'U1', name: 'iPhone', state: 'Booted' }]
  const id = await r.svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  r.svc.attachViewer(id, v.viewer)
  for (let i = 0; i < 5000 && lastStatus(v)?.state !== 'live'; i++) await new Promise((x) => setImmediate(x))
  expect(lastStatus(v)?.state).toBe('live')
  return { ...r, v }
}
const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((x) => setImmediate(x))
}

test('ios with no frames for 10s and device not booted goes disconnected', async () => {
  // orca shutdownDevice only does simctl shutdown and leaves serve-sim. Even when MJPEG does not end, it does not stay on a frozen screen.
  const { f, v } = await liveIosWithFakeClock()
  await vi.advanceTimersByTimeAsync(9_000)
  await settle()
  expect(f.callsOf('listDevices')).toHaveLength(0)
  f.state.devices = [{ backend: 'ios', id: 'U1', name: 'iPhone', state: 'Shutdown' }]
  await vi.advanceTimersByTimeAsync(1_500)
  await settle()
  expect(f.callsOf('listDevices')).toHaveLength(1)
  expect(lastStatus(v)?.state).toBe('disconnected')
})

test('ios with no frames but device still booted stays live', async () => {
  const { f, v } = await liveIosWithFakeClock()
  for (let i = 1; i <= 3; i++) {
    await vi.advanceTimersByTimeAsync(10_500)
    await settle()
    expect(f.callsOf('listDevices')).toHaveLength(i)
  }
  // Failing to read the list does not cut it.
  f.state.listError = new Error('orca is busy')
  await vi.advanceTimersByTimeAsync(10_500)
  await settle()
  expect(v.statuses.map((s) => s.state)).not.toContain('disconnected')
  expect(lastStatus(v)?.state).toBe('live')
})

test('ios frames keep the watchdog quiet', async () => {
  const { f, sim, v } = await liveIosWithFakeClock()
  for (let i = 1; i <= 4; i++) {
    await vi.advanceTimersByTimeAsync(5_000)
    await sim.push(fakeJpeg(10, 20, i))
    for (let k = 0; k < 2000 && v.frames.length < i; k++) await new Promise((x) => setImmediate(x))
  }
  expect(v.frames).toHaveLength(4)
  expect(f.callsOf('listDevices')).toHaveLength(0)
  expect(lastStatus(v)?.state).toBe('live')
})

/** One screen attached to a simulator that gives H.264, in the live state. */
async function videoIos() {
  const t = await ios()
  t.sim.ctl.h264 = true
  const id = await t.svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  t.svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'live', 'live')
  return { ...t, id, v }
}
const kinds = (v: ReturnType<typeof fakeViewer>) => v.frames.map((b) => frameOf(b).kind)

test('iOS is received as H.264 and passed on as Annex-B, and a late screen starts from the last keyframe', async () => {
  const { svc, sim, id, v } = await videoIos()
  expect(sim.ctl.requests).toBe(0)
  sim.video(avcc(4, 9), avcc(1), avcc(2, 5), avcc(3, 6))
  await until(() => v.frames.length === 3, 'three pieces')
  // The JPEG (4) that comes first is dropped.
  expect(kinds(v)).toEqual([2, 3, 4])
  const [config, key] = v.frames.map((b) => frameOf(b))
  expect([...config!.data.subarray(0, 6)]).toEqual([0, 0, 0, 1, 0x27, 0x64])
  expect([...key!.data]).toEqual([0, 0, 0, 1, 5, 5, 5, 5])
  expect(lastStatus(v)).toMatchObject({ state: 'live', width: 1206, height: 2622 })
  const late = fakeViewer()
  svc.attachViewer(id, late.viewer)
  expect(kinds(late)).toEqual([2, 3, 4])
})

test('a screen that cannot decode H.264 gets JPEG, and the others get H.264', async () => {
  const { svc, sim, id, v } = await videoIos()
  const old = fakeViewer()
  const leave = svc.attachViewer(id, old.viewer)
  svc.want(id, old.viewer, 'jpeg')
  await until(() => sim.clients.length === 1, 'JPEG connection')
  sim.video(avcc(1), avcc(2, 1))
  await until(() => v.frames.length === 2, 'H.264')
  const told = v.statuses.length
  await sim.push(fakeJpeg(300, 600, 1))
  await until(() => old.frames.length === 1, 'JPEG')
  expect(kinds(old)).toEqual([1])
  expect(kinds(v)).toEqual([2, 3])
  // Even when the two pictures differ in size, the state does not alternate.
  expect(v.statuses.length).toBe(told)
  const closed = new Promise((r) => sim.clients[0]!.once('close', r))
  leave()
  await closed
})

test('a screen that did not say it can receive H.264 (an old phone) gets JPEG from the start', async () => {
  const { svc, sim, id, v } = await videoIos()
  sim.video(avcc(1), avcc(2, 1))
  await until(() => v.frames.length === 2, 'H.264')
  const old = fakeViewer()
  svc.attachViewer(id, { ...old.viewer, h264: false })
  await until(() => sim.clients.length === 1, 'JPEG connection')
  await sim.push(fakeJpeg(300, 600, 1))
  await until(() => old.frames.length === 1, 'JPEG')
  sim.video(avcc(3, 2))
  await until(() => v.frames.length === 3, 'H.264 pieces')
  expect(kinds(old)).toEqual([1])
  expect(kinds(v)).toEqual([2, 3, 4])
})

test('starts with JPEG even when an old phone attaches first', async () => {
  const t = await ios()
  t.sim.ctl.h264 = true
  const id = await t.svc.open('h1', 'ios:U1', false)
  const old = fakeViewer()
  t.svc.attachViewer(id, { ...old.viewer, h264: false })
  await until(() => t.sim.clients.length === 1, 'JPEG connection')
  await t.sim.push(fakeJpeg(300, 600, 1))
  await until(() => old.frames.length > 0, 'JPEG')
  expect(new Set(kinds(old))).toEqual(new Set([1]))
  expect(lastStatus(old)?.state).toBe('live')
})

test('when H.264 breaks or has a wrong format it continues as JPEG, and when that fails too it is disconnected', async () => {
  const { sim, v } = await videoIos()
  sim.video(Buffer.from([0, 0, 0, 1, 9]))
  await until(() => sim.clients.length === 1, 'JPEG connection')
  await sim.push(fakeJpeg(300, 600, 1))
  await until(() => v.frames.length === 1, 'JPEG')
  expect(kinds(v)).toEqual([1])
  expect(v.statuses.some((s) => s.state === 'disconnected')).toBe(false)
  sim.endStreams()
  await until(() => lastStatus(v)?.state === 'disconnected', 'disconnected')
})

test('asking for a keyframe attaches again, and a screen that keeps falling behind is switched to JPEG', async () => {
  const { svc, sim, id, v } = await videoIos()
  for (let i = 1; i <= 3; i++) {
    sim.video(avcc(1), avcc(2, i))
    await until(() => v.frames.length >= i * 2, 'keyframe')
    svc.want(id, v.viewer, 'key')
    await until(() => sim.videos.length === i + 1, 'new connection')
  }
  sim.video(avcc(1), avcc(2, 4))
  await until(() => kinds(v).filter((k) => k === 3).length >= 4, 'keyframe')
  svc.want(id, v.viewer, 'key')
  await until(() => sim.clients.length === 1, 'JPEG connection')
  expect(lastStatus(v)?.state).toBe('live')
})

test('tells when Device Hub intercepts the input, and withdraws it at the next press once released', async () => {
  const t = await ios()
  t.f.state.blocked = true
  const id = await t.svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  t.svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.blocked, 'blocked')
  t.f.state.blocked = false
  const now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now + INPUT_CHECK_MS + 1)
  try {
    await t.svc.input(id, { type: 'touch', phase: 'begin', x: 0.5, y: 0.5 })
  } finally {
    vi.mocked(Date.now).mockRestore()
  }
  await until(() => lastStatus(v)?.state === 'live' && !lastStatus(v)?.blocked, 'released')
})
