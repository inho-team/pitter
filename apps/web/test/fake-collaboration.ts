import { emptyChannels, applyChannelAction } from '@pitter/protocol'
import { mockPersonal } from '../src/api/mock-personal.js'
import type { TeamsSnapshot, ReviewNote, SendToAgent, TicketsSnapshot, WorkflowsSnapshot } from '@pitter/protocol'
import { DEFAULT_PERSONALITY, workflowTemplate } from '@pitter/protocol'
import { type PitterClient } from '../src/api/client.js'

export function fakeCollaboration() {
  const teamCalls: string[] = []
  const teams: TeamsSnapshot = { teams: [], members: [] }
  let nextId = 0
  const snap = (call?: string): TeamsSnapshot => {
    if (call) teamCalls.push(call)
    return { teams: [...teams.teams], members: [...teams.members] }
  }
  const ticketCalls: string[] = []
  const workflowCalls: string[] = []
  const workflows: WorkflowsSnapshot = { workflows: [], runs: [] }
  const workflowFail: { error?: Error } = {}
  const wsnap = async (): Promise<WorkflowsSnapshot> => {
    if (workflowFail.error) throw workflowFail.error
    return { workflows: [...workflows.workflows], runs: [...workflows.runs] }
  }
  const review: { notes: ReviewNote[]; sent: ({ hostId: string } & SendToAgent)[]; fail?: Error } = {
    notes: [],
    sent: [],
  }
  const tickets: TicketsSnapshot = { tickets: [] }
  const tsnap = (): TicketsSnapshot => ({ tickets: [...tickets.tickets] })
  const channels = emptyChannels()
  const api = {
    channels: {
      skills: async () => [{ name: 'video-qa', description: '영상 품질 검수' }],
      list: async (rev) => (rev === channels.revision ? null : structuredClone(channels)),
      act: async (a) => {
        applyChannelAction(channels, a, teams.members, teams.teams)
        return structuredClone(channels)
      },
    },
    teams: {
      list: async () => snap(),
      personal: mockPersonal(),
      createTeam: async (input) => {
        teamCalls.push(`createTeam:${JSON.stringify(input)}`)
        teams.teams.push({
          id: `t${++nextId}`,
          owns: '',
          memberIds: [],
          leadId: null,
          defaultSpace: null,
          pickUp: 'label',
          workflow: 'review',
          createdAt: nextId,
          ...input,
        })
        return snap()
      },
      patchTeam: async (id, p) => {
        teamCalls.push(`patchTeam:${id}:${JSON.stringify(p)}`)
        teams.teams = teams.teams.map((t) => (t.id === id ? { ...t, ...p } : t))
        return snap()
      },
      deleteTeam: async (id) => {
        teamCalls.push(`deleteTeam:${id}`)
        teams.teams = teams.teams.filter((t) => t.id !== id)
        return snap()
      },
      createMember: async (input) => {
        teamCalls.push(`createMember:${JSON.stringify(input)}`)
        const { teamIds, model, ...rest } = input
        const id = `m${++nextId}`
        teams.members.push({
          id,
          color: '#D0694A',
          role: '',
          personality: DEFAULT_PERSONALITY,
          instructions: '',
          createdAt: nextId,
          ...rest,
          ...(model ? { model } : {}),
        })
        for (const t of teams.teams) if (teamIds?.includes(t.id)) t.memberIds = [...t.memberIds, id]
        return snap()
      },
      patchMember: async (id, p) => {
        teamCalls.push(`patchMember:${id}:${JSON.stringify(p)}`)
        const { teamIds: _t, personality, model, ...rest } = p
        teams.members = teams.members.map((m) =>
          m.id === id
            ? { ...m, ...rest, ...(model ? { model } : {}), personality: { ...m.personality, ...personality } }
            : m,
        )
        return snap()
      },
      patchAssistant: async (p) => snap(`patchAssistant:${JSON.stringify(p)}`),
      renewAssistant: async () => snap('renewAssistant'),
      deleteMember: async (id) => {
        teamCalls.push(`deleteMember:${id}`)
        teams.members = teams.members.filter((m) => m.id !== id)
        return snap()
      },
    },
    notes: {
      create: async (input) => {
        if (review.fail) throw review.fail
        review.notes.push({ ...input, id: `note-${++nextId}`, state: 'draft', createdAt: nextId })
        return { notes: [...review.notes] }
      },
      edit: async (id, text) => {
        review.notes = review.notes.map((n) => (n.id === id ? { ...n, text, state: 'draft' as const } : n))
        return { notes: [...review.notes] }
      },
      delete: async (id) => {
        review.notes = review.notes.filter((n) => n.id !== id)
        return { notes: [...review.notes] }
      },
    },
    sendToAgent: async (hostId, a) => {
      review.sent.push({ hostId, ...a })
      if (review.fail) throw review.fail
      return { sessionId: 'sessionId' in a.to ? a.to.sessionId : 'sess-new' }
    },
    tickets: {
      comment: async (id, body) => addComment(tickets, id, body),
      start: async (id) => {
        ticketCalls.push('startTicket:' + id)
        return tsnap()
      },
      list: async () => tsnap(),
      create: async (input) => {
        ticketCalls.push(`createTicket:${JSON.stringify(input)}`)
        const n = Math.max(0, ...tickets.tickets.map((t) => t.number)) + 1
        tickets.tickets.push({
          id: `ticket-${++nextId}`,
          number: n,
          body: '',
          tag: '',
          status: 'todo',
          assigneeId: null,
          link: '',
          order: n,
          createdAt: nextId,
          updatedAt: nextId,
          ...input,
        })
        return tsnap()
      },
      patch: async (id, p) => {
        ticketCalls.push(`patchTicket:${id}:${JSON.stringify(p)}`)
        tickets.tickets = tickets.tickets.map((t) => (t.id === id ? { ...t, ...p } : t))
        return tsnap()
      },
      delete: async (id) => {
        ticketCalls.push(`deleteTicket:${id}`)
        tickets.tickets = tickets.tickets.filter((t) => t.id !== id)
        return tsnap()
      },
    },
    workflows: {
      list: async () => wsnap(),
      remove: async (id) => {
        workflows.workflows = workflows.workflows.filter((w) => w.id !== id)
        return wsnap()
      },
      ensure: async (scope, ownerId, process) => {
        workflowCalls.push(`ensure:${scope}:${ownerId}`)
        if (process || !workflows.workflows.some((w) => !w.process && w.scope === scope && w.ownerId === ownerId))
          workflows.workflows.push({
            id: `wf-${++nextId}`,
            scope,
            ownerId,
            on: false,
            updatedAt: nextId,
            ...(process
              ? { ...process, process: true }
              : workflowTemplate(scope, scope === 'team' ? 'release' : 'routine', [])),
          })
        return wsnap()
      },
      save: async (id, input) => {
        workflowCalls.push(`save:${id}`)
        workflows.workflows = workflows.workflows.map((w) => (w.id === id ? { ...w, ...input } : w))
        return wsnap()
      },
      setOn: async (id, on) => {
        workflowCalls.push(`on:${id}:${on}`)
        const r = await wsnap()
        workflows.workflows = workflows.workflows.map((w) => (w.id === id ? { ...w, on } : w))
        return { ...r, workflows: [...workflows.workflows] }
      },
      run: async (id) => {
        workflowCalls.push(`run:${id}`)
        return wsnap()
      },
      decide: async (runId, option) => {
        workflowCalls.push(`decide:${runId}:${option}`)
        return wsnap()
      },
      cancel: async (runId) => {
        workflowCalls.push(`cancel:${runId}`)
        return wsnap()
      },
    },
  } satisfies Partial<PitterClient>
  return { api, controls: { review, teams, teamCalls, tickets, ticketCalls, workflows, workflowCalls, workflowFail } }
}

function addComment(tickets: TicketsSnapshot, id: string, body: string) {
  const updatedAt = Date.now()
  tickets.tickets = tickets.tickets.map((t) =>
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
  return { tickets: [...tickets.tickets] }
}
