import type { AgentItem, Workflow, WorkflowRun } from '@pitter/protocol'
import { relativePath } from '../terminal/terminal-files.js'

export type Step = {
  id: string
  label: string
  status: 'pending' | 'running' | 'done' | 'failed' | 'stopped' | 'skipped'
  durationMs?: number
  lines?: string[]
}
export type Artifact = { id: string; label: string; stepId?: string; path?: string; href?: string; meta?: string }
export type RunState = Exclude<Step['status'], 'pending' | 'skipped'> | 'paused' | 'queued' | 'needs-approval'

export function workflowSteps(run: WorkflowRun, flow: Workflow): Step[] {
  return flow.nodes.map(({ id, title }) => {
    const state = run.steps[id]
    return { id, label: title, status: state === 'waiting' || !state ? 'pending' : state }
  })
}

function toolSteps(items: readonly AgentItem[], calls: Map<string, string>) {
  const started = new Map<string, number>()
  const steps = new Map<string, Step>()
  for (const item of items) {
    if (item.kind !== 'tool' || !item.tool) continue
    const tool = item.tool
    const status = tool.state === 'completed' ? 'done' : tool.state === 'interrupted' ? 'stopped' : tool.state
    const step: Step = { id: item.id, label: tool.name, status }
    if (status === 'running' && tool.output) step.lines = tool.output.slice(-2000).split(/\r?\n/).slice(-8)
    if (status === 'running' && item.observedAt !== undefined && !started.has(item.id))
      started.set(item.id, item.observedAt)
    const start = started.get(item.id)
    if (status !== 'running' && start !== undefined && item.observedAt !== undefined && item.observedAt >= start)
      step.durationMs = item.observedAt - start
    steps.set(item.id, step)
    calls.set(item.id, item.id)
    for (const edit of item.activity?.edits ?? []) if (edit.callId) calls.set(edit.callId, item.id)
  }
  return [...steps.values()]
}

function outputs(items: readonly AgentItem[], calls: Map<string, string>) {
  const artifacts = new Map<string, Artifact>()
  for (const item of items) {
    const tool = item.kind === 'tool' && item.tool
    for (const edit of item.activity?.edits ?? []) {
      const stepId = tool ? item.id : calls.get(edit.owner ?? edit.callId ?? '')
      const id = 'file:' + edit.path
      if (edit.owner && artifacts.get(id)?.stepId === stepId && stepId) continue
      const path = edit.deleted ? undefined : relativePath(edit.path, {})
      artifacts.set(id, {
        id,
        label: edit.path,
        meta: '+' + edit.added + ' −' + edit.removed,
        ...(path && { path }),
        ...(stepId && { stepId }),
      })
    }
    collectLinks(item, artifacts)
  }
  return [...artifacts.values()]
}

export function runCardModel(items: readonly AgentItem[], working: boolean) {
  const current = items.filter((i) => !i.historical)
  const calls = new Map<string, string>()
  const steps = toolSteps(current, calls)
  const approval = current.some((i) => i.kind === 'approval' && i.approval?.state === 'pending')
  const result = current.findLast((i) => i.kind === 'turn')?.label
  const status: RunState = approval
    ? 'needs-approval'
    : working
      ? 'running'
      : result === 'failed'
        ? 'failed'
        : result === 'interrupted'
          ? 'stopped'
          : result === 'completed'
            ? 'done'
            : 'queued'
  return { steps, artifacts: outputs(current, calls), status }
}

function collectLinks(item: AgentItem, artifacts: Map<string, Artifact>) {
  const tool = item.kind === 'tool' && item.tool
  for (const link of item.activity?.opened ?? []) {
    if (!/^https?:\/\//i.test(link.url)) continue
    const id = 'link:' + link.url
    if (!tool && artifacts.has(id)) continue
    artifacts.set(id, {
      id,
      label: (link.provider === 'github' ? 'PR #' : 'MR !') + link.number,
      href: link.url,
      ...(tool && { stepId: item.id }),
    })
  }
}
