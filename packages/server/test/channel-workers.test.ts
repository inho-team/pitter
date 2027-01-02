import { Hono } from 'hono'
import { mountChannels } from '../src/channels/channel-routes.js'
import { randomUUID } from 'node:crypto'
import { rig } from './workflow-engine-rig.js'
import { mkdtempSync, readFileSync, writeFileSync, symlinkSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CliEntry as ReadEntry, HostSummary } from '@pitter/protocol'
import { tempStore } from './temp-store.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { LocalSessions } from '../src/agents/local-session.js'
import type { LocalSessionPort } from '../src/hosts/local-session-port.js'
import { DEFAULT_PERSONALITY, type ChannelSnapshot, type CliTaskState, type Member } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { BotHomes } from '../src/channels/bot-home.js'
import { written } from '../src/channels/bot-turn.js'
import { ChannelService } from '../src/channels/channels.js'
import type { SavedTask } from '../src/storage/records.js'

const services: ChannelService[] = []
afterEach(() => {
  for (const s of services.splice(0)) s.close()
})
const bot: Member = {
  color: 'green',
  createdAt: 1,
  id: 'b1',
  name: 'Robin',
  role: 'Developer',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
}
const ref = { hostId: 'mini', worktreeId: 'r::/p/app' }

/** One bot chat. Each message has a fixed answer, and the test injects worker reports. */
function setup(
  reply: (text: string) => string,
  saved?: { data: Map<string, unknown>; tasks: SavedTask[]; log: ReadEntry[] },
  member = bot,
) {
  const log = saved?.log ?? []
  const tasks = saved?.tasks ?? []
  const disk = { data: saved?.data ?? new Map<string, unknown>() }
  const opened: { worktreeId: string; permissionMode?: string | undefined }[] = []
  const requests: string[] = []
  const replies = new Map<string, string>()
  const say = (role: 'user' | 'assistant', text: string) => log.push({ kind: 'message', role, text, shortened: false })
  const turn = (requestId: string, text: string) => {
    requests.push(requestId)
    say('user', text)
    const response = reply(text)
    replies.set(requestId, response)
    say('assistant', response)
  }
  const store = tempStore()
  const projects = new LocalProjects(store, () => {})
  const owners = new Map<string, string>()
  const sessions: LocalSessionPort = new LocalSessions({
    store,
    providers: [],
    resolve: (_, id) => projects.root(id),
  })
  sessions.ensureAutomation = async (a) => {
    opened.push(a)
    return { ...a, updatedAt: 1, title: 'Test', status: 'idle' }
  }
  sessions.submitAutomation = async (a) => {
    owners.set(a.requestId, a.sessionId)
    turn(a.requestId, a.text)
    return { sessionId: a.sessionId, status: 'submitted' }
  }
  sessions.waitAutomation = async (a) => ({
    sessionId: owners.get(a.requestId)!,
    status: 'done',
    text: replies.get(a.requestId),
  })
  const { engine, workflows } = rig({ members: [member], teams: [] })
  const service = new ChannelService({
    teams: () => [],
    members: () => [member],
    runner: engine,
    workflows,
    store: {
      getSetting: <T>(k: string, f: T) => structuredClone(disk.data.get(k) ?? f) as T,
      setSetting: (k: string, v: unknown) => void disk.data.set(k, structuredClone(v)),
    },
    hosts: { localSessions: sessions, localProjects: () => projects },
    allowed: (host) => host !== 'blocked',
    homes: {
      memory: (id: string) => 'remember-' + id,
      open: async () => ({ hostId: 'mac', worktreeId: 'home' }),
    },
    tasks: () => tasks,
    asks: (t) => t.title === 'asking task',
  })
  services.push(service)
  const now = () => service.snapshot() as ChannelSnapshot
  const task = (title = 'fix') => {
    const t: SavedTask = {
      createdAt: 1,
      updatedAt: 1,
      told: null,
      input: '',
      round: { requestId: randomUUID(), text: title, sent: true },
      id: 'tk_' + randomUUID(),
      title,
      agent: 'claude',
      state: 'working',
      owner: { hostId: 'mac', sessionId: now().sessions.at(-1)!.sessionId, chat: true },
      ...ref,
      sessionId: 'worker',
      news: null,
    }
    tasks.push(t)
    return t
  }
  const news = (t: SavedTask, state: CliTaskState, text = '') => {
    const requestId = randomUUID()
    const said = `[pitter] Report on a task.\n작업: ${t.id} ${t.title}\n${text}`
    owners.set(requestId, t.owner.sessionId!)
    turn(requestId, said)
    t.state = state
    t.news = { requestId, state, text: said, answer: null, cut: false, how: 'sent' }
  }
  const post = (text: string, dmRef: typeof ref | null = ref, threadId?: string) => {
    const id = randomUUID()
    service.act({
      kind: 'post',
      id,
      roomId: 'dm:b1',
      text,
      ...(dmRef ? { dmRef } : {}),
      ...(threadId ? { threadId } : {}),
    })
    return id
  }
  const answers = () => now().messages.flatMap((m) => (m.author ? [m.text] : []))
  return { service, now, task, news, post, answers, opened, log, tasks, disk, requests }
}
test('search returns only matching channel IDs even when the matches precede the recent page', async () => {
  const { service, now } = setup(() => '')
  now().rooms.push({ id: 'team', name: 'Planning', leadId: bot.id, participants: [{ memberId: bot.id, ref: null }] })
  for (let i = 0; i < 503; i++) {
    const id = String(i)
    now().messages.push({
      id,
      threadId: id,
      roomId: i === 0 ? 'dm:b1' : 'team',
      at: i,
      text: i < 3 ? 'Old plan' : 'new',
      author: null,
      name: '',
      targets: [],
    })
  }
  const app = new Hono()
  mountChannels(app, service)
  const recent = service.recent()
  expect(recent.messages.filter((m) => m.roomId === 'team')).toHaveLength(500)
  expect(recent.messages.some((m) => m.roomId === 'team' && m.text === 'Old plan')).toBe(false)
  const search = (query: string) =>
    app.request('/api/v1/channels/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
    })
  const found = await search(' OLD PLAN ')
  expect(found.status).toBe(200)
  expect(await found.json()).toEqual(['team'])
  expect(await (await search('missing')).json()).toEqual([])
  expect((await search(' ')).status).toBe(400)
})
test('direct questions include only this bot’s notes and recent DM exchanges without starting a worker', async () => {
  const prompts: string[] = []
  const t = setup((text) => {
    prompts.push(text)
    return 'answer ' + prompts.length
  })
  for (const text of ['first question', 'second question', 'read the status']) {
    t.post(text)
    await vi.waitFor(() => expect(t.now().runs.at(-1)?.state).toBe('done'))
  }
  expect(t.opened).toHaveLength(1)
  const last = prompts[2]!
  for (const part of [
    'first question',
    'answer 1',
    'second question',
    'answer 2',
    'remember-b1',
    'read-only tools',
    'status --short',
  ])
    expect(last).toContain(part)
  expect(last).toContain('Delegate project edits to a worker')
  expect(last).not.toContain('Hand reading')
  expect(t.tasks).toEqual([])
  t.service.act({ kind: 'room', room: { name: 'team', leadId: bot.id, participants: [{ memberId: bot.id, ref }] } })
  t.service.act({ kind: 'post', id: randomUUID(), roomId: t.now().rooms[0]!.id, text: 'team question' })
  await vi.waitFor(() => expect(t.now().runs.at(-1)?.state).toBe('done'))
  expect(prompts[3]).toContain('team question')
  expect(prompts[3]).not.toMatch(/remember-b1|first question/)
  t.service.act({ kind: 'post', id: randomUUID(), roomId: t.now().rooms[0]!.id, text: 'follow up' })
  await vi.waitFor(() => expect(t.now().runs.at(-1)?.state).toBe('done'))
  expect(t.opened).toHaveLength(2)
  expect(prompts[4]).toContain('team question')
  expect(prompts[4]).not.toMatch(/remember-b1|first question/)
  const otherUser = setup(() => 'separate')
  otherUser.post('another account')
  await vi.waitFor(() => expect(otherUser.now().runs.at(-1)?.state).toBe('done'))
  expect(otherUser.log[0]).toMatchObject({ text: expect.not.stringContaining('first question') })
})

