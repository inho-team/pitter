import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import ts from 'typescript'

export function escapes(file, text) {
  const results = []
  if (!/unknown|@ts-ignore/.test(text)) return results
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  function visit(node) {
    if (ts.isAsExpression(node)) {
      let value = node.expression
      while (ts.isParenthesizedExpression(value)) value = value.expression
      if (ts.isAsExpression(value) && value.type.kind === ts.SyntaxKind.UnknownKeyword)
        results.push(node.getText(source).replace(/\s+/g, ' '))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  for (const directive of source.commentDirectives ?? []) {
    const { pos, end } = directive.range
    if (/@ts-ignore\b/.test(text.slice(pos, end)))
      results.push('@ts-ignore ' + text.slice(end).trimStart().split('\n')[0].trim())
  }
  return results
}

export function audit(actual, allowed) {
  const left = new Map()
  for (const { file, expression, reason } of allowed) {
    const key = file + ' ' + expression
    if (!reason?.trim()) throw new Error('Missing reason for ' + key)
    left.set(key, (left.get(key) ?? 0) + 1)
  }
  const errors = []
  for (const { file, expression } of actual) {
    const key = file + ' ' + expression
    const count = left.get(key) ?? 0
    if (!count) errors.push('Unreviewed type escape: ' + key)
    else left.set(key, count - 1)
  }
  for (const [key, count] of left) if (count) errors.push('Remove obsolete type escape: ' + key)
  return errors
}

export function collect() {
  const files = execFileSync(
    'git',
    ['ls-files', '-co', '--exclude-standard', '-z', '--', 'apps', 'packages', 'spikes'],
    { encoding: 'utf8' },
  ).split('\0')
  return (
    [...new Set(files)]
      .filter((f) => /\.[cm]?tsx?$/.test(f) && !/(?:^|\/)(?:test|tests|e2e|__tests__)\/|\.(?:spec|test)\./.test(f))
      // The index still lists files deleted locally until the deletion is staged.
      .filter((file) => statSync(file, { throwIfNoEntry: false }) !== undefined)
      .flatMap((file) => escapes(file, readFileSync(file, 'utf8')).map((expression) => ({ file, expression })))
  )
}

if (import.meta.main) {
  const errors = audit(collect(), JSON.parse(readFileSync(new URL('./type-escapes.json', import.meta.url), 'utf8')))
  for (const error of errors) console.error(error)
  if (errors.length) process.exitCode = 1
}
