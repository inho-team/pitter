import { checkQuarantine } from './recovery.js'
import { createHash, randomUUID } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { lstat, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { backup } from 'node:sqlite'
import { DatabaseSync } from '../diagnostics/sync-sqlite.js'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'

const snapshot = 'upgrade-snapshot-v1'
const manifest = snapshot + '.json'
const entries = z.array(z.strictObject({ path: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/) }))
const checkpoint = z.discriminatedUnion('phase', [
  z.strictObject({ version: z.literal(1), phase: z.literal('copying'), id: z.uuid(), source: entries }),
  z.strictObject({
    version: z.literal(1),
    phase: z.literal('verified'),
    id: z.uuid(),
    source: entries,
    files: entries,
  }),
  z.strictObject({ version: z.literal(1), phase: z.literal('ready'), files: entries }),
])
export type UpgradeSnapshot = Extract<z.infer<typeof checkpoint>, { phase: 'ready' }>
type Entries = UpgradeSnapshot['files']

async function exists(path: string, kind: 'directory' | 'file') {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!stat) return false
  if (kind === 'directory' ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
    throw new Error('Unsafe upgrade snapshot path')
  return true
}

async function readCheckpoint(dir: string) {
  const path = join(dir, manifest)
  if (!(await exists(path, 'file'))) return
  return checkpoint.parse(JSON.parse(await readFile(path, 'utf8')))
}

async function save(dir: string, state: z.infer<typeof checkpoint>) {
  const path = join(dir, manifest)
  const next = path + '.next'
  if (await exists(next, 'file')) await rm(next)
  await writeFile(next, JSON.stringify(state), { mode: 0o600, flag: 'wx', flush: true })
  await rename(next, path)
}

async function reader(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  return file.createReadStream()
}

async function digest(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of await reader(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function attachments(root: string, files: Entries, folder = 'attachments') {
  const dir = join(root, folder)
  if (!(await exists(dir, 'directory'))) return
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (/[\\:]/.test(entry.name)) throw new Error('Unsafe attachment name')
    const path = folder + '/' + entry.name
    if (entry.isDirectory()) await attachments(root, files, path)
    else {
      if (!(await exists(join(root, path), 'file'))) throw new Error('Missing attachment')
      files.push({ path, sha256: await digest(join(root, path)) })
    }
  }
}

async function inventory(dir: string, database: string, source: boolean) {
  if (!source) {
    if (!(await exists(dir, 'directory'))) throw new Error('Missing upgrade snapshot')
    if ((await readdir(dir)).some((name) => name !== database && name !== 'attachments'))
      throw new Error('Unexpected file in upgrade snapshot')
  }
  const files: Entries = []
  for (const suffix of source ? ['', '-wal', '-journal'] : ['']) {
    const path = database + suffix
    if (await exists(join(dir, path), 'file')) files.push({ path, sha256: await digest(join(dir, path)) })
    else if (!suffix) throw new Error('Missing database')
  }
  await attachments(dir, files)
  return files
}

function compare(actual: Entries, expected: Entries) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Upgrade snapshot checksum mismatch')
}

// Copy only paths from a fresh directory walk, never paths supplied by a manifest.
async function copy(from: string, to: string, path: string) {
  const dest = join(to, path)
  await mkdir(dirname(dest), { recursive: true, mode: 0o700 })
  await pipeline(await reader(join(from, path)), createWriteStream(dest, { mode: 0o600, flags: 'wx', flush: true }))
}

async function build(dir: string, stage: string, source: Entries) {
  const scratch = join(stage, 'sqlite')
  await mkdir(stage, { mode: 0o700 })
  for (const { path } of source) await copy(dir, path.startsWith('attachments/') ? stage : scratch, path)
  const database = source[0]!.path
  compare(
    await inventory(scratch, database, true),
    source.filter((f) => !f.path.startsWith('attachments/')),
  )
  // SQLite may recover a hot journal or rebuild a WAL index. Only open the isolated copy.
  const db = new DatabaseSync(join(scratch, database))
  const dest = join(stage, 'pitter.db')
  try {
    if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('Damaged upgrade database')
    await writeFile(dest, '', { flag: 'wx', mode: 0o600 })
    await backup(db, dest)
  } finally {
    db.close()
  }
  await rm(scratch, { recursive: true })
  const files = await inventory(stage, 'pitter.db', false)
  compare(
    files.slice(1),
    source.filter((f) => f.path.startsWith('attachments/')),
  )
  return files
}

