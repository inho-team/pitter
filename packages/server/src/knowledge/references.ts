import { readFile } from 'node:fs/promises'

type Item = Record<string, unknown>
type Catalog = { set: string; file: string; keys: string[] }
const ui = 'docs/ui-ux/omd-ui-ux-encyclopedia/index.html'
export const referenceSets: Catalog[] = [
  {
    set: 'ux',
    file: 'packages/design/references/ux-data.json',
    keys: ['severity', 'priority', 'category', 'platform', 'id', 'slug'],
  },
  { set: 'companies', file: ui, keys: ['cat', 'terms', 'id'] },
  { set: 'terms', file: ui, keys: ['cat', 'id'] },
  { set: 'video', file: 'docs/video-production/data/terms.json', keys: ['cat', 'diff', 'tags', 'id'] },
  { set: 'arch', file: 'docs/architecture/data/decisions.json', keys: ['cat', 'rev', 'stack', 'matrix', 'id'] },
  { set: 'security', file: 'docs/security-review/data/items.json', keys: ['cat', 'sev', 'lang', 'cwes', 'rank', 'id'] },
  { set: 'release', file: 'docs/release-compliance/data/items.json', keys: ['cat', 'plat', 'level', 'src', 'id'] },
  { set: 'release-sources', file: 'docs/release-compliance/data/sources.json', keys: ['org', 'kind', 'id'] },
]

// Desktop builds extract just the data from the same sources the development server reads.
export async function referenceData({ set, file }: Catalog): Promise<Item[]> {
  const source = await readFile(new URL('../../../../' + file, import.meta.url), 'utf8')
  if (file === ui) {
    const marker = 'const DATA ='
    const start = source.indexOf(marker)
    const end = source.indexOf(';\n', start)
    const stop = end < 0 ? source.indexOf(';\r\n', start) : end
    if (start < 0 || stop < 0) throw new Error('Missing embedded reference data.')
    return JSON.parse(source.slice(start + marker.length, stop))[set]
  }
  const data = JSON.parse(source)
  if (set !== 'ux') return data
  return [
    ...data.nielsen,
    ...data.norman,
    ...data.laws,
    ...data.proMaxGuidelines,
    ...data.proMaxAppGuidelines,
    ...data.proMaxQuickRef,
    ...data.vercelWig.sections.flatMap((section: { rules: Item[] }) => section.rules),
  ]
}

declare const __PITTER_DESKTOP_REFERENCES__: boolean
async function read(set: Catalog): Promise<Item[]> {
  try {
    if (typeof __PITTER_DESKTOP_REFERENCES__ !== 'undefined' && __PITTER_DESKTOP_REFERENCES__) {
      return JSON.parse(await readFile(new URL('./knowledge/references/' + set.set + '.json', import.meta.url), 'utf8'))
    }
    return await referenceData(set)
  } catch {
    throw Object.assign(new Error('Reference data is unavailable.'), { code: 'reference_unavailable' })
  }
}

function filter(where: string) {
  const separator = where.indexOf('=')
  const key = where.slice(0, separator)
  const value = where.slice(separator + 1)
  if (separator < 1 || !value.trim()) throw new Error('Use where=key=value.')
  if (['rev', 'sev', 'rank'].includes(key)) {
    if (!/^\d+(-\d+)?$/.test(value)) throw new Error('Expected an integer or range.')
    const [min = 0, max = min] = value.split('-').map(Number)
    if (!Number.isSafeInteger(max) || min > max) throw new Error('Invalid reference range.')
    return { key, matches: (field: unknown) => typeof field === 'number' && field >= min && field <= max }
  }
  return { key, matches: (field: unknown) => (Array.isArray(field) ? field.includes(value) : field === value) }
}

const fold = (value: string) => value.normalize('NFC').toLowerCase()
function matchesWords(row: Item, words: string[]) {
  if (!words.length) return true
  const text = fold(
    Object.values(row)
      .flat()
      .filter((v) => typeof v === 'string')
      .join(' '),
  )
  return words.every((word) => text.includes(word))
}

function summary({ set, keys }: Catalog, row: Item): Item {
  const title = row.ko ?? row.nameKo ?? row.issue ?? row.n ?? row.title ?? row.t ?? row.en
  const fields = keys.filter((key) => key !== 'id' && key !== 'terms' && row[key] != null).slice(0, 3)
  return { set, id: row.id ?? row.slug, title, ...Object.fromEntries(fields.map((key) => [key, row[key]])) }
}

const allowed = { list: [], search: ['set', 'q', 'where', 'limit'], get: ['set', 'id'] } as const

function select(action: keyof typeof allowed, params: URLSearchParams) {
  const keys: readonly string[] = allowed[action]
  const seen = new Set<string>()
  for (const [key, value] of params) {
    if (!keys.includes(key) || (key !== 'where' && seen.has(key)) || !value.trim())
      throw new Error('Invalid reference parameters.')
    seen.add(key)
  }
  const set = params.get('set')
  const sets = referenceSets.filter((entry) => set === null || entry.set === set)
  if (!sets.length) throw new Error('Unknown reference set. Use refs list.')
  return sets
}

export async function queryReferences(
  action: 'list' | 'search' | 'get',
  params: URLSearchParams,
): Promise<{ items: Item[]; more: boolean }> {
  const sets = select(action, params)
  if (action === 'list') {
    const items = await Promise.all(sets.map(async (entry) => ({ ...entry, count: (await read(entry)).length })))
    return { items, more: false }
  }
  if (action === 'get') {
    const id = params.get('id')
    const entry = sets[0]
    if (!entry || sets.length !== 1 || !id?.trim()) throw new Error('Expected a reference set and ID.')
    const row = (await read(entry)).find((item) => (item.id ?? item.slug) === id)
    return { items: row ? [{ set: entry.set, id, ...row }] : [], more: false }
  }
  const rawLimit = params.get('limit') ?? '5'
  if (!/^([1-9]|1\d|20)$/.test(rawLimit)) throw new Error('Limit must be between 1 and 20.')
  const filters = params.getAll('where').map(filter)
  const eligible = sets.filter((entry) => filters.every((f) => entry.keys.includes(f.key)))
  if (!eligible.length) {
    const keys = [...new Set(sets.flatMap((entry) => entry.keys))]
    throw new Error('No set supports these filters. Available keys: ' + keys.join(', '))
  }
  const words = fold(params.get('q') ?? '')
    .split(/\s+/)
    .filter(Boolean)
  const items: Item[] = []
  for (const entry of eligible) {
    for (const row of await read(entry)) {
      if (!filters.every((f) => f.matches(row[f.key])) || !matchesWords(row, words)) continue
      if (items.length === Number(rawLimit)) return { items, more: true }
      items.push(summary(entry, row))
    }
  }
  return { items, more: false }
}
