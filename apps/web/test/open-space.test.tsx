import { applyChannelAction, emptyChannels, type BrowserSpaceView } from '@pitter/protocol'
import { mockTeams } from '../src/api/mock/teams.js'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { useOpenSpace } from '../src/pwa/open-space.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

let sw: EventTarget
beforeEach(() => {
  sw = new EventTarget()
  Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true })
})
afterEach(() => {
  delete (navigator as { serviceWorker?: unknown }).serviceWorker
  history.replaceState(null, '', '/')
})
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const space = (id: string, over: Partial<BrowserSpaceView> = {}): BrowserSpaceView => ({
  id,
  name: `Space ${id}`,
  state: 'waiting',
  running: false,
  ask: { id: 'a', kind: 'handoff', reason: 'x' },
  pages: [],
  ...over,
})

async function rig(snapshot?: import('@pitter/protocol').WorkflowsSnapshot) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  if (snapshot) Object.assign(fake.workflows, snapshot)
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="ko">
      <MobileApp
        store={store}
        who={undefined}
        lang="ko"
        onLang={vi.fn()}
        renderTab={(t) => <p>Body {t.kind === 'space' || t.kind === 'agent' ? t.title : ''}</p>}
      />
    </I18nProvider>,
  )
  await flush()
  const push = (...spaces: BrowserSpaceView[]) =>
    act(() => fake.emit({ v: 1, type: 'browser.changed', available: true, pages: [], spaces }))
  return { fake, store, push }
}
const fromAlert = (id: string) =>
  act(() => void sw.dispatchEvent(new MessageEvent('message', { data: { type: 'open-space', space: id } })))

test('a cold worker notification opens the matching mobile thread after channels arrive', async () => {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const data = emptyChannels()
  fake.teams.members = mockTeams().members
  for (const host of ['h1', 'h2']) {
    applyChannelAction(
      data,
      { kind: 'post', id: host, roomId: 'dm:m1', text: 'Request on ' + host },
      fake.teams.members,
    )
    const job = data.runs.at(-1)!
    job.state = 'waiting'
    job.workers = [
      {
        hostId: host,
        id: host,
        worktreeId: null,
        agent: 'claude',
        sessionId: 'same',
        state: 'question',
        asks: true,
        title: 'Review',
      },
    ]
  }
  fake.client.channels.list = async () => data
  history.replaceState(null, '', '/?sessionHost=h1&session=same')
  render(
    <I18nProvider lang="en">
      <MobileApp
        store={createPitterStore(fake.client)}
        who={undefined}
        lang="en"
        onLang={vi.fn()}
        renderTab={() => null}
      />
    </I18nProvider>,
  )
  await screen.findByText('Request on h1')
  expect(screen.queryByText('Request on h2')).toBeNull()
  act(
    () =>
      void sw.dispatchEvent(
        new MessageEvent('message', { data: { type: 'open-session', session: { hostId: 'h2', sessionId: 'same' } } }),
      ),
  )
  await screen.findByText('Request on h2')
  expect(screen.queryByText('Request on h1')).toBeNull()
})

test('opens the space after the list arrives and removes space from the address', async () => {
  history.replaceState(null, '', '/?mock=1&space=sp_b')
  const { push } = await rig()
  expect(location.search).toBe('?mock=1')
  expect(screen.queryByText(/본문/)).toBeNull()
  push(space('sp_a'), space('sp_b'))
  expect(screen.getByText('Body Space sp_b')).toBeTruthy()
})

test('does not open a finished space, and the screen does not change by itself later', async () => {
  history.replaceState(null, '', '/?space=sp_b')
  const { push } = await rig()
  push(space('sp_a'))
  push(space('sp_a'), space('sp_b'))
  expect(screen.queryByText(/본문/)).toBeNull()
  expect(screen.getByRole('heading', { name: '봇' })).toBeTruthy()
})

test('pressing a notification in an open window goes to that space', async () => {
  const { push } = await rig()
  push(space('sp_a'))
  fromAlert('sp_a')
  expect(screen.getByText('Body Space sp_a')).toBeTruthy()
  // On a phone that was asleep, the notification arrives before the list.
  fromAlert('sp_c')
  push(space('sp_a'), space('sp_c'))
  expect(screen.getByText('Body Space sp_c')).toBeTruthy()
})

test('spaces appear only under Spaces, and pressing one opens it', async () => {
  const { push } = await rig()
  push(space('sp_run', { state: 'agent', running: true }), space('sp_ask'))
  // Bots holds only teams and bots.
  expect(screen.queryByRole('group', { name: '브라우저 공간' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '스페이스' }))
  const rows = () =>
    within(screen.getByRole('group', { name: '브라우저 공간' }))
      .getAllByRole('button')
      .map((b) => b.textContent)
  expect(rows()[0]).toMatch(/sp_run/)
  expect(screen.getByText('답 필요 · 1')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /sp_ask/ }))
  expect(screen.getByText('Body Space sp_ask')).toBeTruthy()
})

