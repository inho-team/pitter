// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, test, expect, vi } from 'vitest'
import { ANSWER_MAX_BYTES } from '@pitter/protocol'
import {
  render,
  advance,
  button,
  click,
  content,
  input,
  type,
  findButton,
  route,
  router,
  pending,
  openURL,
} from './native'
import { data, live, connection, session, image } from './chat-native'
import { SETTLE_MS } from '../src/state/press'

vi.mock('../src/ui/visual', () => ({ Visual: () => null }))
const approval = {
  id: 'permit',
  revision: 1,
  kind: 'approval',
  approval: {
    title: 'Apply changes?',
    state: 'pending',
    detail: 'edit README',
    options: [
      { id: 'yes', intent: 'allow', label: 'Allow' },
      { id: 'no', intent: 'deny', label: 'Deny' },
    ],
  },
}
const options = [
  { id: 'a', label: 'Alpha' },
  { id: 'b', label: 'Beta' },
]
const question = { id: 'q', text: 'Which task?', multi: true, options, free: { multiline: true } }
const ask = {
  id: 'choose',
  revision: 1,
  kind: 'question',
  ask: { state: 'pending', questions: [question] },
}
let AskCard, AskSheet, Answer, TalkList, Markdown, windowClosed
const card = (item) => render(<AskCard session={session} item={item} />)
beforeEach(async () => {
  ;({ AskCard } = await import('../src/ui/ask'))
  ;({ AskSheet, windowClosed } = await import('../src/ui/ask-sheet'))
  ;({ default: Answer } = await import('../app/answer'))
  ;({ TalkList } = await import('../src/ui/talk'))
  ;({ Markdown } = await import('../src/ui/markdown'))
  live.approve.mockResolvedValue('sent')
  live.answer.mockResolvedValue('sent')
  await advance(SETTLE_MS)
})
test('a sent approval is disabled while waiting for authoritative resolution', async () => {
  const response = pending()
  live.approve.mockReturnValueOnce(response.promise)
  await card(approval)
  expect(content()).toContain('edit README')
  await click('Allow')
  expect(button('Deny').disabled).toBe(true)
  await click('Deny')
  expect(live.approve).toHaveBeenCalledExactlyOnceWith(session, approval, 'yes')
  await act(async () => response.resolve('sent'))
  expect(content()).toContain('ask.sent')
  expect(button('Allow').disabled).toBe(true)
  expect(content()).not.toContain('ask.answered')
  await card({ ...approval, approval: { ...approval.approval, state: 'resolved', selected: 'no' } })
  expect(content()).toContain('ask.answered Deny')
  expect(findButton('Allow')).toBeUndefined()
})
test.each(['failed', 'unknown', 'unsupported', 'gone'])(
  'an approval result of %s remains distinct from confirmation',
  async (result) => {
    live.approve.mockResolvedValueOnce(result)
    await card(approval)
    await click('Deny')
    expect(content()).toContain('ask.' + result)
    if (result === 'gone') {
      expect(button('Allow').disabled).toBe(true)
      await advance(SETTLE_MS)
      await click('Allow')
      expect(live.approve).toHaveBeenCalledOnce()
      return
    }
    expect(button('Allow').disabled).toBe(false)
    await click('Allow')
    expect(live.approve).toHaveBeenCalledOnce()
    await advance(SETTLE_MS)
    await click('Allow')
    expect(live.approve).toHaveBeenLastCalledWith(session, approval, 'yes')
  },
)
test('offline approvals and selections cannot send, but a free-text draft can be prepared', async () => {
  connection.phase.kind = 'offline'
  await card(approval)
  expect(content()).toContain('ask.offline')
  expect(button('Allow').disabled).toBe(true)
  await click('Allow')
  expect(live.approve).not.toHaveBeenCalled()
  await card(ask)
  expect(button('Alpha').disabled).toBe(true)
  await type('ask.other', 'draft')
  expect(button('ask.send').disabled).toBe(true)
  connection.phase.kind = 'connected'
  await card(ask)
  await click('ask.send')
  expect(live.answer).toHaveBeenCalledExactlyOnceWith(session, ask, [
    { questionId: 'q', optionIds: [], other: 'draft' },
  ])
})
test('multiple choices and free text are submitted together only when all required questions are complete', async () => {
  const second = { id: 'confirm', text: 'Proceed?', multi: false, options: [{ id: 'ok', label: 'Proceed' }] }
  const item = { ...ask, ask: { ...ask.ask, questions: [question, second] } }
  await card(item)
  expect(button('ask.send').disabled).toBe(true)
  await click('Alpha')
  await click('Beta')
  await type('ask.other', '  also Gamma  ')
  expect(button('ask.send').disabled).toBe(true)
  await click('Proceed')
  expect(button('ask.send').disabled).toBe(false)
  await click('ask.send')
  expect(live.answer).toHaveBeenCalledExactlyOnceWith(session, item, [
    { questionId: 'q', optionIds: ['a', 'b'], other: '  also Gamma  ' },
    { questionId: 'confirm', optionIds: ['ok'] },
  ])
  expect(input('ask.other').value).toBe('')
  expect(content()).toContain('ask.sent')
})
test('byte limit counts UTF-8, keeps the oversized draft and accepts the exact limit', async () => {
  await card(ask)
  const text = '한'.repeat(Math.floor(ANSWER_MAX_BYTES / 3)) + 'x'.repeat(ANSWER_MAX_BYTES % 3)
  await type('ask.other', text + 'a')
  await click('ask.send')
  expect(content()).toContain('ask.tooLong')
  expect(live.answer).not.toHaveBeenCalled()
  expect(input('ask.other').value).toBe(text + 'a')
  await type('ask.other', text)
  await click('ask.send')
  expect(live.answer).toHaveBeenCalledOnce()
  expect(content()).not.toContain('ask.tooLong')
})
test('a failed answer survives navigation but a new revision starts fresh', async () => {
  live.answer.mockResolvedValueOnce('unknown')
  await card(ask)
  await click('Beta')
  await type('ask.other', 'kept')
  await click('ask.send')
  expect(content()).toContain('ask.unknown')
  await render(null)
  await card(ask)
  expect(input('ask.other').value).toBe('kept')
  expect(button('Beta').getAttribute('aria-pressed')).toBe('true')
  await card({ ...ask, revision: 2 })
  expect(input('ask.other').value).toBe('')
  expect(button('ask.send').disabled).toBe(true)
})
test('a single-choice question without free text submits immediately', async () => {
  const item = { ...ask, ask: { state: 'pending', questions: [{ id: 'q', text: 'Which?', multi: false, options }] } }
  await card(item)
  expect(findButton('ask.send')).toBeUndefined()
  await click('Beta')
  expect(live.answer).toHaveBeenCalledExactlyOnceWith(session, item, [{ questionId: 'q', optionIds: ['b'] }])
  expect(button('Alpha').disabled).toBe(true)
})
test('resolved and cancelled questions do not offer new choices', async () => {
  await card({
    ...ask,
    ask: { ...ask.ask, state: 'resolved', answers: [{ questionId: 'q', optionIds: ['a'], other: 'custom' }] },
  })
  expect(content()).toContain('ask.answered Alpha, custom')
  expect(findButton('ask.send')).toBeUndefined()
  await card({ ...ask, ask: { ...ask.ask, state: 'cancelled' } })
  expect(content()).toContain('ask.cancelled')
  expect(findButton('Alpha')).toBeUndefined()
})
const permit = { ...session, item: approval }
const choice = { ...session, item: ask }
test('answer screen defers one item at a time, protects against double taps and empties on resolution', async () => {
  data.asks = [permit, choice]
  await render(<Answer />)
  expect(content()).toContain('Apply changes?')
  expect(content()).not.toContain('Which task?')
  await click('ask.later')
  expect(content()).toContain('Apply changes?')
  await advance(SETTLE_MS)
  await click('ask.later')
  await click('ask.later')
  expect(content()).toContain('Which task?')
  expect(content()).not.toContain('Apply changes?')
  data.asks = [permit]
  await render(<Answer />)
  expect(content()).toContain('Apply changes?')
  expect(findButton('ask.later')).toBeUndefined()
  data.asks = []
  await render(<Answer />)
  expect(content()).toContain('ask.none')
  await click('common.close')
  expect(router.back).toHaveBeenCalledOnce()
})
test('a requested question remains pinned when the server reorders the queue', async () => {
  route.params.first = 'host/session/choose'
  data.asks = [permit, choice]
  await render(<Answer />)
  expect(content()).toContain('Which task?')
  await type('ask.other', 'partial')
  data.asks = [{ ...permit, item: { ...approval, id: 'new' } }, permit, choice]
  await render(<Answer />)
  expect(input('ask.other').value).toBe('partial')
})
test('sheet presents content and actions and waits for dismissal before another can open', async () => {
  const next = vi.fn()
  await render(
    <AskSheet title="Question" actions={<button onClick={next}>Next</button>}>
      Body
    </AskSheet>,
  )
  expect(document.querySelector('section').textContent).toBe('QuestionBodyNext')
  await click('Next')
  expect(next).toHaveBeenCalledOnce()
  const closed = vi.fn()
  const result = windowClosed().then(closed)
  await advance(599)
  expect(closed).not.toHaveBeenCalled()
  await advance(1)
  await result
  expect(closed).toHaveBeenCalledOnce()
})
const list = (items, more = {}) =>
  render(<TalkList session={session} talk={{ phase: 'live', items, working: true, ...more }} />)
