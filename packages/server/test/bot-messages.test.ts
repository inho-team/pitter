import { createHash, createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test, onTestFinished, vi } from 'vitest'
import { Mailbox, type Letter } from '../src/storage/bot-messages.js'
import { BotInbox } from '../src/storage/bot-inbox.js'
import { controlBatch, dispatchBatch, reconcileBatches, type BatchPort } from '../src/callers/bot-batches.js'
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

const sender = letter.sender

test('only the sender can withdraw a request and only the current recipient can return a lease', () => {
  const { box, send } = inboxFixture()
  const cancel = { action: 'cancel', id: send('withdraw') } as const
  const release = vi.fn(() => true)
  expect(controlBatch(box, other, cancel, yes, release)).toBe(false)
  expect(controlBatch(box, sender, cancel, yes, release)).toBe(true)
  const id = send('work')
  const status = () => box.status(question.project, recipient, yes, 'slots')
  expect(status()).toMatchObject({ waiting: 1, queuedTurns: 1, reason: 'slots' })
  expect(box.status(question.project, recipient, () => false, 'ready').messages).toEqual([])
  const batch = box.start(recipient, yes, yes)!
  send('next')
  expect(status()).toMatchObject({ waiting: 1, queuedTurns: 0, reason: 'busy' })
  const command = { action: 'release', batch: batch.id } as const
  expect(controlBatch(box, other, command, yes, release)).toBe(false)
  expect(controlBatch(box, recipient, command, yes, release)).toBe(true)
  box.report(id, batch.id, done.phase, done.result)
  box.closeBatch(batch.id)
  expect(controlBatch(box, recipient, command, yes, release)).toBe(false)
  expect(release).toHaveBeenCalledOnce()
  expect(status().messages[1]).toMatchObject({ id, batch: batch.id, result: 'done' })
})

test('recovery checks execution history before closing a batch or allowing new effects', async () => {
  const { box, send } = inboxFixture()
  const known = send('known')
  const unknown = send('unknown')
  const batch = box.start(recipient, yes, yes)!
  await reconcileBatches(box, async () => ({ state: 'unavailable' }))
  expect(box.active()).toHaveLength(1)
  await reconcileBatches(box, async () => ({ state: 'ended', outcomes: new Map([[known, done]]) }))
  expect(box.active()).toEqual([])
  expect(box.inspect(known, yes)?.message.result).toBe('done')
  expect(box.inspect(unknown, yes)?.message.review).toBeTruthy()
  expect(box.beginEffect(unknown, batch.id, 'publish')).toBeUndefined()
})
const other = { ...recipient, sessionId: 'two' }
const question = {
  recipient,
  project: 'project',
  thread: 'thread',
  key: 'key',
  body: 'STATUS',
  action: 'question',
} as const
const done = { phase: 'completed', result: 'done' } as const

function inboxFixture() {
  const { db, close, connect } = fixture()
  const box = new BotInbox(db)
  const send = (key: string, to = recipient) => box.receive(sender, { ...question, key, recipient: to }, yes).id
  return { db, close, box, connect: () => new BotInbox(connect().db), send }
}

function executor(run: BatchPort['run']) {
  const release = vi.fn()
  const port: BatchPort = { tryAcquire: () => ({ release }), allowed: yes, fits: yes, run: vi.fn(run) }
  return { port, release }
}

test('zero slots store 103 messages and restoring one slot runs one turn in order', async () => {
  const { box, send, db } = inboxFixture()
  for (let i = 0; i < 100; i++) box.receive(sender, { ...question, key: 's' + i, action: 'status' }, yes)
  const ids = ['1', '2', '3'].map((k) => send(k))
  const { port, release } = executor(async (batch, report) => {
    expect(batch.messages.map((m) => m.id)).toEqual(ids)
    for (const m of batch.messages) report(m.id, { ...done, result: m.id })
  })
  await dispatchBatch(box, { ...port, tryAcquire: () => undefined })
  expect(db.prepare('SELECT COUNT(*) AS n FROM bot_letters').get()?.n).toBe(103)
  expect(box.waiting()).toEqual([recipient])
  expect(box.ready()).toEqual([])
  expect(port.run).not.toHaveBeenCalled()
  await dispatchBatch(box, port)
  expect(port.run).toHaveBeenCalledOnce()
  expect(release).toHaveBeenCalledOnce()
  expect(box.waiting()).toEqual([])
  expect(ids.map((id) => box.inspect(id, yes)?.message.result)).toEqual(ids)
})

