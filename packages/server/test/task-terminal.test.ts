import { CliTerminals } from '../src/cli/cli-terminals.js'
import { vi, onTestFinished, expect, test } from 'vitest'
import { setup, q } from './cli-tasks-fixture.js'

import { CliTerminalMade } from '@pitter/protocol'
import { served } from './task-server-fixture.js'
import { at, from } from './cli-fixture.js'
import { ID, TASK, uuid } from './cli-tasks-fixture.js'
import type { LocalProvider } from '../src/agents/local-provider.js'
import { localCaller } from '../src/tasks/task-terminal.js'

test('refuses a terminal without verified agent identity and approval state before saving or sending', async () => {
  const t = await setup()
  await expect(t.start({ ...q, terminal: 'pane' })).rejects.toMatchObject({ status: 400 })
  expect([t.saved.all(), t.chats, t.sent]).toEqual([[], [], []])
})

async function agent(run: LocalProvider['run']) {
  const t = await served(ID, run)
  const { worktreeId } = t
  const made = await t.ask('POST', '/terminals', { requestId: uuid(3), worktreeId, agent: 'codex', retry: false })
  expect(made).toMatchObject({ status: 200 })
  const terminal = CliTerminalMade.parse(made.body.made).id
  const start = { ...q, worktreeId, terminal, from: { here: at(t.project) } }
  return { ...t, terminal, start, stop: () => t.ask('POST', '/tasks/' + TASK + '/stop', {}) }
}
test('a Pitter terminal runs one verified task, shows its output, and stops only its own request', async () => {
  const t = await agent(
    async (turn) =>
      new Promise<void>((_, reject) => {
        turn.signal.addEventListener('abort', () => reject(turn.signal.reason), { once: true })
      }),
  )
  expect(await t.ask('POST', '/tasks', t.start)).toMatchObject({
    status: 200,
    body: { started: { task: { state: 'working', terminal: t.terminal } } },
  })
  expect(await t.ask('POST', '/tasks', t.start)).toMatchObject({ status: 200 })
  expect(await t.ask('POST', '/tasks', { ...t.start, requestId: uuid(5) })).toMatchObject({ status: 400 })
  expect(t.sent).toHaveLength(1)
  expect(t.sent[0]?.text).toContain(q.body)
  const read = await t.ask('GET', '/terminals/' + encodeURIComponent(t.terminal) + '/output?limit=100&screen=1')
  expect(JSON.stringify(read.body)).toContain(q.body)
  expect(await t.stop()).toMatchObject({ status: 200, body: { outcome: 'halted', task: { state: 'halted' } } })
  expect(await t.stop()).toMatchObject({ status: 200, body: { outcome: 'idle' } })
})
test('terminal answers use the same receipt as the assigned turn and ignore status escape sequences', async () => {
  const t = await agent(async (turn) =>
    turn.item({ id: 'a', revision: 1, kind: 'assistant', text: '\x1b]7501;state=blocked\x07\npitter: 끝냄' }),
  )
  expect(await t.ask('POST', '/tasks', t.start)).toMatchObject({ status: 200 })
  expect(await t.ask('POST', '/tasks/' + TASK + '/wait', { timeoutMs: 2500 })).toMatchObject({
    status: 200,
    body: { task: { state: 'done' } },
  })
  const read = await t.ask('GET', '/terminals/' + encodeURIComponent(t.terminal) + '/output?limit=100&screen=1')
  expect(JSON.stringify(read.body)).toContain('끝냄')
  expect(JSON.stringify(read.body)).not.toContain('\\u001b')
})
test('agent mismatch, self-target, remote caller and pending approval never grant terminal control', async () => {
  const t = await agent(async (turn) => {
    await turn.approve({
      id: 'edit',
      revision: 1,
      kind: 'approval',
      approval: {
        state: 'pending',
        title: 'Edit?',
        options: [
          { id: 'yes', label: 'Allow', intent: 'allow_once' },
          { id: 'no', label: 'Deny', intent: 'reject_once' },
        ],
      },
    })
  })
  expect(() => localCaller(from('host', true), 'host')).toThrow()
  expect(await t.ask('POST', '/tasks', { ...t.start, agent: 'claude' })).toMatchObject({ status: 400 })
  expect(t.sent).toHaveLength(0)
  expect(await t.ask('POST', '/tasks', t.start)).toMatchObject({ status: 200 })
  await expect
    .poll(async () =>
      JSON.stringify(
        (await t.ask('GET', '/terminals/' + encodeURIComponent(t.terminal) + '/output?limit=100&screen=1')).body,
      ),
    )
    .toContain('review this request')
  expect(await t.stop()).toMatchObject({ status: 400 })
  expect(
    await t.ask('POST', '/tasks', { ...t.start, requestId: uuid(9), from: { ...t.start.from, me: t.sent[0]!.id } }),
  ).toMatchObject({ status: 400 })
  expect(t.sent).toHaveLength(1)
})

test('a changed terminal incarnation at the final dispatch check cannot receive work, even on retry', async () => {
  const t = await agent(async () => {
    throw new Error('Unexpected delivery')
  })
  const original = CliTerminals.prototype.taskAgent
  let checks = 0
  const spy = vi.spyOn(CliTerminals.prototype, 'taskAgent').mockImplementation(function (this: CliTerminals, ...args) {
    const target = original.apply(this, args)
    if (++checks === 3) target.binding.incarnation = 'replaced'
    return target
  })
  onTestFinished(() => spy.mockRestore())
  expect(await t.ask('POST', '/tasks', t.start)).toMatchObject({ status: 400 })
  expect(checks).toBe(3)
  expect(await t.ask('POST', '/tasks', t.start)).toMatchObject({ status: 400 })
  expect(t.sent).toHaveLength(0)
})
