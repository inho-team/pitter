import { describe, expect, it } from 'vitest'
import {
  type ServerMessage,
  API_VERSION,
  DEFAULT_ASSISTANT,
  HostSummary,
  TerminalQuickCommand,
  VideoSnapshot,
  daemonFailureIn,
} from '../src/index.js'

// ServerMessage is type-only. Require a wire example for every discriminant at compile time.
type Examples = { [K in ServerMessage['type']]: Extract<ServerMessage, { type: K }> }
const hostId = 'host'
const terminalId = 'term'
const reqId = 'request'
const sessionId = 'session'
const terminal = { v: 1, hostId, terminalId } as const
const session = { v: 1, hostId, sessionId } as const
const catalog = { commands: [{ kind: 'skill' as const, name: 'review' }], pending: false }
const examples = {
  'terminal.foreground': { ...terminal, type: 'terminal.foreground', foreground: null },
  'maintenance.changed': { v: 1, type: 'maintenance.changed', state: { models: [], memories: [], folders: [] } },
  'connection.alive': { v: 1, type: 'connection.alive' },
  'activity.changed': { v: 1, type: 'activity.changed', events: [{ kind: 'answered', at: 1, hostId, sessionId }] },
  alert: { v: 1, type: 'alert', alert: { kind: 'phone', tag: 'msg', detail: 'Ready' } },
  'terminal.liveChat': { ...terminal, type: 'terminal.liveChat', watchId: 'watch', conversation: null, replace: true },
  'terminal.conversation': {
    ...terminal,
    type: 'terminal.conversation',
    reqId,
    conversation: { sessionId, incarnation: 'first', agent: 'codex', status: 'idle' },
  },
  'terminal.opened': { ...terminal, type: 'terminal.opened', reqId },
  'terminal.bufferDone': { ...terminal, type: 'terminal.bufferDone', reqId },
  'terminal.resumeResult': { v: 1, type: 'terminal.resumeResult', reqId: 'r', available: false },
  'terminal.quickResult': {
    v: 1,
    type: 'terminal.quickResult',
    reqId,
    hostId,
    commands: [{ id: 'c', kind: 'shell', label: 'List', text: 'ls', enter: true }],
  },
  'terminal.paneTitle': { ...terminal, type: 'terminal.paneTitle', reqId, title: null },
  'terminal.closed': { v: 1, type: 'terminal.closed', reqId },
  'terminal.snapshot': { ...terminal, type: 'terminal.snapshot', serialized: 'hello', cols: 80, rows: 24, gap: true },
  'terminal.size': { ...terminal, type: 'terminal.size', cols: 40, rows: 20, offset: 7 },
  'terminal.data': { ...terminal, type: 'terminal.data', data: 'hello\r\n' },
  'terminal.ended': { ...terminal, type: 'terminal.ended', reason: 'exit' },
  'terminal.fit': { ...terminal, type: 'terminal.fit', mode: 'phone', cols: 40, rows: 15 },
  'live.changed': { v: 1, type: 'live.changed', kind: 'skill', name: 'pitter-work' },
  'hosts.changed': {
    v: 1,
    type: 'hosts.changed',
    hosts: [{ id: hostId, name: 'Local', isLocal: true, state: 'connected' }],
  },
  'tree.changed': { v: 1, type: 'tree.changed', hostId },
  error: {
    v: 1,
    type: 'error',
    reqId,
    code: 'daemon_unreachable',
    message: 'Disconnected',
    daemonFailure: 'unreachable',
  },
  'agent.terminalLaunched': { ...terminal, type: 'agent.terminalLaunched', reqId, delivered: false, warning: 'Busy' },
  'agent.skillsResult': { v: 1, type: 'agent.skillsResult', reqId, hostId, worktreeId: 'w', agent: 'codex', catalog },
  'agent.commandsResult': { ...session, type: 'agent.commandsResult', reqId, catalog },
  'agents.changed': { v: 1, type: 'agents.changed', hostId, sessions: [], available: ['codex'] },
  'approvals.changed': { v: 1, type: 'approvals.changed', requests: [] },
  'asks.changed': { v: 1, type: 'asks.changed', asks: [] },
  'work.changed': { v: 1, type: 'work.changed', cards: [] },
  'agent.created': { ...session, type: 'agent.created', reqId },
  'agent.toolResult': {
    ...session,
    type: 'agent.toolResult',
    reqId,
    itemId: 'item',
    revision: 1,
    output: { text: 'done' },
  },
  'agent.olderPage': { ...session, type: 'agent.olderPage', reqId, items: [], older: { epoch: 'e', sequence: 2 } },
  'agent.snapshot': {
    ...session,
    type: 'agent.snapshot',
    items: [{ id: 'item', kind: 'assistant', text: 'Hello', revision: 1 }],
    working: false,
  },
  'agent.items': { ...session, type: 'agent.items', items: [], removed: ['item'] },
  'agent.ended': { ...session, type: 'agent.ended', reason: 'exit' },
  'agent.optionsResult': {
    v: 1,
    type: 'agent.optionsResult',
    reqId,
    models: [],
    current: { permissionMode: 'ask' },
    permissionModes: ['ask', 'auto'],
  },
  'agent.done': { v: 1, type: 'agent.done', reqId },
  'agent.terminalOpened': { ...terminal, type: 'agent.terminalOpened', reqId },
  'browser.changed': { v: 1, type: 'browser.changed', available: true, pages: [], spaces: [] },
  'computer.changed': { v: 1, type: 'computer.changed', asks: [], uses: [] },
  'devices.changed': { v: 1, type: 'devices.changed', devices: [] },
  'reviews.changed': { v: 1, type: 'reviews.changed', reviews: [] },
  'notes.changed': { v: 1, type: 'notes.changed', notes: [] },
  'teams.changed': { v: 1, type: 'teams.changed', teams: [], members: [DEFAULT_ASSISTANT] },
  'tickets.changed': { v: 1, type: 'tickets.changed', tickets: [] },
  'workflows.changed': { v: 1, type: 'workflows.changed', workflows: [], runs: [] },
  'workflow.notice': { v: 1, type: 'workflow.notice', text: 'Ready' },
  'video.changed': {
    v: 1,
    type: 'video.changed',
    status: { engine: true, ffmpeg: true, whisper: false, uv: false, sculta: false },
    jobs: [],
  },
  'knowledge.changed': {
    v: 1,
    type: 'knowledge.changed',
    revision: 2,
    topics: [{ id: 't', sources: 1, reading: 0, running: 0 }],
  },
  'connections.changed': { v: 1, type: 'connections.changed' },
  'transfers.changed': { v: 1, type: 'transfers.changed' },
  'mail.changed': { v: 1, type: 'mail.changed' },
  'scenes.changed': { v: 1, type: 'scenes.changed', available: false, scenes: [] },
} satisfies Examples

describe('messages.ts server wire format', () => {
  it.each(Object.values(examples))('preserves $type through JSON transport', (message) => {
    const received: unknown = JSON.parse(JSON.stringify(message))
    expect(received).toStrictEqual(message)
    expect(message.v).toBe(API_VERSION)
  })
  it('preserves typed payloads consumed through public schemas', () => {
    expect(HostSummary.safeParse(examples['hosts.changed'].hosts[0]).success).toBe(true)
    expect(VideoSnapshot.safeParse(examples['video.changed']).success).toBe(true)
    expect(TerminalQuickCommand.safeParse(examples['terminal.quickResult'].commands[0]).success).toBe(true)
    expect(daemonFailureIn(examples.error)).toBe('unreachable')
  })
})
