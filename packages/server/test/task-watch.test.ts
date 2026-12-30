import { expect, test } from 'vitest'
import { agent } from './cli-fixture.js'
import { saved, setup, text } from './task-watch-fixture.js'

test.each([
  ['끝냄', 'done'],
  ['못 끝냄', 'not_done'],
  ['질문', 'question'],
] as const)('tells about %s only once', async (mark, state) => {
  const t = setup()
  await t.sweep()
  expect(t.get().state).toBe('working')
  t.finish(`answer\npitter: ${mark}`)
  await t.sweep(3)
  expect(t.get()).toMatchObject({ state, news: { how: 'sent' } })
  expect(t.sent).toEqual([
    { to: 'boss', text: text(state, `answer\npitter: ${mark}`), requestId: t.get().news!.requestId },
  ])
})

test('without a mark, tells after it has been idle for 30 seconds', async () => {
  const t = setup()
  t.finish('all done')
  await t.sweep()
  t.w.now += 29_000
  await t.sweep()
  expect(t.get().state).toBe('working')
  expect(t.sent).toEqual([])
  t.w.now += 2_000
  await t.sweep(2)
  expect(t.get().state).toBe('stopped')
  expect(t.sent.map((s) => s.text)).toEqual([text('stopped', 'all done')])
})

test('does not read a later conversation to determine the result of an earlier task', async () => {
  const t = setup()
  t.finish('all done')
  await t.sweep()
  t.set({ status: 'working' })
  t.w.now += 31_000
  await t.sweep()
  expect(t.get().state).toBe('stopped')
  expect(t.sent).toHaveLength(1)
})

test.each(['failed', 'canceled'] as const)(
  'reports a %s receipt even if the last message has a success marker',
  async (status) => {
    const t = setup()
    t.finish('pitter: 끝냄')
    t.w.turn = status
    await t.sweep(2)
    expect(t.get().state).toBe('failed')
    expect(t.sent).toHaveLength(1)
  },
)

test('when the connection drops, changes nothing however long it takes and shows as unconfirmed', async () => {
  const t = setup()
  t.w.hosts[1] = { ...t.w.hosts[1]!, state: 'disconnected' }
  t.w.open.mini = []
  for (let i = 0; i < 4; i++) {
    await t.sweep()
    t.w.now += 20_000
  }
  expect(t.view()).toMatchObject({ state: 'working', now: 'unknown' })
  expect(t.sent).toEqual([])
})

test('a missing chat cannot settle an uncertain request', async () => {
  const t = setup()
  t.w.open.mini = []
  t.w.turn = 'uncertain'
  await t.gone()
  expect(t.view()).toMatchObject({ state: 'working', now: 'unknown' })
  expect(t.sent).toEqual([])
})

test('tells it as done when it finished and closed while nobody was looking', async () => {
  const t = setup()
  t.finish('pitter: 끝냄')
  t.w.open.mini = []
  await t.gone()
  expect(t.get().state).toBe('done')
})

test('does not decide from the earlier answer before the turn of the follow-up text comes', async () => {
  const t = setup([saved({ round: { requestId: 'q2', text: 'Second', sent: true } })])
  t.finish('pitter: 끝냄')
  t.w.turn = 'queued'
  await t.sweep(3)
  expect(t.get().state).toBe('working')
  expect(t.asks).toContain('q2')
  t.finish('pitter: 못 끝냄')
  await t.sweep()
  expect(t.get().state).toBe('not_done')
})

test('does not replace the original question with a later unrelated answer', async () => {
  const t = setup()
  t.finish('Which one?\npitter: 질문')
  await t.sweep()
  t.set({ status: 'working' })
  await t.sweep()
  expect(t.get().state).toBe('question')
  t.finish('pitter: 끝냄')
  await t.sweep(2)
  expect(t.sent.map((s) => s.text.split('\n')[2])).toEqual(['Result: 질문'])
})

test('notifies the owner once about attention and leaves the permission to the user', async () => {
  const t = setup()
  t.set({ status: 'attention' })
  await t.sweep()
  t.w.now += 60_000
  await t.sweep()
  expect(t.view()).toMatchObject({ state: 'working', now: 'attention' })
  expect(t.sent.map((x) => x.to + x.text)).toEqual([expect.stringMatching(/^boss.*Only the user/)])
})

test('keeps the news while the chat that handed out the work is closed, and sends it when it opens again', async () => {
  const t = setup()
  t.w.open.mac = []
  t.finish('pitter: 끝냄')
  await t.sweep(3)
  expect(t.sent).toEqual([])
  expect(t.view().news).toMatchObject({ state: 'done', held: true })
  t.w.open.mac = [t.boss]
  await t.sweep(2)
  expect(t.sent).toHaveLength(1)
  expect(t.view().news).toMatchObject({ held: false })
})

test('when the result of sending the news is unknown, sends it again after 30 seconds with the same request ID', async () => {
  const t = setup()
  t.w.send = async () => {
    throw new Error('secret')
  }
  t.finish('secret answer\npitter: 끝냄')
  await t.sweep(3)
  expect(t.sent).toHaveLength(1)
  t.w.now += 31_000
  t.w.send = async () => undefined
  await t.sweep(2)
  expect(t.sent).toHaveLength(2)
  expect(t.sent[1]).toEqual(t.sent[0])
  expect(t.logs.join('\n')).not.toMatch(/secret/)
})

