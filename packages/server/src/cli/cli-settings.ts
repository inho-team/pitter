import {
  ASSISTANT_ID,
  AssistantPatch,
  AwakeSetting,
  DraftEdit,
  MemberPatch,
  ProjectDefaults,
  TeamPatch,
  type ProjectScope,
} from '@pitter/protocol'
import type { Hono } from 'hono'
import * as z from 'zod'
import type { AwakeState, LogChunk, LogRequest } from '@pitter/protocol'
import type { CliServices } from './cli-access.js'

import { draftKeys } from '../hosts/templates.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { ProjectDefaultsStore } from '../projects/project-defaults.js'

type Services = Pick<CliServices, 'teams' | 'approvals'> & {
  hosts: Pick<HostsService, 'templates'> & {
    worktrees(host: string): Promise<{
      repos: { id: string; name: string; hidden?: boolean }[]
      worktrees: { id: string; repoId: string; displayName?: string }[]
    }>
  }
  projects?: Pick<ProjectDefaultsStore, 'read' | 'replace'> | undefined
  awake?: { get(): AwakeState; set(input: AwakeSetting): AwakeState } | undefined
  logs?: { read(input: LogRequest): Promise<LogChunk> } | undefined
}

const id = z.string().min(1).max(256)
const target = z.union([
  z.strictObject({ kind: z.enum(['bot', 'team']), id }),
  z.strictObject({ kind: z.literal('project'), host: id, id }),
  z.strictObject({ kind: z.literal('awake') }),
])
const patch = z.record(z.string(), z.unknown()).refine((v) => Object.keys(v).length > 0)
const request = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('list') }),
  z.strictObject({ op: z.literal('logs') }),
  z.strictObject({ op: z.literal('template'), edit: DraftEdit.omit({ approved: true }) }),
  z.strictObject({ op: z.literal('show'), target }),
  z.strictObject({ op: z.literal('update'), target, patch }),
])
type Target = z.infer<typeof target>
type Change = z.infer<typeof patch>
class Refused extends Error {}

function directory({ teams }: Services) {
  const { members, teams: groups } = teams.snapshot()
  const brief = ({ id, name }: { id: string; name: string }) => ({ id, name })
  return { bots: members.map(brief), teams: groups.map(brief) }
}

function personal(s: Services, t: Extract<Target, { kind: 'bot' | 'team' }>) {
  const { members, teams, assistantBot } = s.teams.snapshot()
  if (t.kind === 'team') return teams.find((g) => g.id === t.id)
  if (t.id === ASSISTANT_ID) return assistantBot
  const member = members.find((m) => m.id === t.id)
  if (!member) return
  const { session: _session, works: _works, ...fields } = member
  return { ...fields, teamIds: teams.filter((g) => g.memberIds.includes(t.id)).map((g) => g.id) }
}

function editor(s: Services, t: Extract<Target, { kind: 'bot' | 'team' }>, input: Change) {
  if (t.kind === 'team') {
    const change = TeamPatch.parse(input)
    return { change, save: () => s.teams.patchTeam(t.id, change) }
  }
  if (t.id === ASSISTANT_ID) {
    const change = AssistantPatch.parse(input)
    return { change, save: () => s.teams.patchAssistant(change) }
  }
  const change = MemberPatch.parse(input)
  return { change, save: () => s.teams.patchMember(t.id, change) }
}

const fields: Record<string, string> = {
  style: 'Length',
  tone: 'Tone',
  whenStuck: 'When stuck',
  reporting: 'Report length',
  workStyle: 'Work style',
  traits: 'Traits',
  instructions: 'Instructions',
  name: 'Name',
  role: 'Role',
  model: 'Model',
  engine: 'Agent',
  effort: 'Reasoning effort',
  personality: 'Response style',
  teamIds: 'Teams',
  memberIds: 'Members',
  leadId: 'Team lead',
  teamId: 'Team',
  language: 'Language',
  limit: 'Concurrent tasks',
  mode: 'Keep awake',
  screen: 'Keep display on',
  access: 'Permissions',
  owns: 'Responsibilities',
  color: 'Color',
  workflow: 'Workflow',
  worktreeId: 'Work folder',
  promptProfile: 'Instruction profile',
  defaultSpace: 'Default folder',
  pickUp: 'Task selection',
  autoStartTickets: 'Start tickets automatically',
}
function label(value: string) {
  return value.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, (char) =>
    char === '\n' ? '\n    ' : '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'),
  )
}

type Directory = ReturnType<typeof directory>
function namesFor(key: string, people?: Directory, folders?: Directory['teams']) {
  switch (key) {
    case 'memberIds':
    case 'leadId':
      return people?.bots
    case 'teamId':
    case 'teamIds':
      return people?.teams
    case 'worktreeId':
      return folders
    default:
      return
  }
}
function preview(before: object, change: Change, people?: Directory, folders?: Directory['teams']) {
  const current = new Map(Object.entries(before))
  const show = (v: unknown, key: string): string => {
    if (v == null) return 'Default'
    if (typeof v === 'boolean') return v ? 'On' : 'Off'
    if (Array.isArray(v)) return v.map((item) => show(item, key)).join(', ') || 'None'
    if (typeof v === 'object')
      return Object.entries(v)
        .map(([k, value]) => (fields[k] ?? k) + ' · ' + show(value, k))
        .join('\n')
    const names = namesFor(key, people, folders)
    if (names) {
      const row = names.find((item) => item.id === v)
      if (!row) throw new Error()
      return label(row.name)
    }
    return label(String(v)) || 'None'
  }
  return Object.entries(change)
    .map(([key, value]) =>
      [fields[key] ?? key, 'Current · ' + show(current.get(key), key), 'Proposed · ' + show(value, key)].join('\n'),
    )
    .join('\n\n')
}

