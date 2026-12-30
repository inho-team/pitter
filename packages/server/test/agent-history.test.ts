import { expect, test, vi } from 'vitest'
import type { AgentItem } from '@pitter/protocol'
import { open, screen } from './agent-socket.js'
import { historyBudget } from '../src/agents/history-budget.js'

const it = (id: string, revision: number, text = id): AgentItem => ({ id, revision, kind: 'assistant', text })

test('a delayed reader can recover deferred output only for a displayed revision', async () => {
  const output = '한'.repeat(400000)
  const { agents, sessions, created, viewer } = open(async (t) =>
    t.item({ kind: 'tool', id: 'tool', revision: 2, tool: { name: 'run', input: '', state: 'completed', output } }),
  )
  const sessionId = await created()
  await vi.waitFor(() => expect(sessions.state('h', sessionId).working).toBe(false))
  await agents.attach(viewer, 'h', sessionId)
  const frame = viewer.got.at(-1)
  if (frame?.type !== 'agent.snapshot') throw Error('Missing snapshot')
  const tool = frame.items.find((i) => i.kind === 'tool')
  if (!tool) throw Error('Missing tool')
  expect(tool.tool?.output).toBeUndefined()
  expect(tool.tool?.outputBytes).toBe(1200000)
  const msg = {
    v: 1,
    type: 'agent.toolOutput',
    hostId: 'h',
    sessionId,
    itemId: tool.id,
    revision: 2,
    reqId: 'r',
  } as const
  expect(agents.local.read(viewer, msg)).toMatchObject({ output: { text: output } })
  expect(agents.local.read(viewer, { ...msg, revision: 1 })).toMatchObject({ output: null })
  expect(() => agents.local.read(screen(), msg)).toThrow()
})
test('older frame drops output before rows, and oversized text pages resume at the first retained sequence', async () => {
  const frame = {
    type: 'agent.olderPage',
    hostId: 'h',
    sessionId: 's',
    reqId: 'r',
    v: 1,
    older: { epoch: 'e', sequence: 1 },
  }
  const page = historyBudget(
    {
      ...frame,
      items: [
        {
          ...it('1', 1),
          kind: 'tool' as const,
          tool: {
            name: 'run',
            input: '',
            state: 'completed' as const,
            output: 'a'.repeat(1100000),
            outputBytes: 1200000,
          },
        },
      ],
    },
    'e',
  )
  expect(page.items[0]!.tool.output).toBeUndefined()
  expect(page.items[0]!.tool.outputBytes).toBe(1200000)
  const result = historyBudget(
    {
      ...frame,
      items: Array.from({ length: 6 }, (_, i) => ({ ...it(String(i), 1, '한'.repeat(100000)), sequence: i + 1 })),
    },
    'e',
  )
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(1024 * 1024)
  expect(result.items.map((i) => i.sequence)).toEqual([4, 5, 6])
  expect(result.older.sequence).toBe(4)
})

test('budgeted snapshots preserve handoff links, live turn control and the history cursor', async () => {
  const marker: AgentItem = {
    id: 'link',
    kind: 'handoff',
    revision: 1,
    handoff: {
      from: { sessionId: 's1', agent: 'claude' },
      to: { sessionId: 's2', agent: 'codex' },
      at: 1,
      strategy: 'budgeted',
      turns: 2,
      tools: 1,
      omitted: { turns: 0, tools: 0, bytes: 0 },
      edited: false,
    },
  }
  const items = Array.from({ length: 6 }, (_, i) => ({ ...it(String(i), 1, '한'.repeat(100000)), sequence: i + 1 }))
  const snapshot = historyBudget(
    { items: [marker, ...items], working: true, turnId: 'active', older: undefined },
    'epoch',
  )
  expect(snapshot.items[0]?.kind).toBe('handoff')
  expect(snapshot.turnId).toBe('active')
  expect(snapshot.older).toEqual({ epoch: 'epoch', sequence: 4 })
  expect(Buffer.byteLength(JSON.stringify(snapshot))).toBeLessThanOrEqual(1024 * 1024)
})
