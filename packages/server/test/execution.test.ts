import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { ExecutionGrants } from '../src/remote/execution-grants.js'
import { Execution } from '../src/app/execution.js'
import { tempStore } from './temp-store.js'
import type { HostsService } from '../src/hosts/hosts-service.js'
import type { Terminals } from '../src/terminals/terminals.js'

function fixture(capabilities: ('terminal' | 'chat')[] = ['terminal']) {
  const store = tempStore()
  const grants = new ExecutionGrants(store)
  const scope = { hostId: 'host', worktreeId: 'project', project: 'Test', capabilities }
  const { invite } = grants.invite('https://test.peer.ts.net', scope)
  const { id, token } = grants.accept({
    target: invite.id,
    id: randomUUID(),
    version: 1,
    code: invite.code,
    name: 'Other',
  })
  const hosts = {
    localProjects: () => ({ root: async () => '/test' }),
    tree: async () => [{ worktrees: [{ id: 'project', terminals: [{ id: 'krill:one' }] }] }],
  }
  const input = vi.fn()
  const terminals = {
    open: vi.fn(async () => 'krill:one'),
    viewport: vi.fn(),
    input,
    openStream: async (_h: string, _t: string, _s: object, sink: { onSnapshot: (s: object) => void }) => {
      sink.onSnapshot({ serialized: 'prompt' })
      return { close: vi.fn() }
    },
  }
  const service = () =>
    new Execution(store, grants, hosts as unknown as HostsService, terminals as unknown as Terminals)
  const send = (command: unknown, v = 1) => service().run({ id, version: v, command }, token)
  return { send, id, token, grants, input, terminals, hosts, service }
}

it('checks version, project scope and capability before dispatch, even on reconnect', async () => {
  const { send, terminals } = fixture()
  const request = { op: 'terminal.open', requestId: randomUUID(), cols: 80, rows: 24 }
  await expect(send(request, 2)).rejects.toThrow()
  await expect(send({ ...request, worktreeId: 'another' })).rejects.toThrow()
  await expect(send({ op: 'chat.read' })).rejects.toThrow()
  expect(terminals.open).not.toHaveBeenCalled()
  await expect(send(request)).resolves.toEqual({ open: true, output: 'prompt' })
  await expect(send({ op: 'terminal.read' })).resolves.toEqual({ open: true, output: 'prompt' })
  expect(terminals.open).toHaveBeenCalledExactlyOnceWith('host', 'project')
})

it('rejects a duplicate write and denies a revoked connection', async () => {
  const { send, id, grants, input } = fixture()
  await send({ op: 'terminal.open', requestId: randomUUID(), cols: 80, rows: 24 })
  const command = { op: 'terminal.input', data: 'hello', requestId: randomUUID() }
  await send(command)
  await expect(send(command)).rejects.toThrow()
  grants.revoke(id)
  await expect(send({ ...command, requestId: randomUUID() })).rejects.toThrow()
  await expect(send({ op: 'terminal.read' })).rejects.toThrow()
  expect(input).toHaveBeenCalledExactlyOnceWith('host', 'krill:one', 'hello')
})

it('allows a new terminal after the owner closes the original on the host', async () => {
  const { send, hosts, terminals } = fixture()
  const open = () => send({ op: 'terminal.open', requestId: randomUUID(), cols: 80, rows: 24 })
  await open()
  hosts.tree = async () => []
  expect(await send({ op: 'terminal.read' })).toMatchObject({ open: false })
  await open()
  expect(terminals.open).toHaveBeenCalledTimes(2)
})
it('allows a new chat after local close and distinguishes duplicate project names', async () => {
  const { send, hosts, service } = fixture(['chat'])
  const list: { sessionId: string; worktreeId: string }[] = []
  Object.assign(hosts, {
    summaries: () => [{ id: 'host' }],
    localProjects: () => ({
      root: async () => '/test',
      list: async () => ({
        worktrees: [
          { id: 'a', path: '/a/site' },
          { id: 'b', path: '/b/site' },
        ],
      }),
    }),
    localSessions: {
      list: () => list,
      snapshot: () => ({ working: false, items: [] }),
      create: async () => {
        const sessionId = randomUUID()
        list.push({ sessionId, worktreeId: 'project' })
        return sessionId
      },
    },
  })
  expect((await service().projects()).map((p) => p.project)).toEqual(['/a/site', '/b/site'])
  const start = () => send({ op: 'chat.start', agent: 'codex', requestId: randomUUID(), text: 'Hello' })
  await start()
  list.length = 0
  expect(await send({ op: 'chat.read' })).toMatchObject({ open: false })
  expect(await start()).toMatchObject({ open: true })
})
