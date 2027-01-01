import { readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { HostHello, HostSession } from './host/client.js'
import { sweepLostHolders } from './host/sweep.js'
import type { SavedSession } from './session-types.js'
import { readIfExists } from './session-log.js'
import { sanitizeArgv } from './foreground-reader.js'
import { loadScope } from './session-scope.js'

/** Information kept with the shell. Used to recover when the saved file is corrupt. */
export type Meta = { sessionId?: string } & Partial<Pick<SavedSession, 'cwd' | 'worktreeId' | 'shell' | 'createdAt'>>

export type RestorePlan = {
  /** Reattach to a live shell. */
  live: { saved: SavedSession; shell: HostSession }[]
  /** It ended while the daemon was gone. */
  exited: { saved: SavedSession; exitCode: number }[]
  /** We thought it was alive, but the host has no trace of it. */
  lost: SavedSession[]
  /** It had already ended before. */
  done: SavedSession[]
  /** The host has it, but our records do not. */
  unknown: HostSession[]
}

export function metaOf(shell: HostSession): Meta {
  if (!shell.meta) return {}
  try {
    const { sessionId, cwd, worktreeId, shell: name, createdAt } = (JSON.parse(shell.meta) as Meta | null) ?? {}
    return {
      ...(typeof sessionId === 'string' ? { sessionId } : {}),
      ...(typeof cwd === 'string' ? { cwd } : {}),
      ...(typeof worktreeId === 'string' ? { worktreeId } : {}),
      ...(typeof name === 'string' ? { shell: name } : {}),
      ...(typeof createdAt === 'string' ? { createdAt } : {}),
    }
  } catch {
    return {}
  }
}

/** Decides which shell on the current host each saved session is. */
export function planRestore(saved: SavedSession[], input: HostHello | HostHello[]): RestorePlan {
  const hosts = Array.isArray(input) ? input : [input]
  const plan: RestorePlan = { live: [], exited: [], lost: [], done: [], unknown: [] }
  const taken = new Set<HostSession>()
  for (const s of saved) {
    if (!s.alive) {
      plan.done.push(s)
      continue
    }
    const shell = hosts.flatMap((hello) => hello.sessions.filter((h) => isSame(s, h, hello.pid)))[0]
    if (shell) {
      taken.add(shell)
      plan.live.push({ saved: s, shell })
      continue
    }
    const exited = hosts.find((h) => h.pid === s.hostPid)?.exitedSessions.find((e) => e.ptyId === s.ptyId)
    if (exited) plan.exited.push({ saved: s, exitCode: exited.exitCode })
    else plan.lost.push(s)
  }
  plan.unknown = hosts.flatMap((h) => h.sessions).filter((h) => !taken.has(h))
  return plan
}

function isSame(saved: SavedSession, shell: HostSession, hostPid: number): boolean {
  const { sessionId } = metaOf(shell)
  // A corrupt record has only its session id. During launch, the holder and ptyId are also known.
  if (saved.pid === 0 && saved.hostPid === 0) return sessionId === saved.id
  return (
    saved.hostPid === hostPid &&
    saved.ptyId === shell.ptyId &&
    (saved.pid === shell.pid || (saved.pid === 0 && sessionId === saved.id)) &&
    (sessionId === undefined || sessionId === saved.id)
  )
}

export async function sweepLostSessions(
  dir: string,
  lost: SavedSession[],
  hosts: ReadonlyMap<number, unknown>,
): Promise<void> {
  const scoped = lost.flatMap((saved) => {
    if (hosts.has(saved.hostPid)) return []
    const scope = loadScope(join(dir, saved.id), saved)
    return scope ? [{ hostPid: saved.hostPid, scope }] : []
  })
  if (scoped.length) await sweepLostHolders(scoped)
}

/** Reads all session folders. If the information is corrupt, keeps the file and returns a session marked as unknown. */
export function loadSessions(dir: string): SavedSession[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map(({ name }) => {
      const path = join(dir, name, 'session.json')
      try {
        const raw = readIfExists(path)
        const saved = raw && parse(raw)
        if (saved?.id === name) return saved
        if (raw) renameSync(path, `${path}.broken`)
      } catch (e) {
        // Failing to read one file must not block the other sessions.
        if ((e as NodeJS.ErrnoException).code === undefined) throw e
      }
      console.error('Could not read the session information, looking it up on the host')
      const unsure = { pid: 0, hostPid: 0, ptyId: 0, cwd: '', shell: '', createdAt: '', cols: 80, rows: 24 }
      return { id: name, ...unsure, alive: true, gap: true }
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

function parse(raw: Buffer): SavedSession | undefined {
  try {
    const s = JSON.parse(raw.toString('utf8')) as SavedSession | null
    const numbers = [s?.pid, s?.hostPid, s?.ptyId, s?.cols, s?.rows]
    if (!s || !numbers.every(Number.isInteger) || typeof s.createdAt !== 'string') return
    const foreground = s.foreground
    if (foreground && validForeground(foreground)) {
      s.foreground = {
        pid: foreground.pid,
        name: foreground.name,
        argv: sanitizeArgv(foreground.argv),
        cwd: foreground.cwd,
      }
    } else if (foreground !== null) delete s.foreground
    if (typeof s.lastCwd !== 'string') delete s.lastCwd
    if (typeof s.reportedCwd !== 'string') delete s.reportedCwd
    if (s.agentInputGuard !== true) delete s.agentInputGuard
    if (!Number.isSafeInteger(s.agentResetAt) || s.agentResetAt! < 0) delete s.agentResetAt
    return s
  } catch {
    return undefined
  }
}

function validForeground(value: NonNullable<SavedSession['foreground']>): boolean {
  return (
    Number.isSafeInteger(value.pid) &&
    value.pid > 0 &&
    typeof value.name === 'string' &&
    Array.isArray(value.argv) &&
    value.argv.every((arg) => typeof arg === 'string') &&
    (value.cwd === null || typeof value.cwd === 'string')
  )
}
