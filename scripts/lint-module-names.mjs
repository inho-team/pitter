import { existsSync, globSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join, posix, sep } from 'node:path'
import ts from 'typescript'

// Keep the two responsibilities for each pair in docs/development.md.
const pairs = new Set(['browser', 'cli', 'connections', 'design', 'mail'])
const existing = new Set([
  'packages/cli/src/install.ts -> ../../server/src/cli/connection-file.js',
  'packages/cli/test/install-connection.test.ts -> ../../server/src/cli/connection-file.js',
])

function fail(message) {
  console.error(message)
  process.exitCode = 1
}

const domains = new Map()
for (const folder of readdirSync('packages/server/src', { withFileTypes: true })) {
  const manifest = join('packages', folder.name, 'package.json')
  if (!folder.isDirectory() || !existsSync(manifest)) continue
  if (!pairs.has(folder.name)) fail('Undocumented package and server folder pair: ' + folder.name)
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
  const exports = pkg.exports
  const keys = typeof exports === 'string' ? ['.'] : Object.keys(exports ?? {}).filter((key) => exports[key] !== null)
  domains.set(folder.name, { name: pkg.name, keys })
}

function check(file, id) {
  const [, pkg, src, folder] = file.split('/')
  const relative = id.startsWith('.') ? posix.join(posix.dirname(file), id.replaceAll('\\', '/')) : ''
  const under = (path, root) => path === root || path.startsWith(root + '/')
  const edge = file + ' -> ' + id
  if (pkg !== 'server') {
    if (under(id, '@pitter/server') || under(relative, 'packages/server')) {
      if (!existing.delete(edge)) fail('Package imports server: ' + edge)
    }
    return
  }
  const domain = src === 'src' && domains.get(folder)
  if (!domain) return
  if (
    under(relative, 'packages/' + folder) ||
    (under(id, domain.name) && !domain.keys.includes('.' + id.slice(domain.name.length)))
  ) {
    fail('Use a declared package export: ' + edge)
  }
}

const ignored = new Set(['node_modules', 'dist', 'out', 'coverage', 'target', '.build'])
for (const path of globSync('packages/*/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}', {
  exclude: (p) => ignored.has(basename(p)),
})) {
  const file = path.split(sep).join('/')
  const text = readFileSync(path, 'utf8')
  if (!/\b(?:import|export|require)\b/.test(text)) continue
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
  function visit(node) {
    let spec
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) spec = node.argument.literal
    else if (ts.isExternalModuleReference(node)) spec = node.expression
    else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    )
      spec = node.arguments[0]
    if (spec && ts.isStringLiteralLike(spec)) check(file, spec.text)
    ts.forEachChild(node, visit)
  }
  visit(source)
}
for (const edge of existing) fail('Remove the obsolete server import exception: ' + edge)
