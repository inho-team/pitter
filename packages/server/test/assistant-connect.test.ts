import { statSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ConnectableAssistant } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { LookupError } from '../src/shared/errors.js'
import type { AssistantActions } from '../src/external-assistants/actions.js'
import { RelayAdapter } from '../src/external-assistants/adapter.js'
import { ConnectedAssistants } from '../src/external-assistants/connected.js'
import { AssistantConnections } from '../src/external-assistants/connections.js'
import { connectionMcp } from '../src/external-assistants/mcp.js'
import { cleanup } from './cli-fixture.js'
import { fixture } from './external-assistant-contract.js'

async function setup() {
  const t = await fixture(new RelayAdapter('unused'))
  const file = join(t.dir, 'assistant-connections.db')
  const connections = new AssistantConnections(file)
  cleanup.push(() => connections.close())
  const connected = new ConnectedAssistants(connections, t.tasks, t.tickets)
  const add = (service: ConnectableAssistant = 'pickle') =>
    connections.add({ service, name: 'Test', hostId: t.hostId, worktreeId: 'r1::/p/krill' })
  const actions = () => connected.signIn(add().key!, '')!
  return { ...t, file, connections, connected, add, actions }
}

const tool = async (actions: AssistantActions, name: string, args?: object) => {
  const r = (await connectionMcp(actions, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, ...(args ? { arguments: args } : {}) },
  })) as { result?: { isError?: boolean; content: [{ text: string }] }; error?: { data?: unknown } }
  return r
}

test('a key signs in until it is disconnected, and only its hash is on disk', async () => {
  const { add, connected, connections, file } = await setup()
  const { key, connection } = add()
  expect(connection.lastUsedAt).toBeNull()
  expect(connected.signIn(key!, '')).toBeDefined()
  expect(connections.list()).toEqual([{ ...connection, lastUsedAt: expect.any(Number) }])
  expect(connected.signIn(key!.slice(0, -1), '')).toBeUndefined()
  expect(readFileSync(file).includes(key!)).toBe(false)
  expect(statSync(file).mode & 0o077).toBe(0)
  expect(connected.disconnect(connection.id)).toBe(true)
  expect(connected.signIn(key!, '')).toBeUndefined()
  expect(connected.disconnect(connection.id)).toBe(false)
})

test('an assistant that signs in with OAuth gets no key', async () => {
  const { add } = await setup()
  expect(add('dots').key).toBeUndefined()
})

test('starting needs only a request, and a repeated request_id runs the work once', async () => {
  const { actions, sent, saved, settle, tasks } = await setup()
  const a = actions()
  const first = await a.start({ request: 'Review the tests\nand list gaps', request_id: 'r-1' })
  expect(first).toMatchObject({ title: 'Review the tests', status: 'running' })
  const again = await a.start({ request: 'Review the tests\nand list gaps', request_id: 'r-1' })
  expect(again.task_id).toBe(first.task_id)
  expect(sent).toHaveLength(1)
  expect(saved.all()[0]).toMatchObject({ permissionMode: 'ask', external: true })
  // One task works in a project folder at a time. The next one waits for it.
  const next = await a.start({ request: 'Something else' })
  expect(next.status).toBe('queued')
  expect(sent).toHaveLength(1)
  settle('done', 'No gaps')
  await tasks.schedule()
  expect(a.get(first.task_id)).toMatchObject({ status: 'done', summary: 'No gaps' })
  expect(a.get(next.task_id).status).toBe('running')
  expect(sent).toHaveLength(2)
  expect(a.list().tasks.map((t) => t.title)).toEqual(['Something else', 'Review the tests'])
})

test('a connected assistant can recover from a refused answer without sending twice', async () => {
  const { actions, tasks, settle, sent } = await setup()
  const a = actions()
  const { task_id } = await a.start({ request: 'Review' })
  settle('question', 'Which file?')
  a.get(task_id)
  vi.spyOn(tasks, 'send').mockRejectedValueOnce(new LookupError(502, 'Not sent'))
  const reply = { task_id, answer: 'a.ts' }
  await expect(a.answer(reply)).rejects.toThrow('Check the current question')
  expect(a.get(task_id).question?.text).toBe('Which file?')
  expect((await a.answer(reply)).status).toBe('running')
  await expect(a.answer(reply)).rejects.toThrow('not waiting')
  expect(sent).toHaveLength(2)
})

test('a question is answered once, and never one that the assistant has not read', async () => {
  const { actions, settle, sent } = await setup()
  const a = actions()
  const { task_id } = await a.start({ request: 'Review' })
  await expect(a.answer({ task_id, answer: 'x' })).rejects.toThrow('not waiting')
  settle('question', 'Which file?')
  await expect(a.answer({ task_id, answer: 'a.ts' })).rejects.toThrow('Which file?')
  expect(sent).toHaveLength(1)
  expect(a.get(task_id)).toMatchObject({ status: 'needs_input', question: { text: 'Which file?' } })
  settle('question', 'Which folder?')
  await expect(a.answer({ task_id, answer: 'a.ts' })).rejects.toThrow('Which folder?')
  expect(sent).toHaveLength(1)
  expect(await a.answer({ task_id, answer: 'src' })).toMatchObject({ status: 'running' })
  expect(sent[1]).toContain('src')
  await expect(a.answer({ task_id, answer: 'src' })).rejects.toThrow('not waiting')
})

test('an approval in Pitter cannot be answered from outside', async () => {
  const { actions, watch, sent } = await setup()
  const a = actions()
  const { task_id } = await a.start({ request: 'Review' })
  watch.now = 'attention'
  expect(a.get(task_id)).toMatchObject({ status: 'needs_input' })
  expect(a.get(task_id).question).toBeUndefined()
  await expect(a.answer({ task_id, answer: 'approve' })).rejects.toThrow('in the Pitter app')
  expect(sent).toHaveLength(1)
})

test('a connection cannot see, answer or collide with the tasks of another', async () => {
  const { actions, settle, sent } = await setup()
  const mine = actions()
  const other = actions()
  const { task_id } = await mine.start({ request: 'Review', request_id: 'same' })
  settle('question', 'Which file?')
  mine.get(task_id)
  expect(other.list()).toEqual({ tasks: [] })
  expect(() => other.get(task_id)).toThrow('no task')
  await expect(other.answer({ task_id, answer: 'x' })).rejects.toThrow('no task')
  expect(sent).toHaveLength(1)
  expect((await other.start({ request: 'Review', request_id: 'same' })).task_id).not.toBe(task_id)
})

test('MCP offers the four tools and tells the model why something was refused', async () => {
  const { actions, sent } = await setup()
  const a = actions()
  const listed = (await connectionMcp(a, { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as {
    result: { tools: { name: string; description: string; inputSchema: { required?: string[] } }[] }
  }
  expect(listed.result.tools.map((t) => [t.name, t.inputSchema.required ?? []])).toEqual([
    ['start_task', ['request']],
    ['get_task', ['task_id']],
    ['list_tasks', []],
    ['answer_question', ['task_id', 'answer']],
  ])
  const started = await tool(a, 'start_task', { request: 'Review' })
  const { task_id } = JSON.parse(started.result!.content[0].text) as { task_id: string }
  expect(JSON.parse((await tool(a, 'list_tasks')).result!.content[0].text).tasks).toMatchObject([{ task_id }])
  expect((await tool(a, 'answer_question', { task_id, answer: 'x' })).result).toMatchObject({ isError: true })
  expect((await tool(a, 'start_task', {})).error?.data).toMatchObject({ issues: [{ field: 'request' }] })
  expect(sent).toHaveLength(1)
})