test('queued top-level messages reuse the room after a restart and isolate tickets', async () => {
  const first = setup(() => 'answered')
  first.post('one', null)
  first.post('two', null)
  await vi.waitFor(() => expect(first.answers()).toHaveLength(2))
  expect(first.opened).toHaveLength(1)
  first.service.close()
  const next = setup(() => 'next', { ...first.disk, tasks: [], log: [] })
  next.post('three', null)
  await vi.waitFor(() => expect(next.answers()).toHaveLength(3))
  expect(next.opened).toHaveLength(0)
  next.service.act({ kind: 'post', id: randomUUID(), roomId: 'dm:b1', text: 'ticket' }, 'ticket')
  await vi.waitFor(() => expect(next.answers()).toHaveLength(4))
  expect(next.opened).toHaveLength(1)
  next.post('four', null)
  await vi.waitFor(() => expect(next.answers()).toHaveLength(5))
  expect(next.now().runs.at(-1)?.sessionId).toBe(first.now().runs[0]?.sessionId)
})

/** A bot that hands out work on the first message. */
const lead = (make: () => void) => (text: string) => {
  if (text.includes('Report on a task')) return text.includes('again') ? 'Handed back.' : 'Checked.'
  // Earlier messages come along as context. The current request is the last line.
  if (text.split('\n').at(-1) === 'please fix it') {
    make()
    return 'Handed out.'
  }
  return 'chat answer'
}

