// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  render,
  route,
  advance,
  content,
  pending,
  button,
  findButton,
  click,
  input,
  type,
  openTerminal,
} from './native'
import { session, connection, data, live, upload, documents, chosen, file, held, stored } from './chat-native'
import { LiveError } from '../src/state/live'
import { gate, SETTLE_MS } from '../src/state/press'
import { EMPTY } from '../src/state/lists'

vi.mock('../src/ui/space', () => ({ SpaceStrip: () => null }))
vi.mock('../src/ui/talk', () => ({ TalkList: ({ talk }) => <span>{talk.items.map((i) => i.id).join(',')}</span> }))
let Composer, Session
const ready = { phase: 'live', items: [], working: false }
const field = 'talk.placeholder'
const send = 'talk.send'
const compose = (talk = ready, ref = session) => render(<Composer key={ref.sessionId} session={ref} talk={talk} />)
beforeEach(async () => {
  ;({ Composer } = await import('../src/ui/composer'))
  ;({ default: Session } = await import('../app/session/[host]/[id]'))
  data.talk = ready
  route.params = { host: session.hostId, id: session.sessionId }
})
async function attach(...names) {
  documents.mockResolvedValueOnce(chosen(...names.map((n) => file(n))))
  if (!findButton('attach.files')) await click('attach.open')
  await click('attach.files')
}
async function prepare() {
  await compose()
  await type(field, '  send these  ')
  await attach('one', 'two')
  await advance(SETTLE_MS)
}
test('attachments finish in order before sending, and the draft is cleared only on acknowledgement', async () => {
  const result = pending()
  live.say.mockReturnValueOnce(result.promise)
  upload.mockResolvedValueOnce(held('first')).mockResolvedValueOnce(held('second'))
  await prepare()
  await click(send)
  expect(live.say).toHaveBeenCalledExactlyOnceWith(session, 'send these', ['first', 'second'], expect.any(String))
  expect(upload.mock.invocationCallOrder[1]).toBeLessThan(live.say.mock.invocationCallOrder[0])
  expect(input(field).disabled).toBe(true)
  expect(button(send).disabled).toBe(true)
  expect(button('attach.open').disabled).toBe(true)
  expect(button('attach.removeNamed one').disabled).toBe(true)
  expect(input(field).value).toBe('  send these  ')
  await click(send)
  expect(live.say).toHaveBeenCalledOnce()
  await act(async () => result.resolve())
  expect(input(field).value).toBe('')
  expect(input(field).disabled).toBe(false)
  expect(button(send).disabled).toBe(true)
  expect(findButton('attach.removeNamed one')).toBeUndefined()
  expect(findButton('attach.removeNamed two')).toBeUndefined()
  await advance(400)
  expect(stored).toHaveBeenLastCalledWith('drafts.json', '[]')
})
test('failure on the second upload keeps both choices and the exact input, and the retry uses new ids', async () => {
  upload.mockResolvedValueOnce(held('old')).mockRejectedValueOnce(new Error('lost'))
  await prepare()
  await click(send)
  expect(live.say).not.toHaveBeenCalled()
  expect(content()).toContain('attach.failed two attach.unreachable')
  expect(input(field).value).toBe('  send these  ')
  expect(button('attach.removeNamed one').disabled).toBe(false)
  expect(button('attach.removeNamed two').disabled).toBe(false)
  upload.mockResolvedValueOnce(held('retry-1')).mockResolvedValueOnce(held('retry-2'))
  await advance(SETTLE_MS)
  await click(send)
  expect(live.say).toHaveBeenCalledExactlyOnceWith(session, 'send these', ['retry-1', 'retry-2'], expect.any(String))
  expect(upload).toHaveBeenCalledTimes(4)
  expect(content()).not.toContain('attach.failed')
  expect(input(field).value).toBe('')
})
test('unknown outcome requires an explicit retry, preserving text and attachments', async () => {
  live.say.mockRejectedValueOnce(new LiveError('outcome_unknown'))
  await prepare()
  upload.mockResolvedValueOnce(held('a')).mockResolvedValueOnce(held('b'))
  await click(send)
  expect(content()).toContain('talk.unknown')
  expect(input(field).value).toBe('  send these  ')
  expect(button('attach.removeNamed one').disabled).toBe(false)
  await advance(5000)
  expect(live.say).toHaveBeenCalledOnce()
  await click('attach.removeNamed one')
  upload.mockResolvedValueOnce(held('new'))
  await click(send)
  expect(live.say).toHaveBeenLastCalledWith(session, 'send these', ['new'], expect.any(String))
  expect(content()).not.toContain('talk.unknown')
})
test.each([
  ['offline', 'live', true],
  ['connecting', 'loading', true],
  ['connected', 'loading', false],
  ['connected', 'ended', false],
])('a %s connection and %s conversation saves a message locally', async (phase, talk, offline) => {
  connection.phase.kind = phase
  await compose({ ...ready, phase: talk })
  await type(field, 'draft')
  await advance(SETTLE_MS)
  expect(content().includes('talk.offline')).toBe(offline)
  expect(button(send).disabled).toBe(false)
  await click(send)
  expect(live.say).not.toHaveBeenCalled()
  expect(input(field).value).toBe('')
  expect(content()).toContain('outbox.offline 1')
  expect(content()).toContain('draft')
  await click('talk.queueActions 1')
  await click('talk.edit')
  await type('talk.editLabel', 'edited')
  await click('talk.save')
  expect(connection.outbox.list[0].text).toBe('edited')
  await click('talk.queueActions 1')
  await click('talk.remove')
  expect(connection.outbox.list).toEqual([])
})
test('offline messages keep attachments and pasted text while the next message is composed', async () => {
  connection.phase.kind = 'offline'
  await prepare()
  await type(field, '  send these  ' + 'x'.repeat(100000))
  await click(send)
  expect(connection.outbox.list[0].files).toHaveLength(3)
  expect(content()).toContain('one')
  await type(field, 'next')
  await advance(SETTLE_MS)
  await click(send)
  expect(content()).toContain('outbox.offline 2')
  expect(upload).not.toHaveBeenCalled()
})
test('an unchanged online retry reuses its request id after a lost acknowledgement', async () => {
  live.say.mockRejectedValueOnce(new LiveError('outcome_unknown'))
  await compose()
  await type(field, 'once')
  await advance(SETTLE_MS)
  await click(send)
  await advance(SETTLE_MS)
  await click(send)
  expect(live.say.mock.calls[0][3]).toMatch(/^[a-f0-9-]{36}$/)
  expect(live.say.mock.calls[1][3]).toBe(live.say.mock.calls[0][3])
})
test('an attachment alone can send and whitespace alone cannot', async () => {
  await compose()
  await type(field, '   ')
  expect(button(send).disabled).toBe(true)
  await attach('photo.png')
  expect(button(send).disabled).toBe(false)
  upload.mockResolvedValueOnce(held('photo'))
  await advance(SETTLE_MS)
  await click(send)
  expect(live.say).toHaveBeenCalledExactlyOnceWith(session, '', ['photo'], expect.any(String))
})
test('when sending turns into Stop the transition and keyboard changes reject accidental taps', async () => {
  live.stop.mockResolvedValueOnce(undefined)
  await compose({ ...ready, working: true })
  expect(findButton(send)).toBeUndefined()
  await type(field, 'queued')
  await advance(SETTLE_MS)
  await click(send)
  expect(live.say).toHaveBeenCalledExactlyOnceWith(session, 'queued', [], expect.any(String))
  await click('talk.stop')
  expect(live.stop).not.toHaveBeenCalled()
  await advance(SETTLE_MS)
  data.keyboard = true
  await compose({ ...ready, working: true })
  await advance(SETTLE_MS - 1)
  await click('talk.stop')
  expect(live.stop).not.toHaveBeenCalled()
  await advance(1)
  live.stop.mockResolvedValueOnce(undefined)
  await click('talk.stop')
  await click('talk.stop')
  expect(live.stop).toHaveBeenCalledExactlyOnceWith(session, undefined, undefined)
})
test('leaving a session preserves only its text; a different session has its own draft', async () => {
  await compose()
  await type(field, 'first')
  await attach('not persisted')
  await compose(ready, { ...session, sessionId: 'second' })
  expect(input(field).value).toBe('')
  await type(field, 'other')
  await compose()
  expect(input(field).value).toBe('first')
  expect(findButton('attach.removeNamed not persisted')).toBeUndefined()
  await advance(400)
  expect(stored).toHaveBeenLastCalledWith(
    'drafts.json',
    JSON.stringify([
      ['talk/host/session', 'first'],
      ['talk/host/second', 'other'],
    ]),
  )
})
const queue = {
  ...ready,
  queue: {
    paused: true,
    movable: true,
    messages: [
      { id: 'm1', version: 'v1', text: 'old', editable: true, state: 'returned' },
      { id: 'm2', version: 'v2', text: 'next', held: true },
    ],
  },
}
test('a queued message shows a single preview and expands without sending', async () => {
  const text = 'First line\nSecond line'
  const message = { id: 'one', version: '1', text, editable: true, files: ['notes.txt'] }
  await compose({ ...ready, queue: { messages: [message] } })
  const preview = 'talk.queued · ' + text + ' · notes.txt'
  expect(button(preview).querySelector('[data-lines="1"]').textContent).toBe('First line Second line · notes.txt')
  expect(findButton('talk.edit')).toBeUndefined()
  expect(findButton('talk.remove')).toBeUndefined()
  await click(preview)
  expect(button(preview).textContent).toContain(text)
  await click('talk.queueActions 1')
  expect(button('talk.edit')).toBeDefined()
  expect(button('talk.remove')).toBeDefined()
  expect(findButton('talk.up')).toBeUndefined()
  expect(live.queue).not.toHaveBeenCalled()
})

