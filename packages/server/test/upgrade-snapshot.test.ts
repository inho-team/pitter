import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ensureUpgradeSnapshot, restoreUpgradeSnapshot } from '../src/storage/upgrade-snapshot.js'

vi.mock('node:fs/promises', async (load) => {
  const fs = await load<typeof import('node:fs/promises')>()
  return { ...fs, rename: vi.fn(fs.rename) }
})

function temp() {
  const root = mkdtempSync(join(tmpdir(), 'pitter-upgrade-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return root
}

const attachment = 'attachments/a/photo'
function profile(name = 'pitter.db') {
  const root = temp()
  const dir = join(root, 'profile')
  mkdirSync(join(dir, 'attachments', 'a'), { recursive: true })
  const file = join(dir, name)
  const db = new DatabaseSync(file)
  db.exec("CREATE TABLE messages(id TEXT PRIMARY KEY); INSERT INTO messages VALUES ('one')")
  db.close()
  writeFileSync(join(dir, attachment), 'original')
  const snapshot = join(dir, 'upgrade-snapshot-v1')
  return { dir, file, snapshot, target: join(root, 'drill') }
}

function messages(dir: string) {
  const db = new DatabaseSync(join(dir, 'pitter.db'), { readOnly: true })
  try {
    return db.prepare('SELECT rowid,id FROM messages').all()
  } finally {
    db.close()
  }
}

test('leaves new profiles alone', async () => {
  const root = temp()
  expect(await ensureUpgradeSnapshot(join(root, 'missing'))).toBeUndefined()
  expect(await ensureUpgradeSnapshot(root)).toBeUndefined()
  expect(readdirSync(root)).toEqual([])
})

test.each(['pitter.db', 'krill.db'])(
  'restores %s and attachments without including subsequent writes',
  async (name) => {
    const { dir, file, snapshot, target } = profile(name)
    const saved = await ensureUpgradeSnapshot(dir)
    expect(saved?.phase).toBe('ready')
    if (process.platform !== 'win32') {
      expect(statSync(snapshot).mode & 0o777).toBe(0o700)
      for (const f of [snapshot + '.json', join(snapshot, 'pitter.db'), join(snapshot, attachment)])
        expect(statSync(f).mode & 0o777).toBe(0o600)
    }
    const db = new DatabaseSync(file)
    db.exec("INSERT INTO messages VALUES ('two')")
    db.close()
    writeFileSync(join(dir, attachment), 'later')
    expect(await ensureUpgradeSnapshot(dir)).toEqual(saved)
    await restoreUpgradeSnapshot(dir, target)
    expect(messages(target)).toEqual([{ rowid: 1, id: 'one' }])
    expect(readFileSync(join(target, attachment), 'utf8')).toBe('original')
    expect(readFileSync(join(dir, attachment), 'utf8')).toBe('later')
    await expect(restoreUpgradeSnapshot(dir, target)).rejects.toThrow()
    await expect(restoreUpgradeSnapshot(dir, join(dir, 'nested'))).rejects.toThrow()
  },
)

test('recovers committed WAL frames only and leaves source files byte-identical', async () => {
  const { dir, file, target } = profile()
  const other = join(temp(), 'wal.db')
  copyFileSync(file, other)
  const db = new DatabaseSync(other)
  try {
    db.exec("PRAGMA journal_mode=WAL; INSERT INTO messages VALUES('two'); BEGIN; INSERT INTO messages VALUES('three')")
    for (const tail of ['', '-wal']) copyFileSync(other + tail, file + tail)
  } finally {
    db.close()
  }
  const before = [readFileSync(file), readFileSync(file + '-wal')]
  await ensureUpgradeSnapshot(dir)
  await restoreUpgradeSnapshot(dir, target)
  expect(messages(target)).toEqual([
    { rowid: 1, id: 'one' },
    { rowid: 2, id: 'two' },
  ])
  expect([readFileSync(file), readFileSync(file + '-wal')]).toEqual(before)
  expect(existsSync(file + '-shm')).toBe(false)
})

async function interrupt(dir: string, step: number) {
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  const mock = vi.mocked(rename)
  for (let i = 1; i < step; i++) mock.mockImplementationOnce(fs.rename)
  mock.mockRejectedValueOnce(new Error('interrupted'))
  await expect(ensureUpgradeSnapshot(dir)).rejects.toThrow('interrupted')
}

test.each([1, 2, 3, 4])('resumes after interruption before atomic rename %i', async (step) => {
  const { dir, target } = profile()
  await interrupt(dir, step)
  await expect(restoreUpgradeSnapshot(dir, target)).rejects.toThrow()
  const ready = await ensureUpgradeSnapshot(dir)
  expect(await ensureUpgradeSnapshot(dir)).toEqual(ready)
  await restoreUpgradeSnapshot(dir, target)
  expect(messages(target)).toEqual([{ rowid: 1, id: 'one' }])
  expect(readFileSync(join(target, attachment), 'utf8')).toBe('original')
})

test.each([2, 3, 4])('blocks cutover after a source attachment disappears at step %i', async (step) => {
  const { dir } = profile()
  await interrupt(dir, step)
  rmSync(join(dir, attachment))
  await expect(ensureUpgradeSnapshot(dir)).rejects.toThrow(/checksum/)
})

test.each(['pitter.db', attachment, 'manifest', 'snapshot'])('refuses loss or damage to %s', async (what) => {
  const { dir, snapshot, target } = profile()
  await ensureUpgradeSnapshot(dir)
  if (what === 'manifest') rmSync(snapshot + '.json')
  else if (what === 'snapshot') rmSync(snapshot, { recursive: true })
  else writeFileSync(join(snapshot, what), 'modified')
  await expect(ensureUpgradeSnapshot(dir)).rejects.toThrow()
  await expect(restoreUpgradeSnapshot(dir, target)).rejects.toThrow()
  expect(existsSync(target)).toBe(false)
})

test.skipIf(process.platform === 'win32')('refuses symlinks in original and saved attachments', async () => {
  const { dir, snapshot, target } = profile()
  const link = join(dir, 'attachments', 'link')
  symlinkSync(temp(), link)
  await expect(ensureUpgradeSnapshot(dir)).rejects.toThrow(/Unsafe/)
  rmSync(link)
  await ensureUpgradeSnapshot(dir)
  symlinkSync(temp(), join(snapshot, 'attachments', 'link'))
  await expect(restoreUpgradeSnapshot(dir, target)).rejects.toThrow(/Unsafe/)
})

test.each([3, 4, 5])('resumes legacy installation after interruption at rename %i', async (step) => {
  const { dir } = profile('krill.db')
  await interrupt(dir, step)
  await ensureUpgradeSnapshot(dir)
  expect(messages(dir)).toEqual([{ rowid: 1, id: 'one' }])
})

test.each(['missing', 'empty'])('refuses a %s active store even with an older copy present', async (kind) => {
  const { dir } = profile('krill.db')
  await ensureUpgradeSnapshot(dir)
  const active = join(dir, 'pitter.db')
  const db = new DatabaseSync(active)
  db.exec("INSERT INTO messages VALUES ('two')")
  db.close()
  if (kind === 'missing') rmSync(active)
  else writeFileSync(active, '')
  await expect(ensureUpgradeSnapshot(dir)).rejects.toThrow('Missing active database')
})
