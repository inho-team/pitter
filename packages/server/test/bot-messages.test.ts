import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test, onTestFinished, vi } from 'vitest'
import { Mailbox, type Letter } from '../src/storage/bot-messages.js'
import { recoverMessages, type RecoveryPort } from '../src/callers/bot-recovery.js'

const recipient = { hostId: 'target', sessionId: 'chat' }
const letter: Letter = {
  id: 'first',
  sender: { hostId: 'source', sessionId: 'sender' },
  recipient,
  project: 'project',
  thread: 'thread',
  body: 'original',
  header: 'main',
  attachments: ['file'],
  kind: 'request',
}
const yes = () => true
const ready = () => 'ready' as const
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'pitter-messages-'))
  const open = new Set<DatabaseSync>()
  let time = 100
  onTestFinished(() => {
    for (const db of open) db.close()
    rmSync(root, { recursive: true, force: true })
  })
  function connect() {
    const db = new DatabaseSync(join(root, 'test.db'))
    open.add(db)
    return {
      db,
      box: new Mailbox(db, () => time),
      close() {
        db.close()
        open.delete(db)
      },
    }
  }
  return {
    connect,
    advance: (ms: number) => {
      time += ms
    },
    ...connect(),
  }
}
function port(): RecoveryPort {
  return { admit: ready, send: vi.fn(async () => 'delivered' as const), status: vi.fn(async () => {}) }
}

test('outbox, scheduling and history commit together, including after a lost response', () => {
  const { db, box, connect, close } = fixture()
  db.exec("CREATE TRIGGER fault BEFORE INSERT ON bot_events BEGIN SELECT RAISE(ABORT,'fault'); END")
  expect(() => box.accept(letter)).toThrow('fault')
  expect(box.ready()).toEqual([])
  expect(box.inspect(letter.id, yes)).toBeUndefined()
  db.exec('DROP TRIGGER fault')
  const accepted = box.accept(letter)
  expect(accepted.sequence).toBe(1)
  close()
  const next = connect().box
  expect(next.accept({ ...letter, header: 'changed branch' })).toEqual(accepted)
  expect(next.ready()).toEqual([letter.id])
  expect(next.inspect(letter.id, yes)?.history).toHaveLength(1)
  for (const change of [{ body: 'changed' }, { recipient: letter.sender }, { attachments: [] }, { thread: 'other' }]) {
    expect(() => next.accept({ ...letter, ...change })).toThrow('already used')
  }
})

test('Claude and Codex keep separate FIFO heads through slot refusal and restart', async () => {
  const { box, connect, advance, close } = fixture()
  box.accept(letter)
  expect(box.accept({ ...letter, id: 'second' }).sequence).toBe(2)
  expect(box.accept({ ...letter, id: 'other', recipient: { ...recipient, sessionId: 'other' } }).sequence).toBe(1)
  const p = port()
  p.admit = () => 'busy'
  await recoverMessages(box, p)
  expect(p.send).not.toHaveBeenCalled()
  expect(box.ready()).toEqual(['first', 'other'])
  expect(box.take('second', ready)).toBeUndefined()
  p.admit = ready
  p.send = vi.fn(async (m) => (m.id === 'first' ? ('rejected' as const) : ('delivered' as const)))
  await recoverMessages(box, p)
  expect(box.ready()).toEqual([])
  close()
  const restarted = connect().box
  advance(30000)
  const transport = port()
  await Promise.all([recoverMessages(restarted, transport), recoverMessages(connect().box, transport)])
  expect(transport.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...letter, attempts: 2 }))
  expect(restarted.ready()).toEqual(['second'])
})

test('a lost response reuses the original envelope, then only passive queries follow delivery', async () => {
  const { box, advance, connect, close } = fixture()
  box.accept(letter)
  const p = port()
  p.send = vi.fn(async () => {
    throw new Error('connection lost')
  })
  await recoverMessages(box, p)
  expect(box.inspect('first', yes)?.message.error).toBe('unknown')
  advance(29999)
  expect(box.ready()).toEqual([])
  advance(1)
  box.take('first', ready)
  box.receipt('first', recipient, 'stored')
  close()
  const next = connect().box
  advance(59999)
  expect(next.ready()).toEqual([])
  advance(1)
  const retry = port()
  await recoverMessages(next, retry)
  expect(retry.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...letter, attempts: 3 }))
  next.receipt('first', recipient, 'read')
  next.receipt('first', recipient, 'stored')
  next.deliveryError('first', 3, 'unknown')
  advance(30000)
  await recoverMessages(next, retry)
  expect(retry.send).toHaveBeenCalledTimes(1)
  expect(retry.status).toHaveBeenCalledExactlyOnceWith({ id: 'first', recipient, thread: 'thread' })
  expect(next.inspect('first', yes)?.message.phase).toBe('read')
})

