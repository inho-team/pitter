import type { Terminal } from '@xterm/xterm'
import type { PaneSink } from '../api/store-types.js'
import type { Translate } from '../i18n/index.js'

/** Where a pane's output goes and what it said so far. The terminal is swapped when the pane is parked. */
export type Output = {
  term: Terminal
  /** Past output is being drawn. Requests inside it must not ring or change the clipboard now. */
  replaying: boolean
  /** The server side answers terminal queries. */
  answered: boolean
  /** Writes the terminal has not drawn yet. */
  writing: number
  cwd?: string | undefined
}

export const createOutput = (term: Terminal): Output => ({ term, replaying: false, answered: false, writing: 0 })

/**
 * The store keeps this for as long as the subscription lives, which is longer than the terminal of a parked pane.
 * Reach the terminal only through output: a direct reference here would keep its whole scrollback in memory.
 */
export function paneSink(
  output: Output,
  setEnded: (ended: 'end' | 'lost' | undefined) => void,
  label: { current: Translate },
): PaneSink {
  let snapshotCwd: string | undefined
  const size = (cols: number, rows: number) => {
    const { term } = output
    term.write('', () => term.resize(cols, rows))
  }
  return {
    // reset() runs at once while write() goes through a queue, so the clear is queued too (ESC c) to keep the order.
    reset: () => {
      const saved = snapshotCwd
      output.term.write('\x1bc', () => {
        output.cwd = saved
      })
    },
    write: (data) => {
      const replayed = output.replaying
      output.writing++
      output.term.write(data, () => {
        output.writing--
        if (replayed) output.replaying = false
      })
    },
    snapshot: (s) => {
      output.replaying = true
      setEnded(undefined)
      snapshotCwd = s.cwd
      output.answered = s.answered
      size(s.cols, s.rows)
    },
    size,
    ended: (reason) => {
      if (reason === 'end') return setEnded('end')
      if (reason === 'ssh_lost') return setEnded('lost')
      output.term.write(`\r\n\x1b[2m${label.current('term.ended', { reason })}\x1b[0m\r\n`)
    },
  }
}
