// Synchronous node:fs calls in packages/server/src block the event loop while the server answers requests.
// The count per file may shrink but never grow. Run `node scripts/lint-sync-fs.mjs --ratchet` after removing calls.
// A file that genuinely needs a new synchronous call (storage keeps a synchronous database by design) needs its
// baseline raised by hand, with the reason in the pull request description.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const src = join(here, '../packages/server/src')
const baselineFile = join(here, 'sync-fs.json')

/** Names this file binds to a synchronous node:fs function, and any namespace it imports node:fs as. */
export function syncNames(text) {
  const names = new Set()
  const namespaces = new Set()
  const source = String.raw`(?:(?:node:)?fs|[./]*diagnostics/sync-fs\.js)`
  for (const [, clause] of text.matchAll(new RegExp(String.raw`import\s+([^'"]*?)\s*from\s*['"]${source}['"]`, 'g'))) {
    const star = clause.match(/^\*\s+as\s+(\w+)$/)
    if (star) {
      namespaces.add(star[1])
      continue
    }
    const braces = clause.match(/\{([^}]*)\}/)
    if (!braces) continue
    for (const part of braces[1].split(',')) {
      const [imported, local] = part.trim().split(/\s+as\s+/)
      const bound = (local ?? imported ?? '').trim()
      if (imported?.trim().endsWith('Sync') && bound) names.add(bound)
    }
  }
  return { names, namespaces }
}

export function countSyncCalls(text) {
  const { names, namespaces } = syncNames(text)
  let total = 0
  for (const name of names) total += text.match(new RegExp(`\\b${name}\\s*\\(`, 'g'))?.length ?? 0
  for (const space of namespaces) total += text.match(new RegExp(`\\b${space}\\.\\w+Sync\\s*\\(`, 'g'))?.length ?? 0
  return total
}

export function scan(root = src) {
  const counts = {}
  for (const file of readdirSync(root, { recursive: true })) {
    if (!file.endsWith('.ts') || file.endsWith('.d.ts')) continue
    const count = countSyncCalls(readFileSync(join(root, file), 'utf8'))
    if (count) counts[file.split(sep).join(posix.sep)] = count
  }
  return counts
}

export function audit(counts, baseline) {
  const errors = []
  for (const [file, count] of Object.entries(counts)) {
    const allowed = baseline[file]
    if (allowed === undefined) errors.push(`${file}: ${count} new synchronous fs calls. Use node:fs/promises instead.`)
    else if (count > allowed) errors.push(`${file}: ${count} synchronous fs calls, up from ${allowed}.`)
  }
  for (const [file, allowed] of Object.entries(baseline))
    if ((counts[file] ?? 0) < allowed) errors.push(`${file}: now ${counts[file] ?? 0} of ${allowed}. Run --ratchet.`)
  return errors
}

if (import.meta.main) {
  const counts = scan()
  if (!Object.keys(counts).length) throw new Error(`No files to check: ${src}`)
  if (process.argv.includes('--ratchet')) {
    const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)))
    writeFileSync(baselineFile, JSON.stringify(sorted, null, 2) + '\n')
    console.log(
      `Recorded ${Object.values(counts).reduce((a, b) => a + b, 0)} calls in ${Object.keys(counts).length} files.`,
    )
  } else {
    const errors = audit(counts, JSON.parse(readFileSync(baselineFile, 'utf8')))
    for (const error of errors) console.error(`  ${error}`)
    if (errors.length) {
      console.error('Synchronous fs rule violations (scripts/lint-sync-fs.mjs).')
      process.exit(1)
    }
  }
}
