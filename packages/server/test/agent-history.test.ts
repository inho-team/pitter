import type { AgentItem, ServerMessage } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { AgentRelay } from '../src/agents/agent-relay.js'
import type { Viewer } from '../src/terminals/terminal-relay.js'
import { fakeOrca } from './fake-orca.js'

function viewer(): Viewer & { got: ServerMessage[] } {
  const v = { got: [] as ServerMessage[], send: (m: ServerMessage) => v.got.push(m), bufferedAmount: () => 0 }
  return v
}
const it = (id: string, revision: number, text = id): AgentItem => ({ id, revision, kind: 'assistant', text })
const setup = (caps: string[] = ['agent-session.subscribe-installs-host.v1']) => {
  const fake = fakeOrca()
  const relay = new AgentRelay({
    deps: fake.deps,
    connection: () => ({}),
    capabilities: () => caps,
    clientId: 'krill-desktop',
    log: () => {},
  })
  return { fake, relay }
}

test('snapshot defers large tool output, preserving revision and UTF-8 byte count', async () => {
  const { fake, relay } = setup()
  const a = viewer()
  await relay.attach(a, 'h', 's1')
  const output = '한'.repeat(400000)
  const tool: AgentItem = {
    id: 'tool',
    revision: 2,
    kind: 'tool',
    tool: { name: 'run', input: '', state: 'completed', output },
  }
  fake.agentStreams[0]!.sink.onPage({ items: [tool], fence: 1, working: false })
  expect(Buffer.byteLength(JSON.stringify(a.got[0]))).toBeLessThanOrEqual(1024 * 1024)
  expect(a.got[0]).toMatchObject({ items: [{ id: 'tool', revision: 2, tool: { outputBytes: 1200000 } }] })
  expect(tool.tool!.output).toBe(output)
  expect(relay.cachedOutput(a, 'h', 's1', 'tool', 2)?.text).toBe(output)
  expect(relay.cachedOutput(a, 'h', 's1', 'tool', 1)).toBeNull()
  expect(relay.cachedOutput(viewer(), 'h', 's1', 'tool', 2)).toBeNull()
})

test('a late viewer receives a bounded tail with a recoverable cursor even when the initial page was complete', async () => {
  const { fake, relay } = setup()
  await relay.attach(viewer(), 'h', 's1')
  const sink = fake.agentStreams[0]!.sink
  sink.onPage({ items: [], epoch: 'e', working: false, fence: 1 })
  sink.onBatch({
    items: Array.from({ length: 2100 }, (_, i) => ({ ...it(String(i), 0), sequence: i + 1 })),
    removed: [],
  })
  const late = viewer()
  await relay.attach(late, 'h', 's1')
  const snapshot = late.got[0]
  if (snapshot?.type !== 'agent.snapshot') throw new Error('missing snapshot')
  expect(snapshot.items).toHaveLength(2000)
  expect(snapshot.older).toEqual({ epoch: 'e', sequence: 101 })
})

test('older frame drops output before rows, and oversized text pages resume at the first retained sequence', async () => {
  const { historyBudget } = await import('../src/agents/history-budget.js')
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
  const { fake, relay } = setup()
  const a = viewer()
  relay.handoffs.record('h', {
    from: { sessionId: 's1', agent: 'claude' },
    to: { sessionId: 's2', agent: 'codex' },
    at: 1,
    strategy: 'budgeted',
    turns: 2,
    tools: 1,
    omitted: { turns: 0, tools: 0, bytes: 0 },
    edited: false,
  })
  await relay.attach(a, 'h', 's1')
  const items = Array.from({ length: 6 }, (_, i) => ({ ...it(String(i), 1, '한'.repeat(100000)), sequence: i + 1 }))
  fake.agentStreams[0]!.sink.onPage({ items, epoch: 'epoch', working: true, turnId: 'active', fence: 1 })
  const snapshot = a.got[0]
  if (snapshot?.type !== 'agent.snapshot') throw new Error('missing snapshot')
  expect(snapshot.items[0]?.kind).toBe('handoff')
  expect(snapshot.turnId).toBe('active')
  expect(snapshot.older).toEqual({ epoch: 'epoch', sequence: 4 })
  expect(Buffer.byteLength(JSON.stringify(snapshot))).toBeLessThanOrEqual(1024 * 1024)
})
