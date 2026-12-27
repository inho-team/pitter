import { setup, ses } from './alert-fixture.js'
import {
  appAlertText,
  alertText,
  DEFAULT_SETTINGS,
  type AgentSummary,
  type Alert,
  type BrowserSpaceView,
  type ComputerAsk,
  type Workflow,
  type WorkflowRun,
} from '@pitter/protocol'
import { expect, test } from 'vitest'
import { Alerter } from '../src/remote/alerts.js'

test('the first list is a baseline, so sessions already waiting do not cause a flood of alerts', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'attention'), ses('s2', 'working')])
  expect(t.sent).toEqual([])
})

test('attention gives Needs you, and working to idle gives Work done', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'working'), ses('s2', 'working')])
  t.a.onAgents('h1', [ses('s1', 'attention'), ses('s2', 'idle')])
  expect(t.sent).toEqual([
    {
      kind: 'needsYou',
      name: 'Seoha',
      bot: 'Seoha',
      session: { hostId: 'h1', sessionId: 's1' },
      tag: 'session-h1-s1',
      worktreeId: 'w',
      context: { agent: 'claude', title: 'T-s1' },
    },
    {
      kind: 'workDone',
      worktreeId: 'w',
      context: { agent: 'claude', title: 'T-s2', summary: 'T-s2' },
      name: 'T-s2',
      session: { hostId: 'h1', sessionId: 's2' },
      tag: 'session-h1-s2',
    },
  ])
  expect(t.desktop[0]).toMatchObject({ sessionAlert: true, target: { session: { hostId: 'h1', sessionId: 's1' } } })
  expect(t.desktop.map((d) => d.title)).toEqual(['[T-s1] ❓ Needs answer', '[T-s2] Done'])
})

test('does not alert again when a session drops out of the list for a moment and comes back', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [])
  t.a.onAgents('h1', [ses('s1', 'working')])
  expect(t.sent).toEqual([])
})

test('an item that is turned off goes to neither the phone nor the Mac', () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, needsYou: false } })
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [ses('s1', 'attention')])
  expect(t.sent).toEqual([])
  expect(t.desktop).toEqual([])
})

test('does not send the same alert again within 60 seconds', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [ses('s1', 'attention')])
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [ses('s1', 'attention')])
  expect(t.sent).toHaveLength(1)
  t.advance(61_000)
  t.a.onAgents('h1', [ses('s1', 'working')])
  t.a.onAgents('h1', [ses('s1', 'attention')])
  expect(t.sent).toHaveLength(2)
})

const wf: Workflow = {
  id: 'w1',
  scope: 'team',
  ownerId: 't1',
  name: 'Release',
  on: true,
  nodes: [
    { id: 'n1', kind: 'trigger.manual', title: 'Manual', sub: '', x: 0, y: 0, config: {} },
    { id: 'n2', kind: 'action.git', title: 'Push branch', sub: '', x: 0, y: 0, config: {} },
    { id: 'n3', kind: 'human.check', title: 'Check', sub: '', x: 0, y: 0, config: {} },
  ],
  edges: [],
  updatedAt: 1,
}
const run = (over: Partial<Exclude<WorkflowRun, { kind: 'dag' }>>): WorkflowRun => ({
  id: 'r1',
  workflowId: 'w1',
  number: 1,
  trigger: 'Manual',
  ticketId: null,
  status: 'running',
  steps: {},
  startedAt: 1,
  ...over,
})

test('Inbox when a run starts waiting for a decision, push and PR when a Git or PR step ends', () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, pushPr: true } })
  t.a.onWorkflows({ workflows: [wf], runs: [] })
  t.a.onWorkflows({ workflows: [wf], runs: [run({ steps: { n1: 'done', n2: 'running' } })] })
  t.a.onWorkflows({ workflows: [wf], runs: [run({ steps: { n1: 'done', n2: 'done' } })] })
  const need = { nodeId: 'n3', prompt: 'Ship it?', options: ['Approve', 'Reject'] }
  t.a.onWorkflows({ workflows: [wf], runs: [run({ status: 'waiting', steps: { n2: 'done', n3: 'waiting' }, need })] })
  t.a.onWorkflows({ workflows: [wf], runs: [run({ status: 'waiting', steps: { n2: 'done', n3: 'waiting' }, need })] })
  expect(t.sent).toEqual([
    { kind: 'pushPr', name: 'Release', detail: 'Push branch', run: 'r1', tag: 'run-r1-n2' },
    { kind: 'inbox', name: 'Release', detail: 'Ship it?', run: 'r1', tag: 'run-r1-n3' },
  ])
})

