import { formatDateTime, type AgentItem } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, onTestFinished } from 'vitest'
import { createPitterStore, usePitter, type AgentTab } from '../src/api/store.js'
import { AgentItems } from '../src/agent/AgentItems.js'
import { groupTools, Reasoning } from '../src/agent/ToolLines.js'
import { AgentPane } from '../src/agent/AgentPane.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

const items: AgentItem[] = [
  { id: 'u1', revision: 1, kind: 'user', text: 'List the plans' },
  { id: 'a1', revision: 1, kind: 'assistant', text: 'Four plans landed.' },
  { id: 't1', revision: 2, kind: 'tool', tool: { name: 'Bash', input: 'git log v0.3.0..v0.3.1', state: 'completed' } },
  {
    id: 'p1',
    revision: 3,
    kind: 'approval',
    approval: {
      title: 'Run rm -rf build?',
      detail: 'rm -rf build',
      state: 'pending',
      options: [
        { id: 'allow', label: 'Allow', intent: 'allow' },
        { id: 'reject', label: 'Reject', intent: 'reject' },
      ],
    },
  },
  { id: 'x1', revision: 1, kind: 'unknown', label: 'orca-card' },
]

async function setup(working = false, initialItems = items, agent = 'claude', localChat?: true) {
  const fake = fakeClient({ hosts: [connectedHost({ localChat })], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary({ agent })], available: ['claude'] })
  store.attachAgent('h1', 's1')
  const tab = store.get().tabs[0] as AgentTab
  render(
    <I18nProvider lang="en">
      <AgentPane store={store} tab={tab} active />
    </I18nProvider>,
  )
  await flush()
  await act(async () => {
    fake.emit({ v: 1, type: 'agent.snapshot', hostId: 'h1', sessionId: 's1', items: initialItems, working })
  })
  return { fake, store }
}

