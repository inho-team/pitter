import type { ChildProcessWithoutNullStreams } from 'node:child_process'

export type Body = {
  category?: string
  output?: string
  exitCode?: number
  threadId?: number
  threads?: { id: number }[]
  stackFrames?: { id: number; source?: { path?: string }; name: string; line: number }[]
  scopes?: { name: string; variablesReference: number; presentationHint?: string }[]
  variables?: { name: string; value: string; presentationHint?: { kind?: string } }[]
}

type Message =
  | { type: 'event'; event: string; body?: Body }
  | { type: 'response'; request_seq: number; success: boolean; body?: Body }

type Pending = { resolve: (value: Body) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }

export function dap(
  child: ChildProcessWithoutNullStreams,
  event: (name: string, body: Body) => void,
  fail: () => void,
) {
  const pending = new Map<number, Pending>()
  let seq = 0
  let buffer = Buffer.alloc(0)
  let closed = false

  function receive(message: Message) {
    if (message.type === 'event') return event(message.event, message.body ?? {})
    if (message.type !== 'response') return
    const entry = pending.get(message.request_seq)
    if (!entry) return
    pending.delete(message.request_seq)
    clearTimeout(entry.timer)
    if (message.success) entry.resolve(message.body ?? {})
    else entry.reject(new Error('Debug request failed'))
  }

  // DAP counts bytes, and both the header and a UTF-8 character may span chunks.
  function read(chunk: Buffer) {
    buffer = Buffer.concat([buffer, chunk])
    while (buffer.length) {
      const end = buffer.indexOf('\r\n\r\n')
      if (end < 0 && buffer.length <= 4096) return
      if (end < 0 || end > 4096) throw new Error('Invalid header')
      const size = Number(/^Content-Length: *(\d+)\r?$/im.exec(buffer.toString('ascii', 0, end))?.[1])
      if (!Number.isSafeInteger(size) || size < 1 || size > 4 * 1024 * 1024) throw new Error('Invalid size')
      const start = end + 4
      if (buffer.length < start + size) return
      const message = JSON.parse(buffer.toString('utf8', start, start + size))
      buffer = buffer.subarray(start + size)
      receive(message)
    }
  }

  let invalid = false
  child.stdout.on('data', (chunk: Buffer) => {
    if (invalid) return
    try {
      read(chunk)
    } catch {
      invalid = true
      buffer = Buffer.alloc(0)
      fail()
    }
  })
  child.stdout.on('error', fail)
  child.stdin.on('error', fail)
  child.stderr.on('error', fail)
  child.stderr.resume()
  child.on('close', () => {
    closed = true
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(new Error('Debug session ended'))
    }
    pending.clear()
  })

  return function request(command: string, args: object = {}): Promise<Body> {
    return new Promise((resolve, reject) => {
      if (closed || !child.stdin.writable) return reject(new Error('Debug session ended'))
      const id = ++seq
      const json = JSON.stringify({ seq: id, type: 'request', command, arguments: args })
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('Debug request timed out'))
      }, 15000)
      pending.set(id, { resolve, reject, timer })
      child.stdin.write('Content-Length: ' + Buffer.byteLength(json) + '\r\n\r\n' + json)
    })
  }
}