test('a bot hands out work from its folder and posts a checked answer when the worker finishes', async () => {
  const t = setup(lead(() => t.task()))
  t.post('please fix it')
  await vi.waitFor(() => expect(t.now().runs[0]?.phase).toBe('worker'))
  expect(t.opened).toMatchObject([{ worktreeId: 'home' }])
  expect(t.log[0]).toMatchObject({ text: expect.stringContaining(ref.worktreeId) })
  expect(t.now().runs[0]).toMatchObject({ state: 'running', workers: [{ title: 'fix', state: 'working' }] })
  t.news(t.tasks[0]!, 'done', 'private worker report')
  await vi.waitFor(() => expect(t.now().runs[0]?.state).toBe('done'), 3000)
  expect(t.now().runs[0]?.phase).toBeUndefined()
  expect(t.now().runs[0]?.workers).toMatchObject([{ state: 'done' }])
  expect(t.answers()).toEqual(['Handed out.', 'Checked.'])
  t.post('another topic')
  await vi.waitFor(() => expect(t.answers()).toHaveLength(3))
  expect(t.opened).toHaveLength(2)
  expect(t.log.at(-2)).toMatchObject({ text: expect.not.stringContaining('private worker report') })
})

test('hands a poor result back to the same worker and waits for the next one', async () => {
  const t = setup(lead(() => t.task()))
  t.post('please fix it')
  await vi.waitFor(() => expect(t.now().runs[0]?.phase).toBe('worker'))
  const [work] = t.tasks
  t.news(work!, 'done', 'again')
  // The bot read the report and handed the work back.
  work!.state = 'working'
  await vi.waitFor(() => expect(t.answers()).toHaveLength(2), 3000)
  expect(t.now().runs[0]?.state).toBe('running')
  t.news(work!, 'done')
  await vi.waitFor(() => expect(t.now().runs[0]?.state).toBe('done'), 3000)
  expect(t.answers()).toEqual(['Handed out.', 'Handed back.', 'Checked.'])
})