test('the chat card counts the current turn and uses the existing stop request', async () => {
  const { fake } = await setup(true, [
    { id: 'before', kind: 'tool', revision: 1, observedAt: 10, tool: { name: 'Old', input: '', state: 'completed' } },
    { id: 'question', kind: 'user', revision: 1, observedAt: 20, text: 'Check' },
    {
      id: 'build',
      kind: 'tool',
      revision: 1,
      observedAt: 30,
      tool: { name: 'Build', input: '', state: 'running', output: 'Compiling' },
    },
  ])
  const bar = screen.getByRole('progressbar', { name: 'Run steps' })
  const activity = screen.getByRole('region', { name: 'Run activity' })
  expect(within(activity).getByRole('status').textContent?.trim()).toBeTruthy()
  expect(bar.getAttribute('aria-valuetext')).toBe('0 of 1 steps')
  const region = screen.getByRole('region', { name: 'Run steps' })
  const toggle = region.querySelector<HTMLButtonElement>('button[aria-expanded]')!
  fireEvent.click(toggle)
  expect(screen.getByText('Compiling')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  await flush()
  const requests = fake.sent.filter((x) => x.type === 'agent.stop')
  expect(requests).toHaveLength(1)
  const reqId = requests[0]?.reqId
  if (!reqId) throw new Error('missing stop request')
  await act(async () => fake.emit({ v: 1, type: 'agent.done', reqId }))
})

test('retired agent chats keep the transcript without a composer or terminal resume', async () => {
  const { store, fake } = await setup(false, items.slice(0, 2), 'gemini')
  expect(await screen.findByText('Four plans landed.')).toBeTruthy()
  expect(screen.getByText(/Start a new chat with another agent/)).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
  const tab = store.get().tabs[0]!
  expect(fake.sent.some((m) => m.type === 'agent.options')).toBe(false)
  expect(store.sendAgent(tab.id, 'continue')).toBe(false)
  store.openAgentTerminal(tab.id)
  expect(fake.sent.some((m) => m.type === 'agent.send' || m.type === 'agent.terminal')).toBe(false)
})

test('renders user bubble, assistant text, tool card, approval buttons', async () => {
  const { fake } = await setup()
  expect(screen.getByText('List the plans')).toBeTruthy()
  expect(await screen.findByText('Four plans landed.')).toBeTruthy()
  expect(screen.getByText('git log v0.3.0..v0.3.1')).toBeTruthy()
  expect(screen.getByText('Done')).toBeTruthy()
  expect(screen.getByText('Run rm -rf build?')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
  fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
  expect(fake.sent.filter((m) => m.type === 'agent.approve')).toHaveLength(1)
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.approve', itemId: 'p1', revision: 3, optionId: 'reject' })
})

test('groups consecutive tools and breaks the group at an answer or approval', () => {
  const tool = (id: string): AgentItem => ({
    id,
    revision: 1,
    kind: 'tool',
    tool: { name: 'Bash', input: id, state: 'completed' },
  })
  const say = (id: string, kind: AgentItem['kind']): AgentItem => ({ id, revision: 1, kind, text: id })
  const turn = (id: string, label: string): AgentItem => ({ id, revision: 1, kind: 'turn', label })
  const ids = (list: AgentItem[]) => groupTools(list).map((r) => (Array.isArray(r) ? r.map((i) => i.id) : r.id))
  expect(ids([say('r1', 'reasoning'), tool('a'), say('r2', 'reasoning'), tool('b'), say('r3', 'reasoning')])).toEqual([
    'r1',
    ['a', 'r2', 'b'],
    'r3',
  ])
  expect(ids([tool('a'), say('x', 'assistant'), tool('b')])).toEqual(['a', 'x', 'b'])
  expect(ids([tool('a'), turn('ok', 'completed'), tool('b')])).toEqual([['a', 'ok', 'b']])
  // A failed turn is something a person must know about, so it is not hidden inside a group.
  expect(ids([tool('a'), turn('bad', 'failed'), tool('b')])).toEqual(['a', 'bad', 'b'])
})

test('while working, a collapsed group shows the tool now running', () => {
  const run = (state: 'running' | 'completed'): AgentItem[] => [
    { id: 'a', revision: 1, kind: 'tool', tool: { name: 'Bash', input: 'pnpm lint', state: 'completed' } },
    { id: 'b', revision: 1, kind: 'tool', tool: { name: 'Bash', input: 'pnpm test', state } },
  ]
  const ui = (state: 'running' | 'completed') => (
    <I18nProvider lang="ko">
      <AgentItems
        items={run(state)}
        working={state === 'running'}
        onApprove={() => undefined}
        onAnswer={async () => 'sent'}
      />
    </I18nProvider>
  )
  const r = render(ui('running'))
  expect(r.getByText('pnpm test')).toBeTruthy()
  expect(r.queryByText('pnpm lint')).toBeNull()
  r.rerender(ui('completed'))
  expect(r.queryByText('pnpm test')).toBeNull()
  expect(r.getByText('도구 2개 사용')).toBeTruthy()
})

test('enter sends and shift-enter adds line', async () => {
  const { fake } = await setup()
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: 'next step' } })
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
  expect(fake.sent.some((m) => m.type === 'agent.send')).toBe(false)
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.send', hostId: 'h1', sessionId: 's1', text: 'next step' })
  const request = fake.sent.at(-1)
  if (request?.type !== 'agent.send' || !request.reqId) throw new Error('Missing acknowledgement ID')
  const reqId = request.reqId
  await act(async () => {
    fake.emit({ v: 1, type: 'agent.done', reqId })
  })
  expect((box as HTMLTextAreaElement).value).toBe('')
})

test('ignores enter while composing', async () => {
  const { fake } = await setup()
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: '한글' } })
  fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
  fireEvent.keyDown(box, { key: 'Enter', keyCode: 229 })
  expect(fake.sent.some((m) => m.type === 'agent.send')).toBe(false)
})

test('shows stop while working', async () => {
  const { fake } = await setup(true)
  fireEvent.click(screen.getByRole('button', { name: 'Stop Claude Code' }))
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.stop', hostId: 'h1', sessionId: 's1' })
  expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
})

