import type { Duplex } from 'node:stream'
import { classifySqlRisk, type DbConnection, type DbQuery } from '@pitter/protocol'
import type { ConnectionsStore } from './connections-store.js'
import type { Held, SshLinks } from './ssh-links.js'
import { runPostgres } from './postgres.js'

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

type Running = { connection: string; controller: AbortController }
export class DbQueries {
  private readonly running = new Map<string, Running>()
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
    if (this.running.has(q.id) || this.running.size >= 8) throw new QueryRejected()
    const risk = write ? classifySqlRisk(q.sql) : undefined
    const controller = new AbortController()
    this.running.set(q.id, { connection: c.id, controller })
    const signal = AbortSignal.any([controller.signal, request, AbortSignal.timeout(25000)])
    const started = Date.now()
    const abort = () => controller.abort()
    let held: Held | undefined, tunnel: Duplex | undefined
    const invalidate = () => {
      if (this.store.listDatabases().find((db) => db.id === c.id)?.revision !== q.revision) abort()
    }
    this.store.on('changed', invalidate)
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
      if (this.store.database(c.id).revision !== q.revision) throw new QueryRejected()
      const result = await this.execute(c, secrets, tunnel, q.sql, write, signal)
      return { ...result, ...(risk && { risk }), elapsedMs: Date.now() - started }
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
      this.store.off('changed', invalidate)
      this.running.delete(q.id)
      tunnel?.removeListener('close', abort)
      tunnel?.destroy()
      if (held) {
        held.link.removeListener('state', abort)
        this.links.give(held)
      }
    }
  }
}
