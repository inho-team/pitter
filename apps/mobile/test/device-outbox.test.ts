import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { deviceOutbox } from '../src/state/device-outbox'
import { Live } from '../src/state/live'
import { Outbox, TemporaryUploadError } from '../src/state/outbox'

const { disk, uploaded } = vi.hoisted(() => ({ disk: new Map<string, Buffer>(), uploaded: vi.fn() }))
vi.mock('expo-file-system', () => {
  class File {
    path: string
    constructor(from: string | File, name?: string) {
      this.path = [from instanceof File ? from.path : from, name].filter(Boolean).join('/')
    }
    get name() {
      return this.path.split('/').at(-1)
    }
    get exists() {
      return disk.has(this.path)
    }
    get size() {
      return this.bytesSync().length
    }
    create() {
      disk.set(this.path, Buffer.alloc(0))
    }
    delete() {
      disk.delete(this.path)
    }
    bytesSync() {
      return disk.get(this.path)!
    }
    open() {
      let at = 0
      return {
        readBytesSync: (n: number) => this.bytesSync().subarray(at, (at += n)),
        writeBytesSync: (b: Uint8Array) => disk.set(this.path, Buffer.concat([this.bytesSync(), b])),
        close() {},
      }
    }
    async upload(uri: string, options: { onProgress: (p: { bytesSent: number }) => void }) {
      const result = await uploaded(uri, this.bytesSync())
      options.onProgress({ bytesSent: this.size })
      return result ?? { status: 200, body: '{"id":"held"}' }
    }
  }
  class Directory extends File {
    list() {
      return [...disk.keys()].filter((k) => k.startsWith(this.path + '/')).map((k) => new File(k))
    }
    delete() {
      for (const f of this.list()) f.delete()
      super.delete()
    }
  }
  return {
    File,
    Directory,
    Paths: { document: 'private', cache: 'cache' },
    FileMode: { WriteOnly: 'w', ReadOnly: 'r' },
  }
})
vi.mock('../src/state/device-storage', () => ({
  deviceStorage: {
    writeOutbox: (b: Buffer) => disk.set('private/outbox/index', b),
    seal(scope: string, label: string, data: Buffer) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(scope).digest(), iv)
      cipher.setAAD(Buffer.from(label))
      return Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()])
    },
    unseal(scope: string, label: string, data: Buffer) {
      const cipher = createDecipheriv('aes-256-gcm', createHash('sha256').update(scope).digest(), data.subarray(0, 12))
      cipher.setAAD(Buffer.from(label))
      cipher.setAuthTag(data.subarray(-16))
      return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()])
    },
  },
}))

test('sealed manifest and chunks bind to server and registration, survive picker eviction and clear on removal', async () => {
  const c = { origin: 'https://unit.invalid', token: 'secret-token', deviceName: 'phone' }
  const box = new Outbox(new Live())
  box.start(deviceOutbox(c))
  const paste = 'private text'.repeat(50000)
  disk.set('picker', Buffer.from('private bytes'))
  box.add({ hostId: 'host', sessionId: 's' }, 'private message', [
    { name: 'photo', key: 'a', uri: 'picker', size: 1 },
    { name: 'long.txt', key: 'b', paste: { text: paste, at: 0 } },
  ])
  disk.delete('picker')
  box.stop()
  for (const b of disk.values()) {
    expect(b.includes('private')).toBe(false)
    expect(b.includes(c.token)).toBe(false)
  }
  for (const other of [
    { ...c, origin: 'https://other.invalid' },
    { ...c, token: 'other' },
  ]) {
    box.start(deviceOutbox(other))
    expect(box.problem).toBe(true)
    expect(box.list).toEqual([])
  }
  const store = deviceOutbox(c)
  box.start(store)
  expect(box.list[0]?.text).toBe('private message')
  const [photo, long] = box.list[0]!.files
  expect(photo!.size).toBe(13)
  const progress = vi.fn()
  for (const f of [photo!, long!]) await store.upload(f, new AbortController().signal, progress)
  expect(uploaded.mock.calls.map((call) => call[1].toString())).toEqual(['private bytes', paste])
  expect(progress).toHaveBeenLastCalledWith(paste.length)
  expect([...disk.keys()].filter((k) => k.startsWith('cache/'))).toEqual(['cache/outbox-upload'])
  const blob = disk.get('private/outbox/' + long!.key)!
  blob[0] = blob[0]! ^ 1
  await expect(store.upload(long!, new AbortController().signal, progress)).rejects.toThrow()
  expect(uploaded).toHaveBeenCalledTimes(2)
  box.stop(true)
  expect(disk.size).toBe(0)
})

test.each([408, 502, 403, 413, 'network'])('classifies upload failure %s before posting', async (status) => {
  const store = deviceOutbox({ origin: 'https://unit.invalid', token: 'unit', deviceName: 'phone' })
  const box = new Outbox(new Live())
  box.start(store)
  try {
    disk.set('picker', Buffer.from('photo'))
    box.add({ hostId: 'h', sessionId: 's' }, 'message', [{ name: 'photo', key: 'k', uri: 'picker', size: 5 }])
    if (status === 'network') uploaded.mockRejectedValueOnce(new Error('connection lost'))
    else uploaded.mockResolvedValueOnce({ status, body: '' })
    const send = store.upload(box.list[0]!.files[0]!, new AbortController().signal, vi.fn())
    if (status === 408 || status === 502 || status === 'network')
      await expect(send).rejects.toBeInstanceOf(TemporaryUploadError)
    else await expect(send).rejects.toThrow('upload_failed')
  } finally {
    box.stop(true)
    disk.delete('picker')
  }
})