test('an accepted stop is reported as information, not an error', async () => {
  const { fake, store } = await setup(true)
  fireEvent.click(screen.getByRole('button', { name: 'Stop Claude Code' }))
  const request = fake.sent.at(-1)
  if (request?.type !== 'agent.stop' || !request.reqId) throw new Error('missing stop request')
  const { reqId } = request
  await act(async () => fake.emit({ v: 1, type: 'agent.done', reqId }))
  expect(store.get().notices.at(-1)).toMatchObject({ message: 'Stop request accepted.', tone: 'info' })
})

test('unknown item is visible', async () => {
  await setup()
  expect(screen.getByText('Unknown item: orca-card')).toBeTruthy()
})

test('first message shows while the session is being created', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'claude')
  const Pane = () => {
    const tab = usePitter(store, (s) => s.tabs[0]) as AgentTab
    return <AgentPane store={store} tab={tab} active />
  }
  render(
    <I18nProvider lang="en">
      <Pane />
    </I18nProvider>,
  )
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: 'hello there' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(screen.getByText('hello there')).toBeTruthy()
})

test('formats only answers as Markdown', async () => {
  const { fake } = await setup()
  const styled: AgentItem[] = [
    { id: 'u9', revision: 1, kind: 'user', text: '**My text**' },
    { id: 'a9', revision: 1, kind: 'assistant', text: '**Answer**' },
  ]
  await act(async () => {
    fake.emit({ v: 1, type: 'agent.snapshot', hostId: 'h1', sessionId: 's1', items: styled, working: false })
  })
  expect(screen.getByText('**My text**')).toBeTruthy()
  expect((await screen.findByText('Answer')).tagName).toBe('STRONG')
})

test('an image line still being written shows as text only after the answer ends', async () => {
  const { fake } = await setup(true)
  const show = (working: boolean) =>
    act(async () => {
      fake.emit({
        v: 1,
        type: 'agent.snapshot',
        hostId: 'h1',
        sessionId: 's1',
        working,
        items: [
          {
            id: 'a9',
            revision: 1,
            kind: 'assistant',
            text: 'Before\n::orca-vis',
            parts: [
              { kind: 'text', text: 'Before\n' },
              { kind: 'text', text: '::orca-vis', pending: true },
            ],
          },
        ],
      })
    })
  await show(true)
  expect(screen.getByText('Before')).toBeTruthy()
  expect(screen.queryByText('::orca-vis')).toBeNull()
  await show(false)
  expect(screen.getByText('::orca-vis')).toBeTruthy()
})

test('after a failed approval it can be chosen again, and once the answer is settled only the record remains', async () => {
  const { fake } = await setup()
  const reject = () => screen.getByRole('button', { name: 'Reject' }) as HTMLButtonElement
  fireEvent.click(reject())
  expect(reject().disabled).toBe(true)
  const message = fake.sent.at(-1)
  if (message?.type !== 'agent.approve' || !message.reqId) throw new Error()
  const reqId = message.reqId
  await act(async () => fake.emit({ v: 1, type: 'error', reqId, code: 'outcome_unknown', message: 'unknown' }))
  expect(reject().disabled).toBe(false)
  const approval = items.find((i) => i.id === 'p1')!.approval!
  const update = async (revision: number, state: 'pending' | 'resolved') =>
    act(async () =>
      fake.emit({
        v: 1,
        type: 'agent.items',
        hostId: 'h1',
        sessionId: 's1',
        items: [{ id: 'p1', revision, kind: 'approval', approval: { ...approval, state, selected: 'reject' } }],
        removed: [],
      }),
    )
  fireEvent.click(reject())
  await update(4, 'pending')
  expect(reject().disabled).toBe(false)
  await update(5, 'resolved')
  expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
  expect(document.querySelector('.approval-dock')).toBeNull()
  expect(screen.getByText('Answered: Reject')).toBeTruthy()
})

test('an empty snapshot removes the connecting message and allows writing', async () => {
  await setup(false, [])
  expect(screen.queryByText('Connecting…')).toBeNull()
  expect(screen.getByText('Start the conversation below.')).toBeTruthy()
  expect(document.querySelector<HTMLTextAreaElement>('[data-composer] textarea')?.readOnly).toBe(false)
})

