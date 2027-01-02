import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')

test('the repository layout links every app and package, including native helpers', () => {
  const layout = read('development.md').split('\n## Repository layout\n')[1].split('\n## ')[0]
  const links = [...layout.matchAll(/^\| .*?\|/gm)].map(([row]) => row).join('\n')
  const paths = ['scripts']
  for (const root of ['apps', 'packages']) {
    const dir = new URL('../' + root + '/', import.meta.url)
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.'))
        paths.push(root + '/' + entry.name)
    }
  }
  for (const path of paths) assert.ok(links.includes('[' + path + '](../' + path + ')'), path)
  const anchor = 'docs/development.md#repository-layout'
  for (const guide of [read('../CLAUDE.md'), ...read('../README.md').split('\n## English\n')])
    assert.ok(guide.includes(anchor))
})

test('both README entry points link to the approved mobile design', () => {
  const [korean, english] = read('../README.md').split('\n## English\n')
  const design = 'superpowers/specs/2026-12-23-pitter-mobile-app-design.md'
  assert.match(read(design), /^- Status: final/m)
  for (const section of [korean, english]) assert.ok(section.includes('docs/' + design))
  assert.ok(korean.includes('href="#english"'))
  const heading = korean.match(/^## (.+)$/m)[1].toLowerCase()
  assert.ok(english.includes('(#' + heading + ')'))
})

test('the archive lists each marked historical plan with unchecked tasks', () => {
  const folder = new URL('superpowers/plans/', import.meta.url)
  const index = read('superpowers/plans/README.md')
  const marked = readdirSync(folder).filter((file) => {
    if (!file.endsWith('.md') || file === 'README.md') return false
    const plan = read(new URL(file, folder))
    if (!plan.includes('> Historical plan.')) return false
    assert.match(plan, /^\s*- \[ \]/m, file)
    return true
  })
  const listed = Array.from(index.matchAll(/\]\(([^/()]+\.md)\)/g), (match) => match[1])
  assert.ok(marked.length)
  assert.deepEqual(listed.sort(), marked.sort())
})

test('web font weights in the design match the Fontsource imports', () => {
  const imports = read('../apps/web/src/theme/fonts.ts')
  const weights = Array.from(imports.matchAll(/import '(@fontsource\/[^/]+\/\d+)\.css'/g), (match) => match[1])
  const rows = read('../DESIGN.md').matchAll(/\| `(@fontsource\/[a-z-]+)` \| ([\d, ]+) \|/g)
  const documented = Array.from(rows).flatMap(([, family, values]) => values.split(', ').map((w) => family + '/' + w))
  assert.ok(weights.length)
  assert.deepEqual(documented.sort(), weights.sort())
})

test('external patches require agreement in an issue before a pull request', () => {
  assert.match(read('../README.md'), /관리자가 해당 이슈에서 동의한 뒤에만/)
  for (const path of ['../README.md', 'contributing.md', '../.github/PULL_REQUEST_TEMPLATE.md'])
    assert.match(read(path), /only after a maintainer agrees in that issue/i)
})
