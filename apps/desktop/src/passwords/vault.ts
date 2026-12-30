import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { getDomain } from 'tldts'
import {
  isLoopbackHost,
  type SavedLogin,
  type PasswordRow,
  type PasswordState,
  type PasswordFail,
  type PasswordMerge,
} from '@pitter/protocol'
import * as z from 'zod'
import type { Cipher } from '../login-store.js'
import type { FormKind } from './messages.js'

export function webOrigin(text: string) {
  const u = URL.parse(text)
  if (u && ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password && u.origin.length <= 2048)
    return u.origin
}
export const isElsewhere = (away: boolean, origin: string) => away && isLoopbackHost(URL.parse(origin)?.hostname ?? '')
export function related(a: string, b: string) {
  const left = URL.parse(a),
    right = URL.parse(b)
  if (!left || !right || left.protocol !== right.protocol || left.port !== right.port || !webOrigin(a) || !webOrigin(b))
    return false
  if (left.hostname === right.hostname) return true
  const site = (u: URL) => getDomain(u.hostname, { allowPrivateDomains: true })
  return !isElsewhere(true, a) && !isElsewhere(true, b) && !!site(left) && site(left) === site(right)
}
export class VaultError extends Error {
  constructor(readonly why: PasswordFail) {
    super(why)
  }
}
type Entry = SavedLogin & { password: string; note?: string | undefined }
type Data = { logins: Entry[]; never: string[] }
const fresh = (): Data => ({ logins: [], never: [] })
const origin = z.string().refine((s) => webOrigin(s) === s)
const schema = z.object({
  v: z.literal(1),
  never: z.array(origin),
  logins: z.array(
    z.object({
      id: z.string().min(1),
      origin,
      username: z.string(),
      password: z.string().min(1),
      note: z.string().optional(),
      createdAt: z.number(),
      updatedAt: z.number(),
      usedAt: z.number().optional(),
    }),
  ),
})
export type SaveChoice =
  { to: 'none'; used?: string } | { to: 'update'; id: string; username: string } | { to: 'save'; username: string }
