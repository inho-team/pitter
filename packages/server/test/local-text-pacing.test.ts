import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import type { AgentItem, AgentServerMessage } from '@pitter/protocol'
import { ClaudeStream } from '../src/agents/local-claude-stream.js'
import { CodexItems } from '../src/agents/local-codex-items.js'
import type { ProviderTurn } from '../src/agents/local-provider.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { textWindow } from '../src/agents/local-turn.js'
import { openStore } from '../src/storage/store.js'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const create = {
  v: 1,
  type: 'agent.create',
  hostId: 'host',
  worktreeId: 'project',
  agent: 'fixture',
  reqId: 'create',
  text: 'hello',
  permissionMode: 'ask',
} as const

/** Runs one real local chat whose provider is driven by the test. */
async function chat() {
  const root = mkdtempSync(join(tmpdir(), 'pacing-test-'))
  const store = openStore(root)
  const ready = Promise.withResolvers<ProviderTurn>()
  const end = Promise.withResolvers<void>()
  const provider = {
    id: 'fixture',
    available: async () => true,
    run: (turn: ProviderTurn) => {
      turn.connected('original')
      turn.started('one')
      ready.resolve(turn)
      return end.promise
    },
  }
  const open = () => new LocalSessions({ store, resolve: () => root, providers: [provider] })
  const owner = open()
  onTestFinished(() => {
    owner.dispose()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  const frames: AgentItem[][] = []
  owner.subscribe((e: AgentServerMessage) => {
    if (e.type === 'agent.items' && e.items.length) frames.push(e.items)
  })
  const id = await owner.create(create)
  const turn = await ready.promise
  frames.length = 0
  const saved = (from = owner) => from.snapshot('host', id).items
  return {
    owner,
    store,
    turn,
    frames,
    open,
    saved,
    target: { v: 1 as const, hostId: 'host', sessionId: id },
    text: (from = owner) => saved(from).findLast((i) => i.kind === 'assistant')?.text,
    sent: () => frames.flat().map((i) => i.text ?? i.tool?.name ?? i.kind),
    say: (revision: number, text: string) => turn.item({ id: 'answer', kind: 'assistant', revision, text }),
    async finish(error?: Error) {
      if (error) end.reject(error)
      else end.resolve()
      await vi.advanceTimersByTimeAsync(0)
    },
  }
}

const words = Array.from({ length: 500 }, (_, i) => 'word' + i + ' ')

function claude(turn: ProviderTurn) {
  const stream = new ClaudeStream(turn, 'chat', ['Write'])
  const send = (frame: object) => stream.receive({ session_id: 'chat', ...frame })
  send({ type: 'system', subtype: 'init', permissionMode: 'default' })
  return {
    delta: (text: string) =>
      void send({
        type: 'stream_event',
        api_message_id: 'm',
        event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      }),
    complete: (text: string) =>
      void send({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text }] } }),
  }
}

function codex(turn: ProviderTurn) {
  const items = new CodexItems(turn, 'thread', 'one')
  return {
    delta: (delta: string) => items.receive('item/agentMessage/delta', { itemId: 'm', delta }),
    complete: (text: string) => items.receive('item/completed', { item: { type: 'agentMessage', id: 'm', text } }),
  }
}

test.each([
  ['Claude', claude],
  ['Codex', codex],
])('%s text is sent per time window, not per delta', async (_name, adapter) => {
  const t = await chat()
  const stream = adapter(t.turn)
  const gap = 10
  for (const word of words) {
    stream.delta(word)
    await vi.advanceTimersByTimeAsync(gap)
  }
  const whole = words.join('')
  stream.complete(whole)
  await t.finish()
  const answers = t.frames.flat().filter((i) => i.kind === 'assistant')
  // 500 deltas over 5 seconds: the first one at once, then one update per window.
  expect(answers).toHaveLength(Math.ceil((words.length * gap) / textWindow) + 1)
  // Each frame extends the one before it, so nothing is lost or reordered.
  for (const [i, item] of answers.entries()) {
    expect(whole.startsWith(item.text!)).toBe(true)
    if (i) expect(item.text!.length).toBeGreaterThan(answers[i - 1]!.text!.length)
    if (i) expect(item.revision).toBeGreaterThan(answers[i - 1]!.revision)
  }
  expect(answers.at(-1)!.text).toBe(whole)
  expect(t.text()).toBe(whole)
  expect(t.owner.list('host')[0]!.lastMessage).toBe(whole.slice(0, 512).trim())
})

