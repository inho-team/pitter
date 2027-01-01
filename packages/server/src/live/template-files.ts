import { constants } from 'node:fs'
import { openSync, readFileSync, closeSync, fstatSync } from '../diagnostics/sync-fs.js'
import { join } from 'node:path'
import { DraftName, StarterDraft, type DraftLayers } from '@pitter/protocol'

/** Disk drafts fill missing personal defaults. SQLite edits remain authoritative. */
export class TemplateFiles {
  private cache: DraftLayers['personal']
  constructor(private dataDir: string) {}
  invalidate() {
    this.cache = undefined
  }
  read() {
    if (this.cache) return this.cache
    const drafts: NonNullable<DraftLayers['personal']> = {}
    for (const name of DraftName.options) {
      let fd: number | undefined
      try {
        fd = openSync(
          join(this.dataDir, 'templates', name + '.md'),
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        )
        const stat = fstatSync(fd)
        if (!stat.isFile() || stat.size > 64000) continue
        const parsed = StarterDraft.safeParse({ language: 'en', style: 'detailed', body: readFileSync(fd, 'utf8') })
        if (parsed.success) drafts[name] = parsed.data
      } catch {
        /* Missing or inaccessible files leave the built-in draft in place. */
      } finally {
        if (fd !== undefined) closeSync(fd)
      }
    }
    this.cache = drafts
    return drafts
  }
}