test('Esc in the composer neither rejects nor stops while an approval is pending', async () => {
  const { fake } = await setup(true)
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
  expect(fake.sent.filter((m) => m.type === 'agent.approve' || m.type === 'agent.stop')).toHaveLength(0)
})

test('while working, the first Esc only cancels the quote and the next one stops the work', async () => {
  const { fake } = await setup(true, items.slice(0, 1))
  fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
  const field = screen.getByRole('textbox')
  expect(document.querySelector('.chat-reply')).toBeTruthy()
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(document.querySelector('.chat-reply')).toBeNull()
  expect(fake.sent.some((m) => m.type === 'agent.stop')).toBe(false)
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(fake.sent.at(-1)?.type).toBe('agent.stop')
})

test('chat handoff previews only messages, supports undo and keeps the original tab', async () => {
  const proto = HTMLDialogElement.prototype
  const saved = Object.getOwnPropertyDescriptors(proto)
  proto.showModal = function () {
    this.open = true
  }
  proto.close = function () {
    this.open = false
  }
  onTestFinished(() => {
    Reflect.deleteProperty(proto, 'showModal')
    Reflect.deleteProperty(proto, 'close')
    Object.defineProperties(proto, saved)
  })
  const { fake, store } = await setup()
  act(() =>
    fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude', 'codex'] }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Hand off to agent' }))
  const draft = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Preview context' })
  expect(draft.value).toContain('Four plans landed.')
  expect(draft.value).not.toContain('rm -rf')
  expect(draft.value).not.toContain('git log')
  fireEvent.change(draft, { target: { value: 'revised' } })
  fireEvent.click(screen.getByRole('button', { name: 'Restore original' }))
  expect(draft.value).toContain('List the plans')
  expect(fake.sent.some((m) => m.type === 'agent.create')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Start session' }))
  expect(fake.sent.filter((m) => m.type === 'agent.create')).toMatchObject([
    { worktreeId: 'wt-main', text: draft.value },
  ])
  expect(store.get().tabs[0]).toMatchObject({ sessionId: 's1' })
})

test.each([undefined, true] as const)('stop failure and explicit force confirmation (local %s)', async (localChat) => {
  const { fake } = await setup(true, items.slice(0, 2), 'claude', localChat)
  const button = () => screen.getByRole('button', { name: 'Stop Claude Code' })
  fireEvent.click(button())
  const req = fake.sent.at(-1)
  if (req?.type !== 'agent.stop' || !req.reqId) throw new Error('missing stop request')
  expect(screen.getByText(/Stopping…/)).toBeTruthy()
  await act(async () =>
    fake.emit({ v: 1, type: 'error', reqId: req.reqId, code: 'conflict', message: 'Provider refused' }),
  )
  expect(screen.getByText('Provider refused')).toBeTruthy()
  fireEvent.click(button())
  act(() =>
    fake.emit({
      v: 1,
      type: 'agent.items',
      hostId: 'h1',
      sessionId: 's1',
      items: [],
      removed: [],
      stopping: { id: 'interrupt', elapsed: 10000, force: true },
    }),
  )
  const saved = window.confirm
  onTestFinished(() => {
    window.confirm = saved
  })
  window.confirm = () => false
  fireEvent.click(screen.getByRole('button', { name: 'Force stop' }))
  expect(fake.sent.at(-1)?.type).toBe('agent.stop')
  window.confirm = () => true
  fireEvent.click(screen.getByRole('button', { name: 'Force stop' }))
  expect(fake.sent.at(-1)).toMatchObject({
    type: 'agent.forceStop',
    hostId: 'h1',
    sessionId: 's1',
    stopId: 'interrupt',
    reqId: expect.any(String),
  })
  act(() => fake.emit({ v: 1, type: 'agent.ended', hostId: 'h1', sessionId: 's1', reason: 'forced' }))
  expect(screen.getByText(/Session closed. Send/)).toBeTruthy()
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: 'resume' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  await flush()
  expect(fake.sent.slice(-2).map((m) => m.type)).toEqual(['agent.attach', 'agent.send'])
})