test('waiting runs in the first workflow snapshot are the baseline', () => {
  const t = setup()
  const need = { nodeId: 'n3', prompt: 'Ship it?', options: ['Approve'] }
  t.a.onWorkflows({ workflows: [wf], runs: [run({ status: 'waiting', need })] })
  expect(t.sent).toEqual([])
})

test('a Phone alert node is sent regardless of the items turned off', () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, needsYou: false, workDone: false, inbox: false } })
  t.a.onNotice('PIT-1 is done')
  expect(t.sent).toEqual([{ kind: 'phone', detail: 'PIT-1 is done', tag: expect.stringMatching(/^notice-/) }])
})

test('alerts once when a usage window passes 80%, and again after it drops and passes again', () => {
  const t = setup()
  const u = (pct: number) => [
    { engine: 'claude' as const, status: 'ok' as const, windows: [{ kind: 'weekly' as const, usedPercent: pct }] },
  ]
  t.a.onUsage('h1', 'MacBook', u(70))
  t.a.onUsage('h1', 'MacBook', u(81))
  t.a.onUsage('h1', 'MacBook', u(85))
  t.advance(61_000)
  t.a.onUsage('h1', 'MacBook', u(50))
  t.a.onUsage('h1', 'MacBook', u(90))
  expect(t.sent.map((s) => s.kind)).toEqual(['alert80', 'alert80'])
  expect(t.sent[0]).toMatchObject({ name: 'MacBook', detail: 'Claude weekly 81%' })
})

test('a session first seen after an empty list is also a baseline (when the list arrives before the snapshot)', () => {
  const t = setup()
  t.a.onAgents('h1', [])
  t.a.onAgents('h1', [ses('s1', 'attention'), ses('s2', 'idle')])
  expect(t.sent).toEqual([])
})

const asking = (ask?: BrowserSpaceView['ask'], over: Partial<BrowserSpaceView> = {}): BrowserSpaceView => ({
  id: 'sp_a',
  name: 'plan research',
  state: ask ? 'waiting' : 'agent',
  running: false,
  pages: [],
  ...(ask ? { ask } : {}),
  ...over,
})

test('alerts once per request for a space that needs an answer', () => {
  const t = setup()
  t.a.onSpaces([asking()])
  expect(t.sent).toEqual([])
  const first = { id: 'a1', kind: 'handoff', reason: 'Please log in' } as const
  t.a.onSpaces([asking(first, { who: 'Seoha' })])
  t.advance(120_000)
  t.a.onSpaces([asking(first, { who: 'Seoha' })])
  expect(t.sent).toEqual([
    {
      kind: 'needsYou',
      name: 'Seoha',
      bot: 'Seoha',
      detail: 'Please log in',
      ask: 'handoff',
      space: 'sp_a',
      tag: 'space-sp_a-a1',
    },
  ])
  // A new request alerts again at once. If the name is unknown it is sent without a name.
  t.a.onSpaces([asking({ id: 'a2', kind: 'login', site: 'example.com' })])
  expect(t.sent[1]).toEqual({
    kind: 'needsYou',
    detail: 'example.com',
    ask: 'login',
    space: 'sp_a',
    tag: 'space-sp_a-a2',
  })
  expect(t.desktop[1]).toMatchObject({ title: 'An agent needs you', body: expect.stringContaining('example.com') })
})

test('with alerts off, a space that needs an answer does not alert either', () => {
  const t = setup({ notify: { ...DEFAULT_SETTINGS.notify, needsYou: false } })
  t.a.onSpaces([asking({ id: 'a1', kind: 'permission', site: 'example.com', what: ['camera'] })])
  expect(t.sent).toEqual([])
})

test('a terminal agent sends Work done only when it reported that it finished', () => {
  const t = setup()
  const term = (status: AgentSummary['status'], done?: true): AgentSummary => ({
    ...ses('krill:s1', status),
    terminalId: 'krill:s1',
    ...(done ? { done } : {}),
  })
  t.a.onAgents('h1', [term('working')])
  t.a.onAgents('h1', [term('idle')])
  expect(t.sent).toEqual([])
  t.a.onAgents('h1', [term('working')])
  t.a.onAgents('h1', [term('attention')])
  t.a.onAgents('h1', [term('working')])
  t.a.onAgents('h1', [term('idle', true)])
  expect(t.sent.map((a) => a.kind)).toEqual(['needsYou', 'workDone'])
})

