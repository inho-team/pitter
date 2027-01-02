// A direct node:child_process import makes its file responsible for output limits, timeouts and stopping the process.
// The list of files that import it may shrink but never grow.
// Run `node scripts/lint-process-imports.mjs --ratchet` after removing an import. It only drops files from the list.
// Type-only imports start no process, so they do not count.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const here = dirname(fileURLToPath(import.meta.url))
const repository = join(here, '..')
const baselineFile = join(here, 'process-imports.json')
const loaders = new Set(['require', 'getBuiltinModule'])

const isModule = (node) =>
  !!node && ts.isStringLiteralLike(node) && (node.text === 'node:child_process' || node.text === 'child_process')

function bindsValue(clause) {
  if (!clause) return true
  if (clause.isTypeOnly) return false
  const named = clause.namedBindings
  return !!clause.name || !named || !ts.isNamedImports(named) || named.elements.some((e) => !e.isTypeOnly)
}

/** import('x'), require('x'), module.require('x'), process.getBuiltinModule('x') and createRequire(url)('x'). */
function loads({ expression: callee }) {
  if (callee.kind === ts.SyntaxKind.ImportKeyword) return true
  if (ts.isIdentifier(callee)) return loaders.has(callee.text)
  if (ts.isPropertyAccessExpression(callee)) return loaders.has(callee.name.text)
  return ts.isCallExpression(callee) && /(?:^|\.)createRequire$/.test(callee.expression.getText())
}

/** Whether text, the source of file, loads child_process at run time. Comments and strings do not count. */
export function importsProcess(file, text) {
  if (!text.includes('child_process')) return false
  let found = false
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) found ||= isModule(node.moduleSpecifier) && bindsValue(node.importClause)
    else if (ts.isExportDeclaration(node)) found ||= isModule(node.moduleSpecifier) && !node.isTypeOnly
    else if (ts.isExternalModuleReference(node)) found ||= isModule(node.expression) && !node.parent.isTypeOnly
    else if (ts.isCallExpression(node)) found ||= isModule(node.arguments[0]) && loads(node)
    if (!found) ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true))
  return found
}

/** Runtime sources under apps/<name>/src and packages/<name>/src that import child_process, with / on every system. */
export function scan(root = repository) {
  const files = []
  for (const group of ['apps', 'packages']) {
    for (const name of readdirSync(join(root, group))) {
      const src = join(root, group, name, 'src')
      if (!existsSync(src)) continue
      for (const entry of readdirSync(src, { recursive: true })) {
        const file = [group, name, 'src', ...entry.split(sep)].join(posix.sep)
        if (!/\.[cm]?[jt]sx?$/.test(file) || /\.d\.[cm]?ts$/.test(file)) continue
        if (/\/(?:test|tests|e2e|__tests__|node_modules)\/|\.(?:spec|test)\./.test(file)) continue
        if (importsProcess(file, readFileSync(join(src, entry), 'utf8'))) files.push(file)
      }
    }
  }
  return files.sort()
}

export function audit(files, baseline) {
  const errors = []
  for (const file of files) {
    if (!baseline.includes(file))
      errors.push(
        `${file}: new direct child_process import. Reuse a module that already runs the program and limits its output ` +
          'and time. If none fits, add the file to scripts/process-imports.json by hand and give the reason in the ' +
          'pull request.',
      )
  }
  for (const file of baseline)
    if (!files.includes(file)) errors.push(`${file}: no longer imports child_process. Run --ratchet.`)
  return errors
}

/** The baseline without the files that stopped importing child_process. New files are never added. */
export function ratchet(files, baseline) {
  return baseline.filter((file) => files.includes(file)).sort()
}

if (import.meta.main) {
  const files = scan()
  if (!files.length) throw new Error(`No files to check: ${repository}`)
  let baseline = JSON.parse(readFileSync(baselineFile, 'utf8'))
  if (process.argv.includes('--ratchet')) {
    baseline = ratchet(files, baseline)
    writeFileSync(baselineFile, JSON.stringify(baseline, null, 2) + '\n')
    console.log(`Recorded ${baseline.length} files.`)
  }
  const errors = audit(files, baseline)
  for (const error of errors) console.error(`  ${error}`)
  if (errors.length) {
    console.error('Process import rule violations (scripts/lint-process-imports.mjs).')
    process.exit(1)
  }
}
