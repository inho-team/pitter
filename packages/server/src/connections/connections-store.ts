import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type {
  Connection,
  ConnectionCreate,
  QuickAddress,
  ConnectionSecrets,
  ConnectionUpdate,
  DbConnection,
  DbConnectionCreate,
  DbConnectionUpdate,
  HostKey,
} from '@pitter/protocol'
import type { SecretBox } from '../shared/secret-box.js'
import type { SavedConnection, SavedDatabase, SavedHostKey, SavedSecrets, SecretName } from '../storage/records.js'
import type { Store } from '../storage/store.js'

type ConnectionTables = Pick<Store, 'connections' | 'connectionSecrets' | 'connectionHostKeys'>

export class ConnectionRefused extends Error {
  constructor(
    readonly code: 'not_found' | 'bad_input' | 'no_keychain' | 'in_use' | 'secret_unreadable',
    message: string,
  ) {
    super(message)
    this.name = 'ConnectionRefused'
  }
}

const SECRET_NAMES = ['password', 'privateKey', 'passphrase'] as const satisfies readonly SecretName[]

/** One host key per server address. Connections pointing to the same server share it. */
const endpoint = (c: { host: string; port: number }) => `[${c.host.toLowerCase()}]:${c.port}`

/**
 * Connection list (Pitter's own state). Emits 'changed' on change, and also 'removed' on delete.
 * Secrets are stored only locked, and the screen is told only whether they exist.
 */
export class ConnectionsStore extends EventEmitter<{ changed: []; removed: [id: string] }> {
  private readonly temporary = new Map<string, SavedConnection>()
  private readonly temporaryKeys = new Map<string, HostKey>()
  private readonly databases = new Map<string, SavedDatabase>()
  private readonly items = new Map<string, SavedConnection>()
  private readonly sealed = new Map<string, SavedSecrets>()
  private readonly hostKeys = new Map<string, SavedHostKey>()

  constructor(
    private readonly store: ConnectionTables,
    /** Without it, secrets are not saved (development runs). */
    private readonly box: SecretBox | undefined,
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = randomUUID,
  ) {
    super()
    for (const c of store.connections.list()) {
      // Protection that cannot be read stays on.
      const production = c.production !== false
      if (c.kind === 'db') this.databases.set(c.id, { ...c, production, readOnly: production || c.readOnly !== false })
      else this.items.set(c.id, { ...c, production })
    }
    for (const s of store.connectionSecrets.list()) this.sealed.set(s.id, s)
    for (const k of store.connectionHostKeys.list()) this.hostKeys.set(k.id, k)
  }

  list(): Connection[] {
    return [...this.items.values()].map((c) => this.view(c))
  }

  get(id: string): Connection {
    return this.view(this.temporary.get(id) ?? this.saved(id))
  }

  quick(address: QuickAddress): Connection {
    if (this.temporary.size >= 256)
      throw new ConnectionRefused('in_use', 'Close a temporary connection before opening another.')
    const production = [...this.items.values()].some((c) => c.production && endpoint(c) === endpoint(address))
    const id = 'quick-' + this.newId()
    const c: SavedConnection = {
      host: address.host,
      port: address.port,
      user: address.user,
      id,
      name: (address.user + '@' + address.host).slice(0, 80),
      auth: 'password',
      kind: 'ssh',
      production,
      createdAt: this.now(),
    }
    this.temporary.set(id, c)
    return this.view(c)
  }

  isQuick(id: string) {
    return this.temporary.has(id)
  }

  async create(input: ConnectionCreate): Promise<Connection> {
    const sealed = await this.seal(input.secrets ?? {})
    const { secrets: _secrets, ...rest } = input
    const c: SavedConnection = { ...rest, id: this.newId(), createdAt: this.now() }
    this.check(c, sealed)
    this.items.set(c.id, c)
    this.store.connections.save(c.id, c, c.createdAt)
    this.saveSecrets(c.id, sealed)
    this.emit('changed')
    return this.view(c)
  }

