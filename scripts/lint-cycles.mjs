// .js로 쓴 경로도 실제 .tsx와 연결한다. 타입과 동적 import도 검사한다.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import ts from 'typescript'

const entries = new Map()
const files = new Set()
for (const base of ['apps', 'packages']) {
  for (const dir of readdirSync(base)) {
    const root = join(base, dir)
    if (!existsSync(join(root, 'package.json'))) continue
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    const paths = typeof pkg.exports === 'string' ? { '.': pkg.exports } : pkg.exports
    for (const [name, target] of Object.entries(paths ?? {})) {
      if (typeof target === 'string') entries.set(pkg.name + name.slice(1), join(root, target))
    }
    for (const file of readdirSync(root)) if (/\.tsx?$/.test(file)) files.add(join(root, file))
    for (const sub of ['src', 'app', 'test', 'scripts', 'conformance', 'e2e', 'e2e-pwa']) {
      const src = join(root, sub)
      if (!existsSync(src)) continue
      for (const file of readdirSync(src, { recursive: true })) if (/\.tsx?$/.test(file)) files.add(join(src, file))
    }
  }
}

function checkBoundary(file, id, path) {
  const app = file.split(sep)[1]
  const target = path?.split(sep)
  const other = id.match(/^@pitter\/(mobile|web)(?:\/|$)/)?.[1] ?? (target?.[0] === 'apps' ? target[1] : undefined)
  if (
    other &&
    (file.startsWith(join('packages', 'app-core') + sep) ||
      (['mobile', 'web'].includes(app) && ['mobile', 'web'].includes(other) && other !== app))
  ) {
    console.error(`${file}: forbidden application import ${id}`)
    process.exitCode = 1
  }
}

function dependencies(file) {
  const found = new Set()
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
  function visit(node) {
    let spec
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) spec = node.arguments[0]
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) spec = node.argument.literal
    if (spec && ts.isStringLiteralLike(spec)) {
      const id = spec.text
      const path = id.startsWith('.') ? join(dirname(file), id) : entries.get(id)
      checkBoundary(file, id, path)
      if (!path) return
      const stem = path.replace(/\.js$/, '')
      const resolved = [path, stem + '.ts', stem + '.tsx', join(stem, 'index.ts'), join(stem, 'index.tsx')].find((p) =>
        files.has(p),
      )
      if (resolved) found.add(resolved)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const done = new Set()
const stack = new Set()
function check(file) {
  if (stack.has(file)) {
    const path = [...stack]
    console.error([...path.slice(path.indexOf(file)), file].join(' → '))
    process.exitCode = 1
    return
  }
  if (done.has(file)) return
  stack.add(file)
  for (const dep of dependencies(file)) check(dep)
  stack.delete(file)
  done.add(file)
}
if (!files.size) throw new Error('No source files found')
for (const file of files) check(file)
console.log(`Checked ${files.size} source files for import cycles.`)
