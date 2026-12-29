import { settingsServices } from '../i18n/messages/settings-services.en.js'
import type { translator } from '../i18n/tables.js'
import type { CatalogEntry } from '@pitter/core-runtime/mcp-catalog'

const englishLines: Readonly<Record<string, string>> = settingsServices
export const englishLine = (e: CatalogEntry) => englishLines['tools.lines.' + e.id] ?? e.name
export function toolLabels(t: ReturnType<typeof translator>) {
  const text = (key: string, fallback: string) => (t.hasKey(key) ? t(key) : fallback)
  return {
    local: (v: string) => text('tools.status.' + v, v),
    line: (e: CatalogEntry) => text('tools.lines.' + e.id, englishLine(e)),
    place: (name: string) => text('tools.places.' + name.replaceAll(' ', ''), name),
  }
}
