import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import ts from 'typescript'

const testFile = /(?:^|\/)(?:test|tests|e2e|__tests__)\/|\.(?:spec|test)\./

/** Casts through unknown, and comments that switch the type checker off. Tests may cast but not use the comments. */
export function escapes(file, text) {
  const results = []
  const casts = !testFile.test(file)
  if (!/@ts-(?:ignore|nocheck|expect-error)/.test(text) && !(casts && /unknown/.test(text))) return results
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
  if (casts) visit(source)
  if (source.checkJsDirective?.enabled === false) results.push('@ts-nocheck')
  for (const directive of source.commentDirectives ?? []) {
    const { pos, end } = directive.range
    const comment = text.slice(pos, end)
    const next = text.slice(end).trimStart().split('\n')[0].trim()
    // @ts-expect-error fails once the error is gone, so a reason in the comment is enough.
    if (/@ts-ignore\b/.test(comment)) results.push('@ts-ignore ' + next)
    else if (!/@ts-expect-error\b.*\p{L}/u.test(comment)) results.push('@ts-expect-error without a reason ' + next)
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
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', '--', 'apps', 'packages'], {
    encoding: 'utf8',
  }).split('\0')
  return (
    [...new Set(files)]
      .filter((file) => /\.[cm]?tsx?$/.test(file))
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
