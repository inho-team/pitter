import { constants } from 'node:fs'
import { open, readFile, readdir } from 'node:fs/promises'
import { endianness } from 'node:os'
import process from 'node:process'
import type { SweepProcess } from './sweep-types.js'

type Identity = Pick<SweepProcess, 'pid' | 'ppid' | 'started'>
type Markers = Pick<SweepProcess, 'runtime' | 'scope' | 'protected'>
type ScopeMarker = { scope: string; entry: Buffer }

const scopeKey = Buffer.from('PITTER_SCOPE')
const runtimeKey = Buffer.from('PITTER_RUNTIME')
const runtimeMarker = Buffer.from('PITTER_RUNTIME=1')
const protectedMarkers: Markers = { runtime: false, protected: true }
const clockTickEntry = 17 // AT_CLKTCK

function clockTicks(auxiliary: Buffer): number | undefined {
  const wordSize = /^(arm|ia32|mips|mipsel|ppc|s390)$/.test(process.arch) ? 4 : 8
  const littleEndian = endianness() === 'LE'
  const view = new DataView(auxiliary.buffer, auxiliary.byteOffset, auxiliary.byteLength)
  const word = (offset: number) =>
    wordSize === 4 ? view.getUint32(offset, littleEndian) : Number(view.getBigUint64(offset, littleEndian))
  for (let offset = 0; offset + wordSize * 2 <= view.byteLength; offset += wordSize * 2) {
    const type = word(offset)
    if (type === 0) break
    if (type === clockTickEntry) {
      const frequency = word(offset + wordSize)
      return positiveInteger(frequency) ? frequency : undefined
    }
  }
}

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

export async function linuxStamp(): Promise<number | undefined> {
  const [auxiliary, uptime] = await Promise.all([
    readFile('/proc/self/auxv').catch(() => undefined),
    readFile('/proc/uptime', 'utf8').catch(() => undefined),
  ])
  const frequency = auxiliary && clockTicks(auxiliary)
  const [, seconds, hundredths] = uptime?.match(/^(\d+)\.(\d{2}) /) ?? []
  if (!frequency || !seconds || !hundredths) return undefined
  // Both uptime and /proc/<pid>/stat start time use the kernel's boot time clock.
  const ticks = Number(((BigInt(seconds) * 100n + BigInt(hundredths)) * BigInt(frequency)) / 100n)
  return positiveInteger(ticks) ? ticks : undefined
}

async function localUid(): Promise<number | undefined> {
  const uid = process.getuid?.()
  if (uid === undefined || process.geteuid?.() !== uid) return undefined
  // A procfs mount from a parent PID namespace can resolve a different process from kill(pid).
  const status = await readFile('/proc/self/status', 'utf8').catch(() => undefined)
  const pids = status?.match(/^NSpid:[ \t]+([0-9 \t]+)$/m)?.[1]?.trim()
  return pids === String(process.pid) ? uid : undefined
}

async function belongsToUser(path: string, uid: number): Promise<boolean> {
  const status = await readFile(`${path}/status`, 'utf8').catch(() => undefined)
  const ids = status?.match(/^Uid:[ \t]+(\d+)[ \t]+(\d+)[ \t]+(\d+)[ \t]+(\d+)$/m)
  return ids?.slice(1).every((id) => id === String(uid)) ?? false
}

async function readIdentity(path: string, pid: number): Promise<Identity | undefined> {
  const stat = await readFile(`${path}/stat`, 'utf8').catch(() => undefined)
  if (!stat?.startsWith(`${pid} (`)) return undefined
  // The name can contain whitespace, newlines and closing parentheses.
  const end = stat.lastIndexOf(') ')
  if (end < `${pid} (`.length) return undefined
  const fields = stat
    .slice(end + 2)
    .trimEnd()
    .split(' ')
  const [state, parent] = fields
  const startTime = fields[19]
  if (!state || !/^[RSDTtWKPIN]$/.test(state) || !parent || !startTime) return undefined
  if (!/^\d+$/.test(parent) || !/^\d+$/.test(startTime)) return undefined
  const ppid = Number(parent)
  const started = Number(startTime)
  if (!Number.isSafeInteger(ppid) || ppid === pid || !positiveInteger(started)) return undefined
  return { pid, ppid, started }
}

