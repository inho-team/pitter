import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, vi } from 'vitest'
import { LocalProjects } from '../src/projects/local-projects.js'
import { projectPorts } from '../src/projects/project-ports.js'
import { openStore } from '../src/storage/store.js'
import { HostNotFound } from '../src/shared/errors.js'

export async function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pitter routes ')))
  const path = join(dir, 'repo')
  mkdirSync(path)
  const store = openStore(join(dir, 'data'))
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgSign=false',
        ...args,
      ],
      { cwd: path, encoding: 'utf8' },
    ).trim()
  run('init', '-q', '-b', 'main')
  const put = (file: string, content: string) => writeFileSync(join(path, file), content)
  put('file', 'first\n')
  run('add', 'file')
  run('commit', '-qm', 'initial')
  const changed = vi.fn()
  const projects = new LocalProjects(store, changed)
  const { worktree, id: repoId } = await projects.register(path)
  const ports = projectPorts(projects)
  const hostId = 'local'
  const hosts = {
    localProjects: (host: string) => (host === hostId ? projects : undefined),
    gitFor: (host: string) => {
      if (host !== hostId) throw new HostNotFound(host)
      return ports
    },
    worktrees: () => projects.list(),
    defaultBase: async () => 'main',
    openAgents: async () => ({ agents: [], truncated: false }),
    machineFor: () => ({
      machine: {
        ports: async () => ({ ports: [] }),
        stopPort: async () => {
          throw new Error('Unexpected process operation')
        },
      },
    }),
    tree: () => projects.tree(),
    summaries: () => [{ id: hostId, name: 'Local', state: 'connected' as const, isLocal: true }],
    repoOf: async (_host: string, id: string) =>
      (await projects.tree()).find((r) => r.worktrees.some((w) => w.id === id)),
    moveCard: () => ({ position: null }),
  }
  return { path, dir, store, projects, changed, run, put, ports, hostId, worktree, repoId, hosts }
}
