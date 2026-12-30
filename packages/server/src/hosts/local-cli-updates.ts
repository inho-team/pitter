import { execFile } from 'node:child_process'
import { access, constants, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { CliUpdate, CliUpdates, RunCliUpdateResult } from '@pitter/protocol'
import { brewPackage, commands, latest, newer, type Agent } from './local-cli-releases.js'

const manual = 'Update the agent on this device.'
const exec = promisify(execFile)
const failed = (): RunCliUpdateResult => ({ state: 'failed', output: manual })
type Installed = { program: string; file: string; identity: string; version: string }
type Offer = { agent: Agent; install: Installed; update: CliUpdate; args?: string[] }

function pathDirs() {
  return (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
}

async function invoke(program: string, args: string[], timeout = 10000) {
  const env: NodeJS.ProcessEnv = { PATH: pathDirs().join(delimiter) }
  // Updaters need installation paths and network settings, never chat credentials.
  for (const [name, value] of Object.entries(process.env)) {
    if (
      /^(?:HOME|USER|LOGNAME|LANG|TMPDIR|TMP|TEMP|SystemRoot|USERPROFILE|APPDATA|LOCALAPPDATA|ProgramFiles|XDG_(?:DATA|CACHE|CONFIG|STATE)_HOME|CLAUDE_CONFIG_DIR|CODEX_HOME|BUN_INSTALL|NPM_CONFIG_PREFIX|HTTPS?_PROXY|NO_PROXY|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS)$/i.test(
        name,
      )
    )
      env[name] = value
  }
  const task = exec(program, args, {
    cwd: homedir(),
    env,
    timeout,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  })
  task.child.stdin?.end()
  const { stdout, stderr } = await task
  return stdout.trim() || stderr.trim()
}

async function locate(agent: Agent) {
  const command = commands[agent] + (process.platform === 'win32' ? '.exe' : '')
  for (const dir of pathDirs()) {
    const program = join(dir, command)
    if (
      !(await access(program, constants.X_OK).then(
        () => true,
        () => false,
      ))
    )
      continue
    const resolved = await realpath(program)
    const info = await stat(resolved, { bigint: true })
    if (!info.isFile()) continue
    return {
      program,
      file: resolved.replaceAll('\\', '/'),
      identity: [info.dev, info.ino, info.ctimeNs, info.size].join(':'),
    }
  }
}

async function installed(agent: Agent, expected?: Installed): Promise<Installed | undefined> {
  const found = await locate(agent)
  if (!found) return
  if (
    expected &&
    (expected.program !== found.program || expected.file !== found.file || expected.identity !== found.identity)
  )
    return
  const output = await invoke(found.program, ['--version'])
  const version = /(?:^|\s)v?(\d{1,8}\.\d{1,8}\.\d{1,8})(?=\s|$|-[0-9a-f]{6,}$)/i.exec(output)?.[1]
  return version ? { ...found, version } : undefined
}

async function instructions(agent: Agent, install: Installed): Promise<CliUpdate['how'] | string[]> {
  const { file, version } = install
  const command = (text: string) => ({ kind: 'command' as const, text })
  const note = { kind: 'note' as const, text: manual }
  const brew = brewPackage(agent, file)
  if (brew) return command('brew upgrade --' + brew.type + ' ' + brew.name)
  if (agent === 'codex' && /\/Codex\.app\//i.test(file)) return { kind: 'page', text: 'https://chatgpt.com/codex' }
  if (/\/WinGet\/Packages\//i.test(file)) {
    if (agent === 'claude') return command('winget upgrade Anthropic.ClaudeCode')
    if (agent === 'grok') return command('winget upgrade --id xAI.GrokBuild -e')
    return note
  }
  if (/\/(?:Cellar|Caskroom|mise|\.volta|snap|nix\/store|usr\/bin|usr\/lib)\//.test(file)) return note
  if (agent === 'codex' && newer('0.126.0', version)) return command('npm install -g @openai/codex@latest')
  if (agent === 'qwen-code' && newer('0.20.0', version)) return command('npm install -g @qwen-code/qwen-code@latest')
  if (agent === 'kimi' && newer('2.0.0', version))
    return { kind: 'page', text: 'https://moonshotai.github.io/kimi-code/' }
  if (
    agent !== 'copilot' &&
    !(await access(dirname(file), constants.W_OK).then(
      () => true,
      () => false,
    ))
  )
    return note
  if (agent === 'opencode') return ['upgrade']
  return agent === 'kimi' ? ['update', '--yes'] : ['update']
}

async function inspect(agent: Agent): Promise<Offer | undefined> {
  const install = await installed(agent)
  if (!install) return
  const next = await latest(agent, install.version, install.file, () =>
    invoke(install.program, ['update', '--check', '--json'], 90000),
  )
  if (!next || !newer(next, install.version)) return
  const plan = await instructions(agent, install)
  const update = { agent, installed: install.version, latest: next }
  if (!Array.isArray(plan)) return { agent, install, update: { ...update, how: plan } }
  return {
    agent,
    install,
    args: plan,
    update: { ...update, how: { kind: 'run', text: [commands[agent], ...plan].join(' ') } },
  }
}

async function apply(offer: Offer): Promise<RunCliUpdateResult> {
  const { agent, install, args } = offer
  if (!args) return failed()
  const found = await installed(agent, install)
  if (!found || found.version !== install.version || !Array.isArray(await instructions(agent, found))) return failed()
  if ((await locate(agent))?.identity !== install.identity) return failed()
  await invoke(found.program, args, 15 * 60_000)
  const after = await installed(agent)
  return after && !newer(offer.update.latest, after.version) ? { state: 'done' } : failed()
}

export function localCliUpdates() {
  const offers = new Map<string, Offer>()
  let checkedAt = 0
  let checking: Promise<CliUpdates> | undefined
  let running: Promise<RunCliUpdateResult> | undefined
  async function scan(): Promise<CliUpdates> {
    const agents = Object.keys(commands) as Agent[]
    const next: Offer[] = []
    // Each --version may launch a full CLI runtime. Bound concurrent probes.
    for (let i = 0; i < agents.length; i += 3) {
      const group = await Promise.all(agents.slice(i, i + 3).map((agent) => inspect(agent).catch(() => undefined)))
      for (const offer of group) if (offer) next.push(offer)
    }
    checkedAt = Date.now()
    offers.clear()
    for (const offer of next) offers.set(offer.agent, offer)
    return { supported: true, updates: next.map((o) => o.update) }
  }
  return {
    async updates() {
      if (running) await running
      if (Date.now() - checkedAt < 60000)
        return { supported: true, updates: Array.from(offers.values(), (o) => o.update) }
      return (checking ??= scan().finally(() => {
        checking = undefined
      }))
    },
    async runUpdate(agent: string) {
      const offer = offers.get(agent)
      if (!offer?.args || running || checking) return failed()
      checkedAt = 0
      offers.delete(agent)
      running = apply(offer)
        .catch(failed)
        .finally(() => {
          running = undefined
        })
      return running
    },
  }
}
