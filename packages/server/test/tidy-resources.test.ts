import { test, expect, vi } from 'vitest'
import { TidyResource } from '@pitter/protocol'
import { TidyResources } from '../src/git/tidy-resources.js'
import { fixture } from './project-fixture.js'
async function setup() {
  const agents: { worktreeId: string }[] = []
  const terminals: { worktreeId: string; alive: boolean }[] = []
  const t = await fixture()
  const { hostId: host, worktree: worktreeId } = t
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
  const hosts = {
    ...t.hosts,
    machineFor: () => ({ machine: { ports: async () => ({ ports }), stopPort: stop } }),
    openAgents: async () => ({ agents, truncated: false }),
    localTerminals: async () => terminals,
  }
  const head = 'a'.repeat(40)
  let now = 0
  const git = vi.fn(async () => 'refs/heads/topic\0' + head + '\0\0\n')
  const record = vi.fn(async () => {})
  const build = () => new TidyResources(hosts, record, () => now, git, t.store)
  const tidy = build()
  const scan = () => tidy.list(host)
  const remove = (item: TidyResource) => tidy.remove(host, TidyResource.parse(item))
  return {
    ...t,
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
  t.agents.push({ worktreeId: t.worktree })
  expect(await t.remove(item)).toBe(false)
  t.agents.pop()
  expect(await t.scan()).toEqual([])
  t.age()
  t.port.pid++
  expect(await t.remove(item)).toBe(false)
  t.terminals.push({ worktreeId: t.worktree, alive: true })
  t.age()
  expect(await t.scan()).toEqual([])
  expect(t.stop).not.toHaveBeenCalled()
})
test('stops only a selected workspace listener after two observations', async () => {
  const t = await setup()
  await t.scan()
  t.age()
  expect(await t.remove((await t.scan())[0]!)).toBe(true)
  expect(t.stop).toHaveBeenCalledWith({ pid: 23, port: 3100 })
})
test('requires saved evidence and an unchanged unused ref and records it before CAS', async () => {
  const t = await setup()
  expect(await t.scan()).toEqual([])
  const evidence = { hostId: t.host, repoId: t.repoId, branch: 'topic', head: t.head }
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
  expect(t.git).toHaveBeenLastCalledWith(t.path, 'update-ref', '--no-deref', '-d', 'refs/heads/topic', t.head)
})

test('cleanup preserves a slash-separated project base and removes only an unused merged ref in Git', async () => {
  const { hosts, run: git, hostId, repoId, store } = await fixture()
  const head = git('rev-parse', 'HEAD')
  const branch = 'release/stable'
  git('branch', branch)
  git('branch', 'feature/merged')
  const setBase = (worktreeBaseRef: string) => store.setSetting('localProject.' + repoId, { worktreeBaseRef })
  setBase('origin/' + branch)
  const tidy = new TidyResources(hosts, async () => {})
  const base = { hostId, repoId, branch, head }
  tidy.remember(base)
  tidy.remember({ ...base, branch: 'feature/merged' })
  const items = await tidy.list(hostId)
  expect(items).toEqual([{ kind: 'branch', repoId, branch: 'feature/merged', head }])
  setBase(branch)
  expect(await tidy.remove(hostId, { kind: 'branch', repoId, branch, head })).toBe(false)
  expect(await tidy.remove(hostId, items[0]!)).toBe(true)
  expect(git('branch', '--sort=refname', '--format=%(refname:short)')).toBe('main\nrelease/stable')
})
