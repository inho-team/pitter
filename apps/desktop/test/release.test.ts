import { expect, test, vi } from 'vitest'
import { preview, releaseHistory, rosetta, releases, updateFor, verifyDownload } from '../src/release.js'
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const digest = 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
const assets = ['pitter-mac-arm64.dmg', 'pitter-win-x64.exe'].map((name) => ({
  name,
  digest,
  state: 'uploaded',
  browser_download_url: releases + '/download/v0.10.0/' + name,
}))
const release = { tag_name: 'v0.10.0', draft: false, prerelease: false, assets }
const mac = (patch: Partial<typeof release> = {}) => updateFor({ ...release, ...patch }, '0.9.9', 'darwin', 'arm64')
test('keeps all feed pages on the fixed update endpoint even if the next link points elsewhere', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'))
  try {
    fetch.mockResolvedValueOnce(Response.json([], { headers: { link: '<https://example.org/>; rel="next"' } }))
    fetch.mockResolvedValueOnce(Response.json([]))
    await releaseHistory()('0.9.9', 'stable', true)
    const first = 'https://api.github.com/repos/inho-team/pitter-releases/releases?per_page=100'
    expect(fetch.mock.calls.map(([url, options]) => [url, options?.redirect])).toEqual([
      [first, 'error'],
      [first + '&page=2', 'error'],
    ])
  } finally {
    fetch.mockRestore()
  }
})

test('only accepts installers for the exact public repository and tag', () => {
  const url = 'https://github.com/inho-team/pitter-releases/releases/download/v0.10.0/pitter-mac-arm64.dmg'
  expect(mac()?.url).toBe(url)
  for (const other of [url.replace('/pitter-releases/', '/pitter/'), url.replace('v0.10.0', 'v0.11.0')])
    expect(() => mac({ assets: [{ ...assets[0]!, browser_download_url: other }] })).toThrow('Invalid asset')
})

test('chooses the file matching the version order and operating system', () => {
  expect(mac()?.name).toBe(assets[0]!.name)
  expect(updateFor(release, '0.9.9', 'win32', 'x64')?.name).toBe(assets[1]!.name)
  for (const v of ['0.10.0', '1.0.0']) expect(updateFor(release, v, 'darwin', 'arm64')).toBeNull()
})
test('rejects incomplete releases and unsupported machines', () => {
  for (const patch of [{ draft: true }, { prerelease: true }, { tag_name: 'v0.11.0-rc' }, { assets: [] }])
    expect(() => mac(patch)).toThrow()
  expect(() => updateFor(release, '0.9.9', 'darwin', 'x64')).toThrow()
})
test('rejects other download addresses, incomplete files and bad checksums', () => {
  for (const patch of [{ browser_download_url: 'https://example.org/app' }, { state: 'new' }, { digest: '' }])
    expect(() => mac({ assets: [{ ...assets[0]!, ...patch }] })).toThrow()
})
test('stops before installing if the downloaded file changed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'krill-verify-'))
  try {
    const path = join(dir, 'sample')
    await writeFile(path, 'abc')
    await verifyDownload(path, digest)
    await writeFile(path, 'abcd')
    await expect(verifyDownload(path, digest)).rejects.toThrow('Checksum')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('accepts only matching nightly tags and orders build numbers numerically', () => {
  const tag_name = 'v0.10.0-nightly.10'
  const nightly = {
    ...release,
    tag_name,
    prerelease: true,
    assets: assets.map((a) => ({ ...a, browser_download_url: releases + '/download/' + tag_name + '/' + a.name })),
  }
  expect(() => mac(nightly)).toThrow()
  expect(updateFor(nightly, '0.10.0-nightly.9', 'darwin', 'arm64', 'nightly')?.next).toBe('0.10.0-nightly.10')
  expect(updateFor(nightly, '0.10.0', 'darwin', 'arm64', 'nightly')).toBeNull()
  expect(() => updateFor(release, '0.9.9', 'darwin', 'arm64', 'nightly')).toThrow()
})
test('selects Intel on Intel and native arm64 under Rosetta', () => {
  const name = 'pitter-mac-x64.dmg'
  const both = {
    ...release,
    assets: [...assets, { ...assets[0]!, name, browser_download_url: releases + '/download/v0.10.0/' + name }],
  }
  expect(updateFor(both, '0.9.9', 'darwin', 'x64')?.name).toBe(name)
  expect(updateFor(both, '0.9.9', 'darwin', 'x64', 'stable', true)?.name).toBe(assets[0]!.name)
  expect(rosetta('darwin', true)).toBe(true)
  expect(rosetta('darwin', false)).toBe(false)
  expect(rosetta('win32', true)).toBe(false)
})
test('previews skipped versions newest first and excludes drafts and other tracks', () => {
  const list = ['0.9.0', '0.8.9', '0.10.0', '0.9.2', '0.11.0-nightly.1', '0.11.0-rc'].map((v) => ({
    ...release,
    tag_name: 'v' + v,
    prerelease: v.includes('-'),
    body: '<b>' + v + '</b>',
  }))
  list.push({ ...list[0]!, tag_name: 'v1.0.0', draft: true })
  expect(preview(list, '0.9.0', 'stable').notes.map((n) => n.body)).toEqual(['<b>0.10.0</b>', '<b>0.9.2</b>'])
  expect(preview(list, '0.9.0', 'nightly').notes.map((n) => n.version)).toEqual(['0.11.0-nightly.1'])
})

test('the release matrix and both packagers agree with update assets', async () => {
  const read = (path: string) => readFile(new URL(path, import.meta.url), 'utf8')
  const workflow = await read('../../../.github/workflows/release.yml')
  const nightly = await read('../../../.github/workflows/nightly.yml')
  expect(nightly).toContain('uses: ./.github/workflows/release.yml')
  expect(workflow).toContain('--prerelease')
  expect(workflow).toContain('--generate-notes')
  // Compare the uploads after creating the release. An earlier lookup only keeps an existing release on a rerun.
  const create = workflow.indexOf('gh release create "$TAG"')
  expect(create).toBeGreaterThanOrEqual(0)
  expect(workflow.indexOf('--json assets,isDraft')).toBeGreaterThan(create)
  expect(workflow).toContain('(.assets | length) == 7')
  expect(workflow).toContain('if [[ "$expected" != "$published" ]]')
  const builder = await read('../electron-builder.yml')
  expect(builder).toContain('artifactName: pitter-win-${arch}.${ext}')
  expect(await read('../scripts/dist-mac.sh')).toContain('pitter-mac-$arch.dmg')
  for (const name of ['pitter-win-x64.exe', 'pitter-mac-arm64.dmg', 'pitter-mac-x64.dmg']) {
    expect(workflow).toContain('asset: ' + name)
  }
})
