import { describe, expect, it } from 'vitest'
import {
  quickPromptFits,
  terminalClientMessages,
  ClientMessage,
  TerminalQuickCommand,
  RenameTerminal,
  QuickCommand,
  QuickChange,
  sanitizeArgv,
  TerminalForegroundEvent,
  TreeTerminal,
} from '../src/index.js'

const shell = { kind: 'shell', label: 'list', text: 'ls', enter: true }
const agent = { kind: 'agent', label: 'ask', text: 'help', agent: 'codex' }
it('preserves foreground records and keeps older terminal lists readable', () => {
  const terminal = { id: 'a', title: 'Shell' }
  expect(TreeTerminal.parse(terminal)).toEqual(terminal)
  const foreground = { pid: 3, name: 'pwsh', argv: ['pwsh', '-Command', '…'], cwd: null }
  const lastCwd = 'C:\\project'
  expect(TreeTerminal.parse({ ...terminal, foreground, lastCwd })).toEqual({ ...terminal, foreground, lastCwd })
  const event = { v: 1, type: 'terminal.foreground', hostId: 'h', terminalId: 'a', foreground, lastCwd }
  expect(TerminalForegroundEvent.parse(event)).toEqual(event)
  expect(TerminalForegroundEvent.safeParse({ ...event, foreground: { ...foreground, pid: -1 } }).success).toBe(false)
  expect(sanitizeArgv(['C:\\bin\\pwsh', '-Command', 'private value', '--token=value'])).toEqual(
    foreground.argv.concat('…'),
  )
})