test('interleaving, last-minute cancellation and concurrent arrivals isolate recipients', async () => {
  const { box, connect, send } = inboxFixture()
  const first = send('1')
  const second = send('2', other)
  const cancelled = send('3')
  const peer = connect()
  expect(box.waiting()).toEqual([recipient, other])
  const { port, release } = executor(async (batch, report) => {
    expect(batch.messages.map((m) => m.id)).toEqual([first])
    report(first, done)
    send('4')
    expect(peer.start(recipient, yes, yes)).toBeUndefined()
    expect(peer.waiting()).toEqual([other])
  })
  await dispatchBatch(box, {
    ...port,
    tryAcquire: () => {
      expect(box.cancel(cancelled, () => false)).toBeUndefined()
      peer.cancel(cancelled, yes)
      return { release }
    },
  })
  expect(send('3')).toBe(cancelled)
  expect(box.waiting()).toEqual([other, recipient])
  expect(box.start(other, yes, yes)?.messages.map((m) => m.id)).toEqual([second])
})

test('reopen preserves pending tickets and reconciles a partial batch without replay', () => {
  const { box, close, connect, send } = inboxFixture()
  const a = send('a'),
    b = send('b'),
    c = send('c')
  const batch = box.start(recipient, yes, (ms) => ms.length <= 2)!
  box.report(a, batch.id, 'completed', 'recorded')
  box.beginEffect(b, batch.id, 'publish')
  close()
  const next = connect()
  expect(next.active()).toEqual([{ id: batch.id, ids: [a, b] }])
  expect(next.start(recipient, yes, yes)).toBeUndefined()
  next.closeBatch(batch.id)
  next.closeBatch(batch.id)
  expect(next.inspect(a, yes)?.message.result).toBe('recorded')
  expect(next.inspect(b, yes)?.message.review).toBeTruthy()
  expect(next.beginEffect(b, batch.id, 'publish')?.state).toBe('unknown')
  expect(next.start(recipient, yes, yes)?.messages.map((m) => m.id)).toEqual([c])
})

test('lost response releases the lease, keeps terminal outcomes and never wakes on receipts', async () => {
  const { box, send } = inboxFixture()
  const id = send('a')
  const { port, release } = executor(async (_, report) => {
    report(id, done)
    report(id, { phase: 'failed', result: 'late' })
    throw new Error('response lost')
  })
  await expect(dispatchBatch(box, port)).rejects.toThrow('response lost')
  expect(release).toHaveBeenCalledOnce()
  expect(send('a')).toBe(id)
  expect(box.inspect(id, yes)?.message.result).toBe('done')
  for (const action of ['result', 'error', 'heartbeat', 'ack'] as const) {
    const q = { ...question, action, key: action, recipient: sender, replyTo: id }
    expect(() => box.receive(other, q, yes)).toThrow()
    const receipt = box.receive(recipient, q, yes)
    expect(box.inspect(receipt.id, yes)?.message.inbox).toEqual({ action, replyTo: id })
  }
  await dispatchBatch(box, port)
  expect(port.run).toHaveBeenCalledOnce()
})

test('sender-scoped keys, structured actions, current permission and token budget', () => {
  const { box, send } = inboxFixture()
  expect(() => box.receive(sender, question, () => false)).toThrow()
  expect(() => box.receive(sender, { ...question, action: 'shell' as never }, yes)).toThrow()
  const id = send('key')
  expect(() => box.receive(sender, { ...question, action: 'handoff' }, yes)).toThrow()
  const otherId = box.receive(other, { ...question, action: 'handoff' }, yes).id
  expect(otherId).not.toBe(id)
  expect(
    box.start(
      recipient,
      (m) => m.sender.hostId !== sender.hostId,
      () => false,
    ),
  ).toBeUndefined()
  expect(box.inspect(id, yes)?.message.phase).toBe('cancelled')
  expect(box.inspect(otherId, yes)?.message.review).toBeTruthy()
  expect(box.waiting()).toEqual([])
})

test('turns stop at twenty and preserve the next ticket across a competing claim', () => {
  const { box, send, connect } = inboxFixture()
  const ids = Array.from({ length: 21 }, (_, i) => send(String(i)))
  const peer = connect()
  const batch = box.start(recipient, yes, yes)!
  expect(batch.messages.map((m) => m.id)).toEqual(ids.slice(0, 20))
  expect(peer.start(recipient, yes, yes)).toBeUndefined()
  box.closeBatch(batch.id)
  expect(peer.start(recipient, yes, yes)?.messages.map((m) => m.id)).toEqual(ids.slice(20))
})

