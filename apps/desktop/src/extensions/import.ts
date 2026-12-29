import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ExtensionImported } from '@pitter/protocol'

const roots = new Map(
  Object.entries({
    chrome: 'Google/Chrome',
    chromium: 'Chromium',
    edge: 'Microsoft Edge',
    brave: 'BraveSoftware/Brave-Browser',
    arc: 'Arc/User Data',
    comet: 'Comet',
    helium: 'net.imput.helium',
    vivaldi: 'Vivaldi',
  }),
)
type Setting = {
  manifest?: { name?: string; manifest_version?: number }
  location: number
  was_installed_by_default?: boolean
  from_webstore?: boolean
  disable_reasons?: number[] | number
}
export async function discover(home: string, source: string, from: string) {
  const product = roots.get(source)
  if (!product || !from || /[\\/:\0]/.test(from) || from.includes('..') || from === '.')
    throw new Error('Invalid browser profile')
  const root =
    process.platform === 'win32'
      ? join(
          home,
          'AppData/Local',
          source === 'edge' ? 'Microsoft/Edge' : source === 'comet' ? 'Perplexity/Comet' : product,
          'User Data',
        )
      : join(home, 'Library/Application Support', product)
  const settings = new Map<string, Setting>()
  for (const file of ['Preferences', 'Secure Preferences']) {
    const text = await readFile(join(root, from, file), 'utf8').catch(() => undefined)
    if (!text) continue
    const data = JSON.parse(text) as { extensions?: { settings?: Record<string, Setting> } }
    for (const [id, item] of Object.entries(data.extensions?.settings ?? {})) settings.set(id, item)
  }
  return [...settings].flatMap(([id, s]) => {
    if (
      !/^[a-p]{32}$/.test(id) ||
      s.was_installed_by_default ||
      (Array.isArray(s.disable_reasons) ? s.disable_reasons.length : s.disable_reasons)
    )
      return []
    const name = s.manifest?.name ?? id
    const reason =
      s.manifest?.manifest_version === 2
        ? 'Manifest V2 extensions are no longer supported'
        : !s.from_webstore || s.location !== 1
          ? 'Only Chrome Web Store extensions can be imported'
          : ''
    return [{ id, name, reason }]
  })
}
export async function importItems(
  entries: Awaited<ReturnType<typeof discover>>,
  has: (id: string) => boolean,
  install: (id: string) => Promise<boolean>,
): Promise<ExtensionImported> {
  const result: Extract<ExtensionImported, { ok: true }> = { ok: true, installed: [], already: 0, skipped: [] }
  for (const row of entries) {
    if (has(row.id)) result.already++
    else if (row.reason) result.skipped.push(row)
    else if (await install(row.id).catch(() => false)) result.installed.push(row.name)
    else
      result.skipped.push({ ...row, reason: 'Could not add this extension. Try adding it from the Chrome Web Store.' })
  }
  return result
}