test('when it quits while sending, sends with the same request ID after a restart', async () => {
  const t = setup()
  t.w.send = () => Promise.reject(new Error('x'))
  t.finish('pitter: 끝냄')
  await t.sweep()
  t.restart()
  t.w.send = async () => undefined
  await t.sweep(2)
  expect(t.sent).toHaveLength(2)
  expect(t.sent[1]).toEqual(t.sent[0])
})

test('tells at startup about work that ended while it was off, and does not repeat turns already told', async () => {
  const t = setup()
  await t.sweep()
  t.finish('What?\npitter: 질문')
  t.restart()
  await t.sweep(2)
  expect(t.sent).toHaveLength(1)
  t.restart()
  await t.sweep(2)
  t.w.now += 60_000
  await t.sweep(2)
  expect(t.sent).toHaveLength(1)
  expect(t.get().state).toBe('question')
})

test('does not send to the chat when a waiting command received it', async () => {
  const t = setup()
  const waiting = t.watch().wait('tk_1', 5000)
  t.finish('pitter: 끝냄')
  await t.sweep()
  expect(await waiting).toMatchObject({ timedOut: false, task: { state: 'done', news: { held: false } } })
  await t.sweep(3)
  expect(t.sent).toEqual([])
  expect(await t.watch().wait('tk_1', 5000)).toMatchObject({ timedOut: false, task: { state: 'done' } })
})

test('does not send to the chat during the 5-second gap between repeated asks', async () => {
  const t = setup()
  expect(await t.watch().wait('tk_1', 5)).toMatchObject({ timedOut: true })
  t.finish('pitter: 끝냄')
  await t.sweep(2)
  expect(t.sent).toEqual([])
  t.w.now += 5_001
  await t.sweep()
  expect(t.sent).toHaveLength(1)
})

test('a wait that was cut counts as not received, and the news goes to the chat', async () => {
  const t = setup()
  const gone = new AbortController()
  const waiting = t.watch().wait('tk_1', 5000, gone.signal)
  gone.abort()
  await waiting
  t.finish('pitter: 끝냄')
  await t.sweep()
  expect(t.sent).toHaveLength(1)
})

test('does not send when a terminal handed out the work, and shows that it could not be delivered', async () => {
  const t = setup([saved({ owner: { hostId: 'mac', sessionId: 'boss', chat: false } })])
  t.finish('pitter: 끝냄')
  await t.sweep(2)
  expect(t.sent).toEqual([])
  expect(t.view().news).toMatchObject({ held: true })
})

test('work no longer waited for is neither watched nor told about', async () => {
  const t = setup()
  t.w.open.mac = []
  t.finish('pitter: 질문')
  await t.sweep()
  t.list().update('tk_1', { state: 'dropped' })
  t.w.open.mac = [t.boss]
  await t.sweep(2)
  expect(t.sent).toEqual([])
})

test('drops the earlier decision when a follow-up or a drop comes while deciding', async () => {
  const t = setup()
  t.finish('pitter: 끝냄')
  const read = t.w.answer
  Object.defineProperty(t.w, 'answer', {
    get: () => {
      t.list().update('tk_1', { round: { requestId: 'q2', text: 'Second', sent: false } })
      return read
    },
  })
  await t.sweep()
  expect(t.get()).toMatchObject({ state: 'working', news: null })
})

test('an error in one task does not block another', async () => {
  const t = setup([saved(), saved({ id: 'tk_2', sessionId: 'krill-2' })])
  t.w.open.mini!.push(agent({ sessionId: 'krill-2', status: 'idle' }))
  t.finish('pitter: 끝냄')
  let n = 0
  const turn = t.w.turn
  Object.defineProperty(t.w, 'turn', {
    get: () => {
      if (n++) throw new Error('secret')
      return turn
    },
  })
  await t.sweep()
  expect([t.get().state, t.get('tk_2').state].sort()).toEqual(['done', 'working'])
  expect(t.logs.join('\n')).not.toContain('secret')
})

test('when newer news comes, sends only the last one instead of the undelivered earlier one', async () => {
  const t = setup()
  t.w.open.mac = []
  t.finish('pitter: 질문')
  await t.sweep()
  t.list().update('tk_1', { state: 'working', round: { requestId: 'q2', text: 'another question', sent: true } })
  t.finish('pitter: 끝냄')
  await t.sweep()
  t.w.open.mac = [t.boss]
  await t.sweep(2)
  expect(t.sent.map((s) => s.text.split('\n')[2])).toEqual(['Result: 끝냄'])
})

test.each([false, true])('does not settle without the matching receipt (sent %s)', async (sent) => {
  const t = setup([saved({ round: { requestId: 'q2', text: 'Second', sent } })])
  t.finish('pitter: 끝냄')
  t.w.sessionId = 'other'
  await t.sweep()
  t.w.now += 31_000
  await t.sweep()
  expect(t.get().state).toBe('working')
  expect(t.sent).toEqual([])
  t.w.sessionId = t.kid.sessionId
  t.finish('pitter: 못 끝냄')
  await t.sweep()
  expect(t.get().state).toBe('not_done')
})

test('a turn already told is not told again when the chat closes', async () => {
  const t = setup()
  t.finish('pitter: 질문')
  await t.sweep()
  t.w.open.mini = []
  await t.gone()
  expect(t.get().state).toBe('question')
  expect(t.sent).toHaveLength(1)
})

test('when the first text was sent again with another ID, waits on that ID', async () => {
  const t = setup([saved({ round: { requestId: 'q1', sendId: 's2', text: 'First text', sent: true } })])
  t.finish('pitter: 끝냄')
  await t.sweep()
  expect(t.asks).toEqual(['s2'])
})
