import type { translator } from '../i18n/tables.js'
import type { CatalogEntry } from '@pitter/orca-client/mcp-catalog'

export function toolLabels(t: ReturnType<typeof translator>) {
  const text = (key: string, fallback: string) => (t.hasKey(key) ? t(key) : fallback)
  return {
    local: (v: string) => text('tools.status.' + v, v),
    line: (e: CatalogEntry) => text('tools.lines.' + e.id, e.line),
    place: (name: string) => text('tools.places.' + name.replaceAll(' ', ''), name),
  }
}
