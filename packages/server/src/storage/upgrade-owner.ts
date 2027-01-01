import { DatabaseSync } from '../diagnostics/sync-sqlite.js'
import { lstat, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { get } from 'node:http'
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

const MAX_ANSWER = 1_000_000
/** Nothing listens, the listener hung up, or it does not speak HTTP (the HPE_ codes of the parser). */
const notPitter = /^(ECONNREFUSED|ECONNRESET|EPIPE|HPE_\w+)$/

/** What a Pitter that accepts the token answers: its devices, or an error in the shape of its API. */
const OwnerAnswer = z.union([
  z.object({ hosts: z.array(z.unknown()) }),
  z.object({ code: z.string(), message: z.string() }),
])
function isOwnerAnswer(text: string) {
  try {
    return OwnerAnswer.safeParse(JSON.parse(text)).success
  } catch {
    return false
  }
}

/**
 * Whether an older Pitter, from before the profile lock, still serves this folder. Another program or a Pitter with
 * another folder may have taken the recorded port since, so ask with the recorded token. Every start creates a new
 * token, so only the server that wrote the file accepts it, and for any other listener it is already worthless.
 */
async function priorOwner(dir: string) {
  const file = join(dir, 'cli.json')
  if (!(await regular(file))) return false
  const { url, token } = z
    .object({ url: z.string().regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/), token: z.string().min(1) })
    .parse(JSON.parse(await readFile(file, 'utf8')))
  const port = Number(url.slice(url.lastIndexOf(':') + 1))
  if (port < 1 || port > 65535) throw new Error(busy)
  return new Promise<boolean>((resolve) => {
    const finish = (owned: boolean) => {
      clearTimeout(timer)
      resolve(owned)
      request.destroy()
    }
    // No complete answer in time may be a busy older Pitter.
    const timer = setTimeout(() => finish(true), 1500)
    const request = get(
      url + '/cli/v1/hosts',
      { agent: false, headers: { authorization: 'Bearer ' + token } },
      (res) => {
        if (res.statusCode === 401) return finish(false)
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          text += chunk
          if (text.length > MAX_ANSWER) finish(true)
        })
        res.on('end', () => finish(isOwnerAnswer(text)))
        res.on('error', () => finish(true))
      },
    )
    // Any other error, such as EACCES or EMFILE, says nothing about who listens there.
    request.on('error', (e: NodeJS.ErrnoException) => finish(!notPitter.test(e.code ?? '')))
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
