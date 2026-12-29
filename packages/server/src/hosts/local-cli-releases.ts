import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import * as z from 'zod'

export const commands = {
  claude: 'claude',
  codex: 'codex',
  antigravity: 'agy',
  opencode: 'opencode',
  grok: 'grok',
  cursor: 'cursor-agent',
  copilot: 'copilot',
  kimi: 'kimi',
  'qwen-code': 'qwen',
} as const
export type Agent = keyof typeof commands

export function newer(a: string, b: string) {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i]! > right[i]!
  }
  return false
}

const version = z.string().regex(/^\d{1,8}\.\d{1,8}\.\d{1,8}$/)
const release = z.object({ version })
async function get(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' })
  if (!res.ok) throw new Error('Release unavailable')
  return res
}

async function npm(name: string, channel = 'latest') {
  const url = 'https://registry.npmjs.org/' + encodeURIComponent(name) + '/' + channel
  return release.parse(await (await get(url)).json()).version
}

async function claudeChannel() {
  const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  const settings = await readFile(join(dir, 'settings.json'), 'utf8').catch(() => '{}')
  const config = z.object({ autoUpdatesChannel: z.enum(['latest', 'stable']).optional() }).parse(JSON.parse(settings))
  return config.autoUpdatesChannel ?? 'latest'
}

export function brewPackage(agent: Agent, file: string) {
  const match = /\/(Caskroom|Cellar)\/([^/]+)\//.exec(file)
  if (!match) return
  const [, kind, name] = match
  const names: Partial<Record<Agent, string[]>> = {
    claude: ['claude-code', 'claude-code@latest'],
    codex: ['codex'],
    grok: ['grok-build'],
    opencode: ['opencode'],
    kimi: ['kimi-code'],
    'qwen-code': ['qwen-code'],
    copilot: ['copilot-cli'],
    antigravity: ['antigravity-cli'],
    cursor: ['cursor-cli'],
  }
  if (names[agent]?.includes(name!)) return { name: name!, type: kind === 'Caskroom' ? 'cask' : 'formula' }
}

export async function latest(agent: Agent, installed: string, file: string, check: () => Promise<string>) {
  const brew = brewPackage(agent, file)
  if (brew) {
    const info = await (
      await get('https://formulae.brew.sh/api/' + brew.type + '/' + encodeURIComponent(brew.name) + '.json')
    ).json()
    return brew.type === 'cask'
      ? release.parse(info).version
      : z.object({ versions: z.object({ stable: version }) }).parse(info).versions.stable
  }
  switch (agent) {
    case 'claude':
      return npm('@anthropic-ai/claude-code', await claudeChannel())
    case 'codex': {
      const data = await (await get('https://api.github.com/repos/openai/codex/releases/latest')).json()
      const tag = z.object({ tag_name: z.string().startsWith('rust-v') }).parse(data).tag_name
      return version.parse(tag.slice(6))
    }
    case 'opencode': {
      const v = await npm(newer('2.0.0', installed) ? 'opencode-ai' : '@opencode/cli')
      return v.split('.')[0] === installed.split('.')[0] ? v : undefined
    }
    case 'kimi':
      return npm('@moonshot-ai/kimi-code')
    case 'copilot':
      return npm('@github/copilot')
    case 'qwen-code':
      return npm('@qwen-code/qwen-code')
    case 'grok':
      return z.object({ latestVersion: version }).parse(JSON.parse(await check())).latestVersion
    case 'cursor':
      return cursorLatest(installed, file)
    case 'antigravity':
      return agyLatest()
  }
}

async function cursorLatest(installed: string, file: string) {
  if (Number(installed.split('.')[0]) < 2000 || /\/agent-host(?:-|\.|$)/.test(file)) {
    const name = process.platform === 'win32' ? 'latest-windows' : 'latest'
    const body = await (await get('https://x.ai/cli/unified/' + name)).text()
    return version.parse(body.trim().split(/\r?\n/)[0])
  }
  const registry = await (await get('https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json')).json()
  const rows = z.object({ agents: z.array(z.object({ id: z.string(), version: z.unknown() })) }).parse(registry).agents
  return version.parse(rows.find((r) => r.id === 'cursor')?.version)
}

async function agyLatest() {
  const os = process.platform === 'win32' ? 'windows' : process.platform
  const arch = process.arch === 'x64' ? 'amd64' : process.arch
  if (!['windows', 'darwin', 'linux'].includes(os) || !['arm64', 'amd64'].includes(arch)) return
  const manifests = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/'
  return release.parse(await (await get(manifests + os + '_' + arch + '.json')).json()).version
}
