import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import afterPack from '../../../apps/desktop/scripts/check-video-notices.mjs'
import { crateNotice, hostTarget, notices } from './notices.mjs'

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'video-notices-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('a notice cannot replace a license and an unreviewed license fails even with a text', (t) => {
  const dir = temporary(t)
  const pkg = { name: 'example', version: '1.2.3', license: 'MIT', manifest_path: join(dir, 'Cargo.toml') }
  writeFileSync(join(dir, 'NOTICE'), 'Attribution')
  assert.throws(() => crateNotice(pkg), /Missing license text for example v1.2.3/)
  writeFileSync(join(dir, 'LICENSE'), 'Permission granted')
  assert.match(crateNotice(pkg), /Permission granted[\s\S]*Attribution/)
  assert.throws(() => crateNotice({ ...pkg, license: 'Unknown' }), /Unreviewed license/)
})

for (const target of [
  'aarch64-apple-darwin',
  'x86_64-apple-darwin',
  'x86_64-pc-windows-msvc',
  'x86_64-pc-windows-gnu',
]) {
  test('locked licenses for ' + target, () => {
    const text = notices(target)
    assert.match(text, /hound v\d/)
    assert.match(text, /Permission is hereby granted/)
    assert.match(text, /Creative Commons Legal Code/)
    assert.doesNotMatch(text, /^(vengine-cli|serde_derive|bindgen) v/m)
    assert.equal(/^block v/m.test(text), target.endsWith('darwin'))
    assert.equal(/^windows-sys v/m.test(text), target.includes('windows'))
  })
}

for (const electronPlatformName of ['darwin', 'win32']) {
  test('packaging rejects stale and missing licenses on ' + electronPlatformName, (t) => {
    const appOutDir = temporary(t)
    const windows = electronPlatformName === 'win32'
    const video = join(appOutDir, windows ? 'resources' : 'Pitter.app/Contents/Resources', 'video')
    mkdirSync(video, { recursive: true })
    copyFileSync(new URL('../NOTICE.md', import.meta.url), join(video, 'NOTICE.md'))
    const verify = () => afterPack({ appOutDir, electronPlatformName })
    assert.throws(verify, /ENOENT/)
    const file = join(video, 'THIRD_PARTY_LICENSES.txt')
    writeFileSync(file, 'outdated')
    assert.throws(verify, /Rebuild the video engine/)
    writeFileSync(file, notices(windows && process.platform !== 'win32' ? 'x86_64-pc-windows-gnu' : hostTarget()))
    verify()
  })
}
