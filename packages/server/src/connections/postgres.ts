import type { Duplex } from 'node:stream'
import type { Client, ClientConfig, Query as PgQuery } from 'pg'
import type { DbConnection, DbConnectionSecrets, DbResult } from '@pitter/protocol'

// forwardOut has already connected. Let pg negotiate TLS over that same channel.
export function postgresOptions(c: DbConnection, s: DbConnectionSecrets, tunnel?: Duplex): ClientConfig {
  // Never downgrade a malformed or future mode to a plaintext connection.
  if (c.ssl !== 'verify' && c.ssl !== 'disable') throw new Error('Choose a supported TLS setting.')
  return {
    host: c.host,
    port: c.port,
    database: c.database,
    user: c.user,
    // Don't fall back to PGPASSWORD or the server user's .pgpass.
    password: async () => s.password ?? '',
    ssl:
      c.ssl === 'verify'
        ? { rejectUnauthorized: true, cert: c.certificate, key: s.privateKey, passphrase: s.passphrase }
        : false,
    connectionTimeoutMillis: 8000,
    statement_timeout: 15000,
    idle_in_transaction_session_timeout: 20000,
    ...(tunnel
      ? {
          stream: () =>
            Object.assign(tunnel, {
              setNoDelay: () => tunnel,
              connect: () => queueMicrotask(() => tunnel.emit('connect')),
            }),
        }
      : {}),
  }
}

type Row = (string | null)[]
function collect(client: Client, Query: typeof PgQuery, text: string): Promise<DbResult> {
  // Named Parse/Bind forces PostgreSQL to reject multiple statements even if the lexical check misses one.
  const config = { text, name: 'pitter', rowMode: 'array', types: { getTypeParser: () => (value: string) => value } }
  const query = new Query<Row>(config)
  const rows: Row[] = []
  let truncated = 0,
    bytes = 0
  return new Promise((resolve, reject) => {
    query.on('row', (row) => {
      if (rows.length >= 200) {
        truncated++
        return
      }
      for (const value of row) bytes += Buffer.byteLength(value ?? '')
      if (bytes > 2_000_000) {
        reject(new Error('Result too large'))
        return
      }
      rows.push(row)
    })
    query.on('error', reject)
    query.on('end', (result) =>
      resolve({
        columns: result.fields.map((f) => f.name),
        rows,
        truncated,
        affected: result.rowCount ?? 0,
        elapsedMs: 0,
      }),
    )
    client.query(query)
  })
}

export async function runPostgres(
  c: DbConnection,
  secrets: DbConnectionSecrets,
  tunnel: Duplex | undefined,
  sql: string,
  write: boolean,
  signal: AbortSignal,
) {
  const { Query } = await import('pg')
  return withPostgres(postgresOptions(c, secrets, tunnel), signal, async (client) => {
    await client.query(write ? 'BEGIN READ WRITE' : 'BEGIN READ ONLY')
    signal.throwIfAborted()
    const result = await collect(client, Query, sql)
    signal.throwIfAborted()
    await client.query(write ? 'COMMIT' : 'ROLLBACK')
    return result
  })
}

export function readPostgresCatalog<T>(
  c: DbConnection,
  secrets: DbConnectionSecrets,
  tunnel: Duplex | undefined,
  signal: AbortSignal,
  read: (client: Client) => Promise<T>,
) {
  const options = { ...postgresOptions(c, secrets, tunnel), statement_timeout: 3000 }
  return withPostgres(options, signal, async (client) => {
    await client.query('BEGIN READ ONLY')
    // Explicitly put temporary objects after built-ins as well.
    await client.query('SET LOCAL search_path TO pg_catalog, pg_temp')
    signal.throwIfAborted()
    const result = await read(client)
    signal.throwIfAborted()
    await client.query('ROLLBACK')
    return result
  })
}

async function withPostgres<T>(options: ClientConfig, signal: AbortSignal, work: (client: Client) => Promise<T>) {
  const { Client } = await import('pg')
  signal.throwIfAborted()
  const client = new Client(options)
  // Ending an active pg client destroys its stream. An uncommitted transaction rolls back.
  const close = () => {
    void client.end().catch(() => undefined)
  }
  client.on('error', close)
  signal.addEventListener('abort', close, { once: true })
  try {
    await client.connect()
    signal.throwIfAborted()
    return await work(client)
  } finally {
    signal.removeEventListener('abort', close)
    if (!signal.aborted) close()
  }
}