export function decideSave(saved: Entry[], input: { username: string; password: string; kind: FormKind }): SaveChoice {
  const name = input.username.trim()
  if (!input.password) return { to: 'none' }
  const same = saved.filter((e) => e.password === input.password && (!name || e.username === name))
  if (same.length) return same.length === 1 ? { to: 'none', used: same[0]!.id } : { to: 'none' }
  const match =
    !name && input.kind === 'change' && saved.length === 1 ? saved[0] : saved.find((e) => e.username === name)
  return match ? { to: 'update', id: match.id, username: match.username } : { to: 'save', username: name }
}
function validate(row: Entry) {
  if (!row.password || row.password.length > 1000 || row.username.length > 1000 || (row.note?.length ?? 0) > 1000)
    throw new VaultError('bad_password')
  if (webOrigin(row.origin) !== row.origin) throw new VaultError('bad_site')
}
function get(d: Data, id: string) {
  const row = d.logins.find((e) => e.id === id)
  if (!row) throw new VaultError('gone')
  return row
}
function ensureUnique(d: Data, row: Entry) {
  validate(row)
  if (d.logins.some((e) => e !== row && e.origin === row.origin && e.username === row.username))
    throw new VaultError('duplicate')
}
function make(site: string, name: string, password: string, note?: string, createdAt = Date.now()): Entry {
  return {
    id: randomUUID(),
    origin: site,
    username: name.trim(),
    password,
    ...(note ? { note } : {}),
    createdAt,
    updatedAt: Date.now(),
  }
}
export class Vault {
  private contents = fresh()
  private status: PasswordState = 'locked'
  private loading?: Promise<void>
  private tail: Promise<unknown> = Promise.resolve()
  constructor(
    private file: string,
    private cipher: Cipher | undefined,
  ) {}
  get state() {
    return this.status
  }
  ready() {
    return (this.loading ??= this.restore())
  }
  private async restore() {
    if (!this.cipher) {
      this.status = 'off'
      return
    }
    try {
      const info = lstatSync(this.file, { throwIfNoEntry: false })
      if (info) {
        if (!info.isFile() || info.nlink !== 1) throw new Error()
        const loaded = schema.parse(JSON.parse(await this.cipher.open(readFileSync(this.file))))
        if (this.status === 'off') return
        if (new Set(loaded.logins.map((e) => e.id)).size !== loaded.logins.length) throw new Error()
        this.contents = {
          never: loaded.never,
          logins: loaded.logins.map(({ usedAt, ...e }) => (usedAt === undefined ? e : { ...e, usedAt })),
        }
      }
      this.status = 'ready'
    } catch {
      if (this.status !== 'off') this.status = 'broken'
    }
  }
  private commit<T>(apply: (data: Data) => T): Promise<T> {
    const task = this.tail.then(async () => {
      await this.ready()
      if (this.status !== 'ready' || !this.cipher) throw new VaultError('unavailable')
      const data = structuredClone(this.contents)
      const value = apply(data)
      const scratch = this.file + '.' + randomUUID()
      try {
        const bytes = await this.cipher.seal(JSON.stringify({ v: 1, ...data }))
        if (this.state !== 'ready' || !bytes.length) throw new VaultError('unavailable')
        writeFileSync(scratch, bytes, { flag: 'wx', mode: 0o600 })
        try {
          renameSync(scratch, this.file)
        } finally {
          rmSync(scratch, { force: true })
        }
        this.contents = data
        return value
      } catch {
        throw new VaultError('unavailable')
      }
    })
    this.tail = task.catch(() => {})
    return task
  }
  list() {
    const logins: SavedLogin[] = this.contents.logins.map(({ id, origin, username, createdAt, updatedAt, usedAt }) => ({
      id,
      origin,
      username,
      createdAt,
      updatedAt,
      ...(usedAt === undefined ? {} : { usedAt }),
    }))
    return { logins, never: [...this.contents.never] }
  }
  find(id: string) {
    const row = this.contents.logins.find((e) => e.id === id)
    return row && { ...row }
  }
  match(site: string) {
    const exact: Entry[] = [],
      near: Entry[] = []
    for (const e of this.contents.logins) {
      if (e.origin === site) exact.push({ ...e })
      else if (related(e.origin, site)) near.push({ ...e })
    }
    return { exact, near }
  }
  isNever(site: string) {
    return this.contents.never.includes(site)
  }
  add(a: { origin: string; username: string; password: string; note?: string }) {
    return this.commit((d) => {
      const row = make(a.origin, a.username, a.password, a.note)
      ensureUnique(d, row)
      d.logins.push(row)
    })
  }
  edit(id: string, a: { username?: string; password?: string; note?: string }) {
    return this.commit((d) => {
      const row = get(d, id)
      if (a.username !== undefined) row.username = a.username.trim()
      if (a.password !== undefined) row.password = a.password
      if (a.note !== undefined) {
        if (a.note) row.note = a.note
        else delete row.note
      }
      row.updatedAt = Date.now()
      ensureUnique(d, row)
    })
  }
  used(id: string) {
    return this.commit((d) => {
      get(d, id).usedAt = Date.now()
    })
  }
  remove(id: string) {
    return this.commit((d) => {
      d.logins.splice(d.logins.indexOf(get(d, id)), 1)
    })
  }
  removeAll() {
    return this.commit((d) => {
      Object.assign(d, fresh())
    })
  }
  never(site: string, on: boolean) {
    return this.commit((d) => {
      if (webOrigin(site) !== site) throw new VaultError('bad_site')
      d.never = d.never.filter((s) => s !== site)
      if (on) d.never.push(site)
    })
  }
  merge(rows: PasswordRow[]): Promise<PasswordMerge> {
    return this.commit((d) => {
      const counts = { imported: 0, invalid: 0, duplicates: 0, conflicts: 0 }
      const key = (e: Entry) => e.origin + '\n' + e.username
      const known = new Map(d.logins.map((e) => [key(e), e.password]))
      for (const input of rows) {
        const row = make(webOrigin(input.url) ?? '', input.username, input.password, input.note, input.createdAt)
        try {
          validate(row)
        } catch {
          counts.invalid++
          continue
        }
        const existing = known.get(key(row))
        if (existing !== undefined) counts[existing === row.password ? 'duplicates' : 'conflicts']++
        else {
          known.set(key(row), row.password)
          d.logins.push(row)
          counts.imported++
        }
      }
      return counts
    })
  }
  startOver() {
    if (this.status !== 'broken') throw new VaultError('unavailable')
    renameSync(this.file, this.file + '.broken-' + randomUUID())
    this.contents = fresh()
    this.status = 'ready'
  }
  drop() {
    this.status = 'off'
    this.contents = fresh()
    this.cipher = undefined
    rmSync(this.file, { force: true })
  }
}