test('accepts messages in the thread while waiting, and the new request takes over the workers', async () => {
  const t = setup(lead(() => t.task()))
  const thread = t.post('please fix it')
  await vi.waitFor(() => expect(t.now().runs[0]?.phase).toBe('worker'))
  t.post('how is it going', ref, thread)
  await vi.waitFor(() => expect(t.answers()).toContain('chat answer'), 3000)
  await vi.waitFor(() => expect(t.now().runs.map((r) => r.state)).toEqual(['done', 'running']), 3000)
  expect(t.opened).toHaveLength(1)
  t.news(t.tasks[0]!, 'done')
  await vi.waitFor(() => expect(t.now().runs.map((r) => r.state)).toEqual(['done', 'done']), 3000)
  expect(t.answers().filter((a) => a === 'Checked.')).toHaveLength(1)
})

test('shows a worker that needs a person and keeps waiting after a server restart', async () => {
  const t = setup(lead(() => t.task('asking task')))
  t.post('please fix it')
  await vi.waitFor(() => expect(t.now().runs[0]).toMatchObject({ state: 'waiting', workers: [{ asks: true }] }))
  t.service.close()
  const next = setup(
    lead(() => undefined),
    { data: t.disk.data, tasks: t.tasks, log: t.log },
  )
  next.news(t.tasks[0]!, 'done')
  await vi.waitFor(() => expect(next.now().runs[0]?.state).toBe('done'), 3000)
  expect(next.answers()).toEqual(['Handed out.', 'Checked.'])
})

test('a chat without a worktree also runs in the bot folder and always asks', async () => {
  const t = setup(() => 'answer')
  t.service.act({ kind: 'profile', memberId: 'b1', effort: '', limit: 3, access: 'auto' })
  t.post('question', null)
  t.post('question')
  await vi.waitFor(() => expect(t.now().runs.map((r) => r.state)).toEqual(['done', 'done']))
  expect(t.opened).toMatchObject([
    { worktreeId: 'home', permissionMode: 'ask' },
    { worktreeId: 'home', permissionMode: 'ask' },
  ])
})

test('requires approval for workers in the linked worktree and never runs workers in the bot folder', async () => {
  const t = setup(() => 'answer')
  t.service.act({ kind: 'profile', memberId: 'b1', effort: '', limit: 3, access: 'auto' })
  t.post('question')
  await vi.waitFor(() => expect(t.now().runs[0]?.state).toBe('done'))
  const owner = { hostId: 'mac', sessionId: t.now().sessions[0]!.sessionId }
  expect(t.service.worker(owner, ref, 'claude')).toBe('ask')
  expect(t.service.worker(owner, { ...ref, worktreeId: 'other' }, 'claude')).toBeUndefined()
  expect(t.service.worker({ hostId: 'mac', sessionId: 'user' }, ref, 'claude')).toBeUndefined()
  expect(() => t.service.worker(owner, { hostId: 'mac', worktreeId: 'home' }, 'claude')).toThrow('bot folder')
  expect(() => t.service.worker(owner, { hostId: 'blocked', worktreeId: 'x' }, 'claude')).toThrow('usage settings')
})

test('keeps inline visual references inside the owning chat and rejects invalid paths', () => {
  const visual = '::pitter-visual{file="chart.html" title="Trend"}'
  expect(written(visual, 'owner').parts).toEqual([{ kind: 'visual', file: 'chart.html', title: 'Trend' }])
  expect(written(visual, undefined).parts).toBeUndefined()
  expect(written(visual.replace('chart', '../chart'), 'owner').parts).toBeUndefined()
  expect(written('~~~\n' + visual + '\n~~~', 'owner').parts).toBeUndefined()
})

function localHome(dir: string) {
  const host: HostSummary = { id: 'mac', name: 'Mac', isLocal: true, state: 'connected' }
  const projects = new LocalProjects(tempStore(), () => {})
  const hosts = { summaries: () => [host], localProjects: () => projects }
  return { homes: new BotHomes({ dir, hosts }), host }
}

