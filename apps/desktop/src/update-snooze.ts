import { readFileSync, rmSync } from 'node:fs'
import { writeJsonAtomic } from './atomic-json.js'

export function updateSnooze(file: string) {
  function read() {
    try {
      const value = JSON.parse(readFileSync(file, 'utf8'))
      if (typeof value?.version === 'string' && Number.isFinite(value.until) && value.until <= 8640000000000000)
        return { version: value.version as string, until: value.until as number }
    } catch {
      // Missing or malformed preferences should never hide an update.
    }
  }
  let saved = read()
  function clear() {
    if (!saved) return
    saved = undefined
    rmSync(file, { force: true })
  }
  return {
    clear,
    later(version: string) {
      const next = { version, until: Date.now() + 86400000 }
      writeJsonAtomic(file, next)
      saved = next
    },
    status(version: string, mandatory = false) {
      if (!saved) return {}
      if (saved.version !== version || saved.until <= Date.now() || mandatory) {
        clear()
        return {}
      }
      return { snoozedUntil: new Date(saved.until).toISOString() }
    },
  }
}
