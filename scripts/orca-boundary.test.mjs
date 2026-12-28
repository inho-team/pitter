import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { globSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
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

test('only reviewed adapters can use non-shared Orca sources', () => {
  const dir = new URL('packages/orca-client/src/', root)
  const actual = globSync('**/*.ts', { cwd: dir }).flatMap((file) =>
    Array.from(
      readFileSync(join(fileURLToPath(dir), file), 'utf8').matchAll(/['"]orca-source\/(?!shared\/)([^'"]+)['"]/g),
      (m) => file + ' ' + m[1],
    ),
  )
  assert.deepEqual(actual.sort(), [
    'dictation.orca.ts main/speech/model-catalog',
    'dictation.orca.ts renderer/src/components/settings/voice/voice-microphone-test-wav',
    'orca.ts main/browser/network/tunnels/browser-network-tunnel-client',
    'orca.ts main/browser/network/tunnels/browser-network-tunnel-stream-state',
    'orca.ts main/browser/network/tunnels/remote-browser-socks-upstream',
    'orca.ts main/emulator/android/h264-sps-picture-size',
    'orca.ts main/emulator/android/scrcpy-control-protocol',
    'orca.ts main/emulator/android/scrcpy-device-clipboard',
    'orca.ts main/emulator/android/scrcpy-input-queue',
    'orca.ts main/emulator/android/scrcpy-video-frame-parser',
    'orca.ts main/emulator/avcc-frame-parser',
  ])
})
