import { execFileSync, spawnSync } from 'node:child_process'
import { accessUnits } from '../src/devices/local-ios-video.js'
import { Duplex, PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { HostNotFound } from '../src/shared/errors.js'
import { DeviceService } from '../src/devices/devices.js'
import { fakeJpeg, fakeViewer, frameOf } from './device-fakes.js'
import { localLogcat } from '../src/devices/local-devices.js'

import { defaultScrcpyJarPath } from '../src/devices/scrcpy-asset.js'
const tools = vi.hoisted(() => ({
  run: vi.fn(),
  launch: vi.fn(),
  dial: vi.fn(),
  boot: vi.fn(),
}))
vi.mock('../src/devices/local-tools.js', () => tools)
const service = new DeviceService({
  local: (id) => id === 'local',
  log: () => {},
  scrcpyJarPath: defaultScrcpyJarPath(),
})
const udid = '11111111-1111-4111-8111-111111111111'
const device = 'android:Sample'
const inventory =
  'List of devices attached\nemulator-5554 device product:sdk model:Test\nphone device model:My_Phone\nusb unauthorized\n'
beforeEach(() => {
  vi.resetAllMocks()
  tools.run.mockImplementation(async (tool: string, args: string[]) => {
    const command = args.join(' ')
    if (tool === 'xcrun')
      return JSON.stringify({
        devices: {
          'com.apple.CoreSimulator.SimRuntime.iOS-18-0': [
            { udid, name: 'Example', state: 'Booted', isAvailable: true },
          ],
        },
      })
    if (tool === 'axe') return JSON.stringify({ data: { result: { activeScreen: { width: 375, height: 800 } } } })
    if (command === 'devices -l') return inventory
    if (command === '-list-avds') return 'Sample\nStopped\n'
    if (command.includes('emu avd name')) return 'Sample\nOK\n'
    if (command.includes('getprop sys.boot_completed')) return '1'
    if (command.includes('forward tcp:0')) return '43123'
    if (command.includes('logcat')) return '12-01 10:30:12.455  123   456 I App: Hello\n'
    return ''
  })
})
afterEach(() => service.closeAll())

test('local discovery merges running AVDs, physical phones and simulator availability', async () => {
  const list = await service.list('local')
  expect(list.android.available).toBe(true)
  expect(list.devices.filter((d) => d.platform === 'android')).toEqual([
    expect.objectContaining({ id: device, state: 'booted', avd: true }),
    expect.objectContaining({ id: 'android:Stopped', state: 'shutdown', avd: true }),
    expect.objectContaining({ id: 'android:phone', name: 'My Phone', physical: true }),
  ])
  if (process.platform === 'darwin')
    expect(list.devices).toContainEqual(expect.objectContaining({ id: 'ios:' + udid, state: 'booted', os: 'iOS 18.0' }))
  expect(await localLogcat('Sample', 10)).toEqual([
    { timestamp: '12-01 10:30:12.455', level: 'I', tag: 'App', message: 'Hello' },
  ])
  await expect(service.list('remote')).rejects.toBeInstanceOf(HostNotFound)
})

test('absent tools and unknown devices do not invoke a paired host or arbitrary commands', async () => {
  tools.run.mockRejectedValue(new Error('missing'))
  expect(await service.list('local')).toEqual({ devices: [], ios: { available: false }, android: { available: false } })
  const id = await service.open('local', 'android:missing', false)
  await vi.waitFor(() => expect(service.status(id)?.state).toBe('error'))
  expect(tools.boot).not.toHaveBeenCalled()
})

test('shutdown only targets discovered emulators', async () => {
  await expect(service.shutdown('local', 'android:phone')).rejects.toMatchObject({ code: 'physical_device' })
  await expect(service.shutdown('local', 'ios:all')).rejects.toThrow()
  await service.shutdown('local', device)
  expect(tools.run.mock.calls.filter(([, args]) => args.includes('kill')).map(([, args]) => args)).toEqual([
    ['-s', 'emulator-5554', 'emu', 'kill'],
  ])
})

test('forwards fragmented video and clipboard, scales touches, and closes the adb forward on loss', async () => {
  const video = new PassThrough()
  const sent: Buffer[] = []
  const control = new Duplex({
    read() {},
    write(chunk, _, done) {
      sent.push(chunk)
      done()
    },
  })
  tools.dial.mockResolvedValueOnce(video).mockResolvedValueOnce(control)
  tools.launch.mockReturnValue(new PassThrough())
  const id = await service.open('local', device, false)
  const v = fakeViewer()
  v.viewer.copied = vi.fn()
  service.attachViewer(id, v.viewer)
  const header = Buffer.alloc(13)
  header.write('h264', 1)
  header.writeUInt32BE(480, 5)
  header.writeUInt32BE(800, 9)
  video.write(header.subarray(0, 2))
  video.write(Buffer.concat([header.subarray(2), Buffer.from('40000000000003e800000003010203', 'hex')]))
  await vi.waitFor(() => expect(service.status(id)).toMatchObject({ state: 'live', width: 480, height: 800 }))
  expect(frameOf(v.frames[0]!)).toMatchObject({ kind: 3, ptsMs: 1 })
  control.push(Buffer.from('00000000026869', 'hex'))
  await vi.waitFor(() => expect(v.viewer.copied).toHaveBeenCalledWith('hi'))
  await service.input(id, { type: 'touch', phase: 'begin', x: 0.5, y: 0.25 })
  expect(sent[0]!.readInt32BE(10)).toBe(240)
  expect(sent[0]!.readInt32BE(14)).toBe(200)
  await service.input(id, { type: 'button', name: 'home' })
  expect(sent[1]!.readUInt32BE(2)).toBe(3)
  const config = Buffer.from('000000016764001eacd940c83db011000003000100000300320f162d96', 'hex')
  const meta = Buffer.alloc(12)
  meta[0] = 0x80
  meta.writeUInt32BE(config.length, 8)
  video.write(Buffer.concat([meta, config]))
  await vi.waitFor(() => expect(service.status(id)).toMatchObject({ width: 800, height: 480 }))
  await service.input(id, { type: 'touch', phase: 'end', x: 1, y: 1 })
  expect(sent[2]!.readInt32BE(10)).toBe(799)
  expect(sent[2]!.readInt32BE(14)).toBe(479)
  video.end()
  await vi.waitFor(() => expect(service.status(id)?.state).toBe('disconnected'))
  await service.input(id, { type: 'button', name: 'home' })
  expect(sent).toHaveLength(3)
  expect(control.destroyed).toBe(true)
  expect(tools.run.mock.calls.filter(([, args]) => args.includes('--remove')).map(([, args]) => args)).toEqual([
    ['-s', 'emulator-5554', 'forward', '--remove', 'tcp:43123'],
  ])
})

test.runIf(process.platform === 'darwin')(
  'streams simulator JPEG and sends input to the selected simulator only',
  async () => {
    const stream = new PassThrough()
    tools.launch.mockReturnValue(stream)
    const id = await service.open('local', 'ios:' + udid, false)
    const v = fakeViewer()
    service.attachViewer(id, v.viewer)
    service.want(id, v.viewer, 'jpeg')
    const frame = fakeJpeg(750, 1600, 1)
    const length = Buffer.alloc(4)
    length.writeUInt32BE(frame.length)
    stream.write(Buffer.concat([length, frame]))
    await vi.waitFor(() => expect(service.status(id)).toMatchObject({ state: 'live', width: 750, height: 1600 }))
    const late = fakeViewer()
    service.attachViewer(id, late.viewer)
    expect(late.frames).toEqual(v.frames)
    expect(late.frames).toHaveLength(1)
    const paste = Promise.withResolvers<string>()
    tools.run.mockReturnValueOnce(paste.promise)
    const requests = [
      service.input(id, { type: 'text', text: 'example', paste: true }),
      service.input(id, { type: 'key', key: 'enter' }),
    ]
    await vi.waitFor(() => expect(tools.run.mock.calls.at(-1)?.[1]).toEqual(['simctl', 'pbcopy', udid]))
    paste.resolve('')
    await Promise.all(requests)
    expect(tools.run.mock.calls.slice(-2).map(([, args]) => args[0])).toEqual(['key-combo', 'key'])
    await service.input(id, { type: 'touch', phase: 'begin', x: 0.4, y: 0.5 })
    await service.input(id, { type: 'touch', phase: 'end', x: 0.4, y: 0.5 })
    expect(tools.run.mock.calls.find(([, args]) => args.includes('tap'))?.[1]).toEqual([
      'tap',
      '-x',
      '150',
      '-y',
      '400',
      '--udid',
      udid,
    ])
    service.closeAll()
    await expect(service.input(id, { type: 'button', name: 'home' })).rejects.toThrow()
  },
)

test('releases a forward assigned after cancellation without starting the server', async () => {
  const pending = Promise.withResolvers<string>()
  const previous = tools.run.getMockImplementation()!
  tools.run.mockImplementation((tool, args) => (args.includes('tcp:0') ? pending.promise : previous(tool, args)))
  await service.open('local', device, false)
  await vi.waitFor(() => expect(tools.run.mock.calls.some(([, args]) => args.includes('tcp:0'))).toBe(true))
  service.closeAll()
  pending.resolve('41999')
  await vi.waitFor(() =>
    expect(tools.run.mock.calls.some(([, args]) => args.includes('tcp:41999') && args.includes('--remove'))).toBe(true),
  )
  expect(tools.launch).not.toHaveBeenCalled()
})

test('starts only an installed AVD and waits for the matching serial before pushing', async () => {
  const previous = tools.run.getMockImplementation()!
  tools.run.mockImplementation((tool, args) => {
    if (args.includes('devices') && !tools.boot.mock.calls.length) return 'List of devices attached\n'
    return previous(tool, args)
  })
  const id = await service.open('local', device, true)
  await vi.waitFor(() => expect(service.status(id)?.state).toBe('error'))
  expect(tools.boot).toHaveBeenCalledWith('Sample')
  expect(tools.run.mock.calls.find(([, args]) => args.includes('push'))?.[1]).toEqual([
    '-s',
    'emulator-5554',
    'push',
    defaultScrcpyJarPath(),
    expect.stringMatching(/^\/data\/local\/tmp\/pitter-[0-9a-f]{8}\.jar$/),
  ])
  expect(tools.run.mock.calls.find(([, args]) => args.includes('--remove'))?.[1]).toContain('tcp:43123')
})

test.runIf(process.platform === 'darwin')(
  'explains missing simulator controls while Android stays available',
  async () => {
    const previous = tools.run.getMockImplementation()!
    tools.run.mockImplementation((tool, args) =>
      tool === 'axe' ? Promise.reject(new Error('missing')) : previous(tool, args),
    )
    const list = await service.list('local')
    expect(list.ios).toEqual({ available: false, message: 'Install AXe to control iOS simulators on this Mac.' })
    expect(list.android.available).toBe(true)
  },
)

test('cancels queued and future input when closing a live screen', async () => {
  const video = new PassThrough()
  const sent: Buffer[] = []
  const control = new Duplex({
    read() {},
    write(chunk, _, done) {
      sent.push(chunk)
      done()
    },
  })
  tools.launch.mockReturnValue(new PassThrough())
  tools.dial.mockResolvedValueOnce(video).mockResolvedValueOnce(control)
  const id = await service.open('local', device, true)
  video.write(Buffer.from('0068323634000001e000000320', 'hex'))
  await vi.waitFor(() => expect(service.status(id)?.state).toBe('live'))
  const key = service.input(id, { type: 'key', key: 'enter' })
  service.closeAll()
  await expect(key).rejects.toThrow()
  await expect(service.input(id, { type: 'text', text: 'test' })).rejects.toThrow()
  expect(sent).toHaveLength(0)
})

function packet(image: Buffer) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(image.length)
  return Buffer.concat([length, image])
}
test('H.264 access units survive split delimiters and multiple slices', () => {
  const frames: string[] = []
  const parse = accessUnits((kind, data) => frames.push(kind + ':' + data.toString('hex')))
  for (const byte of Buffer.from(
    '0000000109f000000167010000016802000001650300000165040000000109f000000141050000000109f0',
    'hex',
  ))
    parse(Buffer.from([byte]))
  expect(frames).toEqual(['config:00000167010000016802', 'key:00000165030000016504', 'delta:0000014105'])
})