function gate(s: Services, signal: AbortSignal) {
  return async (summary: string, target: string, impact: string, inspect?: () => unknown) => {
    const decision = await s.approvals?.wait({
      operation: 'settings.change',
      summary,
      target,
      impact,
      signal,
      ...(inspect ? { inspect } : {}),
    })
    if (decision !== 'approved' || signal.aborted) throw new Refused()
  }
}
type Ask = ReturnType<typeof gate>

async function project(s: Services, scope: ProjectScope, change: Change | undefined, ask: Ask, signal: AbortSignal) {
  if (!s.projects) throw new Error()
  const current = await s.projects.read(scope)
  if (!change) return current
  if (Object.keys(change).some((key) => !Object.hasOwn(ProjectDefaults.shape, key))) throw new Error()
  const next = ProjectDefaults.parse(
    Object.fromEntries(Object.entries({ ...current, ...change }).filter(([, v]) => v !== null)),
  )
  const { repos, worktrees } = await s.hosts.worktrees(scope.hostId)
  const repo = repos.find((r) => r.id === scope.projectId && !r.hidden)
  if (!repo) throw new Error()
  await ask(
    'Change project defaults',
    label(repo.name),
    preview(
      current,
      change,
      directory(s),
      worktrees.filter((w) => w.repoId === repo.id).map((w) => ({ id: w.id, name: w.displayName ?? repo.name })),
    ),
    () => directory(s),
  )
  await s.projects.replace(scope, next, current, signal)
  return next
}

async function perform(s: Services, input: z.infer<typeof request>, signal: AbortSignal) {
  const ask = gate(s, signal)
  if (input.op === 'list') return directory(s)
  if (input.op === 'logs') {
    if (!s.logs) throw new Error()
    await ask(
      'Share recent app logs',
      'This computer',
      'Share up to 100 recent app log lines with this chat. They may contain private information.',
    )
    return (await s.logs.read({ source: { kind: 'app' } })).lines.slice(-100)
  }
  if (input.op === 'template') return template(s, input.edit, ask, signal)
  return applyTarget(s, input, signal, ask)
}

async function template(s: Services, e: Omit<DraftEdit, 'approved'>, ask: Ask, signal: AbortSignal) {
  const key = async () => (await draftKeys(s.hosts, e.target))[e.scope]
  const initial = await key()
  if (!initial) throw new Error()
  const layers = await s.hosts.templates(e.target)
  if (JSON.stringify(layers[e.scope]?.[e.name] ?? null) !== JSON.stringify(e.previous)) throw new Refused()
  const scope = { personal: 'Personal', workspace: 'Group', project: 'Project' }[e.scope]
  const names = {
    task_request: 'Task request',
    completion_report: 'Completion report',
    pr_body: 'Pull request',
    handoff: 'Handoff',
    brief_share: 'Brief',
    structured_report: 'Structured report',
    starter_autonomy: 'Independent work',
    starter_checkpoint: 'Checkpoints',
  }
  let location = ''
  if ('host' in e.target) {
    const target = e.target
    const { repos, worktrees } = await s.hosts.worktrees(target.host)
    const repoId = 'project' in target ? target.project : worktrees.find((w) => w.id === target.worktree)?.repoId
    const repo = repos.find((r) => r.id === repoId && !r.hidden)
    if (!repo) throw new Error()
    location = ' · ' + label(repo.name)
  }
  await ask(
    e.draft ? 'Change a draft' : 'Reset a draft',
    scope + ' · ' + names[e.name] + location,
    preview(
      { instructions: e.previous?.body, language: e.previous?.language, style: e.previous?.style },
      { instructions: e.draft?.body, language: e.draft?.language, style: e.draft?.style },
    ),
  )
  if ((await key()) !== initial || signal.aborted) throw new Refused()
  return s.hosts.templates(e.target, { ...e, approved: true })
}

async function applyTarget(
  s: Services,
  input: Extract<z.infer<typeof request>, { op: 'show' | 'update' }>,
  signal: AbortSignal,
  ask: Ask,
) {
  const t = input.target
  const change = input.op === 'update' ? input.patch : undefined
  if (t.kind === 'project') return project(s, { hostId: t.host, projectId: t.id }, change, ask, signal)
  if (t.kind === 'awake') {
    if (!s.awake) throw new Error()
    const read = () => {
      const { mode, screen } = s.awake!.get()
      return { mode, screen }
    }
    const current = read()
    if (!change) return current
    const next = AwakeSetting.parse({ ...current, ...change })
    await ask('Change sleep prevention', 'This computer', preview(current, change), read)
    if (JSON.stringify(read()) !== JSON.stringify(current)) throw new Refused()
    return s.awake.set(next)
  }
  const read = () => personal(s, t)
  const current = read()
  if (!current) throw new Error()
  if (!change) return current
  const edit = editor(s, t, change)
  await ask(
    t.kind === 'team' ? 'Change team settings' : 'Change bot settings',
    label(current.name),
    preview(current, edit.change, directory(s)),
    () => [read(), directory(s)],
  )
  if (JSON.stringify(read()) !== JSON.stringify(current)) throw new Refused()
  edit.save()
  return read()
}

export function mountCliSettings(app: Hono, s: Services) {
  app.post('/settings', async (c) => {
    c.header('Cache-Control', 'no-store')
    try {
      const input = request.parse(await c.req.json())
      return c.json({ result: await perform(s, input, c.req.raw.signal) })
    } catch (e) {
      if (e instanceof Refused)
        return c.json(
          {
            code: 'forbidden',
            message: 'Approval was denied, expired or the settings changed. Read the settings again.',
          },
          403,
        )
      return c.json({ code: 'bad_request', message: 'Check the target and setting values.' }, 400)
    }
  })
}
