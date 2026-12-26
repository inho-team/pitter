import { randomUUID } from 'node:crypto'
import { closeSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'

/** Only publish a complete file. Each writer owns its own sibling, even across processes. */
export function writeJsonAtomic(file: string, value: unknown, newline = false): void {
  writeTextAtomic(file, JSON.stringify(value) + (newline ? '\n' : ''))
}

export function writeTextAtomic(file: string, text: string): void {
  const tmp = `${file}.${randomUUID()}.tmp`
  const fd = openSync(tmp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, text)
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, file)
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {
      // Preserve the original error even if cleanup failed.
    }
    throw error
  }
}
