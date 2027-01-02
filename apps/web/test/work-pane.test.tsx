import type {
  AgentSummary,
  ApprovalRequest,
  BrowserSpaceView,
  Member,
  ServerMessage,
  VideoJob,
  WorkCard,
} from '@pitter/protocol'
import { DEFAULT_PERSONALITY } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { shortPath, workViews } from '../src/work/work-view.js'
import { WorkPane } from '../src/work/WorkPane.js'
import { fakeClient } from './fake-client.js'
import { AgentActivity } from '../src/chrome/AgentActivity.js'
import { agentActivityItems, type ActivityItem } from '../src/chrome/agent-activity-model.js'
import { useAsks } from '../src/work/useWork.js'

const ref = { hostId: 'h', sessionId: 's' }
const card = (more: Partial<WorkCard> = {}): WorkCard => ({
  ...ref,
  state: 'working',
  files: [],
  fileCount: 0,
  ...more,
})
const session: AgentSummary = {
  ...ref,
  worktreeId: 'w',
  agent: 'claude',
  status: 'working',
  title: 'Build the page',
  lastMessage: 'On it',
  updatedAt: 1,
}
const job: VideoJob = {
  id: 'v',
  kind: 'render',
  episode: '/v/e.json',
  status: 'running',
  progress: { frame: 62, total: 100 },
  session: ref,
  createdAt: 1,
}
const space: BrowserSpaceView = {
  id: 'b',
  name: 'research',
  state: 'agent',
  running: true,
  session: ref,
  pages: [],
  last: { at: 1000, do: 'click', site: 'example.com' },
}
const files = [{ path: 'a.ts', added: 1, removed: 0 }]
const base = { agents: { h: [session] }, members: [], trees: {}, browserSpaces: [], videoJobs: [], disconnected: false }
const one = (over: object, c: WorkCard, now = 0) => workViews({ ...base, ...over }, [c], now)[0]!

const bot: Member = {
  id: 'm',
  name: 'Mina',
  color: '#4B76D1',
  role: '',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  session: { ...ref, worktreeId: 'w' },
  createdAt: 0,
}

test('shows only one of question, video, browser, edited file and message, in that order, when they overlap', () => {
  const all = { browserSpaces: [space], videoJobs: [job] }
  expect(one(all, card({ state: 'attention', ask: 'git push', files })).body).toEqual({ kind: 'ask', text: 'git push' })
  expect(one(all, card({ files })).body.kind).toBe('video')
  expect(one({ browserSpaces: [space] }, card({ files })).body.kind).toBe('browser')
  expect(one({}, card({ files, fileCount: 3 })).body).toEqual({ kind: 'files', files, more: 2 })
  expect(one({}, card()).body).toEqual({ kind: 'text', text: 'On it' })
})

test('keeps the browser through a short pause, and shows the edited file after a long one', () => {
  const idle = { browserSpaces: [{ ...space, running: false }] }
  expect(one(idle, card({ files }), 20_000).body.kind).toBe('browser')
  expect(one(idle, card({ files }), 40_000).body.kind).toBe('files')
})

test('shows needs attention when the browser waits for a person, and opens that space', () => {
  const v = one({ browserSpaces: [{ ...space, state: 'waiting' as const }] }, card())
  expect(v).toMatchObject({ state: 'attention', target: { kind: 'space', spaceId: 'b' } })
})

test('shows unlinked videos separately and hides finished ones', () => {
  const { session: _, ...alone } = job
  const views = workViews({ ...base, videoJobs: [alone, { ...job, id: 'x', status: 'done' }] }, [card()], 0)
  expect(views.map((v) => v.key)).toEqual(['h\u0000s', 'video:v'])
})

test('shows the Bot name and its job for a Bot, and disconnected when the server drops', () => {
  expect(one({ members: [bot] }, card())).toMatchObject({ name: 'Mina', task: 'Build the page' })
  expect(one({ disconnected: true }, card()).state).toBe('unknown')
  expect(one({ disconnected: true }, card({ state: 'done' })).state).toBe('done')
})

