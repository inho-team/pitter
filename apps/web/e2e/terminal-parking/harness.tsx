import { Terminal } from '@xterm/xterm'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { ServerMessage, TreeRepo } from '@pitter/protocol'
import { createPitterStore } from '../../src/api/store.js'
import { TabArea } from '../../src/chrome/TabArea.js'
import { I18nProvider, loadLanguage } from '../../src/i18n/index.js'
import { SettingsProvider } from '../../src/settings/SettingsProvider.js'
import { SplitView } from '../../src/terminal/SplitView.js'
import { TerminalPane } from '../../src/terminal/TerminalPane.js'
import '../../src/theme/tokens.css'
import { connectedHost, fakeClient } from '../../test/fake-client.js'

/** What the relay replays at most: the daemon keeps 5,000 rows above the screen. */
const SERVER_ROWS = 5000
const PROMPT = 'user@host ~ % '
const live = new Set<Terminal>()
const opened = new Set<Terminal>()
const count = { writes: 0, dataMessages: 0, snapshots: 0 }

const { open, write, dispose } = Terminal.prototype
Terminal.prototype.open = function (this: Terminal, ...args) {
  opened.add(this)
  return open.apply(this, args)
}
Terminal.prototype.write = function (this: Terminal, ...args) {
  live.add(this)
  count.writes++
  return write.apply(this, args)
}
Terminal.prototype.dispose = function (this: Terminal) {
  live.delete(this)
  opened.delete(this)
  return dispose.apply(this)
}

/** A page with only the tab area, real terminals and a scripted server. */
async function start(tabs: number, rows: number) {
  const ids = Array.from({ length: tabs }, (_, i) => `krill:shell-${i + 1}`)
  const line = (i: number) => `\x1b[32m${i}\x1b[0m ${'build output '.repeat(7)}`
  const screens = new Map(ids.map((id) => [id, Array.from({ length: rows }, (_, i) => line(i)).join('\r\n')]))
  const shell = { pid: 7, name: 'zsh', argv: ['-zsh'], cwd: '/Users/me' }
  const tree: TreeRepo[] = [
    {
      id: 'r',
      name: 'sample',
      worktrees: [
        {
          id: 'wt',
          branch: 'main',
          isMain: true,
          displayName: 'main',
          terminals: ids.map((id) => ({ id, title: id, foreground: shell })),
        },
      ],
    },
  ]
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: tree } })
  const send = fake.client.send
  const attached = new Set<string>()
  const emit = (m: ServerMessage) => {
    if (m.type === 'terminal.data') count.dataMessages++
    if (m.type === 'terminal.snapshot') count.snapshots++
    fake.emit(m)
  }
  fake.client.send = (m) => {
    send(m)
    if (m.type === 'terminal.detach') attached.delete(m.terminalId)
    if (m.type !== 'terminal.attach') return
    attached.add(m.terminalId)
    const serialized = screens.get(m.terminalId)! + '\r\n' + PROMPT
    const { terminalId, cols, rows } = m
    queueMicrotask(() =>
      emit({ v: 1, type: 'terminal.snapshot', hostId: 'h1', terminalId, serialized, cols, rows, answered: true }),
    )
  }
  const store = createPitterStore(fake.client)
  store.start()
  await new Promise((r) => setTimeout(r, 0))
  await loadLanguage('en')
  const root = createRoot(document.getElementById('root')!)
  flushSync(() =>
    root.render(
      <I18nProvider lang="en">
        <SettingsProvider client={fake.client} hosts={store.get().hosts} notify={store.notify}>
          <div style={{ position: 'relative', width: '100vw', height: '100vh', display: 'flex' }}>
            <TabArea
              store={store}
              covered={false}
              strip={() => null}
              renderPanel={(tab, visible, focused) =>
                tab.kind === 'terminal' && (
                  <SplitView
                    tab={tab}
                    onResize={() => undefined}
                    renderPane={(pane) => (
                      <TerminalPane store={store} pane={pane} tab={tab} active={visible} focus={focused} />
                    )}
                  />
                )
              }
            >
              {null}
            </TabArea>
          </div>
        </SettingsProvider>
      </I18nProvider>,
    ),
  )
  // Each tab opens in view, as a person opens them. A terminal mounted in a hidden tab measures as 2 columns.
  for (const id of ids) {
    store.attachTerminal('h1', id, id, 'wt')
    while (!attached.has(id)) await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const visible = () => [...opened].find((t) => t.element?.checkVisibility())!
  return {
    store,
    sent: fake.sent,
    ids,
    /** Output reaches a screen only while it is attached, as with the relay. */
    output(id: string, data: string) {
      screens.set(id, (screens.get(id)! + data).split('\r\n').slice(-SERVER_ROWS).join('\r\n'))
      if (attached.has(id)) emit({ v: 1, type: 'terminal.data', hostId: 'h1', terminalId: id, data })
    },
    show: (index: number) => store.activate(store.get().tabs[index]!.id),
    visible,
    counts: () => ({
      ...count,
      terminals: live.size,
      opened: opened.size,
      rows: [...live].reduce((n, t) => n + t.buffer.normal.length, 0),
      canvases: document.querySelectorAll('canvas').length,
      nodes: document.querySelectorAll('*').length,
      attached: attached.size,
    }),
    /** The visible terminal's text, cursor and position. */
    screen() {
      const term = visible()
      const b = term.buffer.active
      const text = Array.from({ length: b.length }, (_, i) => b.getLine(i)!.translateToString(true))
      return { text, x: b.cursorX, y: b.baseY + b.cursorY, top: b.viewportY, cols: term.cols, rows: term.rows }
    },
  }
}

declare global {
  interface Window {
    parkingStart: typeof start
    parking: Awaited<ReturnType<typeof start>>
  }
}
window.parkingStart = start