test('a request to control an app alerts once per card and leaves out the reason the agent wrote', () => {
  const t = setup()
  const ask = (id: string, over: object = {}): ComputerAsk => ({
    id,
    kind: 'use',
    session: { hostId: 'h1', sessionId: 's1' },
    hostId: 'h2',
    host: 'remote-mac',
    app: { id: 'com.apple.Numbers', name: 'Numbers' },
    reason: 'secret reason',
    running: true,
    browser: false,
    ...(over as object),
  })
  t.a.onComputer([ask('c1')], () => 'Seoha')
  t.a.onComputer([ask('c1')], () => 'Seoha')
  expect(t.sent).toEqual([
    {
      kind: 'needsYou',
      name: 'Seoha',
      bot: 'Seoha',
      session: { hostId: 'h1', sessionId: 's1' },
      detail: 'Numbers · remote-mac',
      ask: 'use',
      chat: { hostId: 'h1', sessionId: 's1' },
      tag: 'computer-c1',
    },
  ])
  t.a.onComputer([], () => undefined)
  t.a.onComputer([ask('c2', { kind: 'front', action: 'click' })], () => undefined)
  expect(t.sent[1]).toMatchObject({ ask: 'front', tag: 'computer-c2' })
  expect(t.sent[1]).not.toHaveProperty('name')
  expect(alertText('ko', t.sent[0]!).body).toBe('Numbers · remote-mac 앱을 조작하고 싶어 해요.')
  expect(alertText('ko', t.sent[1]!).body).toBe('Numbers · remote-mac 창을 잠깐 앞으로 가져오고 싶어 해요.')
  expect(alertText('en', t.sent[0]!).body).toBe('Wants to control Numbers · remote-mac.')
  expect(alertText('en', t.sent[1]!).body).toBe('Wants to bring Numbers · remote-mac to the front for a moment.')
})

test('when the status subscription recovers, compares with the last state seen', () => {
  const t = setup()
  t.a.onAgents('h1', [ses('s1', 'working'), ses('s2', 'attention')])
  t.a.onAgents('h1', [ses('s1', 'unknown'), ses('s2', 'unknown')])
  t.a.onAgents('h1', [ses('s1', 'idle'), ses('s2', 'attention')])
  expect(t.sent.map((a) => a.kind)).toEqual(['workDone'])
})

test('drops removed hosts and keeps only recent missing sessions without losing live baselines', () => {
  const { a, sent } = setup()
  a.onAgents(
    'h1',
    Array.from({ length: 520 }, (_, i) => ses(String(i), 'working')),
  )
  a.onAgents('h1', [ses('0', 'working')])
  expect(a['sessions'].get('h1')?.size).toBe(513)
  a.onAgents('h1', [ses('0', 'attention'), ses('1', 'attention')])
  expect(sent).toHaveLength(1)
  a.keepHosts([])
  expect(a['sessions'].size).toBe(0)
})

test('assistant alerts use the mock push and desktop paths without leaking event details to the lock screen', () => {
  const { a, sent, desktop } = setup()
  a.onNotice('09:30', 'upcoming')
  expect(sent).toHaveLength(1)
  expect(desktop[0]?.body).toContain('09:30')
  expect(alertText('ko', sent[0]!).body).toContain('일정')
  expect(appAlertText('en', sent[0]!).body).toContain('09:30')
  expect(appAlertText('en', sent[0]!, 'minimal').body).not.toContain('09:30')
})

test('muted sessions and worktrees keep unread events without notifying any channel', () => {
  const { a, sent, desktop } = setup()
  const notices: Alert[] = []
  a.on('alert', (x) => notices.push(x))
  const work = [ses('s1', 'working'), ses('s2', 'working')]
  const done = [ses('s1', 'attention'), ses('s2', 'idle')]
  a.onAgents('h1', work)
  a.attention.mute('h1', 'worktree', 'w', 'hour')
  a.onAgents('h1', done)
  expect(done.map((s) => a.summary(s).unread)).toEqual([true, true])
  expect([sent, desktop, notices]).toEqual([[], [], []])
  a.attention.mute('h1', 'worktree', 'w', 'off')
  a.attention.mute('h1', 'session', 's1', 'always')
  a.onAgents('h1', work)
  a.onAgents('h1', done)
  expect(sent.map((x) => x.kind)).toEqual(['workDone'])
  expect(desktop).toHaveLength(1)
  expect(notices).toHaveLength(1)
})

