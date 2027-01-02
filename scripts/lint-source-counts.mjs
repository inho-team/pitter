// Two things that should live in one place but are still scattered, counted per file under apps/<name>/src and
// packages/<name>/src. A count may shrink but never grow.
//   env: reads of process.env outside the package's own src/env.ts.
//   sql: values written into SQL text with ${...} or +, except ${identifier(...)}.
// Run `node scripts/lint-source-counts.mjs --ratchet` after removing some. It never raises a count: edit
// scripts/source-counts.json by hand and give the reason in the pull request. `pnpm lint` runs this from lint-limits.mjs.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const here = dirname(fileURLToPath(import.meta.url))
const repository = join(here, '..')
const baselineFile = join(here, 'source-counts.json')

const ADVICE = {
  env: "Read it in the package's src/env.ts, or take the environment as a parameter.",
  sql: 'Bind the value with ?, or pass a table or column name through identifier() from packages/server/src/storage.',
}
const SQL =
  /^\s*(?:SELECT|INSERT\s+(?:INTO|OR)|REPLACE\s+INTO|UPDATE|DELETE\s+FROM|CREATE|DROP|ALTER|PRAGMA|WITH)\s+[\w"*$([]/

const key = (node) =>
  ts.isPropertyAccessExpression(node)
    ? node.name.text
    : ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)
      ? node.argumentExpression.text
      : undefined
const isProcess = (node) => (ts.isIdentifier(node) ? node.text : key(node)) === 'process'

/** process.env, process['env'], globalThis.process.env, const { env } = process and import { env } from 'node:process'. */
function readsEnv(node) {
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
    return key(node) === 'env' && isProcess(node.expression)
  if (ts.isBindingElement(node)) {
    const { initializer } = node.parent.parent
    return (node.propertyName ?? node.name).getText() === 'env' && !!initializer && isProcess(initializer)
  }
  if (ts.isImportSpecifier(node)) {
    const from = node.parent.parent.parent.moduleSpecifier
    return (node.propertyName ?? node.name).text === 'env' && /^(?:node:)?process$/.test(from.text)
  }
  return false
}

const isIdentifierCall = (node) => ts.isCallExpression(node) && node.expression.getText() === 'identifier'
const isPlus = (node) => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken
/** The parts of 'a' + b + 'c', left to right. */
const parts = (node) => (isPlus(node) ? [...parts(node.left), ...parts(node.right)] : [node])
const firstText = (node) => (ts.isTemplateExpression(node) ? node.getText().slice(1) : (node.text ?? ''))

/** How many values are written into the SQL text that starts at this node. */
function interpolations(node) {
  if (isPlus(node.parent)) return 0
  const pieces = parts(node)
  if (!ts.isStringLiteralLike(pieces[0]) && !ts.isTemplateExpression(pieces[0])) return 0
  if (!SQL.test(firstText(pieces[0]) + (pieces.length > 1 ? '$' : ''))) return 0
  return pieces
    .flatMap((piece) => (ts.isTemplateExpression(piece) ? piece.templateSpans.map((span) => span.expression) : [piece]))
    .filter((piece) => !ts.isStringLiteralLike(piece) && !isIdentifierCall(piece)).length
}

/** Counts both in text, the source of file. Comments and plain strings do not count. */
export function count(file, text) {
  const total = { env: 0, sql: 0 }
  const visit = (node) => {
    if (readsEnv(node)) total.env++
    if (ts.isTemplateExpression(node) || isPlus(node)) total.sql += interpolations(node)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true))
  if (/^[^/]+\/[^/]+\/src\/env\.ts$/.test(file)) total.env = 0
  return total
}

/** Counts per rule and file, with / on every system. */
export function scan(root = repository) {
  const counts = { env: {}, sql: {} }
  for (const group of ['apps', 'packages']) {
    for (const name of readdirSync(join(root, group)).sort()) {
      const src = join(root, group, name, 'src')
      if (!existsSync(src)) continue
      for (const entry of readdirSync(src, { recursive: true }).sort()) {
        const file = [group, name, 'src', ...entry.split(sep)].join(posix.sep)
        if (!/\.[cm]?[jt]sx?$/.test(file) || /\.d\.[cm]?ts$/.test(file)) continue
        if (/\/(?:test|tests|e2e|__tests__|node_modules)\/|\.(?:spec|test)\./.test(file)) continue
        const found = count(file, readFileSync(join(src, entry), 'utf8'))
        for (const rule of Object.keys(counts)) if (found[rule]) counts[rule][file] = found[rule]
      }
    }
  }
  return counts
}

export function audit(counts, baseline) {
  return Object.keys(ADVICE).flatMap((rule) => {
    const files = new Set([...Object.keys(counts[rule]), ...Object.keys(baseline[rule])])
    return [...files].flatMap((file) => {
      const now = counts[rule][file] ?? 0
      const allowed = baseline[rule][file] ?? 0
      if (now > allowed) return [`${file}: ${now} ${rule} uses, ${allowed} allowed. ${ADVICE[rule]}`]
      if (now < allowed)
        return [`${file}: now ${now} of ${allowed} ${rule} uses. Run node scripts/lint-source-counts.mjs --ratchet.`]
      return []
    })
  })
}

/** The baseline with lower counts taken over. Higher counts and new files are left for a person to add. */
export function ratchet(counts, baseline) {
  return Object.fromEntries(
    Object.entries(baseline).map(([rule, files]) => [
      rule,
      Object.fromEntries(
        Object.entries(files)
          .map(([file, allowed]) => [file, Math.min(allowed, counts[rule][file] ?? 0)])
          .filter(([, allowed]) => allowed),
      ),
    ]),
  )
}

export function check() {
  const counts = scan()
  return { counts, errors: audit(counts, JSON.parse(readFileSync(baselineFile, 'utf8'))) }
}

if (import.meta.main) {
  if (process.argv.includes('--ratchet')) {
    const next = ratchet(scan(), JSON.parse(readFileSync(baselineFile, 'utf8')))
    writeFileSync(baselineFile, JSON.stringify(next, null, 2) + '\n')
  }
  const { errors } = check()
  for (const error of errors) console.error(error)
  if (errors.length) process.exitCode = 1
}
