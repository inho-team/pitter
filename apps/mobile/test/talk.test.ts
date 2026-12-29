import type { AgentItem, AgentModel, PendingAsk, QueuedMessage } from '@pitter/protocol'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import { agentsAt, assistantHost, openChat, planOf, startSettings } from '../src/state/delegate'
import { Drafts } from '../src/state/drafts'
import { applyMessage, applyTree, EMPTY, type Lists } from '../src/state/lists'
import { parseMarkdown, canOpen } from '../src/state/markdown'
import { PressGate, SETTLE_MS } from '../src/state/press'
import {
  handoffBlockedByAsk,
  answersInline,
  askKey,
  modelNow,
  moveAction,
  nextAsk,
  talkGap,
  talkRows,
} from '../src/state/talk'
import { toolInput } from '../src/state/talk'
import { homeOf, whoIs } from '../src/state/views'
import { approvalItem, talks, greeting, trees } from './fixture'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('ignores presses right after the screen changes and right after another press', () => {
  let now = 1000
  const gate = new PressGate(() => now)
  expect(gate.tap()).toBe(true)
  now += 200
  expect(gate.tap()).toBe(false)
  now += SETTLE_MS - 200
  expect(gate.open()).toBe(true)
  gate.changed()
  expect(gate.tap()).toBe(false)
  now += SETTLE_MS
  expect(gate.tap()).toBe(true)
  // Even if the clock goes back, the button does not stay locked.
  now -= 60_000
  expect(gate.tap()).toBe(true)
})

const ask = (id: string): PendingAsk => ({ hostId: 'h', sessionId: 's', item: approvalItem(id, id, '') })
test('when answering in order, keeps the question being viewed and moves postponed ones to the back', () => {
  const [a, b, c] = [ask('a'), ask('b'), ask('c')]
  const next = (all: PendingAsk[], later: string[], first?: string) => nextAsk(all, later, first)?.item.id
  expect(next([a, b, c], [])).toBe('a')
  expect(next([a, b, c], [], askKey(b))).toBe('b')
  expect(next([a, c], [], askKey(b))).toBe('a')
  expect(next([a, b, c], [askKey(a)])).toBe('b')
  expect(next([a, b], [askKey(b), askKey(a)])).toBe('b')
  expect(next([], [])).toBeUndefined()
})

test('an approval not fully visible and a question with many choices are not answered inside the row', () => {
  expect(answersInline(approvalItem('p', 'push', 'git push'))).toBe(true)
  expect(answersInline(approvalItem('p', 'push', 'x'.repeat(300)))).toBe(false)
  expect(answersInline(approvalItem('p', 'push', '1\n2\n3\n4\n5\n6'))).toBe(false)
  const question = (n: number, more = {}): AgentItem => ({
    id: 'q',
    revision: 1,
    kind: 'question',
    ask: {
      state: 'pending',
      questions: [
        {
          id: 'q',
          text: '?',
          options: Array.from({ length: n }, (_, i) => ({ id: `${i}`, label: `${i}` })),
          multi: false,
          skippable: false,
          ...more,
        },
      ],
    },
  })
  expect(answersInline(question(3))).toBe(true)
  expect(answersInline(question(4))).toBe(false)
  expect(answersInline(question(2, { multi: true }))).toBe(false)
  expect(answersInline(question(2, { free: { multiline: false, allowEmpty: false } }))).toBe(false)
})

test('joins a run of tools and thinking into one line and keeps only the turn endings a person should know', () => {
  const tool = (id: string): AgentItem => ({
    id,
    revision: 1,
    kind: 'tool',
    tool: { name: 'Bash', input: 'ls', state: 'completed' },
  })
  const rows = talkRows([
    { id: 'u', revision: 1, kind: 'user', text: 'Do it' },
    tool('1'),
    { id: 't', revision: 1, kind: 'turn', label: 'completed' },
    { id: 'r', revision: 1, kind: 'reasoning' },
    tool('2'),
    { id: 'a', revision: 1, kind: 'assistant', text: 'Done' },
    { id: 'f', revision: 1, kind: 'turn', label: 'failed' },
  ])
  expect(rows.map((r) => ('run' in r ? r.run.map((i) => i.id).join('') : r.key))).toEqual(['u', '1r2', 'a', 'f'])
})