describe('terminal.ts', () => {
  it('TerminalQuickCommand requires a submit flag for shell commands', () => {
    expect(TerminalQuickCommand.safeParse(shell).success).toBe(true)
    expect(TerminalQuickCommand.safeParse({ kind: 'shell', label: 'list', text: 'ls' }).success).toBe(false)
    expect(TerminalQuickCommand.safeParse({ ...shell, kind: 'run' }).success).toBe(false)
    expect(TerminalQuickCommand.safeParse({ ...shell, text: 'x'.repeat(4001) }).success).toBe(false)
  })
  it('TerminalQuickCommand validates the agent identifier', () => {
    expect(TerminalQuickCommand.safeParse(agent).success).toBe(true)
    expect(TerminalQuickCommand.safeParse({ ...agent, agent: 'Bad Agent' }).success).toBe(false)
    expect(TerminalQuickCommand.safeParse({ ...agent, label: ' ' }).success).toBe(false)
  })
  it('RenameTerminal limits titles and requires an id', () => {
    expect(RenameTerminal.safeParse({ terminalId: 't', title: 'x'.repeat(200) }).success).toBe(true)
    expect(RenameTerminal.safeParse({ terminalId: '', title: 'x' }).success).toBe(false)
    expect(RenameTerminal.safeParse({ terminalId: 't', title: 'x'.repeat(201) }).success).toBe(false)
  })
  it('counts JSON overhead, UTF-8 and escaped characters in quick prompts', () => {
    const budget = 256 * 1024 - '[{"type":"text","text":""}]'.length
    const exact = 'x'.repeat(budget - 5) + '한"'
    expect(quickPromptFits(exact)).toBe(true)
    expect(quickPromptFits(exact + 'x')).toBe(false)
    expect(TerminalQuickCommand.safeParse({ ...agent, text: exact }).success).toBe(true)
    expect(TerminalQuickCommand.safeParse({ ...agent, text: exact + 'x' }).success).toBe(false)
  })
  const ref = { v: 1, hostId: 'h', terminalId: 't' } as const
  const request = { ...ref, reqId: 'r' }
  const binding = { sessionId: 's', incarnation: 'i' }
  const watch = { ...ref, watchId: 'w' }
  const messages = [
    {
      v: 1,
      type: 'terminal.quick',
      reqId: 'r',
      hostId: 'h',
      add: { kind: 'shell', label: 'list', text: 'ls', enter: true },
    },
    { ...watch, type: 'terminal.watchChat', binding, source: 'a'.repeat(64) },
    { ...watch, type: 'terminal.unwatchChat' },
    { ...request, type: 'terminal.chat', action: { kind: 'probe' } },
    { v: 1, type: 'terminal.open', reqId: 'r', hostId: 'h', worktreeId: 'w' },
    { ...request, type: 'terminal.resume', action: 'check' },
    { ...request, type: 'terminal.attach', cols: 2, rows: 500, observer: true, resumed: true },
    { ...request, type: 'terminal.setPaneTitle', title: 'Test' },
    { ...request, type: 'terminal.buffer', action: 'clear' },
    { ...ref, type: 'terminal.focus' },
    { ...ref, type: 'terminal.preference', setting: 'keep', enabled: true },
    { ...ref, type: 'terminal.parent', parentId: 'krill:p' },
    { ...ref, type: 'terminal.input', data: 'ls\r' },
    { ...ref, type: 'terminal.resize', cols: 1000, rows: 1 },
    { ...ref, type: 'terminal.detach' },
    { ...ref, type: 'terminal.bell' },
    { ...ref, type: 'terminal.close' },
    { ...ref, type: 'terminal.restore' },
  ] satisfies ClientMessage[]
  it('covers every terminal message type', () => {
    expect(messages.map((m) => m.type).sort()).toEqual(terminalClientMessages.map((s) => s.shape.type.value).sort())
  })
  it.each(messages)('round trips $type at protocol version 1', (message) => {
    expect(ClientMessage.safeParse(message).data).toEqual(message)
    expect(ClientMessage.safeParse({ ...message, v: 2 }).success).toBe(false)
  })
  it.each([
    { ...request, type: 'terminal.resume', action: 'start', command: ['codex', 'resume', 'abc'] },
    { ...request, type: 'terminal.resume', action: 'start', cwd: '/elsewhere' },
    { ...request, type: 'terminal.resume', action: 'auto' },
    { ...ref, type: 'terminal.preference', setting: 'keep', enabled: 'yes' },
    { ...ref, type: 'terminal.preference', setting: 'detectTitle', enabled: true, command: 'run' },
    { ...ref, type: 'terminal.resize', cols: 1, rows: 1 },
    { ...ref, type: 'terminal.resize', cols: 10, rows: 501 },
    { ...request, type: 'terminal.setPaneTitle', title: 'a\nb' },
    { ...watch, type: 'terminal.watchChat', binding, source: 'short' },
    { ...request, type: 'terminal.chat', action: { kind: 'send', binding, text: '  ' } },
    { ...request, type: 'terminal.chat', action: { kind: 'send', binding, text: 'x\x1by' } },
  ])('rejects malformed $type', (message) => expect(ClientMessage.safeParse(message).success).toBe(false))
})
describe('quick-commands.ts', () => {
  const command = { ...shell, id: 'c', projectId: null, kind: 'terminal' }
  it('QuickCommand distinguishes saved commands from terminal drafts', () => {
    expect(QuickCommand.safeParse(command).success).toBe(true)
    expect(QuickCommand.safeParse({ ...command, kind: 'shell' }).success).toBe(false)
  })
  it('QuickChange supports creation', () => {
    expect(QuickChange.safeParse({ before: null, next: command }).success).toBe(true)
    expect(QuickChange.safeParse({ before: null, next: null }).success).toBe(false)
  })
  it('QuickChange preserves ids and requires nonblank new text', () => {
    expect(QuickChange.safeParse({ before: command, next: { ...command, text: 'pwd' } }).success).toBe(true)
    expect(QuickChange.safeParse({ before: command, next: { ...command, id: 'new' } }).success).toBe(false)
    expect(QuickChange.safeParse({ before: command, next: { ...command, text: ' ' } }).success).toBe(false)
  })
  it('QuickChange supports deletion of legacy blank commands', () => {
    expect(QuickChange.safeParse({ before: { ...command, text: '' }, next: null }).success).toBe(true)
    expect(QuickChange.safeParse({ before: command }).success).toBe(false)
  })
})
