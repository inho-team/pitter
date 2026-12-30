import { mkdtemp, mkdir, writeFile, symlink, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from 'vitest'
import { cache } from '../src/cache.js'

test('only a reviewed, unchanged cache can be removed', async () => {
  const home = await mkdtemp(join(tmpdir(), 'cache-test-'))
  const root = join(home, '.npm/_cacache')
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'x'), 'abc')
  const scan = (remove: boolean, token?: string) => cache({ item: 'npm', remove, token }, home, 'darwin')
  const first = await scan(false)
  expect(first.bytes).toBe(3)
  await writeFile(join(root, 'x'), 'changed')
  await expect(scan(true, first.token)).rejects.toThrow()
  await expect(cache({ item: 'npm', remove: true, path: home }, home, 'darwin')).rejects.toThrow()
  expect((await scan(true, (await scan(false)).token)).bytes).toBe(0)
  await symlink(home, root, process.platform === 'win32' ? 'junction' : 'dir')
  await expect(scan(false)).rejects.toThrow()
})
test('agent sessions remain read-only with a valid token', async () => {
  const home = await mkdtemp(join(tmpdir(), 'session-test-'))
  const root = join(home, '.codex/sessions')
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'x'), 'keep')
  const { token } = await cache({ item: 'codex', remove: false }, home, 'darwin')
  await expect(cache({ item: 'codex', remove: true, token }, home, 'darwin')).rejects.toThrow()
  expect(await readFile(join(root, 'x'), 'utf8')).toBe('keep')
})

test('Windows scopes cleanup to the reviewed user cache', async () => {
  const home = await mkdtemp(join(tmpdir(), 'cache-win-'))
  const dir = join(home, 'AppData/Local/npm-cache/_cacache')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'example'), 'abc')
  const scan = await cache({ item: 'npm', remove: false }, home, 'win32')
  expect(scan).toMatchObject({ bytes: 3, removable: true })
  expect((await cache({ item: 'npm', remove: true, token: scan.token }, home, 'win32')).bytes).toBe(0)
})