test('viewing one session suppresses only that desktop alert and expires without heartbeats', () => {
  const { a, desktop, advance } = setup()
  const socket = {}
  const work = ses('s1', 'working')
  const done = ses('s1', 'idle')
  a.onAgents('h1', [work, ses('s2', 'working')])
  a.attention.view(socket, undefined, work, true)
  a.onAgents('h1', [done, ses('s2', 'idle')])
  expect(a.summary(done).unread).toBeUndefined()
  expect(a.summary(done).seenAt).toBeDefined()
  expect(desktop.map((x) => x.tag)).toEqual(['session-h1-s2'])
  expect(a.summary(ses('s2', 'idle')).unread).toBe(true)
  advance(45001)
  a.onAgents('h1', [ses('s1', 'attention')])
  expect(desktop.map((x) => x.tag)).toEqual(['session-h1-s2', 'session-h1-s1'])
  expect(a.summary(done).unread).toBe(true)
})

test('only current viewers are excluded and unread state precedes alert delivery', () => {
  const { a } = setup()
  const work = ses('s1', 'working')
  const done = ses('s1', 'idle')
  const phone = {},
    tab = {}
  a.attention.view(phone, 'phone', work, true)
  a.attention.view(tab, 'phone', work, true)
  a.attention.view(phone, 'phone', work, false)
  expect([...a.attention.viewers(work)]).toEqual(['phone'])
  a.attention.close(tab)
  expect(a.attention.viewers(work).size).toBe(0)
  a.onAgents('h1', [work])
  let unread = false
  a.on('alert', () => {
    unread = !!a.summary(done).unread
  })
  a.onAgents('h1', [done])
  expect(unread).toBe(true)
  a.seen('h1', 's1')
  expect(a.summary(done).unread).toBeUndefined()
  a.onAgents('h1', [work])
  a.onAgents('h1', [done])
  expect(a.summary(done).unread).toBe(true)
  a.keepHosts([])
  expect(a.summary(done)).toEqual(done)
})

test('leaving a session restores the next push without repeating it on other devices', () => {
  const sent: string[][] = []
  let now = 0
  const a = new Alerter({
    settings: () => DEFAULT_SETTINGS,
    push: {
      send: async (_alert, options) => {
        sent.push(['phone', 'tablet'].filter((id) => options?.accept(id) ?? true))
      },
    },
    lang: () => 'en',
    now: () => now,
    sessionName: (s) => s.title,
  })
  const phone = {}
  const s = ses('s1', 'working')
  const finish = () => {
    a.onAgents('h1', [s])
    a.onAgents('h1', [ses('s1', 'idle')])
  }
  a.attention.view(phone, 'phone', s, true)
  finish()
  now += 10000
  a.attention.view(phone, 'phone', s, false)
  finish()
  expect(sent).toEqual([['tablet'], ['phone']])
  now += 50000
  finish()
  expect(sent.at(-1)).toEqual(['tablet'])
  now += 10000
  finish()
  expect(sent.at(-1)).toEqual(['phone'])
})

test('a view updates seenAt without broadcasting every heartbeat', () => {
  const { a, advance } = setup()
  const work = ses('s1', 'working')
  a.onAgents('h1', [work])
  let changes = 0
  a.on('attention', () => changes++)
  a.seen('h1', 's1')
  const first = a.summary(work).seenAt
  advance(15000)
  a.seen('h1', 's1')
  expect(a.summary(work).seenAt).toBe(first! + 15000)
  expect(changes).toBe(1)
})

test('a completed HTTP action announces its result without the destination or body', () => {
  const t = setup()
  const workflows = [
    {
      ...wf,
      nodes: [
        { ...wf.nodes[1]!, kind: 'action.http' as const, title: 'private', config: { url: 'https://private.invalid' } },
      ],
    },
  ]
  t.a.onWorkflows({ workflows, runs: [run({ steps: { n2: 'waiting' } })] })
  t.a.onWorkflows({ workflows, runs: [run({ steps: { n2: 'done' } })] })
  expect(t.sent).toEqual([{ kind: 'workDone', run: 'r1', tag: 'run-r1-n2' }])
})

test('assistant approvals honor session views and mute without exposing the session in push data', () => {
  const sent: Alert[] = []
  const session = ses('s1', 'working')
  const a = new Alerter({
    settings: () => DEFAULT_SETTINGS,
    push: {
      send: async (alert, options) => {
        expect(options?.accept('phone')).toBe(false)
        expect(options?.accept('tablet')).toBe(true)
        sent.push(alert)
      },
    },
    assistant: () => true,
    sessionName: (s) => s.title,
    now: () => 1,
    lang: () => 'en',
  })
  a.onAgents('h1', [session])
  a.attention.view({}, 'phone', session, true)
  a.onAgents('h1', [ses('s1', 'attention')])
  expect(a.summary(session).seenAt).toBe(1)
  a.onApproval('a', false, session)
  a.onApproval('a', false, session)
  a.attention.mute('h1', 'session', 's1', 'always')
  a.onApproval('b', false, session)
  expect(sent).toEqual([{ kind: 'approval', approvalId: 'a', quick: false, tag: 'approval-a' }])
})