test('automatic switching waits for every open form and unsent message', () => {
  const store = { read: () => undefined, write: vi.fn(), remove: vi.fn() }
  const drafts = new Drafts(store)
  const closeFirst = drafts.holdForm()
  const closeSecond = drafts.holdForm()
  drafts.clear()
  closeFirst()
  closeFirst()
  expect(drafts.pending).toBe(true)
  expect(new Drafts(store).pending).toBe(false)
  drafts.set('chat', 'unsent')
  closeSecond()
  expect(drafts.pending).toBe(true)
  drafts.set('chat', '')
  expect(drafts.pending).toBe(false)
  drafts.clear()
})

test('unsent text survives quitting the app, and a broken file is dropped', () => {
  let file: string | undefined
  const store = {
    read: () => file,
    write: (v: string) => void (file = v),
    remove: () => void (file = undefined),
  }
  const d = new Drafts(store)
  d.set('a', 'unsent text')
  expect(file).toBeUndefined()
  vi.advanceTimersByTime(400)
  expect(new Drafts(store).get('a')).toBe('unsent text')
  d.set('a', '')
  d.save()
  expect(new Drafts(store).get('a')).toBe('')
  file = '{broken'
  expect(new Drafts(store).get('a')).toBe('')
  d.clear()
  expect(file).toBeUndefined()
})

const lists = (): Lists => {
  let l = EMPTY
  for (const m of greeting()) l = applyMessage(l, m.type === 'agents.changed' ? { ...m, available: ['claude'] } : m)
  for (const [id, repos] of Object.entries(trees)) l = applyTree(l, id, repos)
  return l
}
test('handing off: reports what is missing, and continues with a Bot that has an open chat', () => {
  const l = lists()
  const where = { hostId: 'laptop', worktreeId: 'tabs' }
  const text = 'Do it'
  const seoha = { kind: 'member', id: 'seoha' } as const
  const harin = { kind: 'member', id: 'harin' } as const
  expect(planOf(l, { text: ' ', fresh: false })).toEqual({ kind: 'missing', what: 'text' })
  expect(planOf(l, { text, fresh: false })).toEqual({ kind: 'missing', what: 'who' })
  expect(planOf(l, { text, who: harin, fresh: false })).toEqual({ kind: 'missing', what: 'where' })
  expect(planOf(l, { text, who: harin, where: { hostId: 'server', worktreeId: 'x' }, fresh: false }).kind).toBe(
    'missing',
  )
  expect(planOf(l, { text, who: seoha, where, fresh: false })).toMatchObject({
    kind: 'continue',
    session: { hostId: 'laptop', sessionId: 'release' },
  })
  const create = { kind: 'create', ...where, agent: 'claude', memberId: 'seoha' }
  expect(planOf(l, { text, who: seoha, where, fresh: true })).toEqual(create)
  expect(planOf(l, { text, who: { kind: 'agent', agent: 'codex' }, where, fresh: false }).kind).toBe('noAgent')
  expect(homeOf(l, 'seoha')).toMatchObject({ hostId: 'laptop', worktreeId: 'release' })
  expect(homeOf(l, 'harin')).toBeUndefined()
  expect(agentsAt(l, 'server')).toEqual([])
})

test('old device listings offer Antigravity only when it is available', () => {
  const l = { ...lists(), available: { laptop: ['gemini', 'antigravity'], server: ['gemini'] } }
  expect(agentsAt(l)).toEqual(['antigravity'])
  expect(agentsAt(l, 'server')).toEqual([])
})

