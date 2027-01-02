import { globSync, readFileSync } from 'node:fs'
import { posix, sep } from 'node:path'
import { expect, test } from 'vitest'
import ts from 'typescript'

// The boundary of a field or an outline button needs 3:1 (WCAG 1.4.11). --ui-line has it. The divider colors do not.
const WEAK = /--(?:line[234]?|chat-composer-line)\b(?!-)/
const CONTROLS = new Set(['button', 'input', 'select', 'textarea'])
/** Boxes that draw the border of a bare field inside them. */
const BOX_CLASSES = ['field-box', 'room-compose']
const BOX_ATTRIBUTES = ['data-composer']

const parse = (file: string, text: string) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

const read = (pattern: string) =>
  globSync(pattern).map((file) => ({ file: file.split(sep).join('/'), text: readFileSync(file, 'utf8') }))

/** Calls `see` with every attribute of every native control and field box. */
function attributes(source: ts.SourceFile, see: (name: string, value: ts.Node) => void) {
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const own = node.attributes.properties.filter(ts.isJsxAttribute)
      const named = (names: string[]) => own.some((attribute) => names.includes(attribute.name.getText()))
      const box = own.some(
        (attribute) =>
          attribute.name.getText() === 'className' &&
          BOX_CLASSES.some((name) => attribute.initializer?.getText().includes(name)),
      )
      // A ticket card is a button, but its text identifies it. Cards keep the divider color.
      if ((CONTROLS.has(node.tagName.getText()) && !named(['data-ticket'])) || box || named(BOX_ATTRIBUTES))
        for (const attribute of node.attributes.properties)
          if (ts.isJsxSpreadAttribute(attribute)) see('...', attribute.expression)
          else if (attribute.initializer) see(attribute.name.getText(), attribute.initializer)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

/** Classes that a native control carries somewhere in the app. */
function controlClasses(sources: ts.SourceFile[]) {
  const classes = new Set<string>()
  const strings = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node))
      for (const name of node.text.split(/\s+/)) if (name) classes.add(name)
    ts.forEachChild(node, strings)
  }
  for (const source of sources) attributes(source, (name, value) => name === 'className' && strings(value))
  return classes
}

/** Top-level and local constants by name. Two functions of one file may use the same name. */
function constantsOf(source: ts.SourceFile) {
  const constants = new Map<string, ts.Node[]>()
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer)
      constants.set(node.name.text, [...(constants.get(node.name.text) ?? []), node.initializer])
    ts.forEachChild(node, visit)
  }
  visit(source)
  return constants
}

/** Inline styles of native controls with a weak border, also through a constant of the same or another file. */
function weakInline(sources: ts.SourceFile[]) {
  const all = new Map(sources.map((source) => [source, constantsOf(source)]))
  const files = new Map([...all].map(([source, constants]) => [source.fileName.replace(/\.tsx?$/, ''), constants]))
  return sources.flatMap((source) => {
    const imported = new Map<string, ts.Node[]>()
    for (const statement of source.statements)
      if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
        const path = posix.join(posix.dirname(source.fileName), statement.moduleSpecifier.text.replace(/\.js$/, ''))
        const names = statement.importClause?.namedBindings
        if (names && ts.isNamedImports(names))
          for (const { name } of names.elements) imported.set(name.text, files.get(path)?.get(name.text) ?? [])
      }
    const weak = (node: ts.Node, seen: Set<ts.Node>): boolean => {
      if (seen.has(node)) return false
      seen.add(node)
      if (ts.isPropertyAssignment(node)) {
        const name = node.name.getText()
        if (name === 'style') return weak(node.initializer, seen)
        return /^(?:border|borderColor)$/.test(name) && WEAK.test(node.initializer.getText())
      }
      const constants = ts.isIdentifier(node) ? (all.get(source)!.get(node.text) ?? imported.get(node.text) ?? []) : []
      return (
        constants.some((constant) => weak(constant, seen)) ||
        (ts.forEachChild(node, (child) => weak(child, seen) || undefined) ?? false)
      )
    }
    const hits: string[] = []
    attributes(source, (name, value) => {
      if (/^(?:style|\.\.\.)$/.test(name) && weak(value, new Set()))
        hits.push(`${source.fileName}:${source.getLineAndCharacterOfPosition(value.getStart()).line + 1}`)
    })
    return hits
  })
}

