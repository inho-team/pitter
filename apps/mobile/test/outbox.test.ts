import { ATTACH_MAX_BYTES, ATTACH_MAX_TOTAL_BYTES, type ClientMessage } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { Live, LiveError } from '../src/state/live'
import { Full, Outbox, TemporaryUploadError, type Letter, type OutboxStore } from '../src/state/outbox'

const ref = { hostId: 'host', sessionId: 's' }
const file = (size = 3) => ({ name: 'paper', uri: 'file:///fake', key: 'f', size })
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup() {
  let disk: Letter[] = []
  const store: OutboxStore = {
    read: () => structuredClone(disk),
    write: (list) => {
      disk = structuredClone(list)
    },
    save: vi.fn(),
    remove: vi.fn(),
    clear: vi.fn(() => {
      disk = []
    }),
    size: (p) => p.size!,
    upload: vi.fn(async () => 'id'),
  }
  const live = new Live()
  const box = new Outbox(live)
  const sent: Extract<ClientMessage, { type: 'agent.send' }>[] = []
  const connect = () => {
    live.opened((m) => {
      if (m.type === 'agent.send') sent.push(m)
      return true
    })
    live.receive({
      type: 'hosts.changed',
      v: 1,
      hosts: [{ id: ref.hostId, isLocal: false, name: 'pc', state: 'connected' }],
    })
  }
  const snapshot = (at = ref) => live.receive({ type: 'agent.snapshot', v: 1, ...at, working: false, items: [] })
  const done = () => live.receive({ type: 'agent.done', v: 1, reqId: sent.at(-1)!.reqId! })
  box.start(store)
  return { store, live, box, sent, connect, snapshot, done }
}

test('a restarted outbox uploads in order, sends once per acknowledgement and cleans up', async () => {
  const t = setup()
  t.box.add(ref, 'first', [file()])
  t.box.add(ref, 'next', [])
  const ids = t.box.list.map((x) => x.clientId)
  t.box.stop()
  t.box.start(t.store)
  t.connect()
  expect(t.sent).toEqual([])
  t.snapshot()
  t.snapshot()
  await tick()
  expect(t.sent).toMatchObject([{ text: 'first', files: ['id'], reqId: ids[0] }])
  expect(t.store.read()[0]?.state).toBe('sending')
  t.done()
  await tick()
  expect(t.sent.map((x) => x.reqId)).toEqual(ids)
  expect(t.store.remove).toHaveBeenCalledOnce()
  t.done()
  await tick()
  expect(t.store.read()).toEqual([])
})

test.each(['crash', 'lost reply'])(
  '%s never automatically replays a write or lets another message pass it',
  async (how) => {
    const t = setup()
    t.box.add(ref, 'once', [])
    t.box.add(ref, 'later', [])
    t.connect()
    t.snapshot()
    if (how === 'crash') t.box.stop()
    t.live.closed()
    await tick()
    t.box.start(t.store)
    t.connect()
    t.snapshot()
    expect(t.sent).toHaveLength(1)
    expect(t.box.list[0]?.state).toBe('unknown')
    t.box.change(t.box.list[0]!.clientId, 'retry')
    t.snapshot()
    expect(t.sent.map((m) => m.reqId)).toEqual([t.sent[0]!.reqId, t.sent[0]!.reqId])
    t.done()
    await tick()
    expect(t.sent[2]?.text).toBe('later')
    t.done()
    await tick()
  },
)

test('a rejected upload is retryable without creating a new message', async () => {
  const t = setup()
  vi.mocked(t.store.upload).mockRejectedValueOnce(new Error('network'))
  t.box.add(ref, '', [file()])
  t.connect()
  t.snapshot()
  await tick()
  expect(t.sent).toHaveLength(0)
  expect(t.box.list[0]?.state).toBe('upload')
  t.box.change(t.box.list[0]!.clientId, 'retry')
  t.snapshot()
  await tick()
  expect(t.store.upload).toHaveBeenCalledTimes(2)
  expect(t.sent).toHaveLength(1)
  t.done()
  await tick()
})

test.each(['not_found', 'request_gone'] as const)(
  'a %s is removable, and another conversation proceeds',
  async (code) => {
    const t = setup()
    const other = { ...ref, sessionId: 'other' }
    t.box.add(ref, 'closed', [])
    t.box.add(other, 'open', [])
    t.connect()
    t.snapshot()
    t.snapshot(other)
    const id = t.sent[0]!.reqId!
    t.live.receive({ v: 1, type: 'error', reqId: id, code, message: 'gone' })
    await tick()
    expect(t.box.list[0]?.state).toBe('closed')
    expect(t.sent[1]?.sessionId).toBe('other')
    t.box.change(id, 'delete')
    t.done()
    await tick()
    expect(t.box.list).toEqual([])
  },
)

test('a permanent end before a snapshot marks all waiting entries closed', () => {
  const t = setup()
  t.box.add(ref, 'a', [])
  t.box.add(ref, 'b', [])
  t.connect()
  t.live.receive({ type: 'agent.ended', v: 1, ...ref, reason: 'end' })
  expect(t.store.read().map((m) => m.state)).toEqual(['closed', 'closed'])
  expect(t.sent).toEqual([])
})

test('unpair during upload cancels pending work even after another registration starts', async () => {
  const t = setup()
  t.box.add(ref, 'private', [file()])
  t.connect()
  t.snapshot()
  t.box.stop(true)
  t.box.start(t.store)
  await tick()
  expect(t.store.clear).toHaveBeenCalledOnce()
  expect(t.box.list).toEqual([])
  expect(t.sent).toEqual([])
})

