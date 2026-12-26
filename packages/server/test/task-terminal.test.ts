import { expect, test, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { bindTerminal, terminalTurn } from '../src/tasks/task-terminal.js'
import { rig, at } from './cli-fixture.js'

test('terminal dispatch requires guarded writes, a matching agent and an idle pane', async () => {
  const t = await rig([{ name: 'mac', local: true }])
  const host = t.ids[0]!
  const q = {
    terminal: 'pane',
    agent: 'codex',
    body: 'test',
    title: 'Task',
    requestId: randomUUID(),
    worktreeId: 'w',
    from: { here: at('/p/krill') },
  }
  const target = { agent: q.agent, sessionId: 'kid', incarnation: 'old', status: 'idle' as const }
  const probe = vi.fn(async () => target)
  vi.spyOn(t.hosts, 'capabilities')
    .mockReturnValueOnce([])
    .mockReturnValue(['terminal.send-approval-guard.v1', 'terminal.agent-id.v1'])
  await expect(bindTerminal(t.hosts, q, host, probe)).rejects.toThrow()
  expect(probe).not.toHaveBeenCalled()
  await expect(bindTerminal(t.hosts, q, host, async () => ({ ...target, status: 'attention' }))).rejects.toThrow()
  await expect(bindTerminal(t.hosts, { ...q, agent: 'claude' }, host, probe)).rejects.toThrow()
  expect(await bindTerminal(t.hosts, q, host, probe)).toEqual({ handle: 'pane', sessionId: 'kid', incarnation: 'old' })
})
test('ignores old and partial terminal turns', () => {
  const row = { kind: 'message' as const, role: 'user', text: 'task', shortened: false }
  expect(terminalTurn([row], 'task')).toBe(true)
  expect(terminalTurn([{ ...row, shortened: true }], 'task')).toBe(false)
  expect(terminalTurn([row, { ...row, text: 'another' }], 'task')).toBe(false)
})
