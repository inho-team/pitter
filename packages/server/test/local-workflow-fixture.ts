import { DEFAULT_ASSISTANT } from '@pitter/protocol'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalSessions } from '../src/agents/local-session.js'
import { onTestFinished, vi } from 'vitest'
import { localIdentity } from '../src/hosts/local-identity.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { openStore } from '../src/storage/store.js'
import type { LocalProvider, ProviderTurn } from '../src/agents/local-provider.js'
import { startTestServer } from './helpers.js'

export const ports = { port: 0, cliPort: 0, externalPort: 0, cloudflarePort: 0, tailscale: null }
export function localProfile() {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-flow-'))
  onTestFinished(() => rmSync(dataDir, { recursive: true, force: true }))
  return dataDir
}
export async function register(dataDir: string, folders: string[]) {
  const store = openStore(dataDir)
  try {
    const projects = new LocalProjects(store, () => {})
    const hostId = localIdentity(store).id
    const roots = []
    for (const path of folders) {
      mkdirSync(path, { recursive: true })
      roots.push(await projects.register(path))
    }
    return { hostId, roots }
  } finally {
    store.close()
  }
}
export function providers(run: LocalProvider['run']): LocalProvider[] {
  return ['claude', 'codex', 'antigravity'].map((id) => ({
    id,
    available: async () => true,
    models: async () => [
      {
        id: DEFAULT_ASSISTANT.model!,
        label: 'Test',
        isDefault: true,
        efforts: [{ value: DEFAULT_ASSISTANT.effort!, label: 'Test' }],
      },
    ],
    run: async (turn) => {
      turn.connected(turn.sessionId)
      turn.started(randomUUID())
      await run(turn)
    },
  }))
}
export function reply(turn: ProviderTurn, text = 'Finished') {
  turn.item({ kind: 'assistant', id: 'answer', revision: 1, text })
}
export async function workflowServer(hold = false, count = 1, bots = false) {
  const dataDir = localProfile()
  const { hostId, roots } = await register(
    dataDir,
    Array.from({ length: count }, (_, i) => join(dataDir, 'project-' + i)),
  )
  const turns: ProviderTurn[] = []
  const held = Promise.withResolvers<void>()
  const localProviders = providers(async (turn) => {
    turns.push(turn)
    if (hold)
      await Promise.race([
        held.promise,
        new Promise<void>((_, reject) =>
          turn.signal.addEventListener('abort', () => reject(turn.signal.reason), { once: true }),
        ),
      ])
    reply(turn)
  })
  const create = vi.spyOn(LocalSessions.prototype, 'create')
  const ensure = vi.spyOn(LocalSessions.prototype, 'ensureAutomation')
  onTestFinished(() => {
    create.mockRestore()
    ensure.mockRestore()
  })
  const t = await startTestServer({
    ...ports,
    dataDir,
    localProviders,
    ...(bots ? { botsDir: join(dataDir, 'bots') } : {}),
  })
  return { ...t, create, ensure, hostId, worktreeId: roots[0]!.worktree, roots, turns, finish: () => held.resolve() }
}
