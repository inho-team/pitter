import { DatabaseSync } from '../diagnostics/sync-sqlite.js'
import { lstat, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { connect } from 'node:net'
import { z } from 'zod'
import type { Store } from './store.js'
import { ensureUpgradeSnapshot } from './upgrade-snapshot.js'

const busy = 'Quit Pitter on this computer after your tasks finish, then try again.'
async function regular(file: string) {
  const s = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (s && (!s.isFile() || s.nlink !== 1 || s.size > 65536)) throw new Error(busy)
  return !!s
}

// Old owners predate the profile lock. Probe the published loopback port without sending credentials.
async function priorOwner(dir: string) {
  const file = join(dir, 'cli.json')
  if (!(await regular(file))) return false
  const { url } = z
    .object({ url: z.string().regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/) })
    .parse(JSON.parse(await readFile(file, 'utf8')))
  const port = Number(url.slice(url.lastIndexOf(':') + 1))
  if (port < 1 || port > 65535) throw new Error(busy)
  return new Promise<boolean>((resolve) => {
    const socket = connect(port, '127.0.0.1')
    const finish = (blocked: boolean) => {
      socket.destroy()
      resolve(blocked)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', (e: NodeJS.ErrnoException) => finish(e.code !== 'ECONNREFUSED'))
    socket.setTimeout(1500, () => finish(true))
  })
}

// SQLite releases the write lock even after a crash. Never open the live store until the snapshot is verified.
export async function ownProfile(dir: string, upgrade: boolean) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  if (!(await lstat(dir)).isDirectory()) throw new Error(busy)
  const file = join(dir, 'profile-owner.sqlite')
  await regular(file)
  const lock = new DatabaseSync(file)
  try {
    try {
      lock.exec('BEGIN IMMEDIATE')
    } catch {
      throw new Error(busy)
    }
    if (await priorOwner(dir)) throw new Error(busy)
    if (upgrade) await ensureUpgradeSnapshot(dir)
    return () => lock.close()
  } catch (error) {
    lock.close()
    throw error
  }
}

const done = 'upgrade.authority.v1'
export function retireAccess(store: Store) {
  if (store.getSetting(done, false)) return
  store.transaction(() => {
    for (const phone of store.listDevices()) store.deleteDevice(phone.id)
    for (const table of [store.cliDevices, store.daemons, store.computerLinks]) {
      for (const row of table.list()) table.delete(z.object({ hostId: z.string().min(1) }).parse(row).hostId)
      if (table.list().length) throw new Error('Check the device list before upgrading.')
    }
    store.setSetting('execution.grants.v1', [])
    store.setSetting(done, true)
  })
}
