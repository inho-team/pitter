import { expect, test, vi } from 'vitest'
import { terminalHost } from './local-host-fixture.js'

test('clearing and resetting are screen-local and never alter shared terminal history or detach the viewer', async () => {
  const { client, daemon, ref } = await terminalHost()
  const denied = async (reqId: string, action: 'clear' | 'reset') => {
    client.send({ type: 'terminal.buffer', reqId, ...ref, action })
    await vi.waitFor(() =>
      expect(client.ofType('error')).toContainEqual(expect.objectContaining({ reqId, code: 'bad_request' })),
    )
  }
  await denied('detached', 'clear')
  client.send({ type: 'terminal.attach', reqId: 'a', ...ref, cols: 109, rows: 27 })
  await vi.waitFor(() => expect(client.ofType('terminal.snapshot')).toHaveLength(1))
  await denied('attached', 'reset')
  await denied('history', 'clear')
  daemon.send({ type: 'data', id: 's1', data: 'still attached' })
  await vi.waitFor(() => expect(client.ofType('terminal.data').at(-1)?.data).toBe('still attached'))
  expect(client.ofType('terminal.bufferDone')).toEqual([])
  expect(daemon.got.filter((m) => m.type === 'input')).toEqual([])
  expect(client.ofType('terminal.snapshot')).toHaveLength(1)
})
