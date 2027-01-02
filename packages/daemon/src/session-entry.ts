import type { AgentState, TerminalCommand } from '@pitter/protocol'
import { randomUUID } from 'node:crypto'
import { renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Screen } from './screen.js'
import type { StartupDa1 } from './host/startup-da1.js'
import { writeFile, type SessionLog, type Checkpoint, type WriteFile } from './session-log.js'
import type { SavedSession, SessionInfo } from './session-types.js'
import type { AgentActivity } from './agent-activity.js'
import type { TitleStatus } from './title-status.js'
import { keepDamaged, metaOf, type Meta } from './restore.js'
import { takeSnapshot } from './session-backups.js'
import { sessionInfo } from './resume.js'
import type { HostClient, HostSession } from './host/client.js'
import { newScope, terminalEnv } from './host/sweep.js'
import { shellEnv, type Shell } from './shells.js'
import { DaemonError } from './errors.js'
import { discardScope, saveScope } from './session-scope.js'
import { recover } from './recover.js'
export type CreateSession = {
  profile?: () => { ref: NonNullable<SavedSession['managedProfile']>; env: NodeJS.ProcessEnv }
  cwd: string
  worktreeId?: string
  cols: number
  rows: number
  command?: TerminalCommand
  shell?: Shell
}
export type SessionSink = {
  snapshot(s: Checkpoint): void
  data(text: string): void
  resize(cols: number, rows: number): void
  exit(code: number | undefined): void
}
/** Whatever arrives before the snapshot is ready is collected in waiting. */
type Viewer = { sink: SessionSink; waiting?: ((sink: SessionSink) => void)[] }
export type Entry = {
  hint: TitleStatus
  activity: AgentActivity
  recovery?: { stop(): void }
  screenReady?: boolean
  saved: SavedSession
  scope?: string
  /** Absent if the records cannot be opened. The terminal keeps working without records. */
  log?: SessionLog
  screen: Screen
  title?: string
  agent?: AgentState | undefined
  /** The status changed and will be saved and reported soon. */
  statusTimer?: NodeJS.Timeout | undefined
  /** Some content could not be written to session.json, waiting to write again. */
  retry?: NodeJS.Timeout
  viewers: Set<Viewer>
  startupDa1?: StartupDa1
  /** Output received in this turn. The host sends a few dozen bytes at a time, so it is handled in batches. */
  batch?: Buffer[]
  /** Output and exits that arrive while reattaching. Handled after being joined to the records. */
  held?: { data: Buffer[]; exitCode?: number }
}

export function byPty(entries: Iterable<Entry>, host: HostClient, ptyId: number): Entry | undefined {
  for (const entry of entries) {
    if (entry.saved.ptyId === ptyId && entry.saved.hostPid === host.hello.pid) return entry
  }
  return undefined
}

export function disposeEntry(entry: Entry): void {
  entry.viewers.clear()
  clearTimeout(entry.retry)
  clearTimeout(entry.statusTimer)
  entry.recovery?.stop()
  entry.hint.reset()
  entry.activity.end()
  entry.screen.dispose()
}

/** The shell ended, so the agent inside it ended too. */
export function endEntry(entry: Entry, code: number | undefined, dir: string): void {
  const { saved } = entry
  entry.recovery?.stop()
  entry.hint.reset()
  entry.activity.end()
  saved.alive = false
  if (entry.scope) discardScope(dir, saved)
  delete entry.scope
  if (saved.foreground) saved.foreground = null
  delete entry.agent
  delete saved.status
  delete saved.agentInputGuard
  if (code !== undefined) saved.exitCode = code
}

const MAX_SIZE = 1000
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** Shells missing from the records are not abandoned but become sessions. */
export function adopt(entries: ReadonlyMap<string, Entry>, shell: HostSession): SavedSession {
  const { ptyId, cols, rows } = shell
  // Use the id the shell remembers as is, so it matches the same session next time. It becomes a folder name, so check the format.
  const { sessionId = '' } = metaOf(shell)
  const id = UUID.test(sessionId) && !entries.has(sessionId) ? sessionId : randomUUID()
  const details = { pid: 0, ptyId, hostPid: 0, cwd: '', shell: '', createdAt: new Date().toISOString(), cols, rows }
  return { id, ...details, alive: true, gap: true }
}

/** Throws if a file that cannot be read is in the way, so the autosave and the shutdown both leave it alone. */
export function saveSession(dir: string, saved: SavedSession, write: WriteFile = writeFile): void {
  const path = join(dir, 'session.json')
  const json = JSON.stringify(saved)
  keepDamaged(dir, saved.id, write)
  write(`${path}.tmp`, json, 'w')
  renameSync(`${path}.tmp`, path)
  takeSnapshot(dir, json, write)
}

