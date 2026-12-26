import { CLI_TERMINAL_DRAFT_MS } from '@pitter/protocol'
import { LookupError } from './errors.js'

export class DraftBusy extends Error {
  constructor() {
    super(
      'Someone is typing in this terminal. Nothing was sent. Try again later. Use --no-wait only if it is safe to interrupt their input.',
    )
  }
}

class Line {
  revision = 0
  pending = false
  closed = false
  writing: Promise<void> | undefined
  readonly listeners = new Set<() => void>()
}

function changed(line: Line, ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      line.listeners.delete(finish)
      if (signal.aborted) reject(signal.reason)
      else if (line.closed) reject(new LookupError(404, 'The terminal was closed. Nothing was typed.'))
      else resolve()
    }
    const timer = setTimeout(finish, ms)
    line.listeners.add(finish)
    signal.addEventListener('abort', finish, { once: true })
  })
}

/** Shared by all screens and CLI callers. Keep no command text after a write. */
export class Drafts {
  private readonly lines = new Map<string, Line>()

  human(host: string, id: string, data: string, write: () => Promise<void>) {
    const key = host + '\0' + id
    const line = this.lines.get(key) ?? new Line()
    return this.enqueue(key, line, async () => {
      // Focus reports are sent by xterm even when no key was pressed.
      const keys = data.replaceAll('\x1b[I', '').replaceAll('\x1b[O', '')
      const finished = keys.endsWith('\r') || keys.endsWith('\x03')
      await write()
      if (keys) line.pending = !finished
    })
  }

  async send(
    host: string,
    id: string,
    wait: boolean,
    signal: AbortSignal,
    guard: () => Promise<void>,
    write: () => Promise<void>,
  ) {
    const key = host + '\0' + id
    const start = Date.now()
    let waitedMs = 0
    for (;;) {
      signal.throwIfAborted()
      const line = this.lines.get(key)
      if (line && (line.writing || (wait && line.pending))) {
        const left = CLI_TERMINAL_DRAFT_MS - (Date.now() - start)
        if (left <= 0) throw new DraftBusy()
        await changed(line, left, signal)
        waitedMs = Math.max(0, Date.now() - start)
        continue
      }
      // A complete command can start an agent and clear its draft during the check.
      const checked = line ?? new Line()
      this.lines.set(key, checked)
      const revision = checked.revision
      try {
        await guard()
        signal.throwIfAborted()
        if (checked.closed) throw new LookupError(404, 'The terminal was closed. Nothing was typed.')
        if (checked.revision !== revision || this.lines.get(key) !== checked) {
          if (Date.now() - start >= CLI_TERMINAL_DRAFT_MS) throw new DraftBusy()
          continue
        }
        await this.enqueue(key, checked, write)
      } finally {
        this.release(key, checked)
      }
      return { ok: true as const, waitedMs }
    }
  }

  clear(host: string, id: string) {
    const key = host + '\0' + id
    const line = this.lines.get(key)
    if (line) {
      line.closed = true
      this.lines.delete(key)
      for (const notify of line.listeners) notify()
    }
  }

  private release(key: string, line: Line) {
    if (!line.pending && !line.writing && this.lines.get(key) === line) this.lines.delete(key)
  }

  private enqueue(key: string, line: Line, write: () => Promise<void>) {
    this.lines.set(key, line)
    line.revision++
    const work = (line.writing ?? Promise.resolve()).then(write)
    const done = () => {
      if (line.writing !== tail) return
      line.writing = undefined
      this.release(key, line)
      for (const notify of line.listeners) notify()
    }
    const tail = work.then(done, done)
    line.writing = tail
    return work
  }
}
