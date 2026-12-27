import { OFFICE_LIMIT } from './preview.js'

export function requireSafe(ok: unknown): asserts ok {
  if (!ok) throw new Error('Unsupported or oversized document')
}

// Do not trust sizes in the directory. Stop inflation at the advertised size,
// even for an entry with a data descriptor or a forged uncompressed length.
async function inflate(data: Uint8Array<ArrayBuffer>, size: number) {
  const reader = new Response(data).body!.pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const bytes = new Uint8Array(size)
  let offset = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      requireSafe(value.length <= size - offset)
      bytes.set(value, offset)
      offset += value.length
    }
    requireSafe(offset === size)
    return bytes
  } finally {
    await reader.cancel()
  }
}

function directory(bytes: Uint8Array<ArrayBuffer>, utf8: TextDecoder) {
  requireSafe(bytes.length <= OFFICE_LIMIT)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const word = (n: number) => view.getUint16(n, true)
  const dword = (n: number) => view.getUint32(n, true)
  let end = bytes.length - 22
  while (end >= Math.max(0, bytes.length - 65557) && dword(end) !== 0x06054b50) end--
  requireSafe(end >= 0 && dword(end) === 0x06054b50 && end + 22 + word(end + 20) === bytes.length)
  const count = word(end + 10)
  let pos = dword(end + 16)
  requireSafe(count > 0 && count <= 2048 && pos + dword(end + 12) === end)
  let total = 0,
    packed = 0
  const entries = new Map<string, { method: number; size: number; data: Uint8Array<ArrayBuffer> }>()
  for (let i = 0; i < count; i++) {
    requireSafe(dword(pos) === 0x02014b50 && !(word(pos + 8) & 1))
    const method = word(pos + 10),
      length = dword(pos + 20),
      size = dword(pos + 24),
      local = dword(pos + 42)
    total += size
    packed += length
    requireSafe(total <= 100 * 1024 * 1024 && packed <= bytes.length && size <= length * 200)
    const name = utf8.decode(bytes.subarray(pos + 46, pos + 46 + word(pos + 28)))
    requireSafe(
      name.length <= 512 &&
        !/[\\:\0]/.test(name) &&
        name
          .replace(/\/$/, '')
          .split('/')
          .every((p) => p && p !== '.' && p !== '..'),
    )
    requireSafe(!entries.has(name) && (method === 8 || (method === 0 && length === size)))
    requireSafe(dword(local) === 0x04034b50 && word(local + 8) === method && !(word(local + 6) & 1))
    const after = local + 30 + word(local + 26)
    requireSafe(utf8.decode(bytes.subarray(local + 30, after)) === name)
    const start = after + word(local + 28)
    requireSafe(start + length <= dword(end + 16))
    entries.set(name, { method, size, data: bytes.subarray(start, start + length) })
    pos += 46 + word(pos + 28) + word(pos + 30) + word(pos + 32)
  }
  requireSafe(pos === end)
  return entries
}

const useful =
  /^(?:word\/document\.xml|word\/_rels\/document\.xml\.rels|ppt\/presentation\.xml|ppt\/_rels\/presentation\.xml\.rels|ppt\/slides\/(?:_rels\/)?slide\d+\.xml(?:\.rels)?|Contents\/section\d+\.xml|content\.hpf|Contents\/content\.hpf|xl\/(?:workbook|sharedStrings|worksheets\/sheet\d+)\.xml|xl\/_rels\/workbook\.xml\.rels|(?:word\/media|ppt\/media|BinData)\/[^/]+\.(?:png|jpe?g|gif|webp))$/i

export async function officeParts(bytes: Uint8Array<ArrayBuffer>, signal?: AbortSignal) {
  const utf8 = new TextDecoder('utf-8', { fatal: true })
  const parts = new Map<string, Uint8Array<ArrayBuffer>>()
  let xmlBytes = 0
  for (const [name, entry] of directory(bytes, utf8)) {
    signal?.throwIfAborted()
    if (!useful.test(name)) continue
    const xml = /\.(xml|rels|hpf)$/i.test(name)
    requireSafe(entry.size <= 16 * 1024 * 1024)
    if (xml) requireSafe((xmlBytes += entry.size) <= 32 * 1024 * 1024)
    const data = entry.method === 0 ? entry.data : await inflate(entry.data, entry.size)
    if (xml) requireSafe(!/<!\s*(?:DOCTYPE|ENTITY)|\0/i.test(utf8.decode(data)))
    parts.set(name, data)
  }
  return parts
}