test('shortens a path to one inside the worktree', () => {
  expect(shortPath('/p/app/src/a.ts', '/p/app')).toBe('src/a.ts')
  expect(shortPath('C:\\p\\app\\src\\a.ts', 'C:\\p\\app')).toBe('src/a.ts')
  expect(shortPath('/other/place/a.ts', '/p/app')).toBe('place/a.ts')
  expect(shortPath('src/deep/er/a.ts', undefined)).toBe('src/deep/er/a.ts')
})

test('shows the current tool with its name', () => {
  const worktree = { id: 'w', branch: 'b', isMain: true, displayName: 'b', terminals: [], rootPath: '/p/app' }
  const trees = { h: [{ id: 'r', name: 'app', worktrees: [worktree] }] }
  const tool = { name: 'Edit', target: '/p/app/src/a.ts' }
  expect(one({ trees }, card({ tool })).now).toEqual({ name: 'Edit', target: 'src/a.ts' })
  expect(one({}, card({ files })).now).toBe('On it')
})

async function open() {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.start()
  await act(() => new Promise((r) => setTimeout(r, 0)))
  const onVideo = vi.fn()
  const onChat = vi.fn()
  const view = render(
    <I18nProvider lang="en">
      <WorkPane store={store} owners={new Map()} onVideo={onVideo} onChat={onChat} />
    </I18nProvider>,
  )
  const emit = (m: ServerMessage) => act(() => fake.emit(m))
  const watches = () => fake.sent.flatMap((m) => (m.type === 'work.watch' ? [m.on] : []))
  return { fake, onChat, onVideo, emit, watches, close: view.unmount }
}

test('asks the server to turn it on only while it is being viewed', async () => {
  const t = await open()
  expect(t.watches()).toEqual([true])
  t.close()
  expect(t.watches()).toEqual([true, false])
})

test('a session started from a channel also shows the Bot name', () => {
  const owners = new Map([[JSON.stringify(['h', 's']), 'm']])
  expect(one({ members: [{ ...bot, session: undefined }], owners }, card())).toMatchObject({
    name: 'Mina',
    member: { id: 'm' },
  })
})

test('filters cards, and clicking one opens the chat and video', async () => {
  const t = await open()
  expect(screen.getByText('Loading')).toBeTruthy()
  t.emit({ v: 1, type: 'work.changed', cards: [] })
  expect(screen.getByText('No agents are working right now.')).toBeTruthy()
  t.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h',
    sessions: [session, { ...session, sessionId: 'q', title: 'Deploy', status: 'attention' }],
    available: [],
  })
  const status = { engine: true, ffmpeg: true, whisper: true, uv: true, sculta: true }
  t.emit({ v: 1, type: 'video.changed', status, jobs: [job] })
  const cards = [card(), card({ sessionId: 'q', state: 'attention', ask: 'pnpm deploy' })]
  t.emit({ v: 1, type: 'work.changed', cards })
  const bar = screen.getByRole('progressbar')
  expect(bar.getAttribute('aria-valuenow')).toBe('62')
  const fill = bar.firstElementChild as HTMLElement
  expect(fill.style.transform).toBe('scaleX(0.62)')
  expect(fill.style.width).toBe('')
  fireEvent.click(screen.getByRole('button', { name: 'Build the page: Open video' }))
  expect(t.onVideo).toHaveBeenCalledWith('v')
  fireEvent.click(screen.getByRole('button', { name: 'Needs you 1' }))
  const list = screen.getAllByRole('listitem')
  expect(list).toHaveLength(1)
  expect(within(list[0]!).getByText('pnpm deploy')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Deploy: Answer' }))
  expect(t.onChat).toHaveBeenCalledWith(expect.objectContaining({ hostId: 'h', sessionId: 'q' }))
})