test('delivery journal survives restart and distinguishes retries from slot refusals', () => {
  const { db, box, close, connect, advance } = fixture()
  const body = 'continue!'
  box.accept({ ...letter, body })
  box.take(letter.id, () => 'busy')
  box.take(letter.id, ready)
  const key = readFileSync(db.location() + '.send-text.key')
  close()
  const peer = connect().box
  advance(30_000)
  peer.take(letter.id, ready)
  const events = peer.inspect(letter.id, yes)!.history
  expect(JSON.stringify(events)).not.toContain(body)
  const sends = events.filter((e) => e.action === 'send')
  expect(sends).toHaveLength(2)
  const hash = sends[0]!.text_hmac
  expect(key).toHaveLength(32)
  expect(hash).toBe(createHmac('sha256', key).update(body).digest('hex').slice(0, 16))
  expect(hash).toMatch(/^[0-9a-f]{16}$/)
  expect(hash).not.toBe(createHash('sha256').update(body).digest('hex').slice(0, 16))
  expect(sends[0]).toMatchObject({ sender: letter.sender, text_len: 9, send_id: letter.id, attempt: 1 })
  expect(sends[0]!.diagnostic).toBeUndefined()
  expect(sends[1]).toMatchObject({ text_hmac: hash, attempt: 2, send_id: letter.id })
  expect(sends[1]!.diagnostic).toBeUndefined()
  peer.receipt(letter.id, recipient, 'delivered')
  const next = { ...letter, body, id: 'second' }
  peer.accept(next)
  peer.take(next.id, ready)
  expect(peer.inspect(next.id, yes)!.history.find((e) => e.action === 'send')).toMatchObject({
    send_id: next.id,
    attempt: 1,
    diagnostic: 'duplicate resend suspected',
  })
  const other = fixture().box
  other.accept({ ...letter, body })
  const second = other.inspect(letter.id, yes)!.history[0]!.text_hmac
  expect(second).toMatch(/^[0-9a-f]{16}$/)
  expect(second).not.toBe(hash)
})

test('a damaged journal key leaves delivery intact and fingerprints resume after repair', () => {
  const { db, box } = fixture()
  const path = db.location() + '.send-text.key'
  writeFileSync(path, 'incomplete')
  box.accept(letter)
  box.take(letter.id, ready)
  const history = box.inspect(letter.id, yes)!.history
  expect(history.find((e) => e.action === 'send')).toMatchObject({ send_id: letter.id, attempt: 1, text_len: 8 })
  expect(history.every((e) => !e.text_hmac && !e.diagnostic)).toBe(true)
  expect(JSON.stringify(history)).not.toContain(letter.body)
  expect(readFileSync(path, 'utf8')).toBe('incomplete')
  writeFileSync(path, Buffer.alloc(32, 1))
  box.accept({ ...letter, id: 'next' })
  expect(box.inspect('next', yes)!.history[0]!.text_hmac).toMatch(/^[0-9a-f]{16}$/)
})

test('direct sends separate addresses, text and the rolling minute', () => {
  const { box, advance } = fixture()
  function send(id: string, changes: Partial<Letter> = {}) {
    box.accept({ ...letter, kind: 'status', body: 'yes ✓', id, ...changes })
    return box.inspect(id, yes)!.history[0]!
  }
  const first = send('a')
  expect(first.text_len).toBe(7)
  expect(first).not.toHaveProperty('send_id')
  expect(send('b', { body: 'yes' }).text_hmac).not.toBe(first.text_hmac)
  expect(send('c', { sender: { ...letter.sender, hostId: 'other' } }).diagnostic).toBeUndefined()
  expect(send('d', { recipient: { ...recipient, sessionId: 'other' } }).diagnostic).toBeUndefined()
  expect(send('e').diagnostic).toBe('duplicate resend suspected')
  advance(60_000)
  expect(send('f').diagnostic).toBeUndefined()
})

test('a restarted batch worker journals the queued sender and individual ids', () => {
  const { send, close, connect } = inboxFixture()
  const ids = [send('a'), send('b')]
  close()
  const peer = connect()
  expect(peer.start(recipient, yes, yes)?.messages).toHaveLength(2)
  for (const id of ids) {
    const history = peer.inspect(id, yes)!.history
    expect(history.at(-1)).toMatchObject({
      action: 'processing',
      sender,
      send_id: id,
      attempt: 1,
      text_hmac: history[0]!.text_hmac,
    })
  }
})