async function installLegacy(dir: string, dest: string, files: Entries) {
  const active = join(dir, 'pitter.db')
  for (const suffix of ['-journal', '-wal', '-shm']) {
    if (await exists(active + suffix, 'file')) throw new Error('Unexpected active database files')
  }
  if (!(await exists(active, 'file'))) {
    checkQuarantine(dir)
    const next = active + '.upgrade-next'
    if (await exists(next, 'file')) await rm(next)
    await pipeline(
      await reader(join(dest, 'pitter.db')),
      createWriteStream(next, { mode: 0o600, flags: 'wx', flush: true }),
    )
    if ((await digest(next)) !== files[0]?.sha256) throw new Error('Upgrade snapshot checksum mismatch')
    await rename(next, active)
  }
  compare(await inventory(dir, 'pitter.db', true), files)
}

async function publish(dir: string, state: Extract<z.infer<typeof checkpoint>, { phase: 'verified' }>) {
  const stage = join(dir, snapshot + '.' + state.id)
  const dest = join(dir, snapshot)
  if (await exists(stage, 'directory')) {
    if (await exists(dest, 'directory')) throw new Error('Conflicting upgrade snapshots')
    compare(await inventory(stage, 'pitter.db', false), state.files)
    await rename(stage, dest)
  } else compare(await inventory(dest, 'pitter.db', false), state.files)
  if (state.source[0]?.path === 'krill.db') await installLegacy(dir, dest, state.files)
  const ready: UpgradeSnapshot = { version: 1, phase: 'ready', files: state.files }
  await save(dir, ready)
  return ready
}

/** Call with exclusive ownership after draining the old owner and before opening the store. */
export async function ensureUpgradeSnapshot(dataDir: string): Promise<UpgradeSnapshot | undefined> {
  if (!(await exists(dataDir, 'directory'))) return
  const state = await readCheckpoint(dataDir)
  const database = (await exists(join(dataDir, 'pitter.db'), 'file')) ? 'pitter.db' : 'krill.db'
  if (state?.phase === 'ready') {
    if (database !== 'pitter.db') checkQuarantine(dataDir)
    if (database !== 'pitter.db' || (await lstat(join(dataDir, database))).size === 0)
      throw new Error('Missing active database')
    compare(await inventory(join(dataDir, snapshot), 'pitter.db', false), state.files)
    return state
  }
  if (state?.phase === 'verified') {
    const original = state.source[0]?.path === 'krill.db' ? 'krill.db' : 'pitter.db'
    compare(await inventory(dataDir, original, true), state.source)
    return publish(dataDir, state)
  }
  if (await exists(join(dataDir, snapshot), 'directory')) throw new Error('Missing upgrade snapshot manifest')
  if (!state && !(await exists(join(dataDir, database), 'file'))) return
  if ((await lstat(join(dataDir, database))).size === 0) throw new Error('Empty active database')
  const source = await inventory(dataDir, database, true)
  const id = state?.id ?? randomUUID()
  const stage = join(dataDir, snapshot + '.' + id)
  if (state) {
    compare(source, state.source)
    if (await exists(stage, 'directory')) await rm(stage, { recursive: true })
  } else await save(dataDir, { version: 1, phase: 'copying', id, source })
  const files = await build(dataDir, stage, source)
  compare(await inventory(dataDir, database, true), source)
  const verified = { version: 1, phase: 'verified', id, source, files } as const
  await save(dataDir, verified)
  return publish(dataDir, verified)
}

/** Restore for inspection on a copy. Never replace the active store or an earlier drill. */
export async function restoreUpgradeSnapshot(dataDir: string, destination: string) {
  if (!(await exists(dataDir, 'directory'))) throw new Error('Missing upgrade snapshot')
  const state = await readCheckpoint(dataDir)
  if (state?.phase !== 'ready') throw new Error('Upgrade snapshot is not ready')
  const dir = join(dataDir, snapshot)
  const files = await inventory(dir, 'pitter.db', false)
  compare(files, state.files)
  const target = resolve(destination)
  const parent = dirname(target)
  if (!(await exists(parent, 'directory'))) throw new Error('Missing restore parent')
  const rel = relative(await realpath(dataDir), await realpath(parent))
  if (rel !== '..' && !rel.startsWith('..' + sep)) throw new Error('Restore outside the active data folder')
  await mkdir(target, { mode: 0o700 })
  for (const { path } of files) await copy(dir, target, path)
  compare(await inventory(target, 'pitter.db', false), files)
}
