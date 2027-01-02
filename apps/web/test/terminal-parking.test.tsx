import { Terminal } from '@xterm/xterm'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  type AgentSummary,
  type ServerMessage,
  type TreeRepo,
  type TreeTerminal,
} from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPitterStore, type TerminalTab } from '../src/api/store.js'
import { TabArea } from '../src/chrome/TabArea.js'
import { I18nProvider } from '../src/i18n/index.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { leavesText, SNAPSHOT_ROWS, watchRestorable } from '../src/terminal/parked-terminal.js'
import { canPark, PARK_AFTER_MS } from '../src/terminal/parked-panes.js'
import { SplitView } from '../src/terminal/SplitView.js'
import { TerminalPane } from '../src/terminal/TerminalPane.js'
import { connectedHost, fakeClient } from './fake-client.js'

const A = 'krill:a'
const B = 'krill:b'
const ref = { hostId: 'h1', terminalId: A }
const PROMPT = 'user@host % '
const shell = { pid: 7, name: 'zsh', argv: ['-zsh'], cwd: '/Users/me' }
const shells = (...ids: string[]): TreeTerminal[] => ids.map((id) => ({ id, title: id, foreground: shell }))
const tree = (terminals: TreeTerminal[]): TreeRepo[] => [
  {
    id: 'r',
    name: 'sample',
    worktrees: [{ id: 'wt', branch: 'main', isMain: true, displayName: 'main', terminals }],
  },
]

/** Terminals drawn on the page, newest last. */
const drawn: Terminal[] = []
beforeEach(() => {
  localStorage.clear()
  drawn.length = 0
  const { open, dispose } = Terminal.prototype
  vi.spyOn(Terminal.prototype, 'open').mockImplementation(function (this: Terminal, el) {
    drawn.push(this)
    return open.call(this, el)
  })
  vi.spyOn(Terminal.prototype, 'dispose').mockImplementation(function (this: Terminal) {
    if (drawn.includes(this)) drawn.splice(drawn.indexOf(this), 1)
    return dispose.call(this)
  })
  // jsdom cannot draw, so xterm only gets text widths.
  const pen = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (t = '') =>
          name === 'measureText' && { width: t.length * 8 },
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never)
  // xterm still uses the older listener names, and jsdom has neither of these.
  const media = {
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }
  vi.stubGlobal('matchMedia', () => media)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const text = (term: Terminal) =>
  Array.from({ length: term.buffer.active.length }, (_, i) => term.buffer.active.getLine(i)!.translateToString(true))
    .join('\n')
    .trimEnd()

type Options = {
  terminals?: TreeTerminal[]
  scrollback?: number
  phone?: boolean
  covered?: boolean
  showFirst?: boolean
}
async function setup({ terminals = shells(A, B), scrollback, phone, covered = false, showFirst }: Options = {}) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: tree(terminals) } })
  if (scrollback) fake.settings = { ...DEFAULT_SETTINGS, scrollback }
  const screens: Record<string, string> = { [A]: 'one\r\ntwo\r\n' + PROMPT, [B]: PROMPT }
  const send = fake.client.send
  fake.client.send = (m) => {
    send(m)
    if (m.type !== 'terminal.attach') return
    const { terminalId, cols, rows } = m
    fake.emit({
      v: 1,
      type: 'terminal.snapshot',
      hostId: 'h1',
      terminalId,
      serialized: screens[terminalId] ?? '',
      cols,
      rows,
      answered: true,
    })
  }
  const store = createPitterStore(fake.client)
  store.start()
  await pass(0)
  for (const id of [A, B]) store.attachTerminal('h1', id, id, 'wt')
  const [a, b] = store.get().tabs.map((t) => t.id) as [string, string]
  if (showFirst) store.activate(a)
  const view = (covered: boolean, float?: string) => (
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={store.get().hosts} notify={store.notify}>
        <TabArea
          store={store}
          covered={covered}
          strip={() => null}
          float={float ? { id: float, behind: a, header: null } : undefined}
          renderPanel={(tab, visible, focused) =>
            tab.kind === 'terminal' && (
              <SplitView
                tab={tab}
                onResize={() => undefined}
                renderPane={(pane) => (
                  <TerminalPane
                    store={store}
                    pane={pane}
                    tab={tab}
                    active={visible}
                    focus={focused}
                    phone={phone ?? false}
                  />
                )}
              />
            )
          }
        >
          {null}
        </TabArea>
      </SettingsProvider>
    </I18nProvider>
  )
  const page = render(view(covered))
  await pass(200)
  const of = (type: string, terminalId = A) =>
    fake.sent.filter((m) => m.type === type && 'terminalId' in m && m.terminalId === terminalId)
  return {
    fake,
    store,
    a,
    b,
    screens,
    of,
    page,
    view,
    first: drawn[0]!,
    output: async (data: string, terminalId = A) => {
      act(() => fake.emit({ v: 1, type: 'terminal.data', hostId: 'h1', terminalId, data }))
      await pass(20)
    },
    emit: (m: ServerMessage) => act(() => fake.emit(m)),
    panel: (id: string) => page.container.querySelector(`[data-tab-panel="${id}"]`)!,
    mounted: () => page.container.querySelectorAll('.xterm').length,
  }
}
type Setup = Awaited<ReturnType<typeof setup>>