test('the first text shows at once and a pause never holds the rest past the window', async () => {
  const t = await chat()
  t.say(1, 'a')
  expect(t.sent()).toEqual(['a'])
  t.say(2, 'ab')
  t.say(3, 'abc')
  expect(t.sent()).toEqual(['a'])
  await vi.advanceTimersByTimeAsync(textWindow)
  expect(t.sent()).toEqual(['a', 'abc'])
  await vi.advanceTimersByTimeAsync(textWindow * 3)
  t.say(4, 'abcd')
  expect(t.sent()).toEqual(['a', 'abc', 'abcd'])
  // A replayed or late revision is still ignored while newer text waits.
  t.say(5, 'abcde')
  t.say(4, 'late')
  await vi.advanceTimersByTimeAsync(textWindow)
  expect(t.sent()).toEqual(['a', 'abc', 'abcd', 'abcde'])
  await t.finish()
})

test('waiting text goes out before a tool, another answer, an approval and a question', async () => {
  const t = await chat()
  const tool = { name: 'Read', input: '{}', state: 'running' as const }
  t.say(1, 'a')
  t.say(2, 'ab')
  t.turn.item({ id: 'tool', kind: 'tool', revision: 1, tool })
  t.say(3, 'abc')
  t.turn.item({ id: 'second', kind: 'assistant', revision: 1, text: 'x' })
  t.turn.item({ id: 'second', kind: 'assistant', revision: 2, text: 'xy' })
  void t.turn
    .approve({
      id: 'write',
      kind: 'approval',
      revision: 1,
      approval: { title: 'Write?', state: 'pending', options: [{ id: 'no', label: 'Deny', intent: 'reject_once' }] },
    })
    .catch(() => {})
  t.turn.item({ id: 'second', kind: 'assistant', revision: 3, text: 'xyz' })
  void t.turn.question!('q', [{ id: 'q', question: 'Which?', options: [] } as never]).catch(() => {})
  expect(t.sent()).toEqual(['a', 'ab', 'Read', 'abc', 'x', 'xy', 'approval', 'xyz', 'question'])
  expect(t.saved().map((i) => i.sequence)).toEqual([1, 2, 3, 4, 5, 6])
  // Publishing waiting text must not clear the state the chat is in.
  expect(t.owner.list('host')[0]).toMatchObject({ status: 'attention', lastMessage: 'xyz' })
})

test.each([
  ['completes', undefined, 'completed'],
  ['fails', new Error('disconnected'), 'failed'],
])('all text is saved before the turn %s', async (_name, error, label) => {
  const t = await chat()
  t.say(1, 'a')
  t.say(2, 'ab')
  await t.finish(error)
  expect(t.sent().slice(0, 2)).toEqual(['a', 'ab'])
  expect(t.frames.at(-1)!.at(-1)).toMatchObject({ kind: 'turn', label })
  expect(t.text()).toBe('ab')
  const count = t.frames.length
  await vi.advanceTimersByTimeAsync(textWindow * 3)
  expect(t.frames).toHaveLength(count)
})

test('stopping keeps the text received so far', async () => {
  const t = await chat()
  t.say(1, 'a')
  t.say(2, 'ab')
  t.owner.stop({ ...t.target, type: 'agent.stop' })
  expect(t.sent()).toEqual(['a', 'ab'])
  await t.finish(new DOMException('Cancelled', 'AbortError'))
  expect(t.text()).toBe('ab')
  expect(t.saved().at(-1)).toMatchObject({ kind: 'turn', label: 'interrupted' })
})

test('closing Pitter saves the text received so far', async () => {
  const t = await chat()
  t.say(1, 'a')
  t.say(2, 'ab')
  t.owner.dispose()
  const next = t.open()
  onTestFinished(() => next.dispose())
  expect(t.text(next)).toBe('ab')
})

test('a visual in the last piece of text is still shown', async () => {
  const t = await chat()
  const text = 'Chart:\n::pitter-visual{file="chart.html"}'
  t.say(1, 'Chart:')
  t.say(2, text)
  await t.finish()
  const answers = t.saved().filter((i) => i.kind === 'assistant')
  expect(answers).toMatchObject([{ revision: 3, parts: [{ kind: 'text' }, { kind: 'visual' }] }])
})

test('a failed save in the background is retried instead of losing text', async () => {
  const t = await chat()
  t.say(1, 'a')
  t.say(2, 'ab')
  const save = vi.spyOn(t.store, 'transaction').mockImplementationOnce(() => {
    throw new Error('disk busy')
  })
  await vi.advanceTimersByTimeAsync(textWindow)
  expect(save).toHaveBeenCalledOnce()
  expect(t.sent()).toEqual(['a'])
  await vi.advanceTimersByTimeAsync(textWindow)
  expect(t.sent()).toEqual(['a', 'ab'])
  await t.finish()
  expect(t.text()).toBe('ab')
})
