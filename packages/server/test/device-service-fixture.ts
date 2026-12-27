import { decodeDeviceFrame } from '@pitter/protocol'
import { afterEach, vi } from 'vitest'
import { DeviceService } from '../src/devices/devices.js'
import { deviceFakes, fakeServeSim, fakeViewer } from './device-fakes.js'

const conn = { endpoint: 'ws://fake' } as never
export const BOOT_MESSAGE = 'Start the emulator in orca on that device'

export const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const c of cleanup.splice(0)) await c()
})

export function service(extra: { scrcpyJarPath?: string; log?: (line: string) => void } = {}) {
  const f = deviceFakes()
  const svc = new DeviceService({ deps: f.deps, connection: () => conn, log: () => {}, ...extra })
  cleanup.push(async () => svc.closeAll())
  return { f, svc }
}

/** One running AVD (emulator-5554 = Pixel_9). */
export function bootedAndroid(f: ReturnType<typeof deviceFakes>) {
  f.state.devices = [{ backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'shutdown' }]
  f.state.adbDevices = [{ serial: 'emulator-5554', state: 'device' }]
  f.state.avdNames = { 'emulator-5554': 'Pixel_9' }
}

export async function ios() {
  const { f, svc } = service()
  const sim = await fakeServeSim()
  cleanup.unshift(sim.close)
  f.state.openPort = sim.openPort
  f.state.attach = async (p) => sim.attach(p.device)
  return { f, svc, sim }
}

export const frameOf = (b: Uint8Array) => decodeDeviceFrame(new Uint8Array(b).buffer)
export const lastStatus = (v: ReturnType<typeof fakeViewer>) => v.statuses.at(-1)