test('a terminal tab hidden for ten minutes leaves the page, and showing it draws the same screen again', async () => {
  const s = await setup()
  const before = { text: text(s.first), x: s.first.buffer.active.cursorX, cols: s.first.cols, rows: s.first.rows }
  expect(before.text).toBe('one\ntwo\n' + PROMPT.trimEnd())
  await pass(PARK_AFTER_MS - 61_000)
  expect(s.mounted()).toBe(2)
  const sent = s.fake.sent.length
  await pass(121_000)
  expect(s.mounted()).toBe(1)
  expect(s.panel(s.a).querySelector('.xterm')).toBeNull()
  expect(s.panel(s.a).textContent).toBe('')
  expect(drawn).toHaveLength(1)
  // The shell hears nothing about it.
  expect(s.fake.sent.slice(sent).filter((m) => m.type.startsWith('terminal.'))).toEqual([])

  s.screens[A] = 'one\r\ntwo\r\nthree\r\n' + PROMPT
  await s.output('three\r\n' + PROMPT)
  act(() => s.store.activate(s.a))
  await pass(20)
  const again = drawn.at(-1)!
  expect(s.panel(s.a).querySelector('.xterm')).not.toBeNull()
  expect(text(again)).toBe('one\ntwo\nthree\n' + PROMPT.trimEnd())
  expect(again.buffer.active.cursorX).toBe(before.x)
  expect({ cols: again.cols, rows: again.rows }).toEqual({ cols: before.cols, rows: before.rows })
  expect(s.of('terminal.attach').map((m) => 'cols' in m && [m.cols, m.rows])).toEqual([
    [before.cols, before.rows],
    [before.cols, before.rows],
  ])
  expect(s.of('terminal.detach')).toHaveLength(1)
  expect([...s.of('terminal.resize'), ...s.of('terminal.close'), ...s.of('terminal.input')]).toEqual([])

  // The wait starts over after each look.
  act(() => s.store.activate(s.b))
  await pass(PARK_AFTER_MS - 61_000)
  expect(s.mounted()).toBe(2)
})

test('a parked tab still marks bells, follows the folder, writes the clipboard and updates its title', async () => {
  const s = await setup()
  await pass(PARK_AFTER_MS + 60_000)
  expect(s.mounted()).toBe(1)
  const copied = vi.fn(async () => undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } })
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  await s.output('\x1b]0;a title ends with a bell byte\x07')
  expect(s.store.get().bells).toEqual({})
  await s.output('\x07')
  expect(s.store.get().bells).toEqual({ [s.a]: true })
  expect(s.of('terminal.bell')).toHaveLength(1)
  await s.output('\x1b]7;file://host/Users/me/work\x07')
  expect(s.store.cwdOf(ref)).toBe('/Users/me/work')
  await s.output(`\x1b]52;c;${btoa('copied')}\x07`)
  expect(copied).toHaveBeenCalledWith('copied')
  Reflect.deleteProperty(navigator, 'clipboard')

  s.fake.state.trees.h1 = tree([{ id: A, title: 'renamed', foreground: shell }, ...shells(B)])
  s.emit({ v: 1, type: 'tree.changed', hostId: 'h1' })
  await pass(1000)
  const agent = { hostId: 'h1', sessionId: A, terminalId: A, title: A, status: 'attention' } as AgentSummary
  s.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [agent], available: [] })
  const tab = s.store.get().tabs[0] as TerminalTab
  expect(tab.panes[0]!.title).toBe('renamed')
  expect(s.store.get().agents.h1).toMatchObject([{ status: 'attention' }])
  expect(s.mounted()).toBe(1)
})

test('a parked tab follows a reconnect without resizing, and replayed bells stay quiet', async () => {
  const s = await setup()
  await pass(PARK_AFTER_MS + 60_000)
  s.screens[A] = 'old\x07\r\n' + PROMPT
  act(() => s.fake.reconnect())
  await pass(20)
  expect(s.of('terminal.attach').at(-1)).toMatchObject({ resumed: true })
  expect(s.store.get().bells).toEqual({})
  await s.output('\x07')
  expect(s.store.get().bells).toEqual({ [s.a]: true })
})