  async update(id: string, patch: ConnectionUpdate): Promise<Connection> {
    this.saved(id)
    const { secrets, ...fields } = patch
    const fresh = await this.seal(secrets ?? {})
    // It may have been deleted while locking, so read it again.
    const before = this.saved(id)
    const next: SavedConnection = { ...before }
    for (const [name, value] of Object.entries(fields) as [keyof SavedConnection, unknown][]) {
      if (value === null) delete next[name]
      else if (value !== undefined) Object.assign(next, { [name]: value })
    }
    const sealed: SavedSecrets = { ...this.sealed.get(id), ...fresh, id }
    for (const name of SECRET_NAMES) if (secrets?.[name] === null) delete sealed[name]
    this.check(next, sealed)
    this.items.set(id, next)
    this.store.connections.save(id, next, next.createdAt)
    this.saveSecrets(id, sealed)
    if (endpoint(before) !== endpoint(next)) this.dropUnusedHostKey(endpoint(before))
    this.emit('changed')
    return this.view(next)
  }

  /** Deletes it, along with its secrets and any host key no other connection uses. */
  remove(id: string): void {
    if (this.temporary.delete(id)) {
      this.emit('removed', id)
      return
    }
    const c = this.saved(id)
    const user = [...this.items.values(), ...this.databases.values()].find((x) => x.via === id)
    if (user)
      throw new ConnectionRefused(
        'in_use',
        `"${user.name}" goes through this connection. Change that connection first.`,
      )
    this.items.delete(id)
    this.store.connections.delete(id)
    this.saveSecrets(id, {})
    this.dropUnusedHostKey(endpoint(c))
    this.emit('removed', id)
    this.emit('changed')
  }

  /** Secrets used for connecting. Used only inside the server and never sent to a screen or log. */
  async secrets(id: string): Promise<ConnectionSecrets> {
    if (this.isQuick(id)) return {}
    if (!this.databases.has(id)) this.saved(id)
    const sealed = this.sealed.get(id)
    const out: ConnectionSecrets = {}
    for (const name of SECRET_NAMES) {
      const value = sealed?.[name]
      if (value === undefined) continue
      if (!this.box)
        throw new ConnectionRefused(
          'no_keychain',
          'The keychain is not available, so the saved secret cannot be opened.',
        )
      try {
        out[name] = await this.box.open(Buffer.from(value, 'base64'))
      } catch {
        throw new ConnectionRefused('secret_unreadable', 'Could not open the saved secret. Enter it again and save.')
      }
    }
    return out
  }

  /** Reseals the stored secrets one by one. Secrets edited or removed meanwhile are left alone. */
  async reseal(change: (data: Buffer) => Promise<Buffer | undefined>): Promise<void> {
    for (const id of this.sealed.keys())
      for (const name of SECRET_NAMES) {
        const before = this.sealed.get(id)?.[name]
        if (before === undefined) continue
        const next = await change(Buffer.from(before, 'base64'))
        const now = this.sealed.get(id)
        if (next && now?.[name] === before) this.saveSecrets(id, { ...now, [name]: next.toString('base64') })
      }
  }

  /** Host key the user accepted. */
  hostKey(id: string): HostKey | undefined {
    const at = endpoint(this.temporary.get(id) ?? this.saved(id))
    return this.hostKeys.get(at)?.key ?? (this.isQuick(id) ? this.temporaryKeys.get(at) : undefined)
  }

  /** Keeps the host key the user confirmed. Accepting a changed key overwrites the old one. */
  trustHostKey(id: string, key: HostKey): void {
    const quick = this.temporary.get(id)
    if (quick) {
      if (this.hostKey(id))
        throw new ConnectionRefused('bad_input', 'The server key changed. Verify the server before connecting.')
      this.temporaryKeys.set(endpoint(quick), key)
      return
    }
    const at = endpoint(this.saved(id))
    this.temporaryKeys.delete(at)
    const doc: SavedHostKey = { id: at, key, trustedAt: this.now() }
    this.hostKeys.set(at, doc)
    this.store.connectionHostKeys.save(at, doc, doc.trustedAt)
  }