test('an 80% alert includes the reset when known', () => {
  const t = setup()
  const resetsAt = 1900000000000
  t.a.onUsage('h', 'test', [
    { engine: 'codex', status: 'ok', windows: [{ kind: 'session', usedPercent: 80, resetsAt }] },
  ])
  expect(t.sent[0]?.detail).toContain('Resets ' + new Date(resetsAt).toLocaleString('en'))
})

test('CI alerts respect settings, share a PR/head deduplication key and keep paths off lock screens', () => {
  const { a, sent, desktop, advance } = setup()
  const ref = { hostId: 'h', worktreeId: '/private/work' }
  a.onChecks(ref, 'https://example.com/pr/1', 'abc', 'test', false)
  a.onChecks(ref, 'https://example.com/pr/1', 'abc', 'test', true)
  advance(600000)
  a.onChecks(ref, 'https://example.com/pr/1', 'abc', 'test', true)
  expect(sent).toHaveLength(1)
  expect(desktop).toHaveLength(1)
  expect(sent[0]?.tag).not.toContain('private')
  expect(appAlertText('en', sent[0]!).title).toBe('PR checks failed')
  const off = setup({ notify: { ...DEFAULT_SETTINGS.notify, prChecks: false } })
  off.a.onChecks(ref, 'pr', 'abc', 'test', true)
  expect(off.sent).toHaveLength(0)
  const both = setup({ notify: { ...DEFAULT_SETTINGS.notify, prPassed: true } })
  both.a.onChecks(ref, 'pr', 'abc', 'test', false)
  both.a.onChecks(ref, 'pr', 'abc', 'test', true)
  expect(both.sent.map((a) => a.kind)).toEqual(['prPassed'])
})

test('a failed step and its run cause one failure notice, respecting baseline and preferences', () => {
  for (const failed of [true, false]) {
    const { a, sent, advance } = setup({ notify: { ...DEFAULT_SETTINGS.notify, failed } })
    const update = (v: Parameters<typeof run>[0]) => a.onWorkflows({ workflows: [wf], runs: [run(v)] })
    update({})
    update({ steps: { n2: 'failed' }, error: 'Build failed\nTests failed' })
    advance(61000)
    update({ status: 'failed' })
    expect(sent).toHaveLength(failed ? 1 : 0)
    if (failed)
      expect(sent[0]).toMatchObject({
        kind: 'failed',
        run: 'r1',
        context: { title: 'Release', summary: 'Build failed\nTests failed' },
      })
  }
  const { a, sent } = setup()
  const snap = { workflows: [wf], runs: [run({ status: 'failed' })] }
  a.onWorkflows(snap)
  a.onWorkflows(snap)
  expect(sent).toEqual([])
})

test('a failed run alone can notify legacy desktop clients without an unknown kind', () => {
  const { a, sent } = setup({ notify: { ...DEFAULT_SETTINGS.notify, level: 'minimal' } })
  const screens: Alert[] = []
  a.on('alert', (notice) => screens.push(notice))
  a.onWorkflows({ workflows: [wf], runs: [] })
  a.onWorkflows({ workflows: [wf], runs: [run({ status: 'failed', error: 'private text' })] })
  expect(sent[0]).toMatchObject({ kind: 'failed', level: 'minimal' })
  expect(screens[0]).toMatchObject({ kind: 'phone', workflowFailed: true })
  expect(JSON.stringify(screens)).not.toMatch(/Release|private/)
  expect(alertText('ko', screens[0]!).title).toContain('실패')
})

test('approval requests cross DND with opaque payloads while ordinary alerts wait', () => {
  const { a, sent, advance } = setup({ notify: { ...DEFAULT_SETTINGS.notify, dnd: true } })
  advance(11 * 3600000)
  a.onQuestion(ses('s1', 'attention'))
  a.onNotice('hidden')
  a.onApproval('opaque', false)
  expect(sent).toEqual([{ kind: 'approval', approvalId: 'opaque', quick: false, tag: 'approval-opaque' }])
  expect(appAlertText('en', sent[0]!)).toEqual({ title: 'Approval requested', body: 'Unlock to review.' })
})