test('closing a parked tab, its terminal ending or leaving the layout releases the subscription', async () => {
  const s = await setup()
  await pass(PARK_AFTER_MS + 60_000)
  expect(s.of('terminal.detach')).toHaveLength(0)
  act(() => s.store.closeTab(s.a))
  await pass(20)
  expect(s.of('terminal.detach')).toHaveLength(1)
  await s.output('\x07')
  expect(s.of('terminal.bell')).toHaveLength(0)
  cleanup()

  const t = await setup()
  await pass(PARK_AFTER_MS + 60_000)
  t.emit({ v: 1, type: 'terminal.ended', ...ref, reason: 'end' })
  t.page.unmount()
  expect(t.of('terminal.detach')).toHaveLength(1)
})

test('visible tabs, the tab behind a floating one and a tab that is only closed never park', async () => {
  const s = await setup()
  act(() => s.store.splitTab(s.b, 'right'))
  await pass(PARK_AFTER_MS * 2)
  expect(s.mounted()).toBe(2)
  cleanup()

  const f = await setup()
  f.page.rerender(f.view(false, f.b))
  await pass(PARK_AFTER_MS * 2)
  expect(f.mounted()).toBe(2)
  act(() => f.store.closeTab(f.a))
  await pass(20)
  expect(f.of('terminal.detach')).toHaveLength(1)
})

test('a split tab parks as a whole or not at all', async () => {
  const C = 'krill:c'
  const s = await setup({
    terminals: [...shells(A, B), { id: C, title: C, foreground: { ...shell, name: 'vim', argv: ['vim'] } }],
  })
  act(() => s.store.activate(s.a))
  s.fake.client.send = ((send) => (m: Parameters<typeof send>[0]) => {
    send(m)
    if (m.type === 'terminal.open')
      s.fake.emit({ v: 1, type: 'terminal.opened', reqId: m.reqId, hostId: 'h1', terminalId: C })
  })(s.fake.client.send)
  await act(() => s.store.splitPane(s.a, 'right'))
  act(() => s.store.activate(s.b))
  await pass(PARK_AFTER_MS + 60_000)
  expect(s.mounted()).toBe(3)
  s.emit({ v: 1, type: 'terminal.foreground', hostId: 'h1', terminalId: C, foreground: shell })
  // The wait counts from the last check that found a command running.
  await pass(PARK_AFTER_MS - 120_000)
  expect(s.mounted()).toBe(3)
  await pass(180_000)
  expect(s.mounted()).toBe(1)
})

const typed = (s: Setup, data: string) => act(() => s.first.input(data))
const foreground = (s: Setup, argv: string[] | null) =>
  s.emit({
    v: 1,
    type: 'terminal.foreground',
    ...ref,
    foreground: argv && { ...shell, argv },
  })
const agent = (status: AgentSummary['status']) => (s: Setup) =>
  s.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h1',
    sessions: [{ hostId: 'h1', sessionId: A, terminalId: A, title: A, status } as AgentSummary],
    available: [],
  })

test.each<[string, (s: Setup) => unknown, Options?]>([
  ['text typed but not sent', (s) => typed(s, 'git comm')],
  ['text left after moving the cursor', (s) => (typed(s, 'git comm'), typed(s, '\x1b[D'))],
  ['a pasted draft with line breaks', (s) => typed(s, '\x1b[200~a\rb\x1b[201~')],
  [
    'a chat draft',
    (s) => s.store.terminalMemory(ref).saveDraft({ identity: {} as never, text: 'x', files: [], reply: undefined }),
  ],
  ['a message on its way', (s) => void s.store.terminalMemory(ref).beginSend()],
  ['the chat view', (s) => s.store.setPaneChat(ref, { sessionId: 's', incarnation: 'i', agent: 'claude' })],
  ['an agent waiting for an answer', agent('attention')],
  ['an agent at work', agent('working')],
  ['a resting agent', agent('idle')],
  ['a running command', (s) => foreground(s, ['node', '…'])],
  ['a script run by a shell', (s) => foreground(s, ['bash', '…'])],
  ['a shell with a command', (s) => foreground(s, ['zsh', '-c', '…'])],
  ['an unknown command', (s) => foreground(s, null)],
  ['a command line the device did not report', (s) => foreground(s, [])],
  ['no report at all', () => undefined, { terminals: [{ id: A, title: A }, ...shells(B)] }],
  [
    'an ended shell',
    () => undefined,
    { terminals: [{ id: A, title: A, foreground: shell, ended: true }, ...shells(B)] },
  ],
  ['the alternate screen', (s) => s.output('\x1b[?1049hmenu')],
  ['a hidden cursor', (s) => s.output('\x1b[?25l')],
  ['a cursor shape', (s) => s.output('\x1b[5 q')],
  ['scroll margins', (s) => s.output('\x1b[2;10r')],
  ['changed colors', (s) => s.output('\x1b]11;#102030\x07')],
  ['a link', (s) => s.output('\x1b]8;;https://example.com\x07site\x1b]8;;\x07')],
  ['a selection', (s) => s.first.select(0, 0, 3)],
  ['a scrollback the server cannot restore', () => undefined, { scrollback: SNAPSHOT_ROWS + 1 }],
  ['a terminal at phone size', () => undefined, { phone: true }],
  [
    'an unreachable device',
    (s) => s.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost({ state: 'disconnected' })] }),
  ],
  ['a device that is gone', (s) => s.emit({ v: 1, type: 'hosts.changed', hosts: [] })],
])('%s keeps a hidden tab on the page', async (_, prepare, options) => {
  const s = await setup(options)
  const tab = s.store.get().tabs[0] as TerminalTab
  if (!options) expect(canPark(s.store, tab)).toBe(true)
  await act(async () => void (await prepare(s)))
  await pass(20)
  await pass(PARK_AFTER_MS * 3)
  expect(s.panel(s.a).querySelector('.xterm')).not.toBeNull()
  expect(s.of('terminal.detach')).toHaveLength(0)
})

