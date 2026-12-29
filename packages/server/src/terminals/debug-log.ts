import { isAbsolute, relative, resolve, sep } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { DebugLine, DebugBreakpoint } from '@pitter/protocol'
import { redact } from './debug-redact.js'

function location(root: string, text: string): DebugBreakpoint | undefined {
  const match =
    /File "([^"]+)", line (\d+)/.exec(text) ?? /(?:^|[\s(])(?:file:\/\/)?([^\s()]+?\.[a-z0-9]+)[:(](\d+)/i.exec(text)
  if (!match?.[1]) return
  const line = Number(match[2])
  const file = relative(root, resolve(root, match[1])).split(sep).join('/')
  if (!file || file.startsWith('../') || isAbsolute(file) || !line || line > 10000000) return
  return { file, line }
}

type Channel = DebugLine['channel']
const limit = 4096
const capacity = 500

export class DebugLog {
  private lines: DebugLine[] = []
  private seq = 0
  private streams = { stdout: { tail: '', pem: false }, stderr: { tail: '', pem: false } }

  constructor(private root: string) {}

  write(channel: Channel, text: string) {
    const stream = this.streams[channel]
    const parts = text.split('\n')
    const last = parts.pop()!
    for (const part of parts) {
      this.append(channel, stream.tail + part)
      stream.tail = ''
    }
    stream.tail = (stream.tail + last).slice(0, limit + 1)
  }

  finish() {
    for (const channel of ['stdout', 'stderr'] as const) {
      if (this.streams[channel].tail) this.write(channel, '\n')
    }
  }

  private append(channel: Channel, raw: string) {
    const stream = this.streams[channel]
    const clean = stripVTControlCharacters(raw).replace(/\r$/, '')
    if (/-----BEGIN [^-]*PRIVATE KEY-----/i.test(clean)) stream.pem = true
    const text = stream.pem || raw.length > limit ? '[redacted]' : redact(clean)
    if (/-----END [^-]*PRIVATE KEY-----/i.test(clean)) stream.pem = false
    this.lines.push({
      seq: ++this.seq,
      at: new Date().toISOString(),
      channel,
      text,
      location: location(this.root, text),
    })
    if (this.lines.length > capacity) this.lines.shift()
  }

  read(after: number) {
    const gap = (this.lines[0]?.seq ?? 1) > after + 1
    return { lines: this.lines.filter((line) => line.seq > after), gap }
  }
}