test('a terminal that needs attention shows its last message and opens that terminal', async () => {
  const t = await open()
  t.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h',
    available: [],
    sessions: [{ ...session, terminalId: 's', status: 'attention' }],
  })
  t.emit({ v: 1, type: 'work.changed', cards: [card({ state: 'attention' })] })
  expect(screen.getByText('On it')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Build the page: Open terminal' }))
  expect(t.onChat).toHaveBeenCalledWith({ kind: 'terminal', hostId: 'h', sessionId: 's' })
})

test('shows plain previews in the body and footer', () => {
  const agents = { h: [{ ...session, lastMessage: '# **굵게**와 `코드`\n- [링크](url)' }] }
  expect(one({ agents }, card()).body).toEqual({ kind: 'text', text: '굵게와 코드 링크' })
  expect(one({ agents }, card({ files })).now).toBe('굵게와 코드 링크')
})

test('groups cards by urgency and hides raw tool input from older servers', async () => {
  const t = await open()
  t.emit({
    v: 1,
    type: 'work.changed',
    cards: [
      card({ task: 'Find', tool: { name: 'shell', target: '/bin/zsh -lc "rg private"' } }),
      card({
        sessionId: 'a',
        state: 'attention',
        task: 'Ask',
        tool: { name: 'request_user_input_async', target: '{"questions":["private"]}' },
      }),
    ],
  })
  expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
    'Needs you',
    'Working',
    'Finished in the last 10 minutes 0',
  ])
  expect(screen.getByText('Nothing here.')).toBeTruthy()
  expect(screen.getByText('Running command rg')).toBeTruthy()
  expect(screen.getByText('Requesting input')).toBeTruthy()
  expect(document.body.innerHTML).not.toMatch(/questions|private|zsh/)
})