test.runIf(process.platform === 'darwin')(
  'reattaches to the same simulator without restarting it and discards input on loss',
  async () => {
    const old = new PassThrough(),
      next = new PassThrough()
    tools.launch.mockReturnValueOnce(old).mockReturnValueOnce(next)
    const id = await service.open('local', 'ios:' + udid, false)
    const v = fakeViewer()
    v.viewer.h264 = false
    service.attachViewer(id, v.viewer)
    old.write(packet(fakeJpeg(400, 800, 1)))
    await vi.waitFor(() => expect(service.status(id)?.state).toBe('live'))
    old.end()
    await vi.waitFor(() => expect(service.status(id)?.state).toBe('reconnecting'))
    await service.input(id, { type: 'button', name: 'home' })
    next.write(packet(fakeJpeg(800, 400, 2)))
    await vi.waitFor(() => expect(service.status(id)).toMatchObject({ state: 'live', width: 800, height: 400 }), {
      timeout: 3000,
    })
    expect(v.frames.map((f) => frameOf(f).width)).toEqual([400, 800])
    expect(tools.run.mock.calls.some(([, args]) => args.includes('button') || args.includes('bootstatus'))).toBe(false)
    expect(tools.launch.mock.calls.map(([, args]) => args[2])).toEqual([udid, udid])
  },
)

