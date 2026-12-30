import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Hono } from 'hono'
import { afterEach, expect, test, vi } from 'vitest'
import { localCliUpdates } from '../src/hosts/local-cli-updates.js'
import { mountMachineRoutes } from '../src/hosts/machine-routes.js'
import { localMachine } from '../src/hosts/local-machine.js'
import { brewPackage, newer } from '../src/hosts/local-cli-releases.js'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const codexRelease = 'https://api.github.com/repos/openai/codex/releases/latest'
const cursorRegistry = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'pitter-updates-'))
  vi.stubEnv('PATH', root)
  vi.stubEnv('CLAUDE_CONFIG_DIR', root)
  const requests = vi.fn(async (url: string) => {
    if (url === codexRelease) return Response.json({ tag_name: 'rust-v0.142.0' })
    if (url === cursorRegistry) return Response.json({ agents: [{ id: 'cursor', version: '2026.9.21' }] })
    if (url === 'https://registry.npmjs.org/opencode-ai/latest') return Response.json({ version: '1.6.1' })
    return Response.json({ version: '2.5.0' })
  })
  vi.stubGlobal('fetch', requests)
  const cli = (name: string, initial = '2.0.0', after = '2.5.0') => {
    const file = join(root, name)
    writeFileSync(
      file,
      `#!/bin/sh
case "$*" in
  --version)
    if [ -e "$0.updated" ]; then echo "${after}"; else echo "${initial}"; fi ;;
  "update --check --json") echo '{"latestVersion":"2.5.0"}' ;;
  *)
    echo "$*" >> "$0.updated"
    if [ "${after}" = fail ]; then echo "private message" >&2; exit 4; fi ;;
esac
`,
      { mode: 0o700 },
    )
    return () => (existsSync(file + '.updated') ? readFileSync(file + '.updated', 'utf8').trim() : '')
  }
  return { root, requests, cli }
}

const localTest = test.skipIf(process.platform === 'win32')
localTest(
  'detects all nine supported commands without installing and uses the right self-updater',
  async ({ onTestFinished }) => {
    const { root, requests, cli } = fixture()
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    writeFileSync(join(root, 'settings.json'), JSON.stringify({ autoUpdatesChannel: 'stable' }))
    const commands = [
      ['claude', 'claude', '2.2.0', '2.5.0', 'update'],
      ['codex', 'codex', 'codex-cli 0.140.0', '0.142.0', 'update'],
      ['antigravity', 'agy', '1.6.4', '2.5.0', 'update'],
      ['opencode', 'opencode', '1.6.0', '1.6.1', 'upgrade'],
      ['grok', 'grok', '2.4.0', '2.5.0', 'update'],
      ['cursor', 'cursor-agent', '2026.9.20-abcdabc', '2026.9.21', 'update'],
      ['copilot', 'copilot', '2.0.9', '2.5.0', 'update'],
      ['kimi', 'kimi', '2.0.0', '2.5.0', 'update --yes'],
      ['qwen-code', 'qwen', '0.20.0', '2.5.0', 'update'],
    ] as const
    const markers = commands.map(([, name, initial, after]) => cli(name, initial, after))
    const service = localCliUpdates()
    const [first, second] = await Promise.all([service.updates(), service.updates()])
    expect(first).toEqual(second)
    expect(first.updates.map((u) => u.agent)).toEqual(commands.map(([agent]) => agent))
    expect(first.updates.every((u) => u.how.kind === 'run')).toBe(true)
    expect(markers.every((marker) => marker() === '')).toBe(true)
    expect(requests.mock.calls.map(([url]) => url)).toContain(
      'https://registry.npmjs.org/%40anthropic-ai%2Fclaude-code/stable',
    )
    expect(requests.mock.calls.filter(([url]) => url.endsWith('/stable'))).toHaveLength(1)
    for (const [i, [agent, , , , args]] of commands.entries()) {
      expect(await service.runUpdate(agent)).toEqual({ state: 'done' })
      expect(markers[i]!()).toBe(args)
    }
    expect(await service.updates()).toEqual({ supported: true, updates: [] })
  },
)

