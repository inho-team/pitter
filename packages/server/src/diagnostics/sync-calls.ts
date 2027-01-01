import { isMainThread } from 'node:worker_threads'

export type SyncCall = { source: 'fs' | 'sqlite'; label: string; overlapMs: number }

const fsLabels = [
  'accessSync',
  'chmodSync',
  'closeSync',
  'copyFileSync',
  'existsSync',
  'fchmodSync',
  'fstatSync',
  'fsyncSync',
  'linkSync',
  'lstatSync',
  'mkdirSync',
  'mkdtempSync',
  'openSync',
  'readFileSync',
  'readSync',
  'readdirSync',
  'readlinkSync',
  'realpathSync',
  'realpathSync.native',
  'renameSync',
  'rmSync',
  'statSync',
  'symlinkSync',
  'unlinkSync',
  'writeFileSync',
] as const
const sqliteLabels = ['DatabaseSync.prepare', 'DatabaseSync.exec'] as const

export type FsSyncLabel = (typeof fsLabels)[number]
type SqliteSyncLabel = (typeof sqliteLabels)[number]
const labels = { fs: new Set<string>(fsLabels), sqlite: new Set<string>(sqliteLabels) }

const MAX_DEPTH = 8
let depth = 0
let deadline = Infinity
let longest: SyncCall | undefined

export function enterSyncCall(): number | undefined {
  if (!isMainThread || deadline === Infinity || depth >= MAX_DEPTH) return
  depth++
  return performance.now()
}

export function exitSyncCall(
  startedAt: number | undefined,
  source: SyncCall['source'],
  label: FsSyncLabel | SqliteSyncLabel,
): void {
  if (startedAt === undefined) return
  depth--
  const overlapMs = performance.now() - Math.max(startedAt, deadline)
  if (overlapMs > (longest?.overlapMs ?? 0) && labels[source]?.has(label)) longest = { source, label, overlapMs }
}

export function longestSyncCall(): SyncCall | undefined {
  return longest
}

export function resetSyncCalls(nextDeadline: number): void {
  deadline = nextDeadline
  longest = undefined
}