test.runIf(process.platform === 'darwin')(
  'stalled video times out and never boots a stopped simulator on retry',
  async () => {
    vi.useFakeTimers()
    try {
      const stream = new PassThrough()
      tools.launch.mockReturnValue(stream)
      const id = await service.open('local', 'ios:' + udid, false)
      const v = fakeViewer()
      v.viewer.h264 = false
      service.attachViewer(id, v.viewer)
      stream.write(packet(fakeJpeg(400, 800, 1)))
      await vi.waitFor(() => expect(service.status(id)?.state).toBe('live'))
      tools.run.mockResolvedValue(
        JSON.stringify({
          devices: {
            'com.apple.CoreSimulator.SimRuntime.iOS-18-0': [
              { udid, name: 'Example', state: 'Shutdown', isAvailable: true },
            ],
          },
        }),
      )
      await vi.advanceTimersByTimeAsync(16000)
      expect(service.status(id)?.state).toBe('reconnecting')
      await vi.advanceTimersByTimeAsync(30000)
      expect(service.status(id)?.state).toBe('disconnected')
      expect(tools.launch).toHaveBeenCalledTimes(1)
      expect(tools.run.mock.calls.some(([, args]) => args.includes('bootstatus'))).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  },
)

const codecAvailable =
  process.platform === 'darwin' &&
  spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout?.includes('libx264')
test.runIf(codecAvailable)(
  'decodes a real local H.264 stream, replays to late viewers and falls back per viewer',
  async () => {
    const jpeg = execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=blue:size=96x64',
      '-frames:v',
      '1',
      '-c:v',
      'mjpeg',
      '-f',
      'image2pipe',
      'pipe:1',
    ])
    const stream = new PassThrough()
    tools.launch.mockReturnValue(stream)
    const id = await service.open('local', 'ios:' + udid, false)
    const h = fakeViewer(),
      j = fakeViewer()
    j.viewer.h264 = false
    service.attachViewer(id, h.viewer)
    service.attachViewer(id, j.viewer)
    const timer = setInterval(() => stream.write(packet(jpeg)), 40)
    try {
      await vi.waitFor(() => expect(h.frames.some((f) => frameOf(f).kind === 4)).toBe(true), { timeout: 6000 })
      expect(j.frames.every((f) => frameOf(f).kind === 1)).toBe(true)
      const late = fakeViewer()
      service.attachViewer(id, late.viewer)
      const frames = late.frames.map(frameOf)
      expect(frames.map((f) => f.kind).slice(0, 2)).toEqual([2, 3])
      const raw = execFileSync(
        'ffmpeg',
        [
          '-loglevel',
          'error',
          '-f',
          'h264',
          '-i',
          'pipe:0',
          '-frames:v',
          '1',
          '-pix_fmt',
          'rgb24',
          '-f',
          'rawvideo',
          'pipe:1',
        ],
        { input: Buffer.concat(frames.map((f) => f.data)) },
      )
      expect(raw.length).toBe(96 * 64 * 3)
      expect(raw[2]).toBeGreaterThan(240)
      service.want(id, late.viewer, 'jpeg')
      expect(frameOf(late.frames.at(-1)!).kind).toBe(1)
      h.frames.length = 0
      service.want(id, h.viewer, 'key')
      await vi.waitFor(() => expect(h.frames.map((f) => frameOf(f).kind)).toContain(3), { timeout: 6000 })
      expect(frameOf(late.frames.at(-1)!).kind).toBe(1)
    } finally {
      clearInterval(timer)
    }
  },
  16000,
)