test('folding a paused queue keeps resume visible and preserves the draft', async () => {
  await compose(queue)
  await type(field, 'my draft')
  await click('talk.paused · 2')
  expect(findButton('talk.sendNow')).toBeUndefined()
  expect(button('talk.resume')).toBeDefined()
  await click('talk.paused · 2')
  await click('talk.queueActions 2')
  expect(findButton('talk.edit')).toBeUndefined()
  expect(findButton('talk.down')).toBeUndefined()
  expect(input(field).value).toBe('my draft')
  expect(live.queue).not.toHaveBeenCalled()
})

test('editing a delivered queue item restores the edit below the current text', async () => {
  live.queue.mockRejectedValueOnce(new LiveError('request_gone'))
  await compose(queue)
  await type(field, 'unsent')
  await click('talk.queueActions 1')
  await click('talk.edit')
  expect(input('talk.editLabel').value).toBe('old')
  await type('talk.editLabel', ' changed ')
  await advance(SETTLE_MS)
  await click('talk.save')
  expect(live.queue).toHaveBeenCalledExactlyOnceWith(session, {
    op: 'edit',
    messageId: 'm1',
    version: 'v1',
    text: 'changed',
  })
  expect(input(field).value).toBe('unsent\n\nchanged')
  expect(content()).toContain('talk.orphan')
  expect(findButton('talk.save')).toBeUndefined()
})
test('a conflicting edit remains editable until the user cancels', async () => {
  live.queue.mockRejectedValueOnce(new LiveError('conflict'))
  await compose(queue)
  await click('talk.queueActions 1')
  await click('talk.edit')
  await type('talk.editLabel', 'new')
  await advance(SETTLE_MS)
  await click('talk.save')
  expect(content()).toContain('talk.editChanged')
  expect(input('talk.editLabel').value).toBe('new')
  await click('talk.cancel')
  expect(content()).toContain('old')
  expect(input(field).value).toBe('')
})
test.each([
  ['talk.resume', { op: 'resume' }],
  ['talk.up', { op: 'move', messageId: 'm2', anchorId: 'm1', side: 'before' }],
  ['talk.down', { op: 'move', messageId: 'm1', anchorId: 'm2', side: 'after' }],
  ['talk.sendNow', { op: 'send', messageId: 'm1' }],
  ['talk.remove', { op: 'remove', messageId: 'm1' }],
])('queue action %s is gated and targets the rendered message', async (label, action) => {
  await compose(queue)
  expect(content()).toContain('talk.returned')
  expect(content()).toContain('talk.held')
  await advance(SETTLE_MS)
  const menu = !['talk.resume', 'talk.sendNow'].includes(label)
  const more = label === 'talk.up' ? 'talk.queueActions 2' : 'talk.queueActions 1'
  if (menu) await click(more)
  await click(label)
  if (menu) await click(more)
  await click(label)
  expect(live.queue).toHaveBeenCalledExactlyOnceWith(session, action)
  expect(live.say).not.toHaveBeenCalled()
})
test('a terminal session shows its last message and opens the terminal without mounting a composer', async () => {
  connection.lists = {
    ...EMPTY,
    sessions: { host: [{ ...session, title: 'Shell', agent: 'shell', terminalId: 'tty', lastMessage: 'finished' }] },
  }
  await render(<Session />)
  expect(content()).toContain('talk.terminal')
  expect(content()).toContain('finished')
  expect(document.querySelector('input,textarea')).toBeNull()
  await click('term.show')
  expect(openTerminal).toHaveBeenCalledExactlyOnceWith('host', 'tty')
})
test('a new chat mounts immediately and closes the press gate on pending question revisions', async () => {
  const changed = vi.spyOn(gate, 'changed')
  await render(<Session />)
  await type(field, 'in progress')
  changed.mockClear()
  const ask = { id: 'ask1', kind: 'approval', revision: 1, approval: { state: 'pending' } }
  data.talk = { ...ready, items: [ask] }
  await render(<Session />)
  expect(content()).toContain('ask1')
  expect(changed).toHaveBeenCalledOnce()
  await render(<Session />)
  expect(changed).toHaveBeenCalledOnce()
  data.talk = { ...ready, items: [{ ...ask, revision: 2 }] }
  await render(<Session />)
  expect(changed).toHaveBeenCalledTimes(2)
  await click(send)
  expect(live.say).not.toHaveBeenCalled()
  expect(input(field).value).toBe('in progress')
})