test('creates the bot folder and keeps its memory and edited settings', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-bots-'))
  const { homes, host } = localHome(dir)
  expect(await homes.open(bot)).toMatchObject({ hostId: 'mac', worktreeId: expect.stringMatching(/^bot::b1:/) })
  const read = (name: string) => readFileSync(join(dir, 'b1', name + '.md'), 'utf8')
  expect(read('CLAUDE')).toContain('claude v1]')
  expect(read('CLAUDE')).toContain('# Bot folder')
  expect(read('AGENTS')).not.toContain('claude v1]')
  writeFileSync(join(dir, 'b1', 'CLAUDE.md'), 'User notes')
  await homes.open({ ...bot, engine: 'antigravity' })
  expect(read('AGENTS')).toContain('antigravity v1]')
  expect(read('CLAUDE')).toBe('User notes')
  await homes.open({ ...bot, engine: 'codex' })
  expect(read('AGENTS')).toContain('gpt v1]')
  expect(read('AGENTS')).not.toContain('antigravity v1]')
  const memory = join(dir, 'b1', 'MEMORY.md')
  writeFileSync(memory, 'The user likes short answers')
  const file = join(dir, 'b1', '.claude', 'settings.local.json')
  const custom = 'Bash(git -C /custom diff)'
  const stale = join(dir, 'gone')
  const permissions = {
    allow: [custom, custom, 'Read(/docs/**)', `Bash(git -C ${stale} diff)`],
    deny: ['Edit(/private/**)'],
    additionalDirectories: [stale],
  }
  writeFileSync(file, JSON.stringify({ theme: 'dark', permissions }))
  await homes.open(bot)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ theme: 'dark', permissions })
  expect(readFileSync(memory, 'utf8')).toBe('The user likes short answers')
  await expect(homes.open({ id: '../x', name: 'x' })).rejects.toThrow()
  expect(homes.memory('b1')).toBe('The user likes short answers')
  expect(homes.memory('../b1')).toBe('')
  expect(homes.memory('b2')).toBe('')
  writeFileSync(memory, '가'.repeat(5000))
  expect(homes.memory('b1')).toBe('가'.repeat(1365))
  for (const size of [12, 4096]) {
    writeFileSync(memory, Buffer.concat([Buffer.alloc(size - 1, 65), Buffer.from([0xe2])]))
    expect(homes.memory('b1')).toBe('')
  }
  writeFileSync(memory, Buffer.from([65, 0xff, 66]))
  expect(homes.memory('b1')).toBe('')
  unlinkSync(memory)
  symlinkSync(dir, memory, 'junction')
  expect(homes.memory('b1')).toBe('')
  host.state = 'disconnected'
  expect(await homes.open(bot)).toBeUndefined()
})

test.each([
  '{broken',
  'null',
  '{"permissions":[]}',
  '{"permissions":{"allow":1}}',
  '{"permissions":{"additionalDirectories":[42]}}',
])('opens the bot without overwriting invalid settings %s', async (raw) => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-bots-'))
  const { homes } = localHome(dir)
  const place = await homes.open(bot)
  const file = join(dir, 'b1', '.claude', 'settings.local.json')
  writeFileSync(file, raw)
  expect(await homes.open(bot)).toEqual(place)
  expect(readFileSync(file, 'utf8')).toBe(raw)
})

test('the next bot turn opens a new approval-only chat and keeps the old thread', async () => {
  const before = setup(() => 'previous')
  const thread = before.post('start')
  await vi.waitFor(() => expect(before.answers()).toEqual(['previous']))
  before.service.close()
  const saved = before.disk.data.get('pitter.channels.v1') as ChannelSnapshot
  const previous = saved.sessions[0]!
  Object.assign(previous, { agent: 'gemini' })
  saved.profiles.push({ memberId: bot.id, access: 'auto', effort: 'high', limit: 2 })
  const next = setup(() => 'continued', { ...before.disk, tasks: [], log: [] }, { ...bot, engine: 'antigravity' })
  next.post('continue', ref, thread)
  await vi.waitFor(() => expect(next.answers()).toEqual(['previous', 'continued']))
  expect(next.opened).toMatchObject([{ agent: 'antigravity', permissionMode: 'ask', effort: undefined }])
  expect(next.now().sessions.at(-1)?.sessionId).not.toBe(previous.sessionId)
})
