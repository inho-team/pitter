import { readFileSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { isScope } from './host/sweep.js'
import { writeFile, type WriteFile } from './session-log.js'
import type { SavedSession } from './session-types.js'

type ScopeOwner = Pick<SavedSession, 'hostPid' | 'ptyId'>
type ScopeRecord = ScopeOwner & { resumeKey?: string; scope: string }

// Older daemons include unknown fields from session.json in terminal lists.
// The holder can retire its own launch record without racing a replacement shell.
function scopePath(dir: string, { hostPid, ptyId }: ScopeOwner): string | undefined {
  if (!Number.isSafeInteger(hostPid) || hostPid < 1 || !Number.isSafeInteger(ptyId) || ptyId < 1) return
  return join(dir, `session.scope.${hostPid}.${ptyId}`)
}

export function saveScope(dir: string, saved: SavedSession, scope: string, write: WriteFile = writeFile): void {
  const path = scopePath(dir, saved)
  if (!path) throw new Error('Invalid holder or terminal identifier')
  const { hostPid, ptyId, resumeKey } = saved
  const record: ScopeRecord = { hostPid, ptyId, resumeKey, scope }
  write(`${path}.tmp`, JSON.stringify(record), 'w')
  renameSync(`${path}.tmp`, path)
}

export function loadScope(dir: string, saved: SavedSession): string | undefined {
  if (!saved.alive || typeof saved.resumeKey !== 'string') return
  const record = readScope(dir, saved)
  if (record && record.resumeKey === saved.resumeKey && isScope(record.scope)) return record.scope
}

/** An explicit close clears the scope before disposing of the shell. */
export function clearScope(dir: string, owner: ScopeOwner): void {
  const path = scopePath(dir, owner)
  if (!path) return
  try {
    unlinkSync(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}

export function discardScope(dir: string, owner: ScopeOwner): void {
  try {
    clearScope(dir, owner)
  } catch {
    // A later launch has its own record and is unaffected.
  }
}

export function discardHolderScope(dir: string, hostPid: number, ptyId: number): void {
  const owner = { hostPid, ptyId }
  if (readScope(dir, owner)) discardScope(dir, owner)
}

function readScope(dir: string, owner: ScopeOwner): { resumeKey?: unknown; scope?: unknown } | undefined {
  const path = scopePath(dir, owner)
  if (!path) return
  try {
    const record: Partial<Record<keyof ScopeRecord, unknown>> | null = JSON.parse(readFileSync(path, 'utf8'))
    if (record?.hostPid === owner.hostPid && record.ptyId === owner.ptyId) return record
  } catch {
    return undefined
  }
}
