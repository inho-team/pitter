import { randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { linuxSnapshot, linuxStamp, sameLinuxProcess } from './sweep-linux.js'
import { macSnapshot, macStamp, sameMacProcess } from './sweep-mac.js'
import type { SweepProcess } from './sweep-types.js'

const stamp = (scope: string) => Number(scope.split('-', 1)[0])

export function isScope(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,15}-[a-f0-9]{32}$/.test(value) && Number.isSafeInteger(stamp(value))
}

export async function newScope(): Promise<string | undefined> {
  const clock = process.platform === 'linux' ? linuxStamp : process.platform === 'darwin' ? macStamp : undefined
  if (!clock) return
  const started = await clock().catch(() => undefined)
  if (!started || started < 0 || !Number.isSafeInteger(started)) return
  return started + '-' + randomBytes(16).toString('hex')
}

export { runtimeEnv } from './runtime-env.js'

export function terminalEnv(base: NodeJS.ProcessEnv, scope?: string): NodeJS.ProcessEnv {
  const env = { ...base }
  delete env.PITTER_RUNTIME
  delete env.PITTER_SCOPE
  if (process.platform !== 'win32' && isScope(scope)) env.PITTER_SCOPE = scope
  return env
}

const validPid = (pid: number) => Number.isInteger(pid) && pid > 1 && pid <= 0x7fffffff
const identity = (p: SweepProcess) => p.pid + '/' + p.started

function ownership(p: SweepProcess, scopes: ReadonlySet<string>, excluded: Set<string>) {
  if (p.runtime || p.protected || excluded.has(identity(p)) || !Number.isSafeInteger(p.started) || p.started <= 0)
    return 'protected'
  if (p.scope === undefined) return 'unmarked'
  return isScope(p.scope) && scopes.has(p.scope) && p.started >= stamp(p.scope) ? 'matched' : 'protected'
}

// Resolve both trees before selecting targets. A runtime boundary wins even
// when a descendant retained a matching token or its parent later disappears.
export function members(
  rows: SweepProcess[],
  scopes: ReadonlySet<string>,
  excluded = new Set<string>(),
): SweepProcess[] {
  const byPid = new Map<number, SweepProcess>()
  const children = new Map<number, SweepProcess[]>()
  const blocked = new Set<number>([process.pid])
  const marked = new Set<number>()
  for (const p of rows) {
    if (!validPid(p.pid)) continue
    if (byPid.has(p.pid)) return []
    byPid.set(p.pid, p)
    const state = ownership(p, scopes, excluded)
    if (state === 'protected') blocked.add(p.pid)
    if (state === 'matched') marked.add(p.pid)
    const list = children.get(p.ppid) ?? []
    list.push(p)
    children.set(p.ppid, list)
  }
  // Set iterators visit entries appended during iteration, independent of snapshot order.
  for (const pid of blocked) {
    for (const child of children.get(pid) ?? []) blocked.add(child.pid)
    const p = byPid.get(pid)
    if (p) excluded.add(identity(p))
  }
  for (const pid of marked) {
    const parent = byPid.get(pid)
    if (!parent || blocked.has(pid)) continue
    for (const child of children.get(pid) ?? []) if (child.started >= parent.started) marked.add(child.pid)
  }
  return rows.filter((p) => marked.has(p.pid) && !blocked.has(p.pid))
}

type Lost = { hostPid: number; scope?: string }
type Scanner = {
  snapshot: typeof linuxSnapshot
  same: typeof sameLinuxProcess
  signal: (pid: number, signal: NodeJS.Signals | 0) => void
  wait: (ms: number) => Promise<void>
}

function localScanner(): Scanner | undefined {
  const signal: Scanner['signal'] = (pid, sig) => process.kill(pid, sig)
  if (process.platform === 'linux') return { snapshot: linuxSnapshot, same: sameLinuxProcess, signal, wait: sleep }
  if (process.platform === 'darwin') return { snapshot: macSnapshot, same: sameMacProcess, signal, wait: sleep }
}

function missing(pid: number, scanner: Scanner) {
  if (!validPid(pid) || pid === process.pid) return false
  try {
    scanner.signal(pid, 0)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === 'ESRCH'
  }
}

export async function sweepLostHolders(sessions: readonly Lost[], scanner = localScanner()): Promise<void> {
  if (!scanner) return
  const scopes = new Set<string>()
  const seen = new Set<string>()
  for (const { hostPid, scope } of sessions) {
    if (!isScope(scope)) continue
    if (seen.has(scope)) scopes.delete(scope)
    else if (missing(hostPid, scanner)) scopes.add(scope)
    seen.add(scope)
  }
  if (!scopes.size) return
  const oldest = Math.min(...Array.from(scopes, stamp))
  const excluded = new Set<string>()
  const scan = async () => members(await scanner.snapshot(scopes, oldest), scopes, excluded)
  try {
    for (const [signal, delay] of [
      ['SIGHUP', 500],
      ['SIGTERM', 500],
      ['SIGKILL', 2000],
    ] as const) {
      let targets = await scan()
      if (!targets.length && signal === 'SIGHUP') {
        await scanner.wait(50)
        targets = await scan()
      }
      if (!targets.length) return
      for (const p of targets) {
        if (!(await scanner.same(p))) continue
        try {
          scanner.signal(p.pid, signal)
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code !== 'ESRCH') return
        }
      }
      await scanner.wait(delay)
    }
  } catch {
    // Cleanup is best effort. A failed scan must never prevent session recovery.
  }
}
