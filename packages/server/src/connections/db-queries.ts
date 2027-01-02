import type { Duplex } from 'node:stream'
import { classifySqlRisk, type DbConnection, type DbConnectionSecrets, type DbQuery } from '@pitter/protocol'
import type { Client } from 'pg'
import type { ConnectionsStore } from './connections-store.js'
import type { Held, SshLinks } from './ssh-links.js'
import { readPostgresCatalog, runPostgres } from './postgres.js'

export class QueryRejected extends Error {
  constructor(readonly code: 'bad_request' | 'read_only_violation' | 'timeout' = 'bad_request') {
    super()
  }
}

// Fail closed for transaction control, COPY, procedural blocks and ambiguous batches.
// The extended protocol and READ ONLY transaction are the authoritative checks.
export function isWrite(c: DbConnection, q: DbQuery) {
  const sql = q.sql.trim().replace(/;$/, '')
  if (sql.includes(';') || q.revision !== c.revision) throw new QueryRejected()
  if (/^(select|show|explain)\b/i.test(sql)) return false
  if (/^(insert|update|delete|merge|create|alter|drop|truncate)\b/i.test(sql)) {
    if (c.readOnly || c.production) throw new QueryRejected('read_only_violation')
    if (q.confirmed) return true
  }
  throw new QueryRejected()
}

type Running = { connection: string; revision: number; controller: AbortController }
type ConnectedWork<T> = (secrets: DbConnectionSecrets, tunnel: Duplex | undefined, signal: AbortSignal) => Promise<T>
export class DbQueries {
  private readonly running = new Map<string | symbol, Running>()
  private catalogJobs = 0
  constructor(
    private readonly store: ConnectionsStore,
    private readonly links: Pick<SshLinks, 'take' | 'give'>,
    private readonly execute = runPostgres,
  ) {}

  cancel(id: string, connection: string) {
    const job = this.running.get(id)
    if (job?.connection === connection) job.controller.abort()
  }

  async run(c: DbConnection, q: DbQuery, request: AbortSignal) {
    const write = isWrite(c, q)
    const risk = write ? classifySqlRisk(q.sql) : undefined
    const started = Date.now()
    const result = await this.runJob(c, q.id, request, 25000, (secrets, tunnel, signal) =>
      this.execute(c, secrets, tunnel, q.sql, write, signal),
    )
    return { ...result, ...(risk && { risk }), elapsedMs: Date.now() - started }
  }

  catalog<T>(c: DbConnection, revision: number, request: AbortSignal, read: (client: Client) => Promise<T>) {
    if (revision !== c.revision) throw new QueryRejected()
    return this.runJob(c, Symbol(), request, 8000, (secrets, tunnel, signal) =>
      readPostgresCatalog(c, secrets, tunnel, signal, read),
    )
  }

  private readonly invalidate = () => {
    const revisions = new Map(this.store.listDatabases().map((db) => [db.id, db.revision]))
    for (const job of this.running.values()) {
      if (revisions.get(job.connection) !== job.revision) job.controller.abort()
    }
  }

  private async runJob<T>(
    c: DbConnection,
    id: string | symbol,
    request: AbortSignal,
    timeout: number,
    execute: ConnectedWork<T>,
  ) {
    const catalog = typeof id === 'symbol'
    if (this.running.has(id) || (catalog ? this.catalogJobs >= 4 : this.running.size - this.catalogJobs >= 8))
      throw new QueryRejected()
    const controller = new AbortController()
    if (!this.running.size) this.store.on('changed', this.invalidate)
    this.running.set(id, { connection: c.id, revision: c.revision, controller })
    if (catalog) this.catalogJobs++
    const signal = AbortSignal.any([controller.signal, request, AbortSignal.timeout(timeout)])
    const abort = () => controller.abort()
    let held: Held | undefined, tunnel: Duplex | undefined
    const work = async () => {
      signal.throwIfAborted()
      if (c.via) {
        held = await this.links.take(c.via, async () => {
          throw new QueryRejected()
        })
        if (signal.aborted) {
          this.links.give(held)
          held = undefined
          throw new QueryRejected()
        }
        held.link.once('state', abort)
        tunnel = await held.link.openTunnel(c.host, c.port)
        if (signal.aborted) {
          tunnel.destroy()
          signal.throwIfAborted()
        }
        tunnel.once('close', abort)
        tunnel.once('error', abort)
      }
      const secrets = await this.store.secrets(c.id)
      signal.throwIfAborted()
      if (this.store.database(c.id).revision !== c.revision) throw new QueryRejected()
      return execute(secrets, tunnel, signal)
    }
    let rejectAbort: () => void
    const stopped = new Promise<never>((_, reject) => {
      rejectAbort = () => reject(new QueryRejected(signal.reason?.name === 'TimeoutError' ? 'timeout' : 'bad_request'))
      signal.addEventListener('abort', rejectAbort, { once: true })
    })
    try {
      return await Promise.race([work(), stopped])
    } finally {
      signal.removeEventListener('abort', rejectAbort!)
      this.running.delete(id)
      if (catalog) this.catalogJobs--
      if (!this.running.size) this.store.off('changed', this.invalidate)
      tunnel?.removeListener('close', abort)
      tunnel?.destroy()
      if (held) {
        held.link.removeListener('state', abort)
        this.links.give(held)
      }
    }
  }
}