test('does not open a new assistant if there is one, and does not continue with a terminal agent', () => {
  const l = lists()
  expect(assistantHost(l)).toBeUndefined()
  const { assistant: _gone, ...teams } = l.teams!
  expect(assistantHost({ ...l, teams })).toBe('laptop')
  expect(whoIs(l, { hostId: 'laptop', sessionId: 'assistant' }).assistant).toBe(true)
  expect(whoIs(l, { hostId: 'laptop', sessionId: 'release' })).toMatchObject({ name: '서하', host: '노트북' })
  const seoha = l.teams!.members.find((m) => m.id === 'seoha')
  const sessions = { laptop: l.sessions['laptop']!.map((s) => ({ ...s, terminalId: s.sessionId })) }
  expect(openChat({ ...l, sessions }, seoha)).toBeUndefined()
})

test('reads bold text directly followed by Hangul and tables, and opens only web addresses', () => {
  const [p, table] = parseMarkdown('**설치(맥)**은 됐어요\n\n| a | b |\n| --- | --- |\n| 1 | 2 |').children
  expect(p).toMatchObject({ children: [{ type: 'strong' }, { type: 'text', value: '은 됐어요' }] })
  expect(table?.type).toBe('table')
  expect([canOpen('https://a.b'), canOpen('file:///etc'), canOpen('/src/a.ts')]).toEqual([true, false, false])
})

test('moves a waiting message relative to its neighbor, and not past either end', () => {
  const q = ['a', 'b', 'c'].map((id): QueuedMessage => ({
    id,
    text: id,
    version: '1',
    state: 'waiting',
    held: false,
    editable: true,
  }))
  expect(moveAction(q, 'b', -1)).toEqual({ op: 'move', messageId: 'b', side: 'before', anchorId: 'a' })
  expect(moveAction(q, 'b', 1)).toEqual({ op: 'move', messageId: 'b', side: 'after', anchorId: 'c' })
  expect(moveAction(q, 'a', -1)).toBeUndefined()
  expect(moveAction(q, 'c', 1)).toBeUndefined()
  expect(moveAction(q, 'x', 1)).toBeUndefined()
})

test('with no model chosen, treats the default model as the current one and does not invent a model missing from the list', () => {
  const models: AgentModel[] = [
    { id: 'a', label: 'A', isDefault: false, efforts: [] },
    { id: 'b', label: 'B', isDefault: true, efforts: [{ value: 'high', label: 'High' }] },
  ]
  expect(modelNow(models, undefined)?.id).toBe('b')
  expect(modelNow(models, 'a')?.id).toBe('a')
  expect(modelNow(models, 'gone')).toBeUndefined()
})

{
  const o = {
    models: [
      {
        id: 'opus',
        label: 'Opus',
        isDefault: true,
        defaultEffort: 'medium',
        efforts: [
          { value: 'low', label: 'low' },
          { value: 'high', label: 'high' },
        ],
      },
      { id: 'sonnet', label: 'Sonnet', isDefault: false, efforts: [] },
    ],
    permissionModes: ['ask', 'full-access'] as const,
  }
  const options = { ...o, permissionModes: [...o.permissionModes] }

  test("with nothing chosen, sends nothing so the computer's defaults apply", () => {
    expect(startSettings(options, {})).toEqual({})
  })
  test('uses the model set on the Bot when none is chosen, and the chosen one otherwise', () => {
    expect(startSettings(options, {}, 'sonnet')).toEqual({ model: 'sonnet' })
    expect(startSettings(options, { model: 'opus' }, 'sonnet')).toEqual({ model: 'opus' })
  })
  test("if the list could not be read, sends only the Bot's model", () => {
    expect(startSettings(undefined, { model: 'opus', effort: 'high', permissionMode: 'ask' }, 'sonnet')).toEqual({
      model: 'sonnet',
    })
  })
  test('does not send a reasoning effort the model lacks or a permission missing from the list', () => {
    expect(startSettings(options, { model: 'sonnet', effort: 'high', permissionMode: 'auto' })).toEqual({
      model: 'sonnet',
    })
    expect(startSettings(options, { effort: 'high', permissionMode: 'full-access' })).toEqual({
      effort: 'high',
      permissionMode: 'full-access',
    })
  })
}

