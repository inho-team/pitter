// Rust ceilings for packages/video-engine: lines per file and functions excused from clippy::too_many_lines.
// Clippy has no file length lint, and nothing else counts the excused functions.
// scripts/lint-limits.mjs runs this check, so `pnpm lint` covers it. It reads source text and needs no cargo.
// Run `node scripts/lint-video-engine.mjs --ratchet` after reducing a file. It never raises a ceiling: edit
// video-engine-limits.json by hand for that, with the reason in the pull request description.
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const baselineFile = join(import.meta.dirname, 'video-engine-limits.json')

/** Blank and comment lines do not count, as with max-lines in .oxlintrc.limits.json. */
export const MAX_LINES = 500
// Exact ceilings would fail every open pull request that adds a few lines to a listed file, and each one would
// have to edit the same JSON. --ratchet leaves ROOM to ROOM + STEP - 1 lines, and a ceiling counts as stale
// only when more than SLACK lines are unused. SLACK exceeds that room, so small edits never need a ratchet.
const ROOM = 100
const STEP = 50
const SLACK = 200

const token =
  /\/\/[^\n]*|\/\*|\b(?:br|cr|r)(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\])*"|'(?:\\(?:u\{[^}]*\}|x[\da-fA-F]{2}|[\s\S])|[^'\\\n])'/g

/** Blanks comments and masks the contents of strings. Line breaks stay. */
export function code(text) {
  let result = ''
  let from = 0
  token.lastIndex = 0
  for (let match = token.exec(text); match; match = token.exec(text)) {
    result += text.slice(from, match.index)
    let end = token.lastIndex
    if (match[0] === '/*') {
      // Rust block comments nest.
      const edge = /\/\*|\*\//g
      edge.lastIndex = end
      let depth = 1
      while (depth) {
        const next = edge.exec(text)
        if (!next) break
        depth += next[0] === '/*' ? 1 : -1
      }
      end = depth ? text.length : edge.lastIndex
    }
    const comment = match[0].startsWith('/')
    result += text.slice(match.index, end).replace(/\S/g, comment ? ' ' : '_')
    from = token.lastIndex = end
  }
  return result + text.slice(from)
}

export function measure(text) {
  const source = code(text)
  let longFunctions = 0
  // clippy::pedantic contains too_many_lines, so allowing the group hides long functions as well.
  for (const [, lints] of source.matchAll(/\b(?:allow|expect)\s*\(([^()]*)\)/g))
    if (/\bclippy\s*::\s*(?:too_many_lines|pedantic)\b/.test(lints)) longFunctions++
  return { lines: source.split('\n').filter((line) => line.trim()).length, longFunctions }
}

export function scan(cwd = root) {
  const args = ['ls-files', '-co', '--exclude-standard', '-z', '--', 'packages/video-engine']
  const files = execFileSync('git', args, { cwd, encoding: 'utf8' }).split('\0')
  const counts = {}
  // Git prints forward slashes on every system. The index still lists files deleted locally.
  for (const file of [...new Set(files)].filter((name) => name.endsWith('.rs')).sort())
    if (statSync(join(cwd, file), { throwIfNoEntry: false }))
      counts[file] = measure(readFileSync(join(cwd, file), 'utf8'))
  return counts
}

export function audit(counts, baseline) {
  const errors = []
  for (const [file, { lines, longFunctions }] of Object.entries(counts)) {
    const ceiling = baseline.lines[file]
    if (ceiling === undefined) {
      if (lines > MAX_LINES) errors.push(`${file}: ${lines} lines of code, over ${MAX_LINES}. Split the file.`)
    } else if (lines > ceiling) errors.push(`${file}: ${lines} lines of code, over its ceiling of ${ceiling}.`)
    const excused = baseline.longFunctions[file] ?? 0
    if (longFunctions > excused)
      errors.push(`${file}: ${longFunctions} too_many_lines exceptions, up from ${excused}. Split the function.`)
  }
  for (const [file, ceiling] of Object.entries(baseline.lines)) {
    const lines = counts[file]?.lines ?? 0
    if (lines <= MAX_LINES || ceiling - lines > SLACK)
      errors.push(`${file}: now ${lines} lines of code, ceiling ${ceiling}. Run --ratchet.`)
  }
  for (const [file, excused] of Object.entries(baseline.longFunctions)) {
    const now = counts[file]?.longFunctions ?? 0
    if (now < excused || excused < 1)
      errors.push(`${file}: now ${now} of ${excused} too_many_lines exceptions. Run --ratchet.`)
  }
  return errors
}

/** Lowers and drops ceilings. New violations and growth stay errors. */
export function ratchet(counts, baseline) {
  const next = { lines: {}, longFunctions: {} }
  for (const [file, ceiling] of Object.entries(baseline.lines)) {
    const lines = counts[file]?.lines ?? 0
    if (lines > MAX_LINES) next.lines[file] = Math.min(ceiling, Math.ceil((lines + ROOM) / STEP) * STEP)
  }
  for (const [file, excused] of Object.entries(baseline.longFunctions)) {
    const now = counts[file]?.longFunctions ?? 0
    if (now) next.longFunctions[file] = Math.min(excused, now)
  }
  return next
}

export function check(cwd = root, baseline = JSON.parse(readFileSync(baselineFile, 'utf8'))) {
  const counts = scan(cwd)
  // A moved folder must not count as a pass.
  if (!Object.keys(counts).length) throw new Error('No Rust files to check in packages/video-engine')
  return { counts, errors: audit(counts, baseline) }
}

if (import.meta.main) {
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'))
  let { counts, errors } = check(root, baseline)
  if (process.argv.includes('--ratchet')) {
    const next = ratchet(counts, baseline)
    writeFileSync(baselineFile, JSON.stringify(next, null, 2) + '\n')
    console.log(
      `Recorded ${Object.keys(next.lines).length} files and ${Object.keys(next.longFunctions).length} with exceptions.`,
    )
    errors = audit(counts, next)
  }
  for (const error of errors) console.error(error)
  if (errors.length) process.exitCode = 1
}