function sameIdentity(before: Identity, after: Identity | undefined): boolean {
  return after?.started === before.started && after.pid === before.pid && after.ppid === before.ppid
}

function environmentMarkers(environment: Buffer, scopes: readonly ScopeMarker[]): Markers {
  let scope: string | undefined
  let excluded = false
  for (let offset = 0; offset < environment.length;) {
    const end = environment.indexOf(0, offset)
    if (end === -1) return protectedMarkers
    const entry = environment.subarray(offset, end)
    offset = end + 1
    const separator = entry.indexOf(61) // '='
    const key = separator === -1 ? entry : entry.subarray(0, separator)
    if (key.equals(runtimeKey)) {
      if (entry.equals(runtimeMarker)) return { runtime: true }
      excluded = true
    }
    if (!key.equals(scopeKey)) continue
    const matched = scopes.find((marker) => marker.entry.equals(entry))
    if (scope !== undefined || matched === undefined) excluded = true
    scope = matched?.scope
  }
  if (excluded) return protectedMarkers
  return scope === undefined ? { runtime: false } : { runtime: false, scope }
}

async function readMarkers(path: string, scopes: readonly ScopeMarker[]): Promise<Markers> {
  const environment = await readFile(`${path}/environ`).catch(() => undefined)
  if (!environment) return protectedMarkers
  try {
    return environmentMarkers(environment, scopes)
  } finally {
    environment.fill(0)
  }
}

async function inspectProcess(
  pid: number,
  uid: number,
  scopes: readonly ScopeMarker[],
  oldest: number,
): Promise<SweepProcess> {
  const unavailable = { pid, ppid: 0, started: 0, ...protectedMarkers }
  const directory = await open(`/proc/${pid}`, constants.O_RDONLY | constants.O_DIRECTORY).catch(() => undefined)
  if (!directory) return unavailable
  try {
    // Resolve all files through this process directory even if its numeric PID gets reused.
    const path = `/proc/self/fd/${directory.fd}`
    if (!(await belongsToUser(path, uid))) return unavailable
    const before = await readIdentity(path, pid)
    if (!before) return unavailable
    if (before.started < oldest) return { ...before, runtime: false }
    const markers = await readMarkers(path, scopes)
    if (!(await belongsToUser(path, uid))) return { ...before, ...protectedMarkers }
    const after = await readIdentity(path, pid)
    return { ...before, ...(sameIdentity(before, after) ? markers : protectedMarkers) }
  } finally {
    await directory.close().catch(() => undefined)
  }
}

function scopeMarkers(scopes: Iterable<string>): ScopeMarker[] {
  return Array.from(scopes, (scope) => ({ scope, entry: Buffer.from(`PITTER_SCOPE=${scope}`) }))
}

function eligiblePid(pid: number): boolean {
  return positiveInteger(pid) && pid > 1 && pid !== process.pid
}

export async function linuxSnapshot(scopes: ReadonlySet<string>, oldest: number): Promise<SweepProcess[]> {
  if (scopes.size === 0 || !positiveInteger(oldest)) return []
  const uid = await localUid()
  if (uid === undefined) return []
  const names = await readdir('/proc').catch(() => [])
  const markers = scopeMarkers(scopes)
  const rows: SweepProcess[] = []
  for (const name of names) {
    if (!/^[1-9]\d*$/.test(name)) continue
    const pid = Number(name)
    if (eligiblePid(pid)) rows.push(await inspectProcess(pid, uid, markers, oldest))
  }
  return rows
}

export async function sameLinuxProcess(candidate: SweepProcess): Promise<boolean> {
  if (!eligiblePid(candidate.pid) || !positiveInteger(candidate.started) || candidate.runtime || candidate.protected)
    return false
  const uid = await localUid()
  if (uid === undefined) return false
  const markers = scopeMarkers(candidate.scope === undefined ? [] : [candidate.scope])
  const current = await inspectProcess(candidate.pid, uid, markers, candidate.started)
  return !current.protected && !current.runtime && sameIdentity(candidate, current) && current.scope === candidate.scope
}