test('shows reset and retries just the failed turn without replaying user text', async () => {
  const resetsAt = 1900000000000
  const { fake } = await setup(false, [
    items[0]!,
    {
      kind: 'turn',
      label: 'failed',
      id: 'cut',
      revision: 1,
      reason: 'usage_limit',
      engine: 'codex',
      resetsAt,
      recovery: 'off',
      retryLimit: true,
    },
  ])
  expect(screen.getByText(/Usage limit reached/)).toBeTruthy()
  expect(screen.getByText(/Reset time/).textContent).toContain(formatDateTime(resetsAt, 'en'))
  expect(screen.queryByText(/turn failed/i)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Try again now' }))
  const request = fake.sent.at(-1)
  expect(request).toMatchObject({ type: 'agent.retryLimit', hostId: 'h1', sessionId: 's1', itemId: 'cut' })
  expect(request).not.toHaveProperty('text')
  if (request?.type === 'agent.retryLimit')
    await act(async () => fake.emit({ v: 1, type: 'agent.done', reqId: request.reqId }))
})

test('live reasoning follows new text until the reader scrolls up and resumes at the bottom', () => {
  const view = (text: string, live = true) => (
    <I18nProvider lang="en">
      <Reasoning id="r1" text={text} live={live} />
    </I18nProvider>
  )
  const { container, rerender } = render(view('First'))
  fireEvent.click(screen.getByRole('button'))
  const box = container.querySelector<HTMLDivElement>('.reasoning-text')!
  Object.defineProperties(box, { scrollHeight: { value: 800 }, clientHeight: { value: 200 } })
  rerender(view('Next'))
  expect(box.scrollTop).toBe(800)
  box.scrollTop = 50
  fireEvent.scroll(box)
  rerender(view('More'))
  expect(box.scrollTop).toBe(50)
  box.scrollTop = 600
  fireEvent.scroll(box)
  rerender(view('Done', false))
  expect(box.scrollTop).toBe(800)
  fireEvent.click(screen.getByRole('button'))
  fireEvent.click(screen.getByRole('button'))
  expect(container.querySelector('.reasoning-text')!.scrollTop).toBe(0)
})

test('a progress request queues once in the current chat without interrupting it', async () => {
  const now = Date.now()
  const { fake } = await setup(true, [
    { ...items[0]!, observedAt: now - 60000 },
    { ...items[2]!, observedAt: now - 50000 },
  ])
  const button = screen.getByRole('button', { name: 'Ask for an update' })
  fireEvent.click(button)
  fireEvent.click(button)
  const messages = fake.sent.filter((m) => m.type === 'agent.send')
  expect(messages).toHaveLength(1)
  expect(messages[0]).toMatchObject({
    hostId: 'h1',
    sessionId: 's1',
    text: 'Please tell me what you are working on now.',
  })
  expect(messages[0]).not.toHaveProperty('immediate')
  expect(fake.sent.some((m) => m.type === 'agent.stop' || m.type === 'agent.create')).toBe(false)
})

test('a tool opened in a pane is open again when the pane is drawn again', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude'] })
  store.attachAgent('h1', 's1')
  const tool = { ...items[2]!, tool: { ...items[2]!.tool!, output: 'two commits' } }
  const open = async () => {
    const ui = render(
      <I18nProvider lang="en">
        <AgentPane store={store} tab={store.get().tabs[0] as AgentTab} active />
      </I18nProvider>,
    )
    await flush()
    await act(async () =>
      fake.emit({ v: 1, type: 'agent.snapshot', hostId: 'h1', sessionId: 's1', items: [tool], working: false }),
    )
    return ui
  }
  const first = await open()
  fireEvent.click(screen.getByRole('button', { name: /git log/ }))
  expect(screen.getByText('two commits')).toBeTruthy()
  first.unmount()
  await open()
  expect(screen.getByText('two commits')).toBeTruthy()
})
