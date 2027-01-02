import { mockSchedule, mockCalendar } from '../mock-schedule.js'
import { ApiFailure, type PitterClient } from '../client.js'
import { unrunnable, workflowTemplate, type Workflow, type WorkflowRun } from '@pitter/protocol'
import { type MockContext } from './context.js'
import { mockTaskBoard } from './task-board.js'

export function plansApi(
  ctx: MockContext,
): Pick<PitterClient, 'workflows' | 'calendar' | 'schedule' | 'notes' | 'sendToAgent' | 'tickets'> {
  return {
    workflows: {
      list: async () => ctx.flows,
      remove: async (id) => ctx.flowSnap({ ...ctx.flows, workflows: ctx.flows.workflows.filter((w) => w.id !== id) }),
      ensure: async (scope, ownerId, process) => {
        if (!process && ctx.flows.workflows.some((w) => !w.process && w.scope === scope && w.ownerId === ownerId))
          return ctx.flows
        const team = ctx.teams.teams.find((x) => x.id === ownerId)
        const ids = scope === 'team' ? (team?.memberIds ?? []) : [ownerId]
        const people = ids.flatMap((id) => ctx.teams.members.filter((m) => m.id === id))
        const wf: Workflow = {
          id: `wf-${++ctx.n}`,
          scope,
          ownerId,
          on: false,
          updatedAt: Date.now(),
          ...(process
            ? { ...process, process: true }
            : workflowTemplate(scope, scope === 'team' ? (team?.workflow ?? 'blank') : 'routine', people)),
        }
        return ctx.flowSnap({ ...ctx.flows, workflows: [...ctx.flows.workflows, wf] })
      },
      save: async (id, input) =>
        ctx.flowSnap({
          ...ctx.flows,
          workflows: ctx.flows.workflows.map((w) =>
            w.id === id ? { ...w, ...input, on: w.on && unrunnable(input).length === 0, updatedAt: Date.now() } : w,
          ),
        }),
      setOn: async (id, on) => {
        const bad = unrunnable(ctx.flows.workflows.find((w) => w.id === id) ?? { nodes: [] })
        if (on && bad.length)
          throw new ApiFailure({
            code: 'bad_request',
            message: `아직 실행할 수 없는 노드가 있다: ${bad.map((x) => `${x.id}(${x.kind})`).join(', ')}`,
          })
        return ctx.flowSnap({
          ...ctx.flows,
          workflows: ctx.flows.workflows.map((w) => (w.id === id ? { ...w, on } : w)),
        })
      },
      run: async (id) => {
        const wf = ctx.flows.workflows.find((w) => w.id === id)!
        const number = Math.max(0, ...ctx.flows.runs.filter((r) => r.workflowId === id).map((r) => r.number)) + 1
        const first = wf.nodes[0]?.id
        const run: WorkflowRun = {
          id: `run-${++ctx.n}`,
          workflowId: id,
          number,
          trigger: 'Manual run',
          ticketId: null,
          status: 'running',
          steps: first ? { [first]: 'done' } : {},
          startedAt: Date.now(),
        }
        return ctx.flowSnap({ ...ctx.flows, runs: [...ctx.flows.runs, run] })
      },
      decide: async (runId, option) =>
        ctx.patchRun(runId, (r) => {
          const { need, ...rest } = r
          return {
            ...rest,
            status: 'done',
            steps: { ...r.steps, ...(need ? { [need.nodeId]: 'done' } : {}) },
            trigger: `${r.trigger} · ${option}`,
          }
        }),
      cancel: async (runId) =>
        ctx.patchRun(runId, (r) => {
          const { need: _n, ...rest } = r
          return { ...rest, status: 'canceled', endedAt: Date.now() }
        }),
    },
    calendar: mockCalendar(),
    schedule: mockSchedule(),
    notes: {
      create: async (input) =>
        ctx.noteSnap([
          ...ctx.notes,
          { ...input, id: `n${ctx.notes.length}-${Date.now()}`, state: 'draft', createdAt: Date.now() },
        ]),
      edit: async (id, text) =>
        ctx.noteSnap(ctx.notes.map((x) => (x.id === id ? { ...x, text, state: 'draft' as const } : x))),
      delete: async (id) => ctx.noteSnap(ctx.notes.filter((x) => x.id !== id)),
    },
    sendToAgent: async (_h, a) => {
      ctx.noteSnap(ctx.notes.map((x) => (a.notes.some((s) => s.id === x.id) ? { ...x, state: 'sent' as const } : x)))
      return { sessionId: 'sessionId' in a.to ? a.to.sessionId : 's1' }
    },
    tickets: {
      ...mockTaskBoard(),
      comment: async (id, body) => {
        const updatedAt = Date.now()
        ctx.tickets = ctx.tickets.map((t) =>
          t.id === id
            ? {
                ...t,
                updatedAt,
                comments: [
                  ...(t.comments ?? []),
                  { id: String(updatedAt), body, authorName: 'Pitter', createdAt: updatedAt },
                ],
              }
            : t,
        )
        return ctx.ticketSnap()
      },
      start: async (id) => {
        ctx.tickets = ctx.tickets.map((t) => (t.id === id ? { ...t, status: 'progress', updatedAt: Date.now() } : t))
        return ctx.ticketSnap()
      },
      list: async () => ({ tickets: ctx.tickets }),
      create: async (input) => {
        const at = Date.now()
        const status = input.status ?? 'todo'
        ctx.tickets = [
          ...ctx.tickets,
          {
            id: `k${ctx.ticketNo}`,
            number: ctx.ticketNo++,
            roomId:
              input.roomId ??
              (ctx.chat?.demo && !input.source && !input.teamId ? ctx.channels.rooms[0]?.id : undefined),
            teamId: input.teamId,
            source: input.source,
            title: input.title,
            body: input.body ?? '',
            tag: input.tag ?? '',
            status,
            assigneeId: input.assigneeId ?? null,
            link: input.link ?? '',
            order: ctx.tickets.filter((t) => t.status === status).length,
            createdAt: at,
            updatedAt: at,
          },
        ]
        return ctx.ticketSnap()
      },
      patch: async (id, p) => {
        ctx.tickets = ctx.tickets.map((t) => (t.id === id ? { ...t, ...p, updatedAt: Date.now() } : t))
        return ctx.ticketSnap()
      },
      delete: async (id) => {
        ctx.tickets = ctx.tickets.filter((t) => t.id !== id)
        return ctx.ticketSnap()
      },
    },
  }
}