/** Splits at a separator outside brackets. */
function split(text: string, separator: RegExp) {
  const parts = ['']
  let depth = 0
  for (const char of text) {
    if ('(['.includes(char)) depth++
    if (')]'.includes(char)) depth--
    if (depth === 0 && separator.test(char)) parts.push('')
    else parts[parts.length - 1] += char
  }
  return parts.map((part) => part.trim()).filter(Boolean)
}

/** True if a selector can end at a native control. */
function endsAtControl(selector: string, classes: Set<string>): boolean {
  return split(selector, /,/).some((one) => {
    const last = split(one, /[\s>+~]/).at(-1) ?? ''
    if (last.includes('::')) return false
    const own = last.replace(/:(?:not|has)\((?:[^()]|\([^()]*\))*\)/g, '')
    for (const [, inner] of own.matchAll(/:(?:is|where)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g))
      if (endsAtControl(inner!, classes)) return true
    const plain = own.replace(/\[[^\]]*\]|:[\w-]+\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, '')
    return (
      CONTROLS.has(/^[a-z]+/.exec(plain)?.[0] ?? '') ||
      [...plain.matchAll(/\.([\w-]+)/g)].some(([, name]) => classes.has(name!))
    )
  })
}

/** Selectors of the rules that draw a weak border around a native control. */
function weakRules(css: string, classes: Set<string>) {
  const hits: string[] = []
  const open: string[] = []
  let text = ''
  const declare = () => {
    if (/^\s*border(?:-color)?\s*:/.test(text) && WEAK.test(text)) {
      const at = open.findLast((selector) => !selector.startsWith('@')) ?? ''
      const nested = at.startsWith('&') && !/[\s>+~]/.test(at)
      const parent = open.filter((selector) => !selector.startsWith('@') && !selector.startsWith('&')).at(-1) ?? ''
      if (endsAtControl(nested ? parent : at, classes)) hits.push(nested ? parent + ' ' + at : at)
    }
    text = ''
  }
  for (const char of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (char === '{') {
      open.push(text.trim().replace(/\s+/g, ' '))
      text = ''
    } else if (char === ';') declare()
    else if (char === '}') {
      declare()
      open.pop()
    } else text += char
  }
  return hits
}

test('finds weak borders in shared styles, nested rules and inline styles', () => {
  const source = parse(
    'sample.tsx',
    `const field = { border: '1px solid var(--line2)' }
    const a = <input className="find" style={field} />
    const b = <button style={{ borderTop: '1px solid var(--line)', border: on ? '1px solid var(--ui-line)' : '1px solid var(--line2)' }} />
    const c = <div style={field}><label className="ask field-box" /><div data-composer style={{ ...field }} /></div>`,
  )
  const shared = parse('shared.ts', `export const pin = { style: { border: '1px solid var(--line2)' } }`)
  const user = parse('user.tsx', `import { pin } from './shared.js'\nconst a = <input {...pin} />`)
  expect(weakInline([source, shared, user])).toEqual(['sample.tsx:2', 'sample.tsx:3', 'sample.tsx:4', 'user.tsx:2'])
  const css = `
    .kr :is(.a, .b button):hover:not(:disabled) { border-color: var(--line3); }
    .kr .find { border: 1px solid var(--line); &:focus { border-color: var(--line4) } }
    @media (pointer: coarse) { .ask { border: 1px solid var(--chat-composer-line) } }
    .card:has(button), .row > input::before, button .mark { border: 1px solid var(--line) }
    select { border: 1px solid var(--ui-line); border-bottom: 1px solid var(--line) }`
  expect(weakRules(css, controlClasses([source]))).toEqual([
    '.kr :is(.a, .b button):hover:not(:disabled)',
    '.kr .find',
    '.kr .find &:focus',
    '.ask',
  ])
})

test('fields and outline buttons do not use a divider color as their border', () => {
  const sources = read('src/**/*.{ts,tsx}').map(({ file, text }) => parse(file, text))
  const classes = controlClasses(sources)
  expect(classes.size).toBeGreaterThan(100)
  const rules = read('src/**/*.css').flatMap(({ file, text }) =>
    weakRules(text, classes).map((selector) => `${file} ${selector}`),
  )
  expect([...rules, ...weakInline(sources)]).toEqual([])
}, 15000)
