// The web and phone apps keep separate copies of many messages under the same key. A key in both apps must have the
// same text and the same {placeholders}, unless scripts/locale-drift.json records the difference.
// Each entry lists what may differ: "en", "ko" (the text in that language) or "placeholders".
// Add an entry by hand when a difference is intended. Run `node scripts/lint-locale-drift.mjs --prune` to drop entries
// that no longer differ.
import { readFileSync, writeFileSync } from 'node:fs'
import { tsImport } from 'tsx/esm/api'

const recordFile = new URL('locale-drift.json', import.meta.url)
const folders = { web: '../apps/web/src/i18n/messages', phone: '../apps/mobile/src/i18n/text' }
const languages = ['en', 'ko']

const placeholders = (text) => [...new Set(text.match(/\{\w+\}/g))].sort().join()

/** What differs for each key in both apps. Tables are `{ en: { key: text }, ko: { key: text } }`. */
export function differences(web, phone) {
  const found = {}
  for (const key of Object.keys(web.en).sort()) {
    if (!Object.hasOwn(phone.en, key)) continue
    const kinds = languages.filter((language) => web[language][key] !== phone[language][key])
    if (kinds.some((language) => placeholders(web[language][key]) !== placeholders(phone[language][key])))
      kinds.push('placeholders')
    if (kinds.length) found[key] = kinds
  }
  return found
}

export function audit(found, recorded) {
  const errors = []
  for (const key of new Set([...Object.keys(found), ...Object.keys(recorded)])) {
    const now = found[key] ?? []
    const allowed = recorded[key] ?? []
    for (const kind of now)
      if (!allowed.includes(kind))
        errors.push(
          `${key}: the web and phone ${kind === 'placeholders' ? 'placeholders' : `"${kind}" texts`} differ. ` +
            `Make them match, or record "${kind}" under this key if the difference is intended.`,
        )
    const stale = allowed.filter((kind) => !now.includes(kind))
    if (stale.length) errors.push(`${key}: the recorded difference (${stale.join(', ')}) is gone. Run --prune.`)
  }
  return errors
}

/** The recorded differences that still exist. New ones are never added. */
export function prune(found, recorded) {
  const kept = Object.entries(recorded).map(([key, kinds]) => [key, kinds.filter((kind) => found[key]?.includes(kind))])
  return Object.fromEntries(kept.filter(([, kinds]) => kinds.length))
}

/** One key per line, as prettier formats it, so that branches rarely conflict. */
export const format = (recorded) =>
  `{\n${Object.entries(recorded)
    .map(([key, kinds]) => `  ${JSON.stringify(key)}: [${kinds.map((kind) => JSON.stringify(kind)).join(', ')}]`)
    .join(',\n')}\n}\n`

async function load(folder) {
  const tables = {}
  for (const language of languages) {
    const table = (await tsImport(`${folder}/${language}.ts`, import.meta.url))[language]
    if (!table || !Object.keys(table).length) throw new Error(`No messages to check: ${folder}/${language}.ts`)
    tables[language] = table
  }
  return tables
}

if (import.meta.main) {
  const found = differences(await load(folders.web), await load(folders.phone))
  const recorded = JSON.parse(readFileSync(recordFile, 'utf8'))
  if (process.argv.includes('--prune')) {
    const kept = prune(found, recorded)
    writeFileSync(recordFile, format(kept))
    console.log(`Kept ${Object.keys(kept).length} of ${Object.keys(recorded).length} keys.`)
  } else {
    const errors = audit(found, recorded)
    for (const error of errors) console.error(`  ${error}`)
    if (errors.length) {
      console.error('The web and phone texts drifted apart (scripts/lint-locale-drift.mjs, scripts/locale-drift.json).')
      process.exit(1)
    }
  }
}
