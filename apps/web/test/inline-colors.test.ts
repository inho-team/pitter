import { sep } from 'node:path'
import { globSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import ts from 'typescript'

function inlineColors(file: string, text: string) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX)
  const hits: string[] = []
  function visit(node: ts.Node) {
    if (ts.isJsxAttribute(node) && /^(?:style|contentContainerStyle)$/.test(node.name.getText(source))) {
      const value = node.initializer?.getText(source)
      if (value && /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|\b(?:rgb|hsl)a?\s*\(/i.test(value)) {
        hits.push(file + ':' + (source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return hits
}

test('detects inline CSS and native colors while allowing theme references', () => {
  const markup =
    '<><div style={{border:"1px solid #abd"}}/><View style={[base, {color: "rgba(0,0,0,.2)"}]} /><div style={{background:"var(--menu)"}} /></>'
  expect(inlineColors('sample.tsx', markup)).toHaveLength(2)
})

test('web and phone inline styles use color tokens', () => {
  const files = globSync(['src/**/*.tsx', '../mobile/src/**/*.tsx', '../mobile/app/**/*.tsx'])
  expect(files.some((file) => file.split(sep).join('/').includes('mobile/app/'))).toBe(true)
  expect(files.some((file) => file.startsWith('src'))).toBe(true)
  expect(files.flatMap((file) => inlineColors(file, readFileSync(file, 'utf8')))).toEqual([])
}, 15000)