test('measures actual file sizes before copying, enforces limits and rolls back incomplete commits', () => {
  const t = setup()
  expect(() => t.box.add(ref, '', [file(ATTACH_MAX_BYTES + 1)])).toThrow(Full)
  expect(() => t.box.add(ref, '', [file(ATTACH_MAX_TOTAL_BYTES / 2), file(ATTACH_MAX_TOTAL_BYTES / 2 + 1)])).toThrow(
    Full,
  )
  expect(() =>
    t.box.add(
      ref,
      '',
      Array.from({ length: 21 }, () => file()),
    ),
  ).toThrow(Full)
  expect(t.store.save).not.toHaveBeenCalled()
  vi.spyOn(t.store, 'write').mockImplementationOnce(() => {
    throw new Error('disk full')
  })
  expect(() => t.box.add(ref, '', [file()])).toThrow('disk full')
  expect(t.store.remove).toHaveBeenCalledOnce()
  expect(t.box.list).toEqual([])
  for (let i = 0; i < 20; i++) t.box.add(ref, 'test', [])
  expect(() => t.box.add(ref, 'full', [])).toThrow(Full)
  t.box.add({ ...ref, hostId: 'another' }, 'ok', [])
})

test('if the post-send commit fails the last durable state is never replayed', async () => {
  const t = setup()
  t.box.add(ref, 'once', [])
  t.connect()
  t.snapshot()
  vi.spyOn(t.store, 'write').mockImplementation(() => {
    throw new Error('full')
  })
  t.done()
  await tick()
  expect(t.box.problem).toBe(true)
  t.box.start(t.store)
  t.snapshot()
  expect(t.box.list[0]?.state).toBe('unknown')
  expect(t.sent).toHaveLength(1)
})

test('a disconnected host must supply a fresh snapshot before queued work can resume', async () => {
  const t = setup()
  const release = t.live.open(ref)
  t.connect()
  t.snapshot()
  t.live.receive({ v: 1, type: 'hosts.changed', hosts: [] })
  t.box.add(ref, 'wait', [])
  expect(t.sent).toEqual([])
  t.live.receive({
    type: 'hosts.changed',
    v: 1,
    hosts: [{ id: ref.hostId, isLocal: false, name: 'pc', state: 'connected' }],
  })
  expect(t.sent).toEqual([])
  t.snapshot()
  expect(t.sent).toHaveLength(1)
  t.done()
  await tick()
  release()
})

test('temporary upload errors back off independently, preserving order and stopping at three retries', async () => {
  vi.useFakeTimers()
  try {
    const t = setup()
    vi.mocked(t.store.upload).mockRejectedValue(new TemporaryUploadError())
    const other = { ...ref, sessionId: 'other' }
    t.box.add(ref, 'file', [file()])
    t.box.add(ref, 'later', [])
    t.box.add(other, 'other', [])
    t.connect()
    t.snapshot()
    t.snapshot(other)
    await vi.advanceTimersByTimeAsync(999)
    expect(t.store.upload).toHaveBeenCalledOnce()
    expect(t.sent.map((m) => m.text)).toEqual(['other'])
    t.done()
    await vi.advanceTimersByTimeAsync(1)
    expect(t.store.upload).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(6000)
    expect(t.store.upload).toHaveBeenCalledTimes(4)
    expect(t.box.list.map((m) => m.state)).toEqual(['upload', 'waiting'])
    await vi.advanceTimersByTimeAsync(60000)
    expect(t.store.upload).toHaveBeenCalledTimes(4)
  } finally {
    vi.useRealTimers()
  }
})

test('a definite offline refusal waits before trying the same id on a recovered connection', async () => {
  vi.useFakeTimers()
  try {
    const t = setup()
    const say = vi.spyOn(t.live, 'say').mockRejectedValueOnce(new LiveError('offline'))
    t.box.add(ref, 'send once', [])
    const id = t.box.list[0]!.clientId
    t.connect()
    t.snapshot()
    await vi.advanceTimersByTimeAsync(0)
    expect(t.store.read()[0]?.state).toBe('waiting')
    expect(say).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1000)
    expect(t.sent.map((m) => m.reqId)).toEqual([id])
    t.done()
    await vi.advanceTimersByTimeAsync(0)
    expect(t.box.list).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

test('stopping a registration cancels delayed uploads', async () => {
  vi.useFakeTimers()
  try {
    const t = setup()
    vi.mocked(t.store.upload).mockRejectedValueOnce(new TemporaryUploadError())
    t.box.add(ref, 'old', [file()])
    t.connect()
    t.snapshot()
    await vi.advanceTimersByTimeAsync(0)
    t.box.stop(true)
    t.box.start(t.store)
    await vi.advanceTimersByTimeAsync(10000)
    expect(t.store.upload).toHaveBeenCalledOnce()
    expect(t.sent).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

test('repeated offline refusals wait for a new connection and never spin', async () => {
  vi.useFakeTimers()
  try {
    const t = setup()
    const say = vi.spyOn(t.live, 'say').mockRejectedValue(new LiveError('offline'))
    t.box.add(ref, 'waiting', [])
    t.connect()
    t.snapshot()
    await vi.advanceTimersByTimeAsync(60000)
    expect(say).toHaveBeenCalledTimes(4)
    expect(t.box.list[0]?.state).toBe('waiting')
    say.mockRestore()
    t.live.closed()
    t.connect()
    t.snapshot()
    expect(t.sent).toHaveLength(1)
    t.done()
    await vi.advanceTimersByTimeAsync(0)
    expect(t.box.list).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})
