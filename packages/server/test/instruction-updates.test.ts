import { expect, test } from 'vitest'
import { InstructionUpdates, type Source } from '../src/channels/instruction-updates.js'
function setup() {
  const updates = new InstructionUpdates()
  const session = 'one'
  const log: string[][] = []
  const send = (sources: Source[], key = session) =>
    updates.send(
      key,
      () => sources,
      async (lines) => {
        log.push(lines)
      },
    )
  return { send, log, session, updates }
}
const guide = { path: 'AGENTS.md', body: 'first\nsecond\nthird\n' + 'unchanged'.repeat(30), distance: 0 }
const notes = { path: 'MEMORY.md', body: 'private', reference: true, distance: 1 }
test('orders sources, skips unchanged instructions and sends only the changed lines', async () => {
  const { send, log } = setup()
  const global = { path: 'global', body: 'global', distance: -1 }
  await send([notes, guide, global])
  expect(log[0]?.map((x) => (x.startsWith('{') ? JSON.parse(x).path : 'warning'))).toEqual([
    'global',
    'AGENTS.md',
    'warning',
    'MEMORY.md',
  ])
  await send([notes, guide, global])
  expect(log[1]).toEqual([])
  await send([notes, { ...guide, body: guide.body.replace('second', 'new') }, global])
  expect(log[2]).toEqual([
    JSON.stringify({ path: 'AGENTS.md', update: 'changed', diff: '@@ -2,1 +2,1 @@\n-second\n+new' }),
  ])
})
test('short replacements keep the reference boundary and removal is delivered once', async () => {
  const { send, log } = setup()
  await send([notes])
  await send([{ ...notes, body: 'changed' }])
  expect(log[1]?.[0]).toContain('reference only')
  expect(JSON.parse(log[1]![1]!)).toEqual({ path: 'MEMORY.md', update: 'changed', body: 'changed' })
  await send([])
  expect(log[2]).toEqual(['Previous instructions or notes from "MEMORY.md" no longer apply.'])
  await send([])
  expect(log[3]).toEqual([])
  await send([notes])
  expect(log[4]?.[1]).toContain('initial')
})
test('queues overlapping sends, retries failed delivery and isolates session state', async () => {
  const { send, log, updates, session } = setup()
  await send([guide])
  const changed = [{ ...guide, body: 'replacement' }]
  const first = updates.send(
    session,
    () => changed,
    async () => {
      throw new Error('failed')
    },
  )
  await Promise.all([expect(first).rejects.toThrow('failed'), send(changed), send(changed)])
  expect(log[1]?.[0]).toContain('replacement')
  expect(log[2]).toEqual([])
  await send(changed, 'two')
  expect(log[3]?.[0]).toContain('initial')
})
