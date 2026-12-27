import type xterm from '@xterm/headless'
import type { History } from './protocol.js'

type Terminal = InstanceType<typeof xterm.Terminal>
const MAX_BYTES = 5 * 1024 * 1024
const MAX_LINES = 10000

/** Compare logical lines, never JS character offsets into a double-width cell. */
function page(term: Terminal) {
  const buffer = term.buffer.active
  const lines: string[] = []
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i)
    if (!line) continue
    const text = line.translateToString(true)
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text
    else lines.push(text)
  }
  while (lines.at(-1) === '') lines.pop()
  return lines
}

/** Longest suffix of the previous page matching the next prefix, linear even for blank pages. */
function overlap(previous: string[], next: string[]) {
  if (!next.length) return 0
  const n = next.length
  const sequence = [...next, undefined, ...previous.slice(-n)]
  const prefix = [0]
  for (let i = 1; i < sequence.length; i++) {
    let j = prefix[i - 1]!
    while (j > 0 && sequence[i] !== sequence[j]) j = prefix[j - 1]!
    prefix.push(j + Number(sequence[i] === sequence[j]))
  }
  return prefix.at(-1)!
}

/** Observe before xterm discards rows. No input, synthetic scrolling or parser interception. */
export class ScreenHistory {
  private readonly lines: string[] = []
  private normal: string[] = []
  private reverse = false
  private windowStart = 0
  private bytes = 0
  private limited = false
  constructor(private readonly term: Terminal) {
    const { parser } = term
    for (const final of ['h', 'l'])
      parser.registerCsiHandler({ prefix: '?', final }, (params) => {
        if (params.some((p) => p === 1049 || p === 1047 || p === 47)) this.capture()
        return false
      })
    for (const final of ['J', 'S', 'T', 'H', 'f', 'r'])
      parser.registerCsiHandler({ final }, (params) => {
        const position = final === 'H' || final === 'f'
        if (position && (this.reverse || Number(params[0]) > 1 || Number(params[1]) > 1)) return false
        this.beforeChange()
        this.reverse = final === 'T' && term.buffer.active.type === 'alternate'
        return false
      })
    // The normal buffer already keeps scrollback. Avoid a JS callback for every line in bulk output.
    let scrolling: xterm.IDisposable | undefined
    term.buffer.onBufferChange((buffer) => {
      scrolling?.dispose()
      if (buffer.type === 'alternate')
        scrolling = term.onLineFeed(() => {
          if (buffer.cursorY === term.rows - 1) this.capture()
        })
    })
  }

  beforeChange() {
    if (this.term.buffer.active.type === 'alternate') this.capture()
  }

  private additions() {
    const current = page(this.term)
    const normal = this.term.buffer.active.type === 'normal'
    const at = this.lines.length
    if (!normal && this.reverse) {
      const previous = this.lines.slice(this.windowStart)
      const shared = overlap(current, previous)
      if (shared) return { current, normal, at: this.windowStart, extra: current.slice(0, current.length - shared) }
    }
    const skip = overlap(normal ? this.normal : this.lines, current)
    return { current, normal, at, extra: current.slice(skip) }
  }

  private capture() {
    const { current, normal, at, extra } = this.additions()
    if (normal) this.normal = current
    this.lines.splice(at, 0, ...extra)
    this.windowStart = this.reverse ? at : Math.max(0, this.lines.length - current.length)
    this.reverse = false
    for (const line of extra) this.bytes += Buffer.byteLength(line) + 1
    while (this.lines.length > MAX_LINES || this.bytes > MAX_BYTES) {
      this.limited = true
      this.windowStart = Math.max(0, this.windowStart - 1)
      this.bytes -= Buffer.byteLength(this.lines.shift()!) + 1
    }
  }

  read(limit: number): History {
    const { at, extra } = this.additions()
    const all = this.lines.slice()
    all.splice(at, 0, ...extra)
    let bytes = 0
    let from = all.length
    while (from > 0 && all.length - from < limit) {
      bytes += Buffer.byteLength(all[from - 1]!) + 1
      if (bytes > MAX_BYTES) break
      from--
    }
    return { lines: all.slice(from), limited: this.limited || from > 0 }
  }
}