test('session detail sends mute changes for the visible session', async () => {
  connection.lists = { ...EMPTY, sessions: { host: [{ ...session, title: 'Chat', agent: 'claude', status: 'idle' }] } }
  await render(<Session />)
  expect(live.post).toHaveBeenCalledWith({ v: 1, type: 'screen.viewing', ...session, on: true })
  expect(findButton('mute.session')).toBeUndefined()
  await click('talk.more')
  await click('mute.session')
  await click('mute.hour')
  expect(live.post).toHaveBeenCalledWith({
    v: 1,
    type: 'attention.mute',
    hostId: 'host',
    scope: 'session',
    id: 'session',
    duration: 'hour',
  })
})

test('holding send during work offers queue without immediately sending', async () => {
  await compose({ ...ready, working: true })
  await type(field, 'later')
  await advance(SETTLE_MS)
  await act(async () => button(send).dispatchEvent(new Event('contextmenu', { bubbles: true })))
  expect(content()).toContain('talk.queueHint')
  expect(live.say).not.toHaveBeenCalled()
  await click('talk.enqueue')
  expect(live.say).toHaveBeenCalledExactlyOnceWith(session, 'later', [], expect.any(String))
})

test('composer targets and seven-line limit survive the reduced-motion control swap', async () => {
  const { Animated } = await import('react-native')
  await compose()
  await click('attach.open')
  for (const name of ['attach.open', 'attach.photos', 'attach.files', send])
    expect(button(name).dataset.target).toBe('48')
  expect(input(field).dataset.maxHeight).toBe('170')
  expect(input(field).dataset.lineHeight).toBe('22')
  await compose({ ...ready, working: true })
  expect(button('talk.stop').dataset.target).toBe('48')
  expect(Animated.timing).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ duration: 100, toValue: 1 }),
  )
})