const chats = (...ids: string[]) => ({
  v: 1 as const,
  type: 'agents.changed' as const,
  hostId: 'h1',
  sessions: ids.map((sessionId) => summary({ sessionId, title: `Chat ${sessionId}` })),
  available: [],
})
const fromChatAlert = (sessionId: string) =>
  act(
    () =>
      void sw.dispatchEvent(
        new MessageEvent('message', { data: { type: 'open-chat', chat: { hostId: 'h1', sessionId } } }),
      ),
  )

test('an app control notification opens its chat (when closed)', async () => {
  history.replaceState(null, '', '/?mock=1&chatHost=h1&chat=s2')
  const { fake } = await rig()
  expect(location.search).toBe('?mock=1')
  act(() => fake.emit(chats('s1', 's2')))
  expect(screen.getByText('Body Chat s2')).toBeTruthy()
})

test('an app control notification opens its chat (when open), and does not open a closed chat', async () => {
  const { fake } = await rig()
  act(() => fake.emit(chats('s1')))
  fromChatAlert('s1')
  expect(screen.getByText('Body Chat s1')).toBeTruthy()
  fromChatAlert('s9')
  act(() => fake.emit(chats('s1', 's3')))
  act(() => fake.emit(chats('s1', 's3', 's9')))
  expect(screen.queryByText('Body Chat s9')).toBeNull()
})

test('assistant pushes open the same assistant tab from a URL or a service worker message', async () => {
  history.replaceState(null, '', '/?assistant=1')
  const { store } = await rig()
  expect(location.search).toBe('')
  expect(store.get().tabs).toContainEqual(expect.objectContaining({ kind: 'agent', assistant: true }))
  act(() => void sw.dispatchEvent(new MessageEvent('message', { data: { type: 'open-assistant' } })))
  expect(store.get().tabs.filter((t) => t.kind === 'agent' && t.assistant)).toHaveLength(1)
})

test('opens a session from a cold URL and a terminal from an active window', async () => {
  history.replaceState(null, '', '/?sessionHost=h1&session=s2&mock=1')
  const { store, fake } = await rig()
  expect(location.search).toBe('?mock=1')
  act(() => fake.emit(chats('s2')))
  expect(screen.getByText('Body Chat s2')).toBeTruthy()
  const terminal = { hostId: 'h1', terminalId: 'term-1' }
  act(() => void sw.dispatchEvent(new MessageEvent('message', { data: { type: 'open-terminal', terminal } })))
  expect(store.get().tabs.at(-1)).toMatchObject({ kind: 'terminal', panes: [terminal] })
})

test('desktop commands select the requested approval without making a decision', async () => {
  let send: (cmd: string) => void = () => {}
  vi.stubGlobal('pitter', {
    onCommand(cb: typeof send) {
      send = cb
      return () => {}
    },
  })
  try {
    const { fake, store } = await rig()
    const request = {
      digest: 'digest',
      risk: 'external' as const,
      state: 'pending' as const,
      quick: false,
      summary: 'Submit',
      target: 'unit.invalid',
      impact: 'Draft',
      expiresAt: 1000,
    }
    act(() => send('notification:approval=second'))
    act(() =>
      fake.emit({
        v: 1,
        type: 'approvals.changed',
        requests: [
          { ...request, id: 'first' },
          { ...request, id: 'second' },
        ],
      }),
    )
    expect(store.get().selectedApproval).toBe('second')
  } finally {
    vi.unstubAllGlobals()
  }
})

test('workflow push waits for the snapshot and selects the requested older run', async () => {
  history.replaceState(null, '', '/?run=older')
  const workflow = {
    id: 'w1',
    scope: 'team' as const,
    ownerId: 't1',
    name: 'Release',
    on: false,
    nodes: [],
    edges: [],
    updatedAt: 1,
  }
  const run = {
    workflowId: 'w1',
    trigger: 'manual',
    ticketId: null,
    status: 'waiting' as const,
    steps: {},
    startedAt: 1,
    need: { nodeId: 'n', prompt: 'Older run?', options: ['Yes'] },
  }
  const { store } = await rig({
    workflows: [workflow],
    runs: [
      { ...run, id: 'new', number: 2, need: { ...run.need, prompt: 'New run?' } },
      { ...run, id: 'older', number: 1 },
    ],
  })
  expect(store.get().editor).toEqual({ workflowId: 'w1', runId: 'older' })
  expect(await screen.findByText('#1 · Older run?')).toBeTruthy()
})

test('a usage notification runs the usage action from a cold launch and a running window', async () => {
  history.replaceState(null, '', '/?usage=1')
  const store = createPitterStore(fakeClient({ hosts: [connectedHost()] }).client)
  const onUsage = vi.fn()
  const onOpened = vi.fn()
  function Probe() {
    useOpenSpace(store, onOpened, undefined, onUsage)
    return null
  }
  render(<Probe />)
  expect(onUsage).toHaveBeenCalledOnce()
  expect(location.search).toBe('')
  act(() => void sw.dispatchEvent(new MessageEvent('message', { data: { type: 'open-usage', usage: true } })))
  expect(onUsage).toHaveBeenCalledTimes(2)
  expect(onOpened).not.toHaveBeenCalled()
})
