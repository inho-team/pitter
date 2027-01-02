import { foregroundMs } from './env.js'
import { readForeground, sanitizeArgv } from './foreground-reader.js'
import type { Entry } from './session-entry.js'
import type { Foreground } from './session-types.js'
import { interactiveWindowsStartup } from './shells.js'

export type ForegroundReader = typeof readForeground

const SHELLS = new Set([
  'ash',
  'bash',
  'csh',
  'dash',
  'fish',
  'ksh',
  'ksh93',
  'mksh',
  'nu',
  'sh',
  'tcsh',
  'yash',
  'zsh',
])
const WINDOWS_FLAGS = new Set(['-login', '-noexit', '-nologo', '-noprofile', '-noprofileloadtime'])
const POSIX_FLAGS = new Set(['--login', '--interactive', '--noprofile', '--norc', '--no-config'])
const POLL_BATCH = 16

export function shellRoot([program, ...args]: string[]): boolean {
  const shell = program
    ?.split(/[\\/]/)
    .at(-1)
    ?.replace(/^-|\.exe$/gi, '')
    .toLowerCase()
  if (!shell) return false
  if (shell === 'cmd') return args.length === 0 || interactiveWindowsStartup(shell, args)
  if (shell === 'pwsh' || shell === 'powershell')
    return args.every((arg) => WINDOWS_FLAGS.has(arg.toLowerCase())) || interactiveWindowsStartup(shell, args)
  if (!SHELLS.has(shell)) return false
  return args.every((arg) => POSIX_FLAGS.has(arg) || (/^-[a-z]+$/i.test(arg) && !/c/i.test(arg)))
}

export function foregroundInterval(value = foregroundMs()): number {
  const ms = Number(value)
  return Number.isSafeInteger(ms) && ms > 0 && ms <= 2_147_483_647 ? ms : 500
}

export class SessionForeground {
  private timer: NodeJS.Timeout | undefined
  private pending = false
  private readonly wasJob = new WeakMap<Entry, boolean>()

  constructor(
    private readonly entries: Map<string, Entry>,
    private readonly flush: (entry: Entry) => void,
    private readonly update: (entry: Entry) => void,
    private readonly read: ForegroundReader = readForeground,
  ) {}

  start(): void {
    this.timer = setInterval(() => void this.poll(), foregroundInterval()).unref()
  }

  stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
  }

  private async poll(): Promise<void> {
    if (this.pending) return
    this.pending = true
    try {
      const live = [...this.entries.values()].filter(({ saved, recovery }) => saved.alive && saved.pid && !recovery)
      for (let start = 0; this.timer && start < live.length; start += POLL_BATCH)
        await Promise.all(live.slice(start, start + POLL_BATCH).map((entry) => this.refresh(entry)))
    } finally {
      this.pending = false
    }
  }

  private async refresh(entry: Entry): Promise<void> {
    const { saved, screen } = entry
    const { pid, hostPid, ptyId } = saved
    const current = () =>
      this.timer &&
      saved.alive &&
      saved.pid === pid &&
      saved.hostPid === hostPid &&
      saved.ptyId === ptyId &&
      !entry.recovery &&
      this.entries.get(saved.id) === entry
    if (!current()) return
    this.flush(entry)
    const revision = screen.agentRevision
    let sample: Foreground | null
    try {
      sample = await this.read(pid)
    } catch {
      sample = null
    }
    if (!current()) return
    this.flush(entry)
    const resetAt = entry.log?.outputBytes
    await screen.ready()
    if (!current()) return
    const returned = this.returnedToShell(entry, sample, revision)
    if (returned === 'defer') return
    const reset = returned === 'reset'
    if (reset) {
      if (entry.agent || entry.hint.current) saved.agentInputGuard = true
      if (resetAt !== undefined) saved.agentResetAt = resetAt
      screen.resetAgent()
      clearTimeout(entry.statusTimer)
      entry.statusTimer = undefined
    }
    if (this.apply(entry, sample) || reset) this.update(entry)
  }

  private returnedToShell(entry: Entry, sample: Foreground | null, revision: number): 'reset' | 'defer' | undefined {
    const { saved, screen } = entry
    if (!sample?.argv.length) return
    if (sample.pid !== saved.pid || !shellRoot(sample.argv)) {
      this.wasJob.set(entry, true)
      return
    }
    const previous = saved.foreground
    const wasJob = this.wasJob.get(entry) ?? Boolean(previous && previous.pid !== saved.pid)
    // A report from a newly started program may arrive while the OS lookup is in flight.
    if (!wasJob) return
    if (screen.agentRevision !== revision) return 'defer'
    this.wasJob.set(entry, false)
    return 'reset'
  }

  private apply({ saved, screen }: Entry, sample: Foreground | null): boolean {
    const directory = screen.directory
    const newDirectory = directory !== undefined && directory !== saved.reportedCwd
    const cwd = sample?.cwd ?? directory ?? null
    const foreground = sample ? { pid: sample.pid, name: sample.name, argv: sanitizeArgv(sample.argv), cwd } : null
    const lastCwd = (sample || newDirectory ? cwd : null) ?? saved.lastCwd
    const changed = JSON.stringify(foreground) !== JSON.stringify(saved.foreground) || lastCwd !== saved.lastCwd
    if (!changed && !newDirectory) return false
    saved.foreground = foreground
    if (lastCwd !== undefined) saved.lastCwd = lastCwd
    if (newDirectory) saved.reportedCwd = directory
    return true
  }
}