test('wrapping a draft keeps the same top-aligned input and preserves explicit line breaks', async () => {
  await compose()
  const editor = input(field)
  expect(editor.dataset.break).toBe('simple')
  expect(editor.dataset.align).toBe('top')
  expect(Number(editor.dataset.maxHeight) - 2 * Number(editor.dataset.padding)).toBe(
    7 * Number(editor.dataset.lineHeight),
  )
  const draft = 'First line\n\n' + 'long message '.repeat(15) + 'last line'
  await type(field, draft)
  await compose({ ...ready, working: true })
  expect(input(field)).toBe(editor)
  expect(editor.value).toBe(draft)
  await advance(SETTLE_MS)
  await click(send)
  expect(live.say.mock.calls[0][1]).toBe(draft)
})

test('blocked presses stay silent, then a failed stop gives one selection and one error', async () => {
  const { haptics } = await import('../src/ui/haptics')
  for (const cue of Object.values(haptics)) cue.mockClear()
  live.stop.mockRejectedValueOnce(new LiveError('outcome_unknown'))
  await compose({ ...ready, working: true })
  await click('talk.stop')
  expect(haptics.select).not.toHaveBeenCalled()
  await advance(SETTLE_MS)
  await click('talk.stop')
  await click('talk.stop')
  expect(live.stop).toHaveBeenCalledOnce()
  expect(haptics.select).toHaveBeenCalledOnce()
  expect(haptics.error).toHaveBeenCalledOnce()
  expect(haptics.success).not.toHaveBeenCalled()
})

