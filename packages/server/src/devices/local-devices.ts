import { setTimeout as sleep } from 'node:timers/promises'
import type { DeviceListResponse, EmulatorDeviceSummary } from '@pitter/protocol'
import { DeviceError, DeviceNotRunning, type Platform } from './device-errors.js'
import { LogError } from './logs.js'
import { boot, run } from './local-tools.js'

const emulated = (serial: string) => /^emulator-\d+$/.test(serial)
async function connected(signal?: AbortSignal) {
  const output = await run('adb', ['devices', '-l'], signal)
  const phones = output.split(/\r?\n/).flatMap((line) => {
    const match = /^(\S+)\s+device(?:\s|$)/.exec(line)
    if (!match) return []
    const serial = match[1]!
    const model = /\bmodel:(\S+)/.exec(line)?.[1]?.replaceAll('_', ' ')
    return [{ serial, model }]
  })
  return await Promise.all(
    phones.map(async ({ serial, model }) => {
      const name = emulated(serial)
        ? await run('adb', ['-s', serial, 'emu', 'avd', 'name'], signal).catch(() => '')
        : ''
      const avd = name.split(/\r?\n/)[0]?.trim()
      return { serial, model, avd }
    }),
  )
}
const avds = async (signal?: AbortSignal) =>
  (await run('emulator', ['-list-avds'], signal).catch(() => ''))
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => /^[a-zA-Z0-9_][\w.-]*$/.test(s))

async function androidDevices(hostId: string): Promise<EmulatorDeviceSummary[]> {
  const [names, devices] = await Promise.all([avds(), connected()])
  const result = new Map<string, EmulatorDeviceSummary>()
  for (const name of names)
    result.set(name, { hostId, id: 'android:' + name, name, state: 'shutdown', platform: 'android', avd: true })
  for (const { serial, model, avd } of devices) {
    const id = avd || serial
    result.set(id, {
      hostId,
      id: 'android:' + id,
      name: avd || model || serial,
      platform: 'android',
      state: 'booted',
      ...(avd ? { avd: true } : {}),
      ...(!emulated(serial) ? { physical: true } : {}),
    })
  }
  return [...result.values()]
}

type Simulator = { udid: string; name: string; state: string; isAvailable: boolean; lastBootedAt?: string }
async function simulators(hostId: string, signal?: AbortSignal): Promise<EmulatorDeviceSummary[]> {
  if (process.platform !== 'darwin') throw new DeviceNotRunning()
  const raw = await run('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], signal)
  const { devices } = JSON.parse(raw) as { devices: Record<string, Simulator[]> }
  return Object.entries(devices).flatMap(([runtime, items]) => {
    const version = runtime.split('.iOS-')[1]
    if (!version) return []
    return items
      .filter((d) => d.isAvailable && /^[a-f0-9-]{36}$/i.test(d.udid))
      .map((d): EmulatorDeviceSummary => ({
        hostId,
        id: 'ios:' + d.udid,
        platform: 'ios',
        name: d.name,
        os: 'iOS ' + version.replaceAll('-', '.'),
        state: d.state === 'Booted' ? 'booted' : d.state === 'Booting' ? 'booting' : 'shutdown',
        ...(d.lastBootedAt ? { lastUsedAt: d.lastBootedAt } : {}),
      }))
  })
}

export async function listLocal(hostId: string): Promise<DeviceListResponse> {
  const [ios, android] = await Promise.all([
    simulators(hostId).catch(() => undefined),
    androidDevices(hostId).catch(() => undefined),
  ])
  const controls =
    ios &&
    (await run('axe', ['stream-video', '--help']).then(
      () => true,
      () => false,
    ))
  return {
    devices: [...(controls && ios ? ios : []), ...(android ?? [])],
    ios:
      controls === false
        ? { available: false, message: 'Install AXe to control iOS simulators on this Mac.' }
        : { available: !!controls },
    android: { available: !!android },
  }
}

async function serialFor(id: string, signal?: AbortSignal) {
  return (await connected(signal)).find((d) => d.serial === id || d.avd === id)?.serial
}

export async function androidSerial(id: string, signal: AbortSignal) {
  const deadline = Date.now() + 180_000
  let serial = await serialFor(id, signal)
  if (!serial) {
    if (!(await avds(signal)).includes(id)) throw new DeviceNotRunning()
    signal.throwIfAborted()
    await boot(id)
  }
  while (Date.now() < deadline) {
    signal.throwIfAborted()
    serial ??= await serialFor(id, signal)
    if (serial) {
      const ready = await run('adb', ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], signal).catch(() => '')
      if (ready.trim() === '1') return { serial, physical: !emulated(serial) }
    }
    await sleep(1000, undefined, { signal })
  }
  throw new DeviceError('boot_timeout')
}

export async function simulator(id: string, signal?: AbortSignal) {
  const target = (await simulators('', signal)).find((d) => d.id === 'ios:' + id)
  if (!target) throw new DeviceNotRunning()
  return target
}

export async function shutdownLocal(platform: Platform, id: string) {
  try {
    if (platform === 'ios') {
      await simulator(id)
      await run('xcrun', ['simctl', 'shutdown', id])
      return
    }
    const serial = await serialFor(id)
    if (!serial) throw new DeviceNotRunning()
    if (!emulated(serial)) throw new DeviceError('physical_device')
    await run('adb', ['-s', serial, 'emu', 'kill'])
  } catch (e) {
    if (e instanceof DeviceError || e instanceof DeviceNotRunning) throw e
    throw new DeviceNotRunning()
  }
}

export async function localLogcat(device: string, lines: number) {
  try {
    const serial = await serialFor(device)
    if (!serial) throw new DeviceNotRunning()
    const text = await run('adb', ['-s', serial, 'logcat', '-d', '-v', 'threadtime', '-t', String(lines)])
    return text.split(/\r?\n/).flatMap((line) => {
      const m = /^(\d\d-\d\d \d\d:\d\d:\d\d\.\d+)\s+\d+\s+\d+\s+([A-Z])\s+([^:]+): (.*)$/.exec(line)
      return m ? [{ timestamp: m[1]!, level: m[2]!, tag: m[3]!.trim(), message: m[4]! }] : []
    })
  } catch {
    throw new LogError(new DeviceNotRunning().message)
  }
}