test('keeps readable file actions and compact multi-hour timers', async () => {
  const t = await open()
  t.emit({
    v: 1,
    type: 'work.changed',
    cards: [
      card({
        task: '———— From: ORCA_SESSION_a\n\nReview',
        startedAt: Date.now() - 7954000,
        tool: { name: 'Edit', target: '{"file_path":"/p/src/a.ts"}' },
      }),
    ],
  })
  expect(screen.getByText('2h 12m')).toBeTruthy()
  expect(screen.getByText('Edit src/a.ts')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Review: Open chat' })).toBeTruthy()
})

test('an approval is decided on its card, and a question still opens the chat', async () => {
  const t = await open()
  const other = { ...ref, sessionId: 'q' }
  t.emit({ v: 1, type: 'work.changed', cards: [card({ state: 'attention' }), card({ ...other, state: 'attention' })] })
  const options = [
    { id: 'yes', label: 'Allow', intent: 'allow_once' },
    { id: 'no', label: 'Deny', intent: 'reject_once' },
  ]
  const approval = { state: 'pending' as const, title: 'Run deploy?', detail: 'pnpm deploy', options }
  const ask = { state: 'pending' as const, questions: [] }
  const asks = [
    { ...ref, item: { id: 'p', revision: 3, kind: 'approval' as const, approval } },
    { ...other, item: { id: 'q', revision: 1, kind: 'question' as const, ask } },
  ]
  t.emit({ v: 1, type: 'asks.changed', asks })
  expect(screen.getByText('pnpm deploy')).toBeTruthy()
  expect(screen.getAllByRole('button', { name: /: Answer$/ })).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Deny' }).disabled).toBe(true)
  const sent = t.fake.sent.filter((m) => m.type === 'agent.approve')
  expect(sent).toEqual([expect.objectContaining({ ...ref, itemId: 'p', revision: 3, optionId: 'yes' })])
  t.emit({ v: 1, type: 'asks.changed', asks: [] })
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull()
  t.close()
  expect(t.fake.sent).toContainEqual({ v: 1, type: 'asks.watch', on: false })
})
test('a card shows the question of its approval once', async () => {
  const t = await open()
  const title = 'Run deploy?'
  const waiting = { ...session, status: 'attention' as const, lastMessage: title }
  t.emit({ v: 1, type: 'agents.changed', hostId: 'h', sessions: [waiting], available: [] })
  t.emit({ v: 1, type: 'work.changed', cards: [card({ state: 'attention', task: title })] })
  const approval = { state: 'pending' as const, title, options: [{ id: 'yes', label: 'Allow', intent: 'allow_once' }] }
  t.emit({ v: 1, type: 'asks.changed', asks: [{ ...ref, item: { id: 'p', revision: 1, kind: 'approval', approval } }] })
  expect(screen.getAllByText(title)).toHaveLength(1)
})

test('an approval with its own review window is not offered twice', async () => {
  const t = await open()
  t.emit({ v: 1, type: 'work.changed', cards: [card({ state: 'attention' })] })
  const approval = { state: 'pending' as const, title: 'Run?', options: [{ id: 'y', label: 'Allow', intent: 'allow' }] }
  const session = { ...ref, itemId: 'p', revision: 1 }
  const request = { id: 'r', state: 'pending', session } as unknown as ApprovalRequest
  t.emit({ v: 1, type: 'approvals.changed', requests: [request] })
  t.emit({ v: 1, type: 'asks.changed', asks: [{ ...ref, item: { id: 'p', revision: 1, kind: 'approval', approval } }] })
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull()
  expect(screen.getByRole('button', { name: /: Answer$/ })).toBeTruthy()
})

const activity: ActivityItem = { id: 'one', agent: 'Writer', title: 'Draft', time: 3, kind: 'started' }
test('a failed workflow updates the same run and never exposes a raw failure', () => {
  const run = { id: 'one', workflowId: 'flow', trigger: 'Manual', ticketId: null, number: 1, steps: {}, startedAt: 3 }
  const names = new Map([['flow', 'Review']])
  const before = agentActivityItems([], [{ ...run, status: 'running' }], [], 1, names)
  const after = agentActivityItems(
    [],
    [{ ...run, status: 'failed', error: 'internal detail', endedAt: 4 }],
    [],
    1,
    names,
  )
  expect(after).toMatchObject([{ id: before[0]!.id, kind: 'failed', target: { run: 'one' } }])
  expect(JSON.stringify(after)).not.toContain('internal detail')
})
const feed = (items: ActivityItem[], props: Partial<React.ComponentProps<typeof AgentActivity>> = {}) => (
  <I18nProvider lang="en">
    <AgentActivity items={items} {...props} />
  </I18nProvider>
)
const feedButton = (name: string) => screen.getByRole('button', { name })
test('an action that disappears keeps keyboard focus in the same card', () => {
  const view = render(feed([{ ...activity, kind: 'waiting' }], { onDeny: vi.fn() }))
  const row = screen.getByRole('listitem')
  act(() => feedButton('Deny').focus())
  view.rerender(feed([activity]))
  expect(row.contains(document.activeElement)).toBe(true)
})

test('one card per id, counts current states and announces only the latest change', () => {
  const view = render(feed([activity]))
  const row = screen.getByRole('listitem')
  const live = screen.getByRole('status')
  expect(live.textContent).toContain('Writer Started')
  const waiting = { ...activity, kind: 'waiting' as const, title: 'Review' }
  view.rerender(feed([activity, waiting]))
  expect(screen.getByRole('listitem')).toBe(row)
  expect(screen.getByText('0 working · 1 waiting')).toBeTruthy()
  expect(live.textContent).toBe('Writer Waiting for input Review')
  const node = live.firstChild
  view.rerender(feed([{ ...activity, id: 'other', agent: 'Other' }, waiting]))
  expect(live.firstChild).toBe(node)
  expect(live.textContent).not.toContain('Other')
  expect(screen.queryByRole('button', { name: 'Approve once' })).toBeNull()
})

test('only the front card is interactive until focus, hover or tap expands the pile', () => {
  const items = ['a', 'b', 'c', 'd'].map((id) => ({ ...activity, id }))
  const { container } = render(feed(items, { onDismiss: vi.fn() }))
  expect(container.querySelectorAll('li:not([hidden])')).toHaveLength(3)
  expect(container.querySelectorAll('li[inert][aria-hidden=true]')).toHaveLength(3)
  expect(screen.getAllByRole('button', { name: 'Dismiss' })).toHaveLength(1)
  const toggle = feedButton('Show all')
  act(() => toggle.focus())
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getAllByRole('listitem')).toHaveLength(4)
  fireEvent.keyDown(toggle, { key: 'Escape' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(screen.getByRole('listitem'))
  fireEvent.click(feedButton('Fold'))
  fireEvent.mouseEnter(screen.getByRole('region'))
  expect(feedButton('Fold')).toBe(toggle)
})

test.each([
  ['waiting', 'Approve once', 'onApprove'],
  ['waiting', 'Deny', 'onDeny'],
  ['finished', 'View', 'onView'],
  ['failed', 'Try again', 'onRetry'],
  ['started', 'Dismiss', 'onDismiss'],
] as const)('%s offers %s only with a callback', (kind, label, prop) => {
  const call = vi.fn()
  const view = render(feed([{ ...activity, kind }]))
  expect(screen.queryByRole('button', { name: label })).toBeNull()
  view.rerender(feed([{ ...activity, kind }], { [prop]: call }))
  fireEvent.click(feedButton(label))
  expect(call).toHaveBeenCalledWith(activity.id)
})

test('pauses expiry under hover and keyboard focus, then dismisses only the completed item', ({ onTestFinished }) => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const dismiss = vi.fn()
  render(feed([activity, { ...activity, id: 'done', kind: 'finished' }], { onDismiss: dismiss }))
  const region = screen.getByRole('region')
  act(() => {
    vi.advanceTimersByTime(2000)
  })
  fireEvent.mouseEnter(region)
  act(() => {
    vi.advanceTimersByTime(9000)
  })
  const close = within(screen.getAllByRole('listitem')[0]!).getByRole('button')
  act(() => close.focus())
  fireEvent.mouseLeave(region)
  act(() => {
    vi.advanceTimersByTime(9000)
  })
  expect(dismiss).not.toHaveBeenCalled()
  act(() => close.blur())
  act(() => {
    vi.advanceTimersByTime(6000)
  })
  expect(dismiss).toHaveBeenCalledExactlyOnceWith('done')
})

test('uses scoped session identity, ignores hidden sessions and old completions', () => {
  const events = [{ ...ref, at: 4, kind: 'workDone' as const }]
  const model = (status: AgentSummary['status'], since = 1) =>
    agentActivityItems(
      [
        { ...session, status },
        { ...session, hidden: true, sessionId: 'private' },
      ],
      [],
      events,
      since,
      new Map(),
    )
  expect(model('working')[0]?.kind).toBe('started')
  expect(model('attention')[0]).toMatchObject({ kind: 'waiting', id: model('working')[0]?.id })
  expect(model('idle')[0]?.kind).toBe('finished')
  expect(model('idle', 5)).toEqual([])
  expect(model('unknown')).toEqual([])
})

test('the work floor and activity share one approval feed until both leave', () => {
  const fake = fakeClient()
  function Reader() {
    const asks = useAsks(fake.client, true)
    return <span>{asks.length}</span>
  }
  const first = render(<Reader />)
  const second = render(<Reader />)
  const watches = () => fake.sent.flatMap((m) => (m.type === 'asks.watch' ? [m.on] : []))
  expect(watches()).toEqual([true])
  second.unmount()
  expect(watches()).toEqual([true])
  act(() =>
    fake.emit({ type: 'asks.changed', v: 1, asks: [{ ...ref, item: { id: 'a', revision: 1, kind: 'approval' } }] }),
  )
  expect(first.container.textContent).toBe('1')
  first.unmount()
  expect(watches()).toEqual([true, false])
})
