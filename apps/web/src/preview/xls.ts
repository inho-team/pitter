import { requireSafe } from '@pitter/protocol/office-zip'
import { builder } from './grid.js'

// Read only the BIFF8 workbook stream. Never follow directory links, load
// embedded objects or evaluate formulas. All sector chains have finite budgets.
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
const wide = new TextDecoder('utf-16le')
function workbook(bytes: Uint8Array) {
  const file = view(bytes)
  const u32 = (at: number) => file.getUint32(at, true)
  requireSafe(file.getBigUint64(0) === 0xd0cf11e0a1b11ae1n)
  const unit = 2 ** file.getUint16(30, true)
  requireSafe((unit === 512 || unit === 4096) && file.getUint16(32, true) === 6)
  const fat: number[] = []
  const sector = (id: number) => {
    requireSafe((id + 2) * unit <= bytes.length)
    return bytes.subarray((id + 1) * unit, (id + 2) * unit)
  }
  requireSafe(u32(44) <= 109)
  for (let i = 0; i < u32(44); i++) {
    const block = view(sector(u32(76 + i * 4)))
    for (let j = 0; j < unit; j += 4) fat.push(block.getUint32(j, true))
  }
  function chain(id: number, size: number, mini?: { fat: DataView; root: Uint8Array }) {
    requireSafe(size <= bytes.length)
    const output = new Uint8Array(size)
    const seen = new Set<number>()
    let at = 0
    while (id !== 0xfffffffe && at < size) {
      requireSafe(!seen.has(id))
      seen.add(id)
      const block = mini ? mini.root.subarray(id * 64, id * 64 + 64) : sector(id)
      requireSafe(block.length > 0)
      output.set(block.subarray(0, size - at), at)
      at += block.length
      id = mini ? mini.fat.getUint32(id * 4, true) : fat[id]!
    }
    return output.subarray(0, at)
  }
  const dir = chain(u32(48), bytes.length)
  const entries = view(dir)
  const field = (at: number) => entries.getUint32(at, true)
  for (let i = 128; i + 128 <= dir.length; i += 128) {
    if (dir[i + 66] !== 2 || !/^Workbook\0|^Book\0/.test(wide.decode(dir.subarray(i, i + 64)))) continue
    const size = field(i + 120)
    if (size >= 4096) return chain(field(i + 116), size)
    const mini = { fat: view(chain(u32(60), u32(64) * unit)), root: chain(field(116), field(120)) }
    return chain(field(i + 116), size, mini)
  }
  throw new Error('missing_workbook')
}

function rk(n: number) {
  const v = new DataView(new ArrayBuffer(8))
  v.setInt32(4, n & ~3, true)
  return (n & 2 ? n >> 2 : v.getFloat64(0, true)) / (n & 1 ? 100 : 1)
}
function label(data: Uint8Array, at: number, count: number, unicode: boolean) {
  const end = at + count * (unicode ? 2 : 1)
  requireSafe(end <= data.length)
  const bytes = data.subarray(at, end)
  return unicode ? wide.decode(bytes) : Array.from(bytes, (b) => String.fromCharCode(b)).join('')
}

function strings(data: Uint8Array) {
  const v = view(data),
    values: string[] = []
  let at = 8
  for (let i = 0; i < v.getUint32(4, true); i++) {
    const length = v.getUint16(at, true),
      flags = data[at + 2]!
    at += 3
    const runs = flags & 8 ? v.getUint16(at, true) : 0
    if (flags & 8) at += 2
    const extra = flags & 4 ? v.getUint32(at, true) : 0
    if (flags & 4) at += 4
    values.push(label(data, at, length, !!(flags & 1)))
    at += length * (flags & 1 ? 2 : 1) + runs * 4 + extra
  }
  return values
}

export function xls(bytes: Uint8Array) {
  const data = workbook(bytes)
  const book = builder(),
    names = new Map<number, string>()
  let target: ReturnType<typeof book.add> | undefined
  let shared: string[] = []
  const file = view(data)
  for (let at = 0; at + 4 <= data.length;) {
    const type = file.getUint16(at, true),
      length = file.getUint16(at + 2, true)
    if (type === 0 && length === 0) break
    requireSafe(at + 4 + length <= data.length)
    const record = data.subarray(at + 4, at + 4 + length)
    const v = view(record)
    if (type === 0x2f) throw new Error('encrypted')
    if (type === 0x85 && record[5] === 0)
      names.set(v.getUint32(0, true), label(record, 8, record[6]!, !!(record[7]! & 1)))
    if (type === 0xfc) shared = strings(record)
    if (type === 0x809) target = names.has(at) ? book.add(names.get(at)!) : undefined
    if (target) readCell(target, record, type, shared)
    at += 4 + length
  }
  requireSafe(book.sheets.length)
  return book.sheets
}

function readCell(
  target: ReturnType<ReturnType<typeof builder>['add']>,
  record: Uint8Array,
  type: number,
  shared: string[],
) {
  const v = view(record)
  const length = record.length
  const word = (offset: number) => v.getUint16(offset, true)
  const put = (value: unknown) => target.put(word(0), word(2), String(value))
  switch (type) {
    case 0xfd:
      put(shared[v.getUint32(6, true)] ?? '')
      break
    case 0x203:
      put(v.getFloat64(6, true))
      break
    case 0x27e:
      put(rk(v.getInt32(6, true)))
      break
    case 0xbd:
      for (let pos = 4; pos + 6 <= length - 2; pos += 6)
        target.put(word(0), word(2) + (pos - 4) / 6, String(rk(v.getInt32(pos + 2, true))))
      break
    case 0x205:
      put(Boolean(record[6]))
      break
    case 0x204:
      put(label(record, 9, word(6), !!record[8]))
      break
    case 6:
      if (word(12) !== 65535) put(v.getFloat64(6, true))
      else target.sheet.partial = true
      break
  }
}
