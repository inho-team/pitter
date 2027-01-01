import { existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { readIfExists, writeFile, type WriteFile } from './session-log.js'

/** Copies of a session.json the daemon could not use. Recovery is manual, so nothing here is ever loaded. */
const BROKEN = 'session-backups'
/** Copies of the last session.json that was saved whole. */
const SNAPSHOTS = 'session-snapshots'
const BROKEN_KEPT = 3
const SNAPSHOTS_KEPT = 48
/** One snapshot per quarter hour. The newest copy's name holds its time, so the interval survives a restart. */
const SNAPSHOT_MS = 15 * 60 * 1000
const NAME = /^session-(\d+)\.json$/

type Copy = { at: number; path: string }

/**
 * Keeps the bytes of a session file the daemon cannot use, before anything replaces them. Returns where they are.
 * Throws if they could not be kept, so the caller leaves the original alone and tries again at the next save.
 */
export function keepBroken(dir: string, raw: Buffer, write: WriteFile = writeFile): string {
  const folder = join(dir, BROKEN)
  const kept = copies(folder)
  // The same bytes can be read again after a save failed. One copy of them is enough.
  const newest = kept.at(-1)
  if (newest && readIfExists(newest.path)?.equals(raw)) return newest.path
  const path = store(folder, raw, write)
  prune(kept, BROKEN_KEPT - 1)
  return path
}

/**
 * Copies the state just saved, at most one copy per quarter hour and only when it differs from the last one.
 * A failed copy is reported and nothing else, because the session file itself is already saved.
 */
export function takeSnapshot(dir: string, json: string, write: WriteFile = writeFile): void {
  try {
    const folder = join(dir, SNAPSHOTS)
    const kept = copies(folder)
    const newest = kept.at(-1)
    if (newest && (Date.now() - newest.at < SNAPSHOT_MS || readIfExists(newest.path)?.toString('utf8') === json)) return
    store(folder, json, write)
    prune(kept, SNAPSHOTS_KEPT - 1)
  } catch (e) {
    console.error(`Could not copy the session information: ${(e as NodeJS.ErrnoException).code ?? 'unknown'}`)
  }
}

/** Only the session file is copied. The screen and its scrollback stay where they are. */
function store(folder: string, data: Buffer | string, write: WriteFile): string {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  let at = Date.now()
  while (existsSync(join(folder, name(at)))) at++
  const path = join(folder, name(at))
  write(path, data, 'w')
  return path
}

/** Oldest first. A name the daemon did not write is left alone. */
function copies(folder: string): Copy[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .flatMap((file) => {
      const at = NAME.exec(file)?.[1]
      return at === undefined ? [] : [{ at: Number(at), path: join(folder, file) }]
    })
    .sort((a, b) => a.at - b.at)
}

/** Housekeeping never undoes a copy that already succeeded, so a failed removal is only reported. */
function prune(kept: Copy[], room: number): void {
  for (const { path } of kept.slice(0, Math.max(0, kept.length - room))) {
    try {
      unlinkSync(path)
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException
      if (code !== 'ENOENT') console.error(`Could not remove an older session copy: ${code ?? 'unknown'}`)
    }
  }
}

function name(at: number): string {
  return `session-${at}.json`
}