localTest(
  'does not run manual upgrades, prompts on legacy tools or updates through a package manager',
  async ({ onTestFinished }) => {
    const { root, cli } = fixture()
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const markers = [cli('qwen', '0.19.0'), cli('codex', '0.125.0'), cli('kimi', '1.9.1')]
    const dir = join(root, 'Caskroom', 'claude-code', '2.1.0')
    mkdirSync(dir, { recursive: true })
    markers.push(cli('Caskroom/claude-code/2.1.0/claude'))
    symlinkSync(join(dir, 'claude'), join(root, 'claude'))
    const service = localCliUpdates()
    const result = await service.updates()
    expect(result.updates.map((u) => u.how.kind)).toEqual(['command', 'command', 'page', 'command'])
    expect(result.updates[0]?.how.text).toBe('brew upgrade --cask claude-code')
    for (const u of result.updates) expect(await service.runUpdate(u.agent)).toMatchObject({ state: 'failed' })
    expect(markers.every((marker) => marker() === '')).toBe(true)
  },
)

localTest(
  'rechecks the offer, serializes updates, and never returns process output on failure',
  async ({ onTestFinished }) => {
    const { root, cli } = fixture()
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const failed = cli('kimi', '2.0.0', 'fail')
    const unchanged = cli('copilot', '2.0.0', '2.0.0')
    const replaced = cli('claude')
    const service = localCliUpdates()
    expect((await service.runUpdate('claude')).state).toBe('failed')
    await service.updates()
    writeFileSync(join(root, 'claude'), '#!/bin/sh\necho replaced >> "$0.updated"\n')
    expect((await service.runUpdate('claude')).state).toBe('failed')
    expect(replaced()).toBe('')
    const results = await Promise.all([service.runUpdate('kimi'), service.runUpdate('kimi')])
    expect(results.map((r) => r.state)).toEqual(['failed', 'failed'])
    expect(JSON.stringify(results)).not.toContain('private')
    expect(failed()).toBe('update --yes')
    expect((await service.runUpdate('copilot')).state).toBe('failed')
    expect(unchanged()).toBe('update')
  },
)

localTest('the remote lock blocks writes while the local list stays readable', async ({ onTestFinished }) => {
  const { root, cli } = fixture()
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const marker = cli('claude')
  const machine = localMachine(async () => [])
  const app = new Hono()
  let unlocked = false
  mountMachineRoutes(app, { machineFor: () => ({ machine, conn: undefined }), capabilities: () => [] }, () => unlocked)
  const url = '/api/v1/hosts/local/cli-updates'
  const post = (agent: string) => app.request(url, { method: 'POST', body: JSON.stringify({ agent }) })
  expect(await (await app.request(url)).json()).toMatchObject({ supported: true, updates: [{ agent: 'claude' }] })
  expect((await post('claude')).status).toBe(403)
  unlocked = true
  for (const id of ['gemini', 'claude; rm']) expect((await post(id)).status).toBe(400)
  expect(await (await post('unknown')).json()).toMatchObject({ state: 'failed' })
  expect(marker()).toBe('')
  expect(await (await post('claude')).json()).toEqual({ state: 'done' })
  expect(marker()).toBe('update')
})

localTest('a malformed release cannot become a command or hide another valid update', async ({ onTestFinished }) => {
  const { root, cli, requests } = fixture()
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const marker = cli('codex', '0.130.0')
  cli('opencode', '1.0.0')
  cli('kimi', '2.0.0')
  requests.mockImplementation(async (url) =>
    Response.json(url === codexRelease ? { tag_name: 'rust-v0.153.0;bad' } : { version: '2.5.0' }),
  )
  const service = localCliUpdates()
  expect((await service.updates()).updates.map((u) => u.agent)).toEqual(['kimi'])
  expect((await service.runUpdate('codex')).state).toBe('failed')
  expect(marker()).toBe('')
})

test('release ordering compares numeric parts and only recognizes the matching package', () => {
  expect(newer('1.10.0', '1.9.9')).toBe(true)
  expect(newer('1.2.0', '1.2.0')).toBe(false)
  expect(brewPackage('codex', '/opt/homebrew/Caskroom/claude-code/1/claude')).toBeUndefined()
})
