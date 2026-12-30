import { decodeDeviceFrame, type DeviceStatus } from '@pitter/protocol'
import type { DeviceViewer } from '../src/devices/device-session.js'
export const frameOf = (b: Uint8Array) => decodeDeviceFrame(new Uint8Array(b).buffer)
export function fakeViewer() {
  const v = {
    buffered: 0,
    statuses: [] as DeviceStatus[],
    frames: [] as Uint8Array[],
    viewer: undefined as unknown as DeviceViewer,
  }
  v.viewer = {
    status: (s) => void v.statuses.push(s),
    frame: (b) => void v.frames.push(b),
    bufferedAmount: () => v.buffered,
    h264: true,
  }
  return v
}

/** A small fake JPEG with the width and height in SOF0. tag tells them apart. */
export function fakeJpeg(w: number, h: number, tag: number, pad = 0): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.from([0xff, 0xe0, 0x00, 0x04, tag, 0x00]),
    Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03]),
    Buffer.alloc(12 + pad, tag),
    Buffer.from([0xff, 0xd9]),
  ])
}

export async function until<T>(get: () => T | undefined | false, what = 'the condition', ms = 2000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = get()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}
