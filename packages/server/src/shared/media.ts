/** One range from a Range header. last is a byte count from the end. Without it, the whole file. */
export function byteRange(
  header: string | undefined,
): { start?: number; end?: number; last?: number } | 'bad' | undefined {
  if (header === undefined) return undefined
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return 'bad'
  const [a, b] = [Number(m[1]), Number(m[2])]
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return 'bad'
  if (m[1] === '') return b > 0 ? { last: b } : 'bad'
  if (m[2] === '') return { start: a }
  return b >= a ? { start: a, end: b } : 'bad'
}

export { mediaType } from '@pitter/protocol'