test('a pending approval takes precedence over working status and routes through the conversation', async () => {
  await list([approval])
  expect(content()).not.toContain('talk.working')
  await click('Allow')
  expect(live.approve).toHaveBeenCalledExactlyOnceWith(session, approval, 'yes')
  await list([{ id: 'status', kind: 'status', text: 'running' }])
  expect(content()).toContain('talk.working')
})
test('a tool run groups reasoning and tools across a successful turn and clips long output', async () => {
  await list([
    {
      kind: 'tool',
      id: '1',
      tool: { name: 'read', input: 'README', state: 'failed', output: 'prefix' + 'x'.repeat(8000) },
    },
    { kind: 'turn', id: '2', label: 'ok' },
    { kind: 'reasoning', id: '3', text: 'progress' },
    { kind: 'tool', id: '4', tool: { name: 'write', input: 'notes', state: 'done' } },
  ])
  expect(document.querySelectorAll('[data-row]')).toHaveLength(1)
  expect(content()).toContain('talk.failedTools 1')
  expect(content()).not.toContain('README')
  await click('▸talk.tools 2talk.failedTools 1')
  expect(content()).toContain('README')
  expect(content()).toContain('progress')
  expect(content()).not.toContain('prefix')
  expect(content()).toContain('…\n' + 'x'.repeat(8000))
})
test('the leading image attachments use SentImage and remaining files are plain names', async () => {
  image.mockResolvedValueOnce({ ok: true, mimeType: 'image/png', data: 'YWJj' })
  await list([{ kind: 'user', id: 'msg', images: 1, files: ['image.png', 'details.txt'], text: 'See this' }])
  expect(image).toHaveBeenCalledExactlyOnceWith(session, 'msg', 0, expect.any(AbortSignal))
  expect(content()).toContain('details.txt')
  expect(content()).toContain('See this')
  expect(document.querySelector('img').src).toMatch(/^file:.*\.jpg$/)
})
test.each([
  ['loading', undefined, 'talk.connecting'],
  ['live', undefined, 'talk.empty'],
  ['ended', 'end', 'talk.closed'],
  ['ended', 'error', 'talk.ended'],
])('an empty %s conversation with reason %s explains its state', async (phase, reason, key) => {
  await list([], { phase, reason, working: false })
  expect(content()).toBe(key)
})
test('Markdown exposes HTTP and mail links but blocks file links and keeps Korean inline emphasis', async () => {
  await render(
    <Markdown text="**강조**입니다. [Web](https://unit.invalid) [Local](http://local.invalid) [File](file:///private) [Mail](mailto:a@example.com)" />,
  )
  expect(document.querySelector('[data-weight="600"]').textContent).toBe('강조')
  expect(content()).toContain('File')
  expect(findButton('File')).toBeUndefined()
  await click('Mail')
  await click('Web')
  await click('Local')
  expect(openURL.mock.calls).toEqual([['mailto:a@example.com'], ['https://unit.invalid'], ['http://local.invalid']])
})

