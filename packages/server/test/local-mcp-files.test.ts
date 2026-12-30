import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { McpOperation } from '@pitter/protocol'
import { openStore } from '../src/storage/store.js'
import { configureMcp, mcpPage, disposeMcp } from '../src/hosts/local-mcp.js'
import { open, read } from '../src/hosts/mcp-state.js'
import { forgetMcp } from '../src/hosts/mcp-sessions.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { runWithMcp } from '../src/agents/mcp-bridge.js'
import type { ProviderTurn } from '../src/agents/local-provider.js'

async function fixture() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'pitter-files-')))
  const store = openStore(join(home, 'db'))
  onTestFinished(() => {
    disposeMcp(store)
    store.close()
    rmSync(home, { recursive: true, force: true })
  })
  const vault = new Map<string, string>()
  const seal = vi.fn(async (value: string) => {
    const id = randomUUID()
    vault.set(id, value)
    return Buffer.from(id)
  })
  configureMcp(store, { seal, open: async (b) => vault.get(b.toString())! }, home)
  const local = new LocalProjects(store, () => {})
  const cwd = join(home, 'project')
  mkdirSync(cwd)
  const project = await local.register(cwd)
  const manage = (op: McpOperation) => mcpPage(store, local, { kind: 'mcpManage', action: McpOperation.parse(op) })
  const put = (path: string, text: string) => {
    const file = join(home, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
    return file
  }
  const discover = async () => (await manage({ op: 'discover' })).found!
  const run = (sessionId: string, fn: (turn: ProviderTurn) => Promise<void>) =>
    runWithMcp(
      store,
      project.worktree,
      { id: 'codex', available: async () => true, run: fn },
      {
        sessionId,
        cwd,
        text: 'test',
        files: [],
        signal: new AbortController().signal,
        connected: vi.fn(),
        started: vi.fn(),
        item: vi.fn(),
        usage: vi.fn(),
        approve: vi.fn(),
      },
    )
  return { home, cwd, store, seal, put, discover, manage, run }
}
const secret = 'private-fixture-only'
const source = JSON.stringify({
  other: 'keep',
  mcpServers: { docs: { url: 'https://example.com/docs', headers: { Authorization: secret } } },
})
it('copies only the reviewed server and stores its credentials in the vault', async () => {
  const { home, store, put, discover, manage } = await fixture()
  const file = put('.cursor/mcp.json', source)
  const found = await discover()
  expect(found).toMatchObject([{ name: 'docs', agents: ['cursor'], transport: 'http', movable: true }])
  const entry = found[0]!
  await expect(manage({ op: 'move', entry: { ...entry, removesFrom: ['claude'] } })).rejects.toThrow()
  const page = await manage({ op: 'copy', entry })
  expect(readFileSync(file, 'utf8')).toBe(source)
  expect(JSON.stringify([page, found, read(store)])).not.toContain(secret)
  expect(JSON.stringify([page, found])).not.toContain(home)
  expect(JSON.stringify(found)).not.toContain('example.com')
  expect(await open(store, read(store).items[0]!.secrets!.Authorization!)).toBe(secret)
  await expect(manage({ op: 'move', entry })).rejects.toThrow()
  expect((await discover())[0]?.movable).toBe(false)
})
it('moves only the project entry after checking the complete source again', async () => {
  const { cwd, store, seal, put, discover, manage } = await fixture()
  const project = { mcpServers: { example: { command: 'demo', args: ['run'], env: { SERVICE_KEY: secret } } } }
  const text = JSON.stringify({ projects: { [cwd]: project }, other: 123 })
  const file = put('.claude.json', text)
  const entry = (await discover())[0]!
  expect(entry.projectNames).toEqual(['project'])
  seal.mockImplementationOnce(async () => {
    writeFileSync(file, text + '\n')
    return Buffer.from('changed')
  })
  await expect(manage({ op: 'move', entry })).rejects.toThrow()
  expect(read(store).items).toEqual([])
  expect(readFileSync(file, 'utf8')).toBe(text + '\n')
  await expect(manage({ op: 'move', entry })).rejects.toThrow()
  const page = await manage({ op: 'move', entry: (await discover())[0]! })
  expect(page.items[0]?.scope).toMatchObject({ later: false, projects: [{ name: 'project', enabled: true }] })
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ projects: { [cwd]: { mcpServers: {} } }, other: 123 })
})
it('keeps unrelated Codex tables and comments, and skips linked files', async () => {
  const { home, put, discover, manage } = await fixture()
  const keep = '# keep\nmodel = "test"\n'
  const rest = '[other]\nvalue = 2\n'
  const file = put(
    '.codex/config.toml',
    keep + '[mcp_servers.demo]\ncommand = "demo"\n[mcp_servers.demo.env]\nKEY = "sample"\n' + rest,
  )
  put('.gemini/settings.json', source)
  const link = put('other.json', source)
  symlinkSync(link, join(home, '.claude.json'))
  const found = await discover()
  expect(found).toMatchObject([{ agents: ['codex'], removesFrom: ['codex'] }])
  await manage({ op: 'move', entry: found[0]! })
  expect(readFileSync(file, 'utf8')).toEqual(keep + rest)
  expect(readFileSync(link, 'utf8')).toBe(source)
})
it('leaves unsupported entries locked and never sends credentials or file paths', async () => {
  const { put, discover, manage } = await fixture()
  put(
    '.claude.json',
    JSON.stringify({
      mcpServers: { bad: { url: 'https://example.com/?key=' + secret }, off: { disabled: true, command: 'demo' } },
    }),
  )
  const found = await discover()
  expect(found).toHaveLength(2)
  expect(found.every((i) => !i.movable)).toBe(true)
  expect(JSON.stringify(found)).not.toContain(secret)
  await expect(manage({ op: 'copy', entry: found[0]! })).rejects.toThrow()
})
it('refreshes only reviewed idle session bindings, skips busy replies, and rejects stale reviews', async () => {
  const { store, run, manage, put, discover } = await fixture()
  await run('idle', async () => {})
  const wait = Promise.withResolvers<void>()
  const busy = run('busy', () => wait.promise)
  put('.claude.json', source)
  await manage({ op: 'copy', entry: (await discover())[0]! })
  const previous = (await manage({ op: 'sessions' })).sessions!
  expect(previous).toEqual({ count: 2, busy: 1, restartable: 1 })
  await expect(manage({ op: 'restart', previous: { ...previous, count: 1 } })).rejects.toThrow()
  expect((await manage({ op: 'restart', previous })).restarted).toEqual({ restarted: 1, skipped: 1 })
  await expect(manage({ op: 'restart', previous })).rejects.toThrow()
  wait.resolve()
  await busy
  expect((await manage({ op: 'sessions' })).sessions).toEqual({ count: 1, busy: 0, restartable: 1 })
  forgetMcp(store, 'busy')
  expect((await manage({ op: 'sessions' })).sessions?.count).toBe(0)
  await run('idle', async (turn) => {
    expect(turn.mcpServers?.[0]?.name).toBe('docs')
  })
})
