import { Terminal } from '@xterm/xterm'
import type { Pane, PaneSession, PitterStore } from '../api/store.js'
import type { Output } from './pane-output.js'
import { attachTools } from './terminal-tools.js'

/** Rows above the screen that the daemon keeps and its snapshot restores. See packages/daemon/src/screen.ts. */
export const SNAPSHOT_ROWS = 5000

const changedHere = new WeakSet<Terminal>()
/** The user cleared or reset this screen only here, so the server's snapshot would undo it. */
export const markChangedHere = (term: Terminal) => void changedHere.add(term)

/** Watches for screen state that a snapshot leaves out. Call before anything is written. */
export function watchRestorable(term: Terminal): () => boolean {
  const lost = new Set<string>()
  const mark = (name: string, on: boolean) => {
    if (on) lost.add(name)
    else lost.delete(name)
    return false
  }
  const { parser } = term
  // A link stays in the scrollback after it is closed, so only a full reset clears this.
  parser.registerOscHandler(8, (data) => data.slice(data.indexOf(';') + 1) !== '' && mark('link', true))
  parser.registerCsiHandler({ intermediates: ' ', final: 'q' }, ([style]) => mark('cursor', Number(style) > 0))
  parser.registerCsiHandler({ final: 'r' }, ([top, bottom]) =>
    mark('margins', Number(top) > 1 || (Number(bottom) > 0 && Number(bottom) < term.rows)),
  )
  for (const code of [4, 10, 11, 12]) {
    parser.registerOscHandler(code, (data) => !data.endsWith('?') && mark('color ' + code, true))
    parser.registerOscHandler(100 + code, (data) => data === '' && mark('color ' + code, false))
  }
  parser.registerEscHandler({ final: 'c' }, () => {
    lost.clear()
    changedHere.delete(term)
    return false
  })
  return () => {
    const { active } = term.buffer
    return (
      !lost.size &&
      !changedHere.has(term) &&
      active.type === 'normal' &&
      active.viewportY === active.baseY &&
      !term.hasSelection() &&
      term.modes.showCursor &&
      // With a larger limit, output that arrives while parked could outgrow the snapshot too.
      (term.options.scrollback ?? Infinity) <= SNAPSHOT_ROWS
    )
  }
}

/** Whether typed text may still be waiting on the command line. Only Enter and Ctrl+C surely leave it empty. */
export const leavesText = (data: string) => data !== '\x03' && (!data.endsWith('\r') || data.includes('\x1b'))

/**
 * Keeps a parked pane's subscription without a screen or scrollback. Bells, the current folder and clipboard writes are
 * read from the output itself, so dropping the subscription would silence them. Nothing is sent, so the size stays.
 */
export function listenParked(
  store: PitterStore,
  pane: Pick<Pane, 'hostId' | 'terminalId' | 'worktreeId'>,
  session: PaneSession,
  output: Output,
): () => void {
  const { cols, rows } = output.term
  const term = new Terminal({ cols, rows, scrollback: 0, allowProposedApi: true })
  const nothing = () => undefined
  const tools = attachTools({
    term,
    el: document.createElement('div'),
    store,
    pane: { ...pane, title: '' },
    replaying: () => output.replaying,
    send: nothing,
    onFont: nothing,
    noFiles: () => '',
    onImage: nothing,
  })
  output.term = term
  output.replaying = false
  output.writing = 0
  return () => {
    session.dispose()
    tools.dispose()
    term.dispose()
  }
}