  private saved(id: string): SavedConnection {
    const c = this.items.get(id)
    if (!c) throw new ConnectionRefused('not_found', 'The connection could not be found.')
    return c
  }

  listDatabases(): DbConnection[] {
    return [...this.databases.values()].map((c) => this.view(c))
  }

  database(id: string): DbConnection {
    const c = this.databases.get(id)
    if (!c) throw new ConnectionRefused('not_found', 'The connection could not be found.')
    return this.view(c)
  }

  async saveDatabase(input: DbConnectionCreate | DbConnectionUpdate, id?: string): Promise<DbConnection> {
    const { secrets, ...fields } = input
    const fresh = await this.seal(secrets ?? {})
    const before = id ? this.database(id) : undefined
    const key = id ?? this.newId()
    if (fields.via) this.saved(fields.via)
    const c: SavedDatabase = {
      ...fields,
      id: key,
      createdAt: before?.createdAt ?? this.now(),
      revision: (before?.revision ?? 0) + 1,
    }
    const sealed = { ...this.sealed.get(key), ...fresh }
    for (const name of SECRET_NAMES) if (secrets?.[name] === null) delete sealed[name]
    this.store.connections.save(key, c, c.createdAt)
    this.databases.set(key, c)
    this.saveSecrets(key, sealed)
    this.emit('changed')
    return this.view(c)
  }

  removeDatabase(id: string): void {
    this.database(id)
    this.store.connections.delete(id)
    this.databases.delete(id)
    this.saveSecrets(id, {})
    this.emit('changed')
  }

  private view<T extends SavedConnection | SavedDatabase>(c: T) {
    const s = this.sealed.get(c.id)
    return {
      ...c,
      saved: {
        password: s?.password !== undefined,
        privateKey: s?.privateKey !== undefined,
        passphrase: s?.passphrase !== undefined,
      },
    }
  }

  /** Locks a new secret. Without a keychain it refuses instead of saving plain text. */
  private async seal(
    secrets: Partial<Record<SecretName, string | null>>,
  ): Promise<Partial<Record<SecretName, string>>> {
    const out: Partial<Record<SecretName, string>> = {}
    for (const name of SECRET_NAMES) {
      const value = secrets[name]
      if (typeof value !== 'string') continue
      if (!this.box)
        throw new ConnectionRefused(
          'no_keychain',
          'The keychain is not available, so the secret is not saved. Save it in the installed app.',
        )
      out[name] = (await this.box.seal(value)).toString('base64')
    }
    return out
  }

  private saveSecrets(id: string, sealed: Partial<Record<SecretName, string>>): void {
    const doc: SavedSecrets = { id }
    for (const name of SECRET_NAMES) if (sealed[name] !== undefined) doc[name] = sealed[name]
    if (Object.keys(doc).length === 1) {
      this.sealed.delete(id)
      this.store.connectionSecrets.delete(id)
      return
    }
    this.sealed.set(id, doc)
    this.store.connectionSecrets.save(id, doc, this.now())
  }

  private dropUnusedHostKey(at: string): void {
    if ([...this.items.values()].some((c) => endpoint(c) === at)) return
    if (this.hostKeys.delete(at)) this.store.connectionHostKeys.delete(at)
  }

  /** Checks that the edited result makes sense. */
  private check(c: SavedConnection, sealed: Partial<Record<SecretName, string>>): void {
    if (c.auth === 'key' && c.keyPath === undefined && sealed.privateKey === undefined)
      throw new ConnectionRefused('bad_input', 'The path or content of a private key file is required.')
    const seen = new Set([c.id])
    for (let via = c.via; via !== undefined;) {
      if (seen.has(via))
        throw new ConnectionRefused('bad_input', 'The connections this goes through lead back to itself.')
      seen.add(via)
      const hop = via === c.id ? c : this.items.get(via)
      if (!hop) throw new ConnectionRefused('bad_input', 'The connection to go through could not be found.')
      if (hop.kind !== 'ssh') throw new ConnectionRefused('bad_input', 'Only SSH connections can be gone through.')
      via = hop.via
    }
  }
}
