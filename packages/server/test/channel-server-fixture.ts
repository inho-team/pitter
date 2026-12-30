import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { vi, onTestFinished } from 'vitest'
import { LocalSessions } from '../src/agents/local-session.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { startPitterServer } from '../src/index.js'
import { TOKEN } from './helpers.js'
import type { LocalProvider } from '../src/agents/local-provider.js'
import type { AutomationChat } from '../src/hosts/local-session-port.js'

export async function startChannelServer(
  reply: (text: string) => string,
  hold?: Promise<void>,
  foreign = false,
  bots = false,
) {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-channels-test-'))
  const options: AutomationChat[] = []
  const sent = new Map<string, string>()
  const opened: string[] = []
  const end = Promise.withResolvers<void>()
  const model = { id: 'test-model', label: 'Test', isDefault: true, efforts: [{ value: 'medium', label: 'Medium' }] }
  const localProviders: LocalProvider[] = ['claude', 'codex'].map((id) => ({
    id,
    available: async () => true,
    models: async () => [model],
    run: async (turn) => {
      turn.connected(turn.sessionId)
      turn.started(randomUUID())
      sent.set(turn.sessionId, turn.text)
      if (hold) await Promise.race([hold, end.promise])
      const text = reply(turn.text)
      if (text.includes('::pitter-visual{file="a.html"') && turn.visualDir)
        writeFileSync(join(turn.visualDir, 'a.html'), '<table></table>')
      turn.item({ kind: 'assistant', id: 'answer', revision: 1, text })
    },
  }))
  const original = LocalSessions.prototype.ensureAutomation
  const ensure = vi.spyOn(LocalSessions.prototype, 'ensureAutomation').mockImplementation(async function (
    this: LocalSessions,
    a,
  ) {
    options.push(a)
    opened.push(a.sessionId)
    return original.call(this, a)
  })
  const root = vi.spyOn(LocalProjects.prototype, 'root').mockResolvedValue(dataDir)
  const list = vi.spyOn(LocalProjects.prototype, 'list').mockResolvedValue({
    repos: [{ id: 'r1', name: 'test', path: dataDir, hidden: false, worktreeBaseRef: 'main' }],
    worktrees: ['wt-1', 'other', 'new-tree', 'next'].map((id) => ({
      id,
      repoId: 'r1',
      path: dataDir,
      branch: id,
      displayName: id,
      locked: false,
      isMain: id === 'wt-1',
      head: 'a',
    })),
    truncated: false,
  })
  const create = vi
    .spyOn(LocalProjects.prototype, 'create')
    .mockImplementation(async (a) => ({ worktreeId: 'wt-new', branch: a.name, baseChanged: false, setupSkipped: true }))
  const wait = vi.spyOn(LocalSessions.prototype, 'waitAutomation')
  if (foreign) wait.mockResolvedValue({ status: 'done', sessionId: 'other', text: 'Separate conversation' })
  const auth = { authorization: 'Bearer ' + TOKEN }
  const server = await startPitterServer({
    dataDir,
    port: 0,
    sessionToken: TOKEN,
    cliPort: 0,
    externalPort: 0,
    tailscale: null,
    localProviders,
    ...(bots ? { botsDir: join(dataDir, 'bots') } : {}),
  })
  onTestFinished(() => {
    end.resolve()
    for (const spy of [ensure, root, list, create, wait]) spy.mockRestore()
    rmSync(dataDir, { recursive: true, force: true })
  })
  const [host] = (await (await fetch(server.url + '/api/v1/hosts', { headers: auth })).json()) as { id: string }[]
  return { t: { server, auth }, dataDir, options, sent, opened, hostId: host!.id, create, wait, end }
}