export function saveLaunch(dir: string, entry: Entry, write?: WriteFile): void {
  saveSession(dir, entry.saved, write)
  if (entry.scope) saveScope(dir, entry.saved, entry.scope, write)
}

export function scopeForHost(host: HostClient): Promise<string | undefined> | undefined {
  if (host.hello.scopeCleanup) return newScope()
}

/** A disconnected holder may have launched the shell before sending its reply. */
export function lostDuringSpawn(error: unknown): boolean {
  return error instanceof DaemonError && error.failure === 'host_lost'
}

export function checkSize(cols: number, rows: number): void {
  for (const n of [cols, rows]) {
    if (!Number.isInteger(n) || n < 2 || n > MAX_SIZE)
      throw new DaemonError('bad_size', `Invalid terminal size: ${cols}x${rows}`)
  }
}

export async function replay(
  host: HostClient,
  entry: Entry,
): Promise<{ replay: Buffer<ArrayBuffer>; truncated: boolean; total?: number }> {
  const { dataBase64, truncated, total } = await host.call<{
    dataBase64: string
    truncated: boolean
    total?: number
  }>({
    op: 'getReplayBuffer',
    ...(host.hello.holder ? { from: entry.log?.outputBytes ?? 0 } : {}),
    ptyId: entry.saved.ptyId,
  })
  return { replay: Buffer.from(dataBase64, 'base64'), truncated, total }
}

export type ReplayData = { received?: Buffer; replay: Buffer; truncated: boolean; total?: number }

/** Appends the missing output before the terminal resumes live streaming. */
export function joinReplay(entry: Entry, from: ReplayData, output: (data: Buffer) => void): void {
  if (from.total !== undefined) {
    // The holder selected only unseen bytes and switched to streaming in the same turn.
    const first = from.total - from.replay.length
    if (first !== entry.log?.outputBytes) {
      entry.saved.gap = true
      entry.log?.skipTo(first)
    }
    if (from.replay.length) output(from.replay)
    if (from.received?.length) output(from.received)
  } else {
    // Compare more than the 512 KiB legacy replay buffer.
    const { gap, rest } = recover({ log: entry.log?.tail(1024 * 1024) ?? Buffer.alloc(0), ...from })
    if (gap) entry.saved.gap = true
    if (rest.length) output(rest)
  }
}

export async function attachViewer(entry: Entry, sink: SessionSink) {
  const viewer: Viewer = { sink, waiting: [] }
  // If the shell already ended, the exit notice will not come again.
  const { alive, exitCode } = entry.saved
  if (!alive) viewer.waiting!.push((s) => s.exit(exitCode))
  entry.viewers.add(viewer)
  const snapshot = await entry.screen.snapshot()
  const detach = () => void entry.viewers.delete(viewer)
  const missed = viewer.waiting!
  delete viewer.waiting
  // Report the end even if the session was closed while waiting. A screen that threw an error gets nothing more.
  const events = [(s: SessionSink) => s.snapshot(snapshot), ...missed]
  events.every((event) => deliver(entry, viewer, event))
  return detach
}
export function notify(entry: Entry, event: (sink: SessionSink) => void): void {
  for (const viewer of entry.viewers) {
    if (viewer.waiting) viewer.waiting.push(event)
    else deliver(entry, viewer, event)
  }
}

/** Detaches a screen that threw an error. Other screens and the caller continue. */
function deliver(entry: Entry, viewer: Viewer, event: (sink: SessionSink) => void): boolean {
  try {
    event(viewer.sink)
    return true
  } catch (e) {
    console.error(`Detached a screen: ${(e as Error).name}`)
    entry.viewers.delete(viewer)
    return false
  }
}

export function meta({ id, cwd, worktreeId, shell, createdAt }: SavedSession): Meta {
  return { sessionId: id, cwd, ...(worktreeId ? { worktreeId } : {}), shell, createdAt }
}

export function info({ saved, title, hint, agent = hint.current }: Entry): SessionInfo {
  const rest = sessionInfo(saved)
  return { ...rest, title: title || saved.shell, ...(saved.alive && agent ? { agent } : {}) }
}

export async function spawnShell(
  host: HostClient,
  { saved, scope }: Entry,
  shell: Shell,
  dir: string,
  conptyDllPath?: string,
  env?: NodeJS.ProcessEnv,
) {
  const { pid } = await host.call<{ pid: number }>({
    op: 'spawn',
    ptyId: saved.ptyId,
    file: shell.file,
    args: shell.args,
    cwd: saved.cwd,
    env: Object.entries({ ...terminalEnv(shellEnv(env), scope), PITTER_RESUME_KEY: saved.resumeKey }),
    cols: saved.cols,
    rows: saved.rows,
    meta: JSON.stringify(meta(saved)),
    ...(scope ? { scopeDir: resolve(dir) } : {}),
    ...(conptyDllPath ? { conptyDllPath } : {}),
  })
  saved.pid = pid
}
