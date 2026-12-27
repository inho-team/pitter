import assert from 'node:assert/strict'
import { globSync, readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { verifyArchive } from './orca-source.mjs'

test('rejects unexpected build inputs before extraction', async () => {
  await assert.rejects(verifyArchive(new URL('./orca-source.mjs', import.meta.url)), /checksum mismatch/)
})

const root = new URL('../', import.meta.url)
const workspace = '{apps,packages}/*'
const sources = globSync(['scripts/**/*', workspace + '/*', workspace + '/{src,test,tests,scripts,e2e,app}/**/*'], {
  cwd: root,
}).map((file) => file.replaceAll('\\', '/'))

test('only adapter code depends directly on the vendor package', () => {
  const violations = []
  for (const file of sources) {
    if (!/\.[cm]?[jt]sx?$/.test(file) || file.startsWith('packages/orca-client/')) continue
    const code = readFileSync(new URL(file, root), 'utf8')
    const adapter = /^(?:apps\/(?:web|mobile)|packages\/server)\/src\/orca\//.test(file)
    const fixture = file === 'apps/mobile/scripts/orca/fixtures.ts'
    const conformance = /^(?:apps\/web\/e2e|packages\/server\/scripts)\/orca\//.test(file)
    if (!adapter && !fixture && /['"`]@pitter\/orca-client\b/.test(code)) violations.push(file)
    if (!conformance && /['"`](?:\.\.\/)+(?:packages\/)?orca-client\/(?:src|conformance|test|out)\//.test(code))
      violations.push(file)
    assert.doesNotMatch(code, /\b(?:execFile|spawn)(?:Sync)?\(\s*['"]orca['"]/, file)
  }
  assert.deepEqual(violations, [])
})

test('workspace dependencies stay in packages with adapters', () => {
  const client = JSON.parse(readFileSync(new URL('packages/orca-client/package.json', root), 'utf8'))
  const consumers = []
  for (const file of sources.filter((name) => name.endsWith('/package.json'))) {
    const pkg = JSON.parse(readFileSync(new URL(file, root), 'utf8'))
    if (
      ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].some(
        (key) => pkg[key]?.[client.name],
      )
    )
      consumers.push(pkg.name)
  }
  assert.deepEqual(consumers.sort(), ['@pitter/mobile', '@pitter/server', '@pitter/web'])
})

test('default build inputs and workflows do not require a reference checkout', () => {
  for (const file of [
    'package.json',
    ...globSync('.github/workflows/*.{yaml,yml}', { cwd: root }),
    ...sources.filter((name) => name.endsWith('/package.json') || /(?:^|\/)scripts\/.*\.[cm]?[jt]s$/.test(name)),
  ])
    assert.doesNotMatch(
      readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8'),
      /docs[\\/]references[\\/]orca/,
      file,
    )
})

test('common runtime stays independent of the adapter and its generated bundles', () => {
  const base = new URL('../packages/core-runtime/src/', import.meta.url)
  for (const file of readdirSync(base).filter((name) => name.endsWith('.ts'))) {
    const source = readFileSync(new URL(file, base), 'utf8')
    assert.doesNotMatch(source, /['"][^'"]*(?:orca-client|orca-source\/|orca-runtime|\.\.\/out\/)/, file)
  }
})
