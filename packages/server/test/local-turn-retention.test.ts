import { expect, test, vi } from 'vitest'
import { ClaudeStream } from '../src/agents/local-claude-stream.js'
import { CodexItems } from '../src/agents/local-codex-items.js'
import type { ProviderTurn } from '../src/agents/local-provider.js'

function fixture() {
  const turn = {
    cwd: '.',
    sessionId: 'chat',
    text: '',
    files: [],
    signal: new AbortController().signal,
    connected: vi.fn(),
    started: vi.fn(),
    usage: vi.fn(),
    item: vi.fn<ProviderTurn['item']>(),
    approve: vi.fn<ProviderTurn['approve']>().mockResolvedValue('accept'),
  }
  const codex = new CodexItems(turn, 'thread', 'turn')
  const stream = new ClaudeStream(turn, 'chat', ['Write'])
  const send = (frame: object) => stream.receive({ session_id: 'chat', ...frame })
  send({ type: 'system', subtype: 'init', permissionMode: 'default' })
  return { turn, codex, stream, send }
}

test('completed payloads are released while active items keep their revisions', () => {
  const { turn, codex, stream, send } = fixture()
  const delta = {
    type: 'stream_event',
    uuid: 'first',
    api_message_id: 'active',
    event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'a' } },
  }
  send(delta)
  codex.receive('item/agentMessage/delta', { itemId: 'active', delta: 'a' })
  for (let i = 0; i < 5000; i++) {
    const id = String(i)
    const text = id + 'x'.repeat(8192)
    codex.receive('item/completed', { item: { type: 'commandExecution', id, aggregatedOutput: text } })
    send({ type: 'assistant', uuid: id, message: { id, content: [{ type: 'text', text }] } })
    turn.item.mockClear()
  }
  send(delta)
  codex.receive('item/agentMessage/delta', { itemId: '0', delta: 'late' })
  expect(turn.item).not.toHaveBeenCalled()
  send({ ...delta, uuid: 'next' })
  codex.receive('item/agentMessage/delta', { itemId: 'active', delta: 'b' })
  expect(turn.item.mock.calls.map(([item]) => [item.text, item.revision])).toEqual([
    ['aa', 2],
    ['ab', 2],
  ])
  expect([codex['entries'].size, stream['items'].size]).toEqual([1, 1])
})

test('Claude releases finished tools and ignores late deltas for finalized blocks', () => {
  const { turn, stream, send } = fixture()
  const call = { type: 'tool_use', id: 'tool', name: 'Write', input: { path: 'demo' } }
  send({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'done' }, call] } })
  send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tool' }] } })
  expect(turn.item).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'tool', revision: 2 }))
  send({
    type: 'stream_event',
    api_message_id: 'm',
    event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'late' } },
  })
  expect(turn.item).toHaveBeenCalledTimes(3)
  expect(stream['items'].size).toBe(0)
})

test('approval limits fail closed without forgetting the first decision', async () => {
  const { turn, codex, send, stream } = fixture()
  const ask = (id: string) =>
    codex.approve('item/commandExecution/requestApproval', id, {
      threadId: 'thread',
      turnId: 'turn',
      itemId: 'cmd',
      command: 'example',
    })
  const request = (id: string) =>
    send({
      type: 'control_request',
      request_id: id,
      request: { subtype: 'can_use_tool', tool_name: 'Write', input: {} },
    })
  for (let i = 0; i < 8192; i++) {
    await ask(String(i))
    await request(String(i))
  }
  expect(turn.approve).toHaveBeenCalledTimes(16384)
  expect(await ask('0')).toBe('decline')
  expect(await ask('overflow')).toBe('decline')
  await expect(request('0')).rejects.toThrow('Repeated approval')
  await expect(request('overflow')).rejects.toThrow('item limit')
  expect(turn.approve).toHaveBeenCalledTimes(16384)
  expect([codex['decisions'].size, stream['requests'].size]).toEqual([8192, 8192])
})

test('active item limits allow updates and release slots on completion', () => {
  const { codex, send, stream } = fixture()
  const start = (id: string) => codex.receive('item/agentMessage/delta', { itemId: id, delta: 'a' })
  const partial = (id: string) =>
    send({
      type: 'stream_event',
      api_message_id: id,
      event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'a' } },
    })
  for (let i = 0; i < 1024; i++) {
    start(String(i))
    partial(String(i))
  }
  expect(() => start('extra')).toThrow('active Codex')
  expect(() => partial('extra')).toThrow('item limit')
  start('0')
  partial('0')
  codex.receive('item/completed', { item: { type: 'agentMessage', id: '0', text: 'aa' } })
  send({ type: 'assistant', message: { id: '0', content: [{ type: 'text', text: 'aa' }] } })
  start('extra')
  partial('extra')
  expect([codex['entries'].size, stream['items'].size]).toEqual([1024, 1024])
})

test('full replay guards still recognize old IDs and stop before dropping history', () => {
  const { codex, stream, send, turn } = fixture()
  for (let i = 0; i < 65_536; i++) {
    codex['completed'].add(String(i))
    stream['indexes'].set(String(i), 1)
    stream['finishedTools'].add(String(i))
  }
  for (let i = 0; i < 262_144; i++) stream['seen'].add(String(i))
  const complete = (id: string) => codex.receive('item/completed', { item: { type: 'agentMessage', id } })
  complete('0')
  send({ type: 'assistant', uuid: '0' })
  expect(turn.item).not.toHaveBeenCalled()
  expect(() => complete('extra')).toThrow('completed Codex')
  expect(() => send({ type: 'system', uuid: 'extra' })).toThrow('item limit')
  expect(() => send({ type: 'assistant', message: { id: 'extra', content: [] } })).toThrow('item limit')
  const call = { type: 'tool_use', id: 'new', name: 'Write', input: {} }
  send({ type: 'assistant', message: { id: '0', content: [call] } })
  const result = { type: 'tool_result', tool_use_id: 'new' }
  expect(() => send({ type: 'user', message: { content: [result] } })).toThrow('item limit')
})