test('a screen scrolled up is not restorable until it is back at the end', async () => {
  // jsdom has no layout to scroll, so this terminal stays off the page.
  const term = new Terminal({ rows: 5, scrollback: SNAPSHOT_ROWS, allowProposedApi: true })
  const restorable = watchRestorable(term)
  term.write('line\r\n'.repeat(20))
  await pass(20)
  expect(restorable()).toBe(true)
  term.scrollLines(-3)
  expect(restorable()).toBe(false)
  term.scrollToBottom()
  expect(restorable()).toBe(true)
  term.dispose()
})

test('sent text, an interrupted line and restored modes let the tab park', async () => {
  const s = await setup()
  typed(s, 'ls')
  typed(s, '\r')
  await s.output('\x1b[?1049h\x1b[?25l\x1b[5 q\x1b[2;9r\x1b]12;red\x07')
  await s.output('\x1b[r\x1b[0 q\x1b]112\x07\x1b[?25h\x1b[?1049l\x1b]11;?\x07')
  await pass(PARK_AFTER_MS + 120_000)
  expect(s.mounted()).toBe(1)
  expect(['ls', '\x1b\r', 'a\x15', '\x1b[200~a\r\x1b[201~'].map(leavesText)).toEqual([true, true, true, true])
  expect(['\r', 'ls\r', '\x03'].map(leavesText)).toEqual([false, false, false])
})

test('open search keeps the tab until it is closed', async () => {
  const s = await setup()
  act(() => s.store.activate(s.a))
  const area = s.panel(s.a).querySelector('textarea')!
  fireEvent.keyDown(area, { key: 'f', code: 'KeyF', ctrlKey: true, shiftKey: true })
  const box = within(screen.getByRole('search')).getByRole('textbox')
  act(() => s.store.activate(s.b))
  await pass(PARK_AFTER_MS * 2)
  expect(s.mounted()).toBe(2)
  fireEvent.keyDown(box, { key: 'Escape' })
  await pass(PARK_AFTER_MS + 120_000)
  expect(s.mounted()).toBe(1)
})

test.each(['Clear Screen', 'Reset Terminal'])('"%s" changes only this screen, so the tab stays', async (name) => {
  const s = await setup({ showFirst: true })
  await pass(200)
  fireEvent.contextMenu(s.panel(s.a).querySelector('[data-terminal]')!, { clientX: 20, clientY: 20 })
  // Only the visible command label matters. Computing every item's accessible name walks the whole menu.
  const items = screen.getAllByRole('menuitem').filter((item) => item.textContent === name)
  expect(items).toHaveLength(1)
  fireEvent.click(items[0]!)
  act(() => s.store.activate(s.b))
  await pass(PARK_AFTER_MS * 2)
  expect(s.mounted()).toBe(2)
  // A reconnect draws the server's screen anyway.
  act(() => s.fake.reconnect())
  await pass(PARK_AFTER_MS + 120_000)
  expect(s.mounted()).toBe(1)
})

test('another tab with the same terminal keeps both on the page', async () => {
  const s = await setup()
  const state = s.store.get()
  const tab = state.tabs[0] as TerminalTab
  expect(canPark(s.store, tab)).toBe(true)
  vi.spyOn(s.store, 'get').mockReturnValue({ ...state, tabs: [...state.tabs, { ...tab, id: 'copy' }] })
  expect(canPark(s.store, tab)).toBe(false)
})
