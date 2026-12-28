import { isPendingAsk, type AgentItem, type AgentSummary, type Alert, type TreeRepo } from '@pitter/protocol'
import { maskPreview } from './push-content.js'

/** Reuse the host tree poll. Never send repo roots or worktree IDs as display text. */
export class AlertProjects {
  private hosts = new Map<string, Map<string, { project: string; branch: string }>>()
  observe(host: string, tree: TreeRepo[]) {
    const entries = new Map<string, { project: string; branch: string }>()
    for (const repo of tree)
      if (repo.kind !== 'krill')
        for (const work of repo.worktrees) entries.set(work.id, { project: repo.name, branch: work.branch })
    this.hosts.set(host, entries)
  }
  keep(ids: Set<string>) {
    for (const id of this.hosts.keys()) if (!ids.has(id)) this.hosts.delete(id)
  }
  get(s: AgentSummary) {
    return this.hosts.get(s.hostId)?.get(s.worktreeId)
  }
}

export function sessionContext(
  s: AgentSummary,
  kind: 'needsYou' | 'workDone',
  items: AgentItem[],
  project?: { project: string; branch: string },
): Partial<Alert> {
  const waiting = kind === 'needsYou'
  const item = waiting
    ? items.find((i) => !i.historical && isPendingAsk(i))
    : items.findLast((i) => i.kind === 'assistant')
  const turnId = !waiting && (item?.turnId ?? item?.id)
  // Attention alone cannot distinguish an approval from a question. Never preview a tool request.
  const preview = waiting ? item?.ask?.questions[0]?.text : s.lastMessage || s.title
  return {
    worktreeId: s.worktreeId,
    ...(waiting && item?.ask ? { askId: item.id, revision: item.revision } : {}),
    ...(turnId ? { turnId } : {}),
    context: {
      ...project,
      agent: maskPreview(s.agent),
      ...(s.model ? { model: maskPreview(s.model) } : {}),
      ...(!project ? { title: maskPreview(s.title) } : {}),
      ...(preview ? { summary: maskPreview(preview, true) } : {}),
    },
  }
}
