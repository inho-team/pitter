import { expect, test, vi } from 'vitest'
import { mockChat } from '../src/api/mock-chat.js'
import { createMockClient } from '../src/api/mock.js'

const GB = 1024 ** 3
const read = async (client: ReturnType<typeof createMockClient>, host = 'mac') => {
  const { memory, pitter, worktrees } = await client.machine.resources(host)
  expect(worktrees.reduce((sum, w) => sum + w.memory, 0)).toBeLessThanOrEqual(pitter.memory)
  return Math.round((memory.used / GB) * 10) / 10
}

test('resources match the low memory chat and drop by 2 GB once the link check stops', async () => {
  vi.useFakeTimers()
  const client = createMockClient(false, mockChat('demo-resources', 'en'))
  expect(await read(client)).toBe(15.6)
  client.send({ v: 1, type: 'agent.stop', hostId: 'mac', sessionId: 'a1', reqId: 'stop' })
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  expect(await read(client)).toBe(13.6)
})

test('each sample computer has its own readings', async () => {
  const client = createMockClient(false, mockChat('demo-background', 'en'))
  const used = await Promise.all(['mac', 'mini', 'win'].map((host) => read(client, host)))
  expect(used).toEqual([12.4, 10.2, 18.9])
})
