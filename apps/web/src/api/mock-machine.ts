import type { CliUpdate, MachinePort, MachineResources } from '@pitter/protocol'
import type { PitterClient } from './client.js'
import type { MockChat } from './mock/chat-types.js'

const GB = 1024 ** 3
const worktree = (worktreeId: string, name: string, memory: number, cpu: number) => ({
  worktreeId,
  name,
  repo: 'pitter',
  memory: memory * GB,
  cpu,
  terminals: 1,
  agents: 1,
})
const mini = { used: 10.2, total: 16, cores: 8, pitter: 2.4, cpu: 64 }
const win = { used: 18.9, total: 32, cores: 12, pitter: 1.8, cpu: 60 }
/** Samples for the status bar menus. Stopped ports and updated CLIs leave their lists. */
export function mockMachine(chat?: MockChat): PitterClient['machine'] {
  const ports: Record<string, MachinePort[]> = {
    mac: [
      {
        id: 'p1',
        port: 5173,
        url: 'http://localhost:5173',
        pid: 4120,
        process: 'node',
        kind: 'workspace',
        owner: { worktreeId: 'k-1', name: 'docs/release-0.3.1-result' },
      },
      {
        id: 'p2',
        port: 8081,
        url: 'http://localhost:8081',
        pid: 4188,
        process: 'node',
        kind: 'workspace',
        owner: { worktreeId: 'k-2', name: 'feat/pitter-desktop-workspace' },
      },
      { id: 'p3', port: 5432, url: 'http://localhost:5432', process: 'postgres', kind: 'container' },
    ],
    mini: [
      {
        id: 'p4',
        port: 3000,
        url: 'http://localhost:3000',
        pid: 900,
        process: 'ruby',
        kind: 'workspace',
        owner: { worktreeId: 's-main', name: 'master' },
      },
    ],
  }
  const updates: Record<string, CliUpdate[]> = {
    mac: [
      { agent: 'claude', installed: '3.2.0', latest: '3.2.4', how: { kind: 'run', text: 'claude update' } },
      { agent: 'codex', installed: '1.8.0', latest: '1.9.0', how: { kind: 'run', text: 'npm i -g @openai/codex' } },
    ],
    win: [{ agent: 'codex', installed: '1.7.2', latest: '1.9.0', how: { kind: 'command', text: 'npm i -g codex' } }],
  }
  const resources = (hostId: string): MachineResources => {
    // The low memory chat says 15.6 GB is in use and stopping its link check frees 2 GB.
    const low = chat?.demo?.key === 'resources'
    const check = low && chat.items.some((i) => i.tool?.state === 'running') ? 2 : 0
    const mac = { used: (low ? 13.6 : 12.4) + check, total: 16, cores: 8, pitter: 3.1 + check, cpu: 96 }
    const now = hostId === 'mac' ? mac : hostId === 'win' ? win : mini
    return {
      memory: { used: now.used * GB, total: now.total * GB, percent: (now.used / now.total) * 100 },
      cores: now.cores,
      pitter: { memory: now.pitter * GB, cpu: now.cpu },
      worktrees:
        hostId === 'mac' ? [worktree('k-1', 'docs', 0.6 + check, 20), worktree('k-2', 'desktop', 1.4, 48)] : [],
    }
  }
  return {
    ports: async (h) => ({ ports: ports[h] ?? [] }),
    stopPort: async (h, a) => {
      ports[h] = (ports[h] ?? []).filter((p) => p.port !== a.port)
      return { state: 'stopped' }
    },
    resources: async (h) => resources(h),
    updates: async (h) => ({ supported: true, updates: updates[h] ?? [] }),
    runUpdate: async (h, agent) => {
      updates[h] = (updates[h] ?? []).filter((u) => u.agent !== agent)
      return { state: 'done' }
    },
  }
}