test('long press observes the gate and queue confirmation gives one send and result', async () => {
  const { haptics } = await import('../src/ui/haptics')
  for (const cue of Object.values(haptics)) cue.mockClear()
  await compose({ ...ready, working: true })
  await type(field, 'queued')
  const hold = () =>
    act(async () => {
      button(send).dispatchEvent(new Event('contextmenu', { bubbles: true }))
    })
  await hold()
  expect(findButton('talk.enqueue')).toBeUndefined()
  expect(haptics.grab).not.toHaveBeenCalled()
  await advance(SETTLE_MS)
  await hold()
  expect(haptics.grab).toHaveBeenCalledOnce()
  expect(haptics.select).not.toHaveBeenCalled()
  await click('talk.enqueue')
  expect(haptics.select).toHaveBeenCalledOnce()
  expect(haptics.success).toHaveBeenCalledOnce()
  expect(live.say).toHaveBeenCalledOnce()
})

test('failed send preserves draft and emits no success', async () => {
  const { haptics } = await import('../src/ui/haptics')
  for (const cue of Object.values(haptics)) cue.mockClear()
  live.say.mockRejectedValueOnce(new LiveError('outcome_unknown'))
  await compose()
  await type(field, 'retry')
  await click(send)
  expect(haptics.select).not.toHaveBeenCalled()
  await advance(SETTLE_MS)
  await click(send)
  expect(input(field).value).toBe('retry')
  expect(haptics.select).toHaveBeenCalledOnce()
  expect(haptics.error).toHaveBeenCalledOnce()
  expect(haptics.success).not.toHaveBeenCalled()
})
