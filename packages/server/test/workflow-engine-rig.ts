import { Approvals } from '../src/shared/approvals.js'
import { tempStore } from './temp-store.js'
import type {
  AgentStatus,
  Member,
  SessionBinding,
  Team,
  Ticket,
  TicketPatch,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
} from '@pitter/protocol'
import { vi } from 'vitest'
import { WorkflowEngine, type AgentPort, type TicketEvent, type VideoPort } from '../src/workflows/workflow-engine.js'
import { WorkflowsService } from '../src/workflows/workflows.js'

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

function member(id: string, session?: Member['session']): Member {
  return {
    id,
    name: id,
    color: '#D0694A',
    role: '',
    engine: 'claude',
    personality: { tone: 'polite', reporting: 'brief', whenStuck: 'ask', workStyle: 35, traits: [] },
    instructions: '',
    createdAt: 0,
    ...(session ? { session } : {}),
  }
}

function team(over: Partial<Team> = {}): Team {
  return {
    id: 't1',
    // The same as the default label of tickets (a team takes tickets by label).
    name: 'Bug',
    color: 'purple',
    owns: '',
    memberIds: ['m1', 'm2'],
    leadId: null,
    defaultSpace: { hostId: 'h', worktreeId: 'wt' },
    pickUp: 'label',
    workflow: 'blank',
    createdAt: 0,
    ...over,
  }
}

const n = (id: string, kind: WorkflowNode['kind'], config: Record<string, unknown> = {}): WorkflowNode => ({
  id,
  kind,
  title: id,
  sub: '',
  x: 0,
  y: 0,
  config,
})
const e = (from: string, to: string, label?: string): WorkflowEdge => ({
  id: `${from}-${to}`,
  from,
  to,
  ...(label ? { label } : {}),
})

function rig(
  opts: {
    agents?: AgentPort
    read?: AgentPort['read']
    leases?: Pick<ConstructorParameters<typeof WorkflowEngine>[0], 'store' | 'detached'>
    teams?: Team[]
    members?: Member[]
    work?: ConstructorParameters<typeof WorkflowEngine>[0]['work']
    allowance?: ConstructorParameters<typeof WorkflowEngine>[0]['allowance']
    comment?: (id: string, body: string, author: string) => unknown
    video?: VideoPort
  } = {},
) {
  const store = tempStore()
  const teams = opts.teams ?? [team()]
  const members = opts.members ?? [member('m1'), member('m2')]
  let ids = 0
  const workflows = new WorkflowsService(
    store,
    { team: () => ({ workflow: 'blank', memberIds: [] }), member: () => ({}), people: () => [] },
    () => 0,
    () => `w${++ids}`,
  )
  const tickets = new Map<string, Ticket>()
  const patches: [string, TicketPatch, string | undefined][] = []
  const statuses = new Map<string, AgentStatus>()
  const sent: { member: string; ref: unknown; text: string; open?: SessionBinding | undefined }[] = []
  const worktree = vi.fn((): string | undefined => 'wt')
  const agents: AgentPort = {
    worktree,
    ...(opts.read ? { read: opts.read } : {}),
    dispatch: async (m, ref, text, open) => {
      sent.push({ member: m.id, ref, text, ...(open ? { open } : {}) })
      return open ?? { hostId: 'h', worktreeId: ref?.worktreeId ?? 'w', sessionId: `s-${m.id}` }
    },
    status: (h, s) => statuses.get(s),
  }
  const notices: string[] = []
  const requests: string[] = []
  const approvals = new Approvals(
    (id) => requests.push(id),
    async () => ({ head: 'initial' }),
  )
  const post = vi.fn(async () => new Response('{}', { status: 200 }))
  const approve = async () => {
    const id = requests.at(-1)!
    const { token, digest } = approvals.preview(id, 'phone')!
    await approvals.decide(id, 'phone', { token: token!, digest, decision: 'approve' })
    await flush()
  }
  const engine = new WorkflowEngine({
    ...opts.leases,
    approvals,
    workflows,
    tickets: {
      ...(opts.comment ? { comment: opts.comment } : {}),
      find: (id) => tickets.get(id),
      patch: (id, p, by) => {
        patches.push([id, p, by])
        const t = tickets.get(id)!
        tickets.set(id, { ...t, ...p } as Ticket)
      },
    },
    teams: { snapshot: () => ({ teams, members }) },
    agents: opts.agents ?? agents,
    ...(opts.work ? { work: opts.work } : {}),
    ...(opts.allowance ? { allowance: opts.allowance } : {}),
    ...(opts.video ? { video: opts.video } : {}),
    newId: () => `r${++ids}`,
    now: () => Date.now(),
    fetch: post as typeof fetch,
    log: () => {},
  })
  workflows.on('notice', (t: string) => notices.push(t))
  const add = (nodes: WorkflowNode[], edges: WorkflowEdge[], scope: Workflow['scope'] = 'team', ownerId = 't1') => {
    const snap = workflows.ensure(scope, ownerId)
    const wf = snap.workflows.find((w) => w.ownerId === ownerId)!
    workflows.save(wf.id, { name: 'x', nodes, edges })
    workflows.setOn(wf.id, true)
    return wf.id
  }
  const ticket = (over: Partial<Ticket> = {}): Ticket => {
    const t: Ticket = {
      id: 'k1',
      number: 7,
      title: 'Fix login',
      body: 'details',
      tag: 'bug',
      status: 'todo',
      assigneeId: 'm1',
      link: '',
      order: 0,
      createdAt: 0,
      updatedAt: 0,
      ...over,
    }
    tickets.set(t.id, t)
    return t
  }
  const fire = (ev: TicketEvent) => engine.onTicket(ev)
  /** Makes a session work and then go idle. */
  const finish = async (sessionId: string) => {
    statuses.set(sessionId, 'working')
    engine.onAgents()
    statuses.set(sessionId, 'idle')
    engine.onAgents()
    await flush()
  }
  const runs = () => workflows.snapshot().runs
  return {
    worktree,
    requests,
    approvals,
    approve,
    post,
    engine,
    workflows,
    add,
    ticket,
    fire,
    finish,
    runs,
    sent,
    patches,
    notices,
    statuses,
    tickets,
  }
}

export { e, flush, member, n, rig, team }