test('notification approval shows the current details, requires unlock and never falls back to a second write', async () => {
  const { notificationReply } = await import('../src/connection/reply')
  const unlock = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
  const post = vi.fn(async () => new Response(JSON.stringify({ code: 'request_gone' }), { status: 409 }))
  const reply = notificationReply(post, { origin: 'https://unit.invalid', token: 'paired' }, unlock, () => true)
  await render(<AskCard session={session} item={approval} reply={reply} />)
  expect(content()).toContain('edit README')
  await click('Allow')
  expect(post).not.toHaveBeenCalled()
  await advance(SETTLE_MS)
  await click('Allow')
  expect(post).toHaveBeenCalledOnce()
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    ...session,
    type: 'agent.approve',
    itemId: 'permit',
    revision: 1,
    optionId: 'yes',
  })
  expect(content()).toContain('ask.gone')
  expect(button('Allow').disabled).toBe(true)
  expect(live.approve).not.toHaveBeenCalled()
})

test('handoff opens an editable preview scoped to the source and preserves the ordinary draft', async () => {
  const { drafts } = await import('../src/state/device-drafts')
  const { default: New } = await import('../app/new')
  drafts.set('new', 'unrelated')
  route.params = { host: session.hostId, source: session.sessionId, worktree: 'w' }
  live.talk = vi.fn(() => ({ items: [{ kind: 'user', text: 'continue this' }, approval] }))
  try {
    await render(<New />)
    expect(input('new.text').value).toContain('continue this')
    expect(input('new.text').value).not.toContain('edit README')
    await type('new.text', 'edited')
    await click('talk.restore')
    expect(input('new.text').value).toContain('continue this')
    expect(drafts.get('new')).toBe('unrelated')
  } finally {
    delete live.talk
  }
})
