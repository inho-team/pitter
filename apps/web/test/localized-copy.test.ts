import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'
import { showServerTextIn, uiText } from '../src/i18n/server-text.js'

const root = join(process.cwd(), 'src')
// Language names are autonyms. The reload button must work when the language chunk itself fails.
const exceptions = new Map([
  ['settings/GeneralSettings.tsx', '한국어'],
  ['mobile/SettingsScreen.tsx', '한국어'],
  ['main.tsx', '다시 불러오기'],
])

test('production UI strings live in the language files', () => {
  const failures: string[] = []
  for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    const path = name.replaceAll('\\', '/')
    if (!/\.tsx?$/.test(path) || /^(i18n\/|api\/mock(?:-|\/|\.))/.test(path)) continue
    const text = readFileSync(join(root, name), 'utf8')
    if (!/[가-힣]/.test(text)) continue
    const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
    function visit(n: ts.Node) {
      if (
        ts.isStringLiteralLike(n) ||
        ts.isTemplateMiddle(n) ||
        ts.isTemplateHead(n) ||
        ts.isTemplateTail(n) ||
        ts.isJsxText(n)
      ) {
        if (!/[가-힣]/.test(n.text) || exceptions.get(path) === n.text) return
        if (path === 'theme/skin-tokens.ts' && n.text.startsWith('/* scripts/build-skins.ts')) return
        failures.push(path + ' line ' + (file.getLineAndCharacterOfPosition(n.getStart(file)).line + 1))
      }
      ts.forEachChild(n, visit)
    }
    visit(file)
  }
  expect(failures).toEqual([])
}, 15000)

test('store notices use the current UI language outside React', () => {
  try {
    showServerTextIn('ko')
    expect(uiText('storeError.reconnecting')).toBe('서버에 다시 연결하고 있습니다.')
    showServerTextIn('en')
    expect(uiText('storeError.reconnecting')).toBe('Reconnecting to the server.')
  } finally {
    showServerTextIn('en')
  }
})
