import { join } from 'node:path'
import { hostRunning } from '@pitter/daemon'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { SshTerminals } from '../connections/ssh-terminals.js'
import type { Transfers } from '../connections/transfers.js'
import { isRunning, type TaskStore } from '../tasks/task-store.js'
import type { VideoService } from '../video/video.js'
import type { WorkflowsService } from '../workflows/workflows.js'

type Sources = {
  hosts: Pick<HostsService, 'summaries'>
  watcher: Pick<AgentStatusWatcher, 'list'>
  saved: Pick<TaskStore, 'all'>
  workflows: Pick<WorkflowsService, 'snapshot'>
  ssh: Pick<SshTerminals, 'list'>
  transfers: Pick<Transfers, 'list'>
  video: Pick<VideoService, 'list'>
  terminals: { sessions(hostId: string): Promise<readonly object[]> }
  platform?: string
}

/** An agent is working on the device or waiting for an answer. */
export const agentsBusy = (watcher: Sources['watcher'], hostId: string) =>
  watcher.list(hostId).some((s) => s.status === 'working' || s.status === 'attention')

/** The same check for before the server starts: whether replacing the app would end terminals left open earlier. */
export const terminalsHeld = async (dataDir: string, platform: string = process.platform) =>
  platform === 'win32' && (await hostRunning(join(dataDir, 'terminals')))

/** Whether replacing and restarting the app now would interrupt something. */
export async function serverBusy(sources: Sources): Promise<boolean> {
  const { hosts, watcher, saved, workflows, ssh, transfers, video, terminals, platform = process.platform } = sources
  const local = hosts.summaries().filter((h) => h.isLocal)
  const working =
    local.some((h) => agentsBusy(watcher, h.id)) ||
    saved.all().some((t) => isRunning(t.state)) ||
    workflows.snapshot().runs.some((r) => r.status === 'running') ||
    ssh.list().length > 0 ||
    transfers.list().some((t) => t.state === 'waiting' || t.state === 'running') ||
    video.list().some((j) => j.status === 'queued' || j.status === 'running')
  // Terminals have their own process and continue. On Windows it runs from the app folder, so the installer has to end it.
  if (working || platform !== 'win32') return working
  const open = await Promise.all(local.map((h) => terminals.sessions(h.id)))
  return open.flat().some((s) => 'alive' in s && s.alive === true)
}
