import { Directory, File, FileMode, Paths } from 'expo-file-system'
import { utf8Bytes } from '@pitter/protocol'
import { chat, type Credentials } from '../connection/api'
import { heldId, type Picked } from './attach'
import { deviceStorage } from './device-storage'
import { TemporaryUploadError, type Letter, type OutboxStore, type SavedFile } from './outbox'

const chunk = 512 * 1024
const overhead = 12 + 16 // AES-GCM nonce and tag
const folder = new Directory(Paths.document, 'outbox')
const scratch = new Directory(Paths.cache, 'outbox-upload')
const index = new File(folder, 'index')
const blob = (key: string) => new File(folder, key)
const remove = (file: File | Directory) => {
  try {
    if (file.exists) file.delete()
  } catch {
    /* Retry orphan cleanup at startup. */
  }
}

export function clearOutbox() {
  remove(scratch)
  remove(folder)
}

// Bind every chunk to the registration, file, length and offset. No picker
// paths or credentials go into the manifest. Only encrypted files survive.
export function deviceOutbox(c: Credentials): OutboxStore {
  const scope = JSON.stringify(['pitter.outbox.v1', c.origin, c.token])
  const source = chat(fetch, c)
  const encoder = new TextEncoder()
  return {
    read() {
      remove(scratch)
      if (!folder.exists) folder.create()
      const contents = folder.list()
      const list: Letter[] = contents.some((f) => f.name === 'index')
        ? JSON.parse(new TextDecoder().decode(deviceStorage.unseal(scope, 'index', index.bytesSync())))
        : []
      const keep = new Set(['index', ...list.flatMap((m) => m.files.map((f) => f.key))])
      for (const file of contents) if (!keep.has(file.name)) remove(file)
      return list
    },
    write(list) {
      deviceStorage.writeOutbox(deviceStorage.seal(scope, 'index', encoder.encode(JSON.stringify(list))))
    },
    size: (p) => (p.paste ? utf8Bytes(p.paste.text) : new File(p.uri).size),
    save(key, p, size) {
      save(scope, key, p, size)
    },
    remove: (key) => remove(blob(key)),
    clear: clearOutbox,
    async upload(f, signal, progress) {
      if (!scratch.exists) scratch.create()
      const temp = new File(scratch, f.key)
      try {
        unpack(scope, f, temp)
        const { uri, headers } = source.hold(f.name)
        const r = await temp
          .upload(uri, { headers, signal, onProgress: (p) => progress(p.bytesSent) })
          .catch((error: unknown) => {
            if (signal.aborted) throw error
            throw new TemporaryUploadError()
          })
        if (r.status === 408 || (r.status >= 500 && r.status < 600)) throw new TemporaryUploadError()
        const held = heldId(r.status, r.body)
        if ('why' in held) throw new Error('upload_failed')
        return held.id
      } finally {
        remove(temp)
      }
    },
  }
}

function save(scope: string, key: string, p: Picked, size: number) {
  const file = blob(key)
  file.create()
  const out = file.open(FileMode.WriteOnly)
  try {
    const input = p.paste ? undefined : new File(p.uri).open(FileMode.ReadOnly)
    try {
      const bytes = p.paste ? new TextEncoder().encode(p.paste.text) : undefined
      for (let offset = 0; offset < size; offset += chunk) {
        const n = Math.min(chunk, size - offset)
        const part = bytes ? bytes.slice(offset, offset + n) : input!.readBytesSync(n)
        if (part.length !== n) throw new Error('attachment_incomplete')
        out.writeBytesSync(deviceStorage.seal(scope, [key, size, offset].join('/'), part))
      }
      if (input && input.readBytesSync(1).length) throw new Error('attachment_changed')
    } finally {
      input?.close()
    }
  } finally {
    out.close()
  }
}

function unpack(scope: string, f: SavedFile, temp: File) {
  temp.create()
  const input = blob(f.key).open(FileMode.ReadOnly)
  try {
    const out = temp.open(FileMode.WriteOnly)
    try {
      for (let offset = 0; offset < f.size; offset += chunk) {
        const n = Math.min(chunk, f.size - offset)
        const bytes = input.readBytesSync(n + overhead)
        if (bytes.length !== n + overhead) throw new Error('attachment_incomplete')
        out.writeBytesSync(deviceStorage.unseal(scope, [f.key, f.size, offset].join('/'), bytes))
      }
    } finally {
      out.close()
    }
  } finally {
    input.close()
  }
}
