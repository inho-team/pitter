import { basename } from 'node:path'
import { DaemonError } from './errors.js'
import type { SavedSession } from './session-types.js'
import { defaultShell, posixShells, windowsShells, type Shell } from './shells.js'
import { lostDuringSpawn, notify, scopeForHost, type Entry } from './session-entry.js'
import { resumeLaunch } from './resume.js'
import { StartupDa1 } from './host/startup-da1.js'
import type { HostClient } from './host/client.js'

const delays = [1500, 3000, 6000, 12000, 30000, 60000]
export const recoveryWindow = 600000

// Cancel any unfinished escape, leave the alternate screen and move below the last row.
const divider = (page: string) =>
  Buffer.from(
    '\x18\x1b[?1049l\x1b[0m\x1b[r\x1b[1000;1H\r\n' + page + '--- New shell / 새 셸 ---\r\n\x1b]133;A\x07\x1b]2;\x07',
  )

// Resolve a trusted shell again. Never pass saved profile arguments, resume argv or shell text to spawn.
async function recoveryShell(saved: SavedSession): Promise<Shell> {
  const path = saved.shellPath
  const matches = (file: string) => (path ? file === path : basename(file) === saved.shell)
  if (process.platform === 'win32') {
    for (const shell of windowsShells().values()) if (matches(shell.file)) return shell
  } else {
    const file = posixShells().find(matches)
    if (file) return { file, args: [] }
  }
  const fallback = await defaultShell()
  if (matches(fallback.file) || (!path && saved.resume && saved.shell.replace(/\.exe$/i, '') === saved.resume[0]))
    return fallback
  throw new DaemonError('shell_unavailable', 'Original shell unavailable')
}

class Recovery {
  private timer?: NodeJS.Timeout
  private stopped = false
  private attempts = 0
  constructor(
    private until: number,
    private attempt: () => Promise<void>,
    private fail: (reason: string) => void,
  ) {}
  stop() {
    this.stopped = true
    clearTimeout(this.timer)
  }
  async run(reason = 'start_failed'): Promise<void> {
    if (this.stopped) return
    if (Date.now() >= this.until) return this.fail(reason)
    try {
      await this.attempt()
    } catch (e) {
      if (this.stopped) return
      const code = e instanceof DaemonError ? e.failure : 'start_failed'
      // A timed-out spawn may already be alive. Never launch another copy in this case.
      if (code === 'host_timeout') return this.fail(code)
      const delay = delays[Math.min(this.attempts++, delays.length - 1)]!
      this.timer = setTimeout(() => void this.run(code), Math.max(0, Math.min(delay, this.until - Date.now()))).unref()
    }
  }
}

type Operations = {
  active(): Promise<HostClient>
  current(): boolean
  save(): void
  discard(): void
  update(): void
  answer(): void
  spawn(host: HostClient, shell: Shell): Promise<void>
  exit(): void
}
export function recoverEntry(saved: SavedSession, entry: Entry, until: number, ops: Operations) {
  const next = entry.saved
  delete next.status
  delete next.agentInputGuard
  if (next.foreground) next.foreground = null
  delete next.reportedCwd
  delete entry.agent
  ops.update()
  const recovery = new Recovery(
    until,
    async () => {
      const shell = await recoveryShell(saved)
      const boundary = entry.screenReady ? undefined : divider(await entry.screen.alternatePage())
      const host = await ops.active()
      const scope = await scopeForHost(host)
      if (!next.alive || !ops.current()) return
      if (!next.shellPath) {
        next.shellPath = shell.file
        next.shell = shell.file.split(/[\\/]/).at(-1)!
      }
      delete next.resume
      delete next.resumeAt
      entry.scope = scope
      Object.assign(next, resumeLaunch().fields, { hostPid: host.hello.pid, ptyId: host.hello.nextPtyId++ })
      try {
        ops.save()
        if (boundary) {
          delete next.agentResetAt
          entry.log?.beginShell(boundary, next.cols, next.rows)
          entry.screen.clearDirectory()
          const text = entry.screen.write(boundary).toString()
          notify(entry, (sink) => sink.data(text))
          if (process.platform === 'win32') entry.startupDa1 = new StartupDa1()
          ops.answer()
          entry.screenReady = true
        }
        await ops.spawn(host, shell)
      } catch (e) {
        if (scope && lostDuringSpawn(e)) return
        if (scope) ops.discard()
        delete entry.scope
        next.ptyId = 0
        throw e
      }
      if (!ops.current()) return
      delete next.recoverUntil
      delete entry.recovery
      ops.update()
    },
    (reason) => {
      next.recoveryError = reason
      ops.exit()
    },
  )
  entry.recovery = recovery
  void recovery.run()
}