test('one owner across connections, intermediate reply and unknown external result survive restarts', () => {
  const { box, connect, close } = fixture()
  box.accept(letter)
  box.take('first', ready)
  box.receipt('first', recipient, 'read')
  expect(box.claim('first', letter.sender, 'other')).toBeUndefined()
  expect(box.claim('first', recipient, 'worker')?.phase).toBe('processing')
  const peer = connect().box
  expect(peer.claim('first', recipient, 'other')).toBeUndefined()
  expect(peer.report('first', 'other', 'completed', 'wrong')).toBeUndefined()
  const effect = box.beginEffect('first', 'worker', 'merge')!
  expect(effect.state).toBe('start')
  close()
  expect(peer.beginEffect('first', 'worker', 'merge')).toEqual({ ...effect, state: 'unknown' })
  expect(peer.beginEffect('first', 'worker', 'another')).toBeUndefined()
  expect(peer.report('first', 'worker', 'completed', 'no evidence')).toBeUndefined()
  peer.report('first', 'worker', 'replied', 'checking')
  peer.finishEffect('first', 'worker', effect.token, 'verified')
  const after = connect().box
  expect(after.beginEffect('first', 'worker', 'merge')).toMatchObject({ state: 'recorded', result: 'verified' })
  expect(after.pending(yes)[0]).toMatchObject({ thread: 'thread', phase: 'replied' })
  after.report('first', 'worker', 'completed', 'merged')
  expect(peer.pending(yes)).toEqual([])
  expect(peer.inspect('first', yes)?.history.map((e) => e.action)).toEqual([
    'accepted',
    'send',
    'read',
    'processing',
    'effect started',
    'replied',
    'effect recorded',
    'completed',
  ])
  expect(peer.report('first', 'worker', 'failed', 'late')).toBeUndefined()
  expect(peer.inspect('first', () => false)).toBeUndefined()
})

test.each(['closed', 'moved', 'revoked'] as const)(
  'stop on %s and never wake for reports or acknowledgments',
  async (reason) => {
    const { box } = fixture()
    box.accept(letter)
    for (const kind of ['ack', 'status'] as const) box.accept({ ...letter, id: kind, kind })
    box.accept({ ...letter, id: 'cancel' })
    box.cancel('cancel', yes)
    const p = port()
    p.admit = () => reason
    await recoverMessages(box, p)
    expect(p.send).not.toHaveBeenCalled()
    expect(p.status).not.toHaveBeenCalled()
    expect(box.pending(yes)).toEqual([])
    expect(box.inspect('first', yes)?.message.phase).toBe('cancelled')
  },
)

test('bounded exponential backoff escalates only in scope and never repeats expired work', () => {
  const { box, advance } = fixture()
  box.accept(letter)
  for (let i = 0; i < 10; i++) {
    expect(box.take('first', ready)?.attempts).toBe(i + 1)
    advance(30000 * 2 ** i)
  }
  expect(box.take('first', ready)).toBeUndefined()
  expect(box.pending((m) => m.project === 'another')).toEqual([])
  expect(box.pending(yes)[0]).toMatchObject({ review: 'delivery unconfirmed', attempts: 10 })
  expect(box.ready()).toEqual([])
})

test('new IDs cannot bypass a thread wake limit, even across a restart', () => {
  const { box, connect, close } = fixture()
  for (let i = 0; i < 10; i++) {
    const id = String(i)
    box.accept({ ...letter, id })
    expect(box.take(id, ready)?.id).toBe(id)
    box.receipt(id, recipient, 'delivered')
  }
  close()
  const next = connect().box
  next.accept(letter)
  expect(next.take(letter.id, ready)).toBeUndefined()
  expect(next.inspect(letter.id, yes)?.message.review).toBe('thread wake limit')
  next.accept({ ...letter, id: 'other', thread: 'another' })
  expect(next.take('other', ready)?.attempts).toBe(1)
})

test('a missing result escalates without another wake or automatic completion', async () => {
  const { box, advance } = fixture()
  box.accept(letter)
  const p = port()
  await recoverMessages(box, p)
  box.receipt(letter.id, recipient, 'read')
  advance(86_400_000)
  await recoverMessages(box, p)
  expect(p.send).toHaveBeenCalledTimes(1)
  expect(box.pending(yes)[0]).toMatchObject({ phase: 'read', review: 'missing result' })
})
