import { localCliUpdates } from './local-cli-updates.js'
import { execFile } from 'node:child_process'
import { totalmem, freemem, cpus } from 'node:os'
import { basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { MachinePort, MachineResources } from '@pitter/protocol'
import type { Session } from '@pitter/daemon/protocol'
import type { BoundPort } from '../projects/project-ports.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { createHash } from 'node:crypto'

type Terminal = Pick<Session, 'alive' | 'pid' | 'worktreeId' | 'cwd' | 'agent'>
type ProcessRow = { ppid: number; uid: number; cpu: number; memory: number; identity: string }
const exec = promisify(execFile)
const options = { timeout: 5000, maxBuffer: 8 << 20, env: { PATH: '/usr/sbin:/usr/bin:/bin:/sbin', LC_ALL: 'C' } }
async function processes(commands = false) {
  return (await exec('ps', ['-axww', '-o', 'pid=,ppid=,uid=,pcpu=,rss=,lstart=' + (commands ? ',args=' : '')], options))
    .stdout
}
async function inspect() {
  const [sockets, rows] = await Promise.all([
    exec('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn'], options),
    processes(true),
  ])
  return { listeners: sockets.stdout, processes: rows, uid: process.getuid?.() }
}
function parseProcesses(lines: string) {
  const rows = new Map<number, ProcessRow>()
  for (const line of lines.split('\n')) {
    const fields = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/.exec(line)
    if (fields)
      rows.set(Number(fields[1]), {
        ppid: Number(fields[2]),
        uid: Number(fields[3]),
        cpu: Number(fields[4]),
        memory: Number(fields[5]) * 1024,
        identity: createHash('sha256').update(fields[6]!).digest('hex'),
      })
  }
  return rows
}
function owner(pid: number, rows: Map<number, ProcessRow>, terminals: Terminal[], uid: number | undefined) {
  const visited = new Set<number>()
  while (pid > 1 && !visited.has(pid) && pid !== process.pid) {
    visited.add(pid)
    const row = rows.get(pid)
    if (!row || row.uid !== uid) return
    const terminal = terminals.find((t) => t.alive && t.pid === row.ppid && t.worktreeId)
    if (terminal) return terminal
    pid = row.ppid
  }
}
function listeners(data: Awaited<ReturnType<typeof inspect>>, terminals: Terminal[]) {
  const rows = parseProcesses(data.processes)
  const ports = new Map<string, MachinePort>()
  const proofs = new Map<string, string>()
  let pid = 0,
    name = ''
  for (const line of data.listeners.split('\n')) {
    if (line.startsWith('p')) {
      pid = Number(line.slice(1))
      name = ''
    }
    if (line.startsWith('c')) name = basename(line.slice(1))
    const match = /^n.+:(\d+)$/.exec(line)
    if (!pid || !match) continue
    const port = Number(match[1])
    const id = pid + ':' + port
    const t = owner(pid, rows, terminals, data.uid)
    const project = t?.worktreeId ? { worktreeId: t.worktreeId, name: basename(t.cwd) } : undefined
    if (project) proofs.set(id, JSON.stringify([project.worktreeId, t!.pid, rows.get(pid)!.identity]))
    ports.set(id, {
      id,
      port,
      pid,
      process: name,
      url: 'http://localhost:' + port,
      kind: project ? 'workspace' : 'external',
      owner: project,
    })
  }
  return { ports: [...ports.values()], proofs }
}

async function resources(terminals: Terminal[]): Promise<MachineResources> {
  const total = totalmem(),
    used = total - freemem()
  const rows = parseProcesses(await processes().catch(() => ''))
  const groups = new Map<string, MachineResources['worktrees'][number]>()
  const orca = { cpu: 0, memory: 0 }
  for (const t of terminals) {
    if (!t.alive || !t.worktreeId) continue
    const group = groups.get(t.worktreeId) ?? {
      worktreeId: t.worktreeId,
      name: basename(t.cwd),
      repo: basename(t.cwd),
      terminals: 0,
      agents: 0,
      cpu: 0,
      memory: 0,
    }
    group.terminals++
    if (t.agent) group.agents++
    groups.set(t.worktreeId, group)
  }
  for (const [pid, row] of rows) {
    const t = terminals.find((t) => t.alive && t.pid === pid) ?? owner(pid, rows, terminals, process.getuid?.())
    const group = t?.worktreeId ? groups.get(t.worktreeId) : undefined
    if (group) {
      group.cpu += row.cpu
      group.memory += row.memory
    }
    if (t || pid === process.pid) {
      orca.cpu += row.cpu
      orca.memory += row.memory
    }
  }
  if (!rows.has(process.pid)) orca.memory += process.memoryUsage().rss
  return {
    memory: { total, used, percent: (100 * used) / total },
    cores: cpus().length,
    orca,
    worktrees: [...groups.values()],
  }
}
export function localMachine(
  terminals: () => Promise<Terminal[]>,
  read: typeof inspect = inspect,
  signal: (pid: number, signal: 'SIGTERM') => void = process.kill,
): BoundPort<OrcaDeps['machine']> {
  const cli = localCliUpdates()
  let proofs = new Map<string, string>()
  const scan = async () => {
    const current = await terminals()
    return listeners(await read(), current)
  }
  const refused = {
    state: 'refused',
    reason: 'Could not verify the listener. Refresh the port list and try again.',
  } as const
  return {
    resources: async () => resources(await terminals()),
    ports: async () => {
      try {
        const list = await scan()
        proofs = list.proofs
        return { ports: list.ports }
      } catch {
        proofs.clear()
        return { ports: [], unavailable: 'Could not read the open ports. Check access on this device.' }
      }
    },
    stopPort: async (_, { pid, port }) => {
      const id = pid + ':' + port
      const proof = proofs.get(id)
      if (!proof) return refused
      proofs.delete(id)
      try {
        const current = await scan()
        if (current.proofs.get(id) !== proof || current.ports.some((p) => p.port === port && p.pid !== pid))
          return refused
        signal(pid, 'SIGTERM')
        for (let i = 0; i < 5; i++) {
          await delay(100)
          if (!(await scan()).ports.some((p) => p.id === id)) return { state: 'stopped' }
        }
      } catch {
        return refused
      }
      return refused
    },
    updates: cli.updates,
    runUpdate: (_conn, agent) => cli.runUpdate(agent),
  }
}
