import { readdirSync } from 'node:fs'
import { fileExtensions, fileNames, folderNames, patterns, materialIcon } from '../src/git/file-icon-map.js'
import { expect, test } from 'vitest'
import { fileKind, indentStep, splitName, treeStatus } from '../src/git/file-tree.js'

test('long names keep the extension, and short ones or those without an extension are not split', () => {
  expect(splitName('아주 긴 한글 파일 이름이라서 줄어드는 문서.md')).toEqual([
    '아주 긴 한글 파일 이름이라서 줄어드는 문서',
    '.md',
  ])
  expect(splitName('a.md')).toEqual(['a.md', ''])
  expect(splitName('.configuration-of-something')).toEqual(['.configuration-of-something', ''])
})

test('indentation shrinks the narrower or deeper it gets', () => {
  expect(indentStep(400, 2)).toBe(16)
  expect(indentStep(280, 2)).toBe(10)
  expect(indentStep(280, 20)).toBe(7)
  expect(indentStep(280, 100)).toBe(4)
})

test('tells file types by name', () => {
  expect(
    ['a.tsx', 'README', 'x.JSON', '.env.local', 'run.sh', 'a.png', 'b.tar.gz', 'Dockerfile', '.npmrc', 'x.qqq'].map(
      fileKind,
    ),
  ).toEqual(['code', 'doc', 'config', 'config', 'exec', 'image', 'archive', 'config', 'config', 'other'])
})

test('a folder follows the state inside, and mixed states give M', () => {
  const map = treeStatus([
    { path: 'a/b/new.md', status: 'U', area: 'untracked' },
    { path: 'a/c.md', status: 'D', area: 'unstaged' },
  ])
  expect([map.get('a/b/new.md'), map.get('a/b'), map.get('a')]).toEqual(['A', 'A', 'M'])
})

test('specific file names take priority over extensions and unknown types keep their glyphs', () => {
  for (const [name, id] of Object.entries({
    'View.tsx': 'react_ts',
    'notes.md': 'markdown',
    'a.json': 'json',
    'a.toml': 'toml',
    'a.yaml': 'yaml',
    'lib.rs': 'rust',
    'a.sql': 'database',
    'package.json': 'nodejs',
    'pnpm-lock.yaml': 'pnpm',
    'tsconfig.base.json': 'tsconfig',
    '.gitignore': 'git',
    'README.md': 'readme',
    Dockerfile: 'docker',
    '.oxlintrc.web.json': 'oxc',
    '.prettierrc.js': 'prettier',
  }))
    expect(materialIcon(name, false, false), name).toBe(id)
  expect(materialIcon('file.go', false, false)).toBeUndefined()
  expect(fileKind('file.go')).toBe('code')
  expect(materialIcon('other.ts', true, true)).toBeUndefined()
  for (const [name, id] of Object.entries({ apps: 'app', packages: 'packages', docs: 'docs', node_modules: 'node' })) {
    expect(materialIcon(name, true, false)).toBe('folder-' + id)
    expect(materialIcon(name, true, true)).toBe('folder-' + id + '-opened')
  }
})

test('the selected SVGs cover exactly the file and folder associations', () => {
  const ids = new Set([
    ...fileExtensions.values(),
    ...fileNames.values(),
    ...patterns.map(([, id]) => id),
    'toml_light',
    'pnpm_light',
  ])
  for (const id of folderNames.values()) {
    ids.add(id)
    ids.add(id + '-opened')
  }
  expect(readdirSync('src/git/file-icons').sort()).toEqual([...ids].map((id) => id + '.svg').sort())
})
