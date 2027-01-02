import type { CliTask } from '@pitter/protocol'
import type { PitterClient } from '../client.js'

const task = (id: string, title: string, over: Partial<CliTask>): CliTask => ({
  id,
  title,
  agent: 'codex',
  state: 'working',
  now: 'ok',
  hostId: 'mac',
  host: 'MacBook Pro',
  worktreeId: 'w',
  made: false,
  sessionId: 's-' + id,
  createdAt: 1,
  updatedAt: 1,
  news: null,
  ...over,
})

/** Work handed to other agents, shown with ?assignedWork=1. */
export function mockTaskBoard(): Pick<PitterClient['tickets'], 'board' | 'delegation'> {
  if (typeof location === 'undefined' || !new URLSearchParams(location.search).has('assignedWork')) return {}
  let rows = [
    task('tk_a', 'Write the release note draft', { ticket: 'PIT-40', updatedAt: 5 }),
    task('tk_b', 'Export the usage report', {
      agent: 'claude',
      state: 'waiting',
      updatedAt: 4,
      gate: { question: 'Which format should it use?', options: ['CSV', 'JSON'] },
    }),
    task('tk_c', 'Check the Windows installer', { host: 'Windows', now: 'attention', updatedAt: 3 }),
    task('tk_d', 'Translate the help page', { state: 'done', updatedAt: 2 }),
    task('tk_e', 'Measure startup time', { state: 'failed', chatClosed: true }),
  ]
  return {
    delegation: async (_host, _session, setting) => ({
      setting: setting === undefined ? { max: 6, depth: 1 } : setting,
      open: 2,
    }),
    board: async (action) => {
      rows = rows.map((r) => {
        if (r.id !== action?.id) return r
        if (action.action === 'stop') return { ...r, state: 'halted' as const, now: 'ok' as const }
        if (action.action === 'close') return { ...r, chatClosed: true }
        return { ...r, state: 'working' as const, gate: { ...r.gate!, answer: action.answer } }
      })
      return rows
    },
  }
}
