import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { inventory } from './orca-boundary.mjs'
import { commit, download, verifyArchive } from './orca-source.mjs'

test('rejects unexpected build inputs before extraction', async () => {
  await assert.rejects(verifyArchive(new URL('./orca-source.mjs', import.meta.url)), /checksum mismatch/)
})

test('retries a timed-out Orca body once with a fresh file and timeout', async (t) => {
  const work = mkdtempSync(join(tmpdir(), 'orca-fetch-'))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const signals = []
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    assert.equal(url, 'https://codeload.github.com/stablyai/orca/tar.gz/' + commit)
    signals.push(signal)
    if (signals.length > 1) return new Response('replacement')
    return new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('partial'))
        },
        pull(c) {
          c.error(new DOMException('timeout', 'TimeoutError'))
        },
      }),
    )
  })
  const file = await download(work, async () => {})
  assert.equal(signals.length, 2)
  assert.notEqual(signals[0], signals[1])
  assert.equal(readFileSync(file, 'utf8'), 'replacement')
  await assert.rejects(verifyArchive(file), /checksum mismatch/)
})

test('bounds Orca retries, honors Retry-After and fails fast on permanent errors', async (t) => {
  for (const [status, retryAfter, expected] of [
    [429, '5', [5000]],
    [503, '', [2000]],
    [429, '90', []],
    [404, '', []],
  ]) {
    const delays = []
    const request = t.mock.method(
      globalThis,
      'fetch',
      async () => new Response(null, { status, headers: { 'Retry-After': retryAfter } }),
    )
    await assert.rejects(
      download(tmpdir(), async (ms) => delays.push(ms)),
      new RegExp('HTTP ' + status),
    )
    assert.deepEqual(delays, expected)
    assert.equal(request.mock.callCount(), expected.length + 1)
    request.mock.restore()
  }
})

const root = new URL('../', import.meta.url)
const buffers = new Map()
const actual = inventory(fileURLToPath(root), { sources: buffers })
const sources = [...buffers.keys()]

test('Orca dependencies match the reviewed file, kind, literal and occurrence count', () => {
  const expected = JSON.parse(readFileSync(new URL('./orca-boundary.json', import.meta.url), 'utf8'))
  assert.deepEqual(actual, expected)
})

test('detects new edges inside reviewed files and native hosts under unrelated names', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'orca-boundary-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const adapter = 'packages/server/src/orca/client.ts'
  mkdirSync(join(root, 'packages/server/src/orca'), { recursive: true })
  mkdirSync(join(root, '.github/workflows'), { recursive: true })
  const source = "export * from '@pitter/orca-client'\n"
  writeFileSync(join(root, adapter), source)
  const key = adapter + ' import @pitter/orca-client'
  assert.deepEqual(inventory(root, { files: [adapter] }), { [key]: 1 })
  writeFileSync(join(root, adapter), source.repeat(2) + "import('../orca/new.js')")
  writeFileSync(
    join(root, '.github/workflows/setup.yml'),
    'uses: ./.github/actions/orca-archive\nrun: curl https://codeload.github.com/stablyai/orca/tar.gz/main\n',
  )
  writeFileSync(join(root, 'helper'), Buffer.from('MZ\0native/orca-terminal-host/src/main.rs\0'))
  writeFileSync(join(root, 'install.sh'), 'orca pair --json\n')
  assert.deepEqual(inventory(root, { files: [adapter, '.github/workflows/setup.yml', 'helper', 'install.sh'] }), {
    [key]: 2,
    [adapter + ' import ../orca/new.js']: 1,
    '.github/workflows/setup.yml fetch .github/actions/orca-archive': 1,
    '.github/workflows/setup.yml fetch https://codeload.github.com/stablyai/orca/tar.gz/main': 1,
    'helper embedded orca-terminal-host': 1,
    'install.sh cli orca': 1,
  })
})

test('only adapter code depends directly on the vendor package', () => {
  const violations = []
  for (const file of sources) {
    if (!/\.[cm]?[jt]sx?$/.test(file) || file.startsWith('packages/orca-client/')) continue
    const code = buffers.get(file).toString()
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
    const pkg = JSON.parse(buffers.get(file).toString())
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
    ...sources.filter((file) => file.startsWith('.github/workflows/')),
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
