import { test, expect, vi } from 'vitest'
import { TidyResource } from '@pitter/protocol'
import { TidyResources } from '../src/git/tidy-resources.js'
import { rig, agent, wt, term } from './cli-fixture.js'

async function setup() {
  const agents: ReturnType<typeof agent>[] = []
  const terminals: ReturnType<typeof term>[] = []
  const t = await rig([
    { name: 'Local', local: true, agents, terminals, worktrees: [wt('/p/krill', { isMain: true })] },
  ])
  const host = t.ids[0]!,
    worktreeId = 'r1::/p/krill'
  const port = {
    kind: 'workspace' as const,
    process: 'node',
    id: 'p',
    pid: 23,
    port: 3100,
    url: 'localhost',
    owner: { worktreeId, name: 'demo' },
  }
  const ports = [port]
  const stop = vi.fn(async () => ({ state: 'stopped' as const }))
  t.deps.machine = { ...t.deps.machine, ports: async () => ({ ports }), stopPort: stop }
  const head = 'a'.repeat(40)
  let now = 0
  const git = vi.fn(async () => 'refs/heads/topic\0' + head + '\0\0\n')
  const record = vi.fn(async () => {})
  const build = () => new TidyResources(t.hosts, t.deps, record, () => now, git, t.store)
  const tidy = build()
  const scan = () => tidy.list(host)
  const remove = (item: TidyResource) => tidy.remove(host, TidyResource.parse(item))
  return {
    build,
    scan,
    remove,
    host,
    stop,
    record,
    git,
    agents,
    terminals,
    ports,
    port,
    age: () => (now += 1800000),
    head,
    tidy,
  }
}
test('a session or process change invalidates an orphan observation', async () => {
  const t = await setup()
  expect(await t.scan()).toEqual([])
  t.age()
  const item = (await t.scan())[0]!
  expect(item.kind).toBe('server')
  t.agents.push(agent())
  expect(await t.remove(item)).toBe(false)
  t.agents.pop()
  expect(await t.scan()).toEqual([])
  t.age()
  t.port.pid++
  expect(await t.remove(item)).toBe(false)
  t.terminals.push(term('shell'))
  t.age()
  expect(await t.scan()).toEqual([])
  expect(t.stop).not.toHaveBeenCalled()
})
test('stops only a selected workspace listener after two observations', async () => {
  const t = await setup()
  await t.scan()
  t.age()
  expect(await t.remove((await t.scan())[0]!)).toBe(true)
  expect(t.stop).toHaveBeenCalledWith(expect.anything(), { pid: 23, port: 3100 })
})
test('requires Orca evidence and an unchanged unused ref and records it before CAS', async () => {
  const t = await setup()
  expect(await t.scan()).toEqual([])
  const evidence = { hostId: t.host, repoId: 'r1', branch: 'topic', head: t.head }
  t.tidy.remember(evidence)
  expect(await t.build().list(t.host)).toMatchObject([{ kind: 'branch', head: t.head }])
  const item = (await t.scan())[0]!
  expect(item.kind).toBe('branch')
  t.git.mockResolvedValueOnce('refs/heads/topic\0' + t.head + '\0/p/other\0\n')
  expect(await t.remove(item)).toBe(false)
  t.git.mockResolvedValueOnce('refs/heads/topic\0' + 'b'.repeat(40) + '\0\0\n')
  expect(await t.remove(item)).toBe(false)
  expect(t.record).not.toHaveBeenCalled()
  expect(await t.remove(item)).toBe(true)
  expect(t.record).toHaveBeenCalledWith(evidence)
  expect(await t.build().list(t.host)).toEqual([])
  expect(t.git).toHaveBeenLastCalledWith('/p/krill', 'update-ref', '--no-deref', '-d', 'refs/heads/topic', t.head)
})
