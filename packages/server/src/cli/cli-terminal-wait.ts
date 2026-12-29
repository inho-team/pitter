import { createContext, Script } from 'node:vm'
import type { Frame } from '../shared/terminal-frame.js'
import type { TerminalSnapshot, TerminalStreamSink } from '@pitter/core-runtime/terminal-stream'
import {
  parseProgramStatus,
  type CliTerminalWait,
  type CliTerminalWaitResult,
  type ProgramState,
} from '@pitter/protocol'
import headless from '@xterm/headless'
import unicode11 from '@xterm/addon-unicode11'
import { LookupError } from '../shared/errors.js'

const OUTPUT_LIMIT = 256 * 1024
export type WaitSink = TerminalStreamSink & {
  onReplay?(snapshot: TerminalSnapshot, frames: readonly Frame[]): void
  onState(state: ProgramState | undefined): void
}
export type Subscribe = (sink: WaitSink, failed: () => void) => () => void

// Bound backtracking even for patterns supplied by remote CLI clients. Only the fixed script is executed.
function matcher(q: CliTerminalWait) {
  const pattern = q.pattern ?? ''
  if (!q.regex) return (text: string) => text.includes(pattern)
  const context = createContext({ pattern, text: '' })
  const test = new Script("new RegExp(pattern, 'u').test(text)")
  return (text: string): boolean => {
    context.text = text
    try {
      return test.runInContext(context, { timeout: 50 }) as boolean
    } catch {
      throw new LookupError(400, 'Regular expression took too long.')
    }
  }
}

function visible(term: InstanceType<typeof headless.Terminal>) {
  const buffer = term.buffer.active
  const lines: string[] = []
  for (let i = 0; i < term.rows; i++) {
    const line = buffer.getLine(buffer.baseY + i)
    if (line?.isWrapped && lines.length) lines[lines.length - 1] += line.translateToString(true)
    else lines.push(line?.translateToString(true) ?? '')
  }
  return lines.join('\n').trimEnd()
}

export async function waitForTerminal(
  q: CliTerminalWait,
  signal: AbortSignal,
  subscribe: Subscribe,
): Promise<CliTerminalWaitResult> {
  signal.throwIfAborted()
  const start = Date.now()
  const test = matcher(q)
  let output = ''
  let found = q.pattern === undefined
  let state: ProgramState | undefined
  let ended = false
  let exitCode: number | undefined
  let disposed = false
  let replaying = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let detach: (() => void) | undefined
  let term: InstanceType<typeof headless.Terminal> | undefined
  const result = Promise.withResolvers<CliTerminalWaitResult>()
  const abort = () => result.reject(signal.reason)
  const failed = () => result.reject(new LookupError(502, 'The terminal stream was interrupted.'))
  function check(timedOut = false) {
    const matched = found && (!q.state || state === q.state) && (!q.ended || ended)
    if (!matched && !timedOut && !ended) return
    result.resolve({
      matched,
      timedOut,
      output,
      waitedMs: Math.max(0, Date.now() - start),
      ...(q.pattern === undefined ? {} : { pattern: q.pattern }),
      ...(state ? { state } : {}),
      ...(exitCode === undefined ? {} : { exitCode }),
    })
  }
  function onState(next: ProgramState | undefined) {
    if (!q.state || state !== q.state) state = next
  }
  function draw(data: string) {
    const screen = term
    if (!screen) return
    return new Promise<void>((resolve) => screen.write(data, resolve))
  }
  // Serialize asynchronous xterm writes with snapshots, status changes and the last exit frame.
  let pending = Promise.resolve()
  let queued = 0
  function queue(action: () => Promise<void> | void, size = 0) {
    // Stop a lagging wait without applying backpressure to other viewers.
    queued += size
    if (queued > 8 * 1024 * 1024) return failed()
    pending = pending
      .then(async () => {
        if (disposed) return
        await action()
        queued -= size
        if (disposed) return
        if (q.screen && term) {
          const screen = visible(term)
          if (!found) found = test(screen)
          output = screen.slice(-OUTPUT_LIMIT)
        }
        check()
      })
      .catch((e: unknown) => (e instanceof LookupError ? result.reject(e) : failed()))
  }
  try {
    signal.addEventListener('abort', abort, { once: true })
    timer = setTimeout(() => check(true), q.timeout * 1000)
    if (q.screen || q.state) {
      term = new headless.Terminal({ scrollback: 0, allowProposedApi: true })
      term.loadAddon(new unicode11.Unicode11Addon())
      term.unicode.activeVersion = '11'
      term.parser.registerOscHandler(7501, (body) => {
        if (replaying) return true
        const report = parseProgramStatus(body)
        if (report && report !== 'query' && !report.id) onState(report.state === 'clear' ? undefined : report.state)
        return true
      })
    }
    const replay: NonNullable<WaitSink['onReplay']> = (s, frames) =>
      queue(async () => {
        if (!q.screen || !term) return
        term.reset()
        term.resize(s.cols, s.rows)
        replaying = true
        await draw(s.serialized)
        for (const frame of frames) {
          if (typeof frame === 'string') await draw(frame)
          else term.resize(frame.cols, frame.rows)
        }
        replaying = false
      })
    detach = subscribe(
      {
        onState: (next) => queue(() => onState(next)),
        onSnapshot: (s) => replay(s, []),
        onReplay: replay,
        onResize: (s) => queue(() => term?.resize(s.cols, s.rows)),
        onData: (data) =>
          queue(() => {
            if (!q.screen) {
              const combined = output + data
              if (!found) found = test(combined)
              output = combined.slice(-OUTPUT_LIMIT)
            }
            return draw(data)
          }, data.length),
        onEnd: (why) =>
          queue(() => {
            if (why.error || why.reason !== 'end' || why.code !== undefined) return failed()
            ended = true
            exitCode = why.exitCode
          }),
      },
      failed,
    )
    return await result.promise
  } finally {
    disposed = true
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    detach?.()
    term?.dispose()
  }
}

/** Read one atomic replay without resizing the terminal or taking over the screen's subscription. */
export async function readScreen(subscribe: Subscribe, limit: number) {
  const first = Promise.withResolvers<{ snapshot: TerminalSnapshot; frames: readonly Frame[] }>()
  const failed = () => first.reject(new LookupError(502, 'The terminal stream was interrupted.'))
  const timer = setTimeout(failed, 5000)
  let detach: (() => void) | undefined
  try {
    detach = subscribe(
      {
        onReplay: (snapshot, frames) => first.resolve({ snapshot, frames }),
        onSnapshot: (snapshot) => first.resolve({ snapshot, frames: [] }),
        onState() {},
        onResize() {},
        onData() {},
        onEnd: failed,
      },
      failed,
    )
    const { snapshot, frames } = await first.promise
    const term = new headless.Terminal({
      cols: snapshot.cols,
      rows: snapshot.rows,
      scrollback: 0,
      allowProposedApi: true,
    })
    try {
      term.loadAddon(new unicode11.Unicode11Addon())
      term.unicode.activeVersion = '11'
      const draw = (text: string) => new Promise<void>((resolve) => term.write(text, resolve))
      await draw(snapshot.serialized)
      for (const frame of frames) {
        if (typeof frame === 'string') await draw(frame)
        else term.resize(frame.cols, frame.rows)
      }
      const lines = visible(term).split('\n')
      return { lines: lines.slice(-limit), limited: lines.length > limit }
    } finally {
      term.dispose()
    }
  } finally {
    clearTimeout(timer)
    detach?.()
  }
}
