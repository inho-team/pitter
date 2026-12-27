import { Duplex } from 'node:stream'
import { expect, test } from 'vitest'
import { DbConnection } from '@pitter/protocol'
import { runPostgres } from '../src/connections/postgres.js'

// A scripted in-memory peer. No sockets, environment credentials or database.
const db = DbConnection.parse({
  id: 'fixture',
  name: 'Fixture',
  kind: 'db',
  engine: 'postgres',
  host: 'db.example.test',
  port: 5432,
  user: 'reader',
  database: 'demo',
  readOnly: true,
  production: false,
  ssl: 'verify',
  createdAt: 0,
  saved: { password: false, privateKey: false, passphrase: false },
})
function peer(receive: (data: Buffer) => Buffer | undefined) {
  const stream: Duplex = new Duplex({
    read() {},
    write(chunk, _encoding, done) {
      const response = receive(chunk)
      if (response) queueMicrotask(() => stream.push(response))
      done()
    },
  })
  return stream
}
function message(tag: string, body: Buffer = Buffer.alloc(0)) {
  const header = Buffer.alloc(5)
  header.write(tag)
  header.writeInt32BE(body.length + 4, 1)
  return Buffer.concat([header, body])
}
const ready = (status: string) => message('Z', Buffer.from(status))
const complete = (name: string) => message('C', Buffer.from(name + '\0'))
test('verified connections fail closed on TLS refusal before login', async () => {
  const seen: Buffer[] = []
  const stream = peer((data) => {
    seen.push(data)
    return Buffer.from('N')
  })
  await expect(runPostgres(db, {}, stream, 'SELECT 1', false, new AbortController().signal)).rejects.toThrow()
  expect(seen[0]?.toString('hex')).toBe('0000000804d2162f')
  expect(seen.some((b) => b.includes('reader'))).toBe(false)
  stream.destroy()
})
test('the real driver sends a named Parse over the supplied duplex and returns text rows', async () => {
  const sent: string[] = []
  const stream = peer((data) => {
    const tag = data.toString('ascii', 0, 1)
    if (tag === '\0') return Buffer.concat([message('R', Buffer.alloc(4)), ready('I')])
    if (tag === 'Q') {
      const cmd = data.toString('utf8', 5, -1 + data.length)
      sent.push(cmd)
      return Buffer.concat([complete(cmd.split(' ')[0]!), ready(cmd === 'ROLLBACK' ? 'I' : 'T')])
    }
    if (tag === 'P') {
      sent.push(data.toString('utf8', 5).split('\0').slice(0, 2).join(':'))
      const field = Buffer.from('00016e00000000000000000000170004ffffffff0000', 'hex')
      const row = Buffer.from('00010000000131', 'hex')
      return Buffer.concat([
        message('1'),
        message('2'),
        message('T', field),
        message('D', row),
        complete('SELECT 1'),
        ready('T'),
      ])
    }
  })
  const result = await runPostgres(
    { ...db, ssl: 'disable' },
    {},
    stream,
    'SELECT 1',
    false,
    new AbortController().signal,
  )
  expect(sent).toEqual(['BEGIN READ ONLY', 'pitter:SELECT 1', 'ROLLBACK'])
  expect(result).toMatchObject({ columns: ['n'], rows: [['1']] })
  stream.destroy()
})