test('handoff bounds recent chat context and quotes instructions while excluding tools and private reasoning', async () => {
  const { chatHandoff } = await import('@pitter/protocol')
  const prompt = chatHandoff([
    { id: 'u', revision: 1, kind: 'user', text: 'old' + 'z'.repeat(40000) },
    { id: 'r', revision: 1, kind: 'reasoning', text: 'private' },
    { id: 't', revision: 1, kind: 'tool', text: 'secret' },
    { id: 'a', revision: 1, kind: 'assistant', text: '```latest' },
  ])
  expect(prompt).toContain('````text')
  expect(prompt).toContain('latest')
  expect(prompt).not.toMatch(/private|secret/)
  expect(prompt).toContain('old')
  expect(prompt.length).toBeLessThan(37000)
})

test('gaps follow chronological neighbors before list inversion', () => {
  const row = (kind: AgentItem['kind']) => talkRows([{ id: 'x', revision: 1, kind }])[0]!
  const run = row('tool'),
    user = row('user'),
    para = row('assistant'),
    card = { key: 'a', item: approvalItem('a', 'a', '') }
  expect([
    talkGap(undefined, user),
    talkGap(run, run),
    talkGap(run, para),
    talkGap(para, para),
    talkGap(user, run),
    talkGap(para, card),
    talkGap(card, para),
    talkGap(para, user),
  ]).toEqual([0, 0, 8, 12, 16, 16, 16, 32])
})

test('elapsed time and settlement count only the latest turn and distinct edited paths', async () => {
  const { elapsed, lastTurn, turnSummary, awayFromLatest } = await import('../src/state/talk')
  const { translator } = await import('../src/i18n/text')
  const t = translator('en')
  expect([12000, 3900000].map(elapsed)).toEqual(['0:12', '1:05:00'])
  expect([0, 120, 121].map(awayFromLatest)).toEqual([false, false, true])
  expect(turnSummary(lastTurn([], 0), t)).toBe('Finished')
  const summary = lastTurn([
    { id: 'a', revision: 1, kind: 'diff', label: 'old' },
    { id: 'user', revision: 1, kind: 'user', observedAt: 1000 },
    { id: 'b', revision: 1, kind: 'diff', label: 'file' },
    {
      id: 'c',
      revision: 1,
      kind: 'turn',
      observedAt: 13000,
      activity: { edits: [{ path: 'file', added: 1, removed: 0 }] },
    },
  ])
  expect(turnSummary(summary, t)).toBe('Worked for 12s · Files: 1')
})

test('handoff waits for every current question and approval, ignoring historical prompts', () => {
  const [first, second] = talks().upload!.slice(1)
  const approval = approvalItem('approval', 'Review', '')
  const resolved = (item: AgentItem): AgentItem => ({ ...item, ask: { ...item.ask!, state: 'resolved', answers: [] } })
  expect(handoffBlockedByAsk([first!, second!])).toBe(true)
  expect(handoffBlockedByAsk([resolved(first!), second!])).toBe(true)
  expect(handoffBlockedByAsk([resolved(first!), resolved(second!)])).toBe(false)
  expect(handoffBlockedByAsk([approval])).toBe(true)
  expect(
    handoffBlockedByAsk([
      { ...approval, historical: true },
      { ...first!, historical: true },
    ]),
  ).toBe(false)
})

test('a running command is shown without the shell program around it', () => {
  expect(
    toolInput(String.raw`"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command git push`),
  ).toBe('git push')
  expect(toolInput('/bin/zsh -lc pnpm test')).toBe('pnpm test')
  expect(toolInput('pnpm test')).toBe('pnpm test')
  expect(toolInput('bash scripts/build.sh')).toBe('bash scripts/build.sh')
})
