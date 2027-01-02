import { localize } from './demo-chat.js'
import { demoSender } from './demo-send.js'
import type { AgentItem, ClientMessage } from '@pitter/protocol'
import { mockTerminalId } from './terminal-ids.js'
import { trees, sessions, conversation } from './fixtures.js'
import { type MockContext } from './context.js'
import { terminalChat } from './terminal-chat.js'

function skills(ctx: MockContext, m: ClientMessage) {
  const say = localize(document.documentElement.lang === 'ko' ? 'ko' : 'en')
  if (m.type === 'agent.forkTerminal' || m.type === 'agent.startTerminal')
    ctx.emit({
      v: 1,
      type: 'agent.terminalOpened',
      reqId: m.reqId,
      hostId: m.hostId,
      terminalId: mockTerminalId(++ctx.n),
    })
  if (m.type === 'agent.skills')
    ctx.emit({
      ...m,
      type: 'agent.skillsResult',
      catalog: {
        pending: false,
        commands: [
          {
            kind: 'skill',
            name: m.agent === 'codex' ? 'review-ui' : 'studio:review-ui',
            description: 'Check accessibility',
          },
        ],
      },
    })
  if (m.type === 'agent.commands')
    ctx.emit({
      ...m,
      type: 'agent.commandsResult',
      catalog: {
        pending: false,
        commands: [
          {
            kind: 'command',
            name: 'compact',
            argumentHint: say('[주제]', '[focus]'),
            description: say('대화를 요약해 짧게 줄이기', 'Summarize the conversation'),
          },
          { kind: 'command', name: 'review', description: say('변경 검토', 'Review changes') },
          {
            kind: 'skill',
            name: 'review-ui',
            displayName: say('UI 검토', 'UI review'),
            description: say('접근성 확인', 'Check accessibility'),
          },
          { kind: 'skill', name: 'issue', mcp: true, unavailableReason: say('로그인 필요', 'Sign in first') },
        ],
      },
    })
  if (m.type === 'agent.toolOutput')
    ctx.emit({ ...m, type: 'agent.toolResult', output: { text: 'Ready' + 'a'.repeat(5992) + 'END' } })
  if (m.type === 'agent.older' && ctx.chat?.paged) {
    const start = Math.max(m.fromSequence ?? 1, m.cursor.sequence - (m.limit ?? ctx.chat.paged))
    ctx.emit({
      v: 1,
      type: 'agent.olderPage',
      hostId: m.hostId,
      sessionId: m.sessionId,
      reqId: m.reqId,
      items: ctx.chat.items
        .slice(start - 1, m.cursor.sequence - 1)
        .map((i, index) => ({ ...i, sequence: start + index, historical: true as const })),
      ...(start > 1 ? { older: { epoch: 'mock', sequence: start } } : {}),
    })
  }
}
function attach(ctx: MockContext, m: ClientMessage) {
  if (m.type === 'agent.launchTerminal') {
    const terminalId = mockTerminalId(++ctx.n)
    ctx.launched.set(
      terminalId,
      [m.agent, m.model, m.effort, m.agent === 'claude' ? 'draft' : 'submit', m.text].filter(Boolean).join(' '),
    )
    ctx.emit({
      v: 1,
      type: 'agent.terminalLaunched',
      hostId: m.hostId,
      reqId: m.reqId,
      terminalId,
      delivered: !!ctx.chat?.echoInput,
    })
  }
  if (m.type === 'agent.create' && ctx.chat?.echoInput) {
    const sessionId = 'quick-' + m.reqId
    ctx.started.set(sessionId, {
      text: m.text,
      ...(m.model ? { model: m.model } : {}),
      ...(m.effort ? { effort: m.effort } : {}),
    })
    ctx.emit({ v: 1, type: 'agent.created', hostId: m.hostId, sessionId, reqId: m.reqId })
  }
  if (m.type === 'agent.attach' && ctx.started.has(m.sessionId)) {
    ctx.emit({
      v: 1,
      type: 'agent.snapshot',
      hostId: m.hostId,
      sessionId: m.sessionId,
      items: [{ kind: 'user', revision: 1, id: 'first', text: ctx.started.get(m.sessionId)!.text }],
      working: false,
    })
    return
  }
  if (m.type === 'agent.attach')
    ctx.emit({
      v: 1,
      type: 'agent.snapshot',
      hostId: m.hostId,
      sessionId: m.sessionId,
      ...(ctx.chat?.paged
        ? {
            items: ctx.chat.items.map((i, sequence) => ({ ...i, sequence: sequence + 1 })).slice(-ctx.chat.paged),
            working: false,
            older: { epoch: 'mock', sequence: ctx.chat.items.length - ctx.chat.paged + 1 },
          }
        : (ctx.chat ?? { items: conversation, working: true })),
      ...(ctx.queue ? { queue: ctx.queue } : {}),
    })
  if (m.type === 'agent.attach' && m.promptSuggestions && ctx.chat?.items.some((i) => i.id === 'suggest-demo'))
    ctx.emit({
      v: 1,
      type: 'agent.items',
      hostId: m.hostId,
      sessionId: m.sessionId,
      items: [],
      removed: [],
      promptSuggestion: { id: 'next', text: '실패한 테스트의 원인을 확인해 줘' },
    })
}
function options(ctx: MockContext, m: ClientMessage) {
  if (m.type === 'agent.options')
    ctx.emit({
      v: 1,
      type: 'agent.optionsResult',
      reqId: m.reqId,
      models: [
        {
          id: 'opus',
          label: 'Opus 5.5',
          isDefault: true,
          defaultEffort: 'medium',
          efforts: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
          ],
        },
        { id: 'sonnet', label: 'Sonnet 5.5', isDefault: false, efforts: [] },
        ...(ctx.chat?.claudeTerminal ? [{ id: 'haiku', label: 'Haiku', isDefault: false, efforts: [] }] : []),
      ],
      current: {
        model: (m.sessionId && ctx.started.get(m.sessionId)?.model) || 'opus',
        effort: (m.sessionId && ctx.started.get(m.sessionId)?.effort) || 'medium',
        permissionMode: ctx.permission,
      },
      permissionModes: ['ask', 'accept-edits', 'auto', 'full-access'],
    })
  if (m.type === 'agent.setOption' && m.key === 'permissionMode') ctx.permission = m.value
}
function answers(ctx: MockContext, m: ClientMessage) {
  if (m.type === 'agent.approve') {
    const item = ctx.chat?.items.find((i) => i.id === m.itemId && i.revision === m.revision)
    if (item?.approval?.state === 'pending' && item.approval.options.some((o) => o.id === m.optionId)) {
      const approval = { ...item.approval, state: 'resolved' as const, selected: m.optionId }
      ctx.emit({
        v: 1,
        type: 'agent.items',
        hostId: m.hostId,
        sessionId: m.sessionId,
        items: [{ ...item, revision: item.revision + 1, approval }],
        removed: [],
      })
      if (m.reqId) ctx.emit({ v: 1, type: 'agent.done', reqId: m.reqId })
    }
  }
  if (m.type === 'agent.answer') {
    const asked = (ctx.chat?.items ?? conversation).find((i) => i.id === m.itemId)
    ctx.emit({ v: 1, type: 'agent.done', reqId: m.reqId })
    if (asked?.ask) {
      const ask = { ...asked.ask, state: 'resolved' as const, answers: m.answers }
      const items = [{ ...asked, revision: m.revision + 1, ask }]
      ctx.emit({ v: 1, type: 'agent.items', hostId: m.hostId, sessionId: m.sessionId, items, removed: [] })
    }
  }
}
function queue(ctx: MockContext, m: ClientMessage) {
  if (m.type === 'agent.queue' && ctx.queue) {
    const a = m.action
    if (a.op === 'resume') ctx.queue = { ...ctx.queue, paused: false }
    else if (a.op === 'edit')
      ctx.queue = {
        ...ctx.queue,
        messages: ctx.queue.messages.map((x) =>
          x.id === a.messageId ? { ...x, text: a.text, version: `${x.version}+` } : x,
        ),
      }
    else {
      const messages = ctx.queue.messages.filter((x) => x.id !== a.messageId)
      const moving = ctx.queue.messages.find((x) => x.id === a.messageId)
      if (a.op === 'move' && moving)
        messages.splice(messages.findIndex((x) => x.id === a.anchorId) + (a.side === 'after' ? 1 : 0), 0, moving)
      ctx.queue = { ...ctx.queue, messages }
    }
    ctx.emit({ v: 1, type: 'agent.done', reqId: m.reqId })
    ctx.emit({
      v: 1,
      type: 'agent.items',
      hostId: m.hostId,
      sessionId: m.sessionId,
      items: [],
      removed: [],
      queue: ctx.queue,
    })
  }
  if ((m.type === 'agent.setOption' || m.type === 'agent.send') && m.reqId)
    ctx.emit({ v: 1, type: 'agent.done', reqId: m.reqId })
}
function commands(ctx: MockContext, m: ClientMessage) {
  if (m.type === 'terminal.resume')
    return ctx.emit({ v: 1, type: 'terminal.resumeResult', reqId: m.reqId, available: false })
  if (m.type === 'terminal.quick') {
    const commands = ctx.quickByHost.get(m.hostId) ?? []
    if (m.add) commands.push({ ...m.add, id: crypto.randomUUID() })
    const change = m.change
    if (change) {
      const index = commands.findIndex((c) => c.id === change.id)
      if (index >= 0) {
        if (change.after) commands[index] = { ...change.after, id: change.id }
        else commands.splice(index, 1)
      }
    }
    ctx.quickByHost.set(m.hostId, commands)
    ctx.emit({ v: 1, type: 'terminal.quickResult', hostId: m.hostId, reqId: m.reqId, commands: [...commands] })
  }
  if (m.type === 'terminal.setPaneTitle') {
    const { hostId, terminalId, reqId } = m
    const title = m.title.trim() || null
    const term = trees[hostId]
      ?.flatMap((r) => r.worktrees)
      .flatMap((w) => w.terminals)
      .find((t) => t.id === terminalId)
    if (term) term.paneTitle = title ?? undefined
    ctx.emit({ v: 1, type: 'terminal.paneTitle', hostId, terminalId, reqId, title })
  }
  if (m.type === 'terminal.open')
    ctx.emit({
      v: 1,
      type: 'terminal.opened',
      reqId: m.reqId,
      hostId: m.hostId,
      terminalId:
        ctx.chat && ctx.chat.terminalOutput === undefined ? mockTerminalId(++ctx.n) : 'krill:shell-' + ++ctx.n,
    })
  if (m.type === 'terminal.input' && typeof window !== 'undefined')
    window.dispatchEvent(new CustomEvent('pitter-mock-terminal-input', { detail: m }))
}
function watch(ctx: MockContext, m: ClientMessage) {
  const chat = ctx.chat
  if (m.type === 'terminal.watchChat' && chat?.live) {
    const { hostId, terminalId, watchId, source, binding } = m
    const key = JSON.stringify([hostId, terminalId])
    const show = (text: string, working: boolean) => {
      const items: AgentItem[] = [...chat.items, { kind: 'assistant', revision: 0, id: 'live', text }]
      ctx.terminalChats.set(key, items)
      ctx.emit({
        v: 1,
        type: 'terminal.liveChat',
        ...(!working ? { reuse: { from: 0, count: 1, firstId: chat.items[0]!.id } } : {}),
        watchId,
        hostId,
        terminalId,
        replace: false,
        conversation: {
          ...binding,
          source,
          items: working ? items : items.slice(1),
          agent: 'codex',
          status: working ? 'working' : 'idle',
        },
      })
    }
    ctx.watches.set(
      watchId,
      setTimeout(() => {
        show('Reading…', true)
        ctx.watches.set(
          watchId,
          setTimeout(() => {
            if (chat.live === 'live-end') {
              ctx.terminalChats.set(key, [
                ...chat.items,
                { kind: 'assistant', revision: 0, id: 'live', text: 'Read after disconnect' },
              ])
              ctx.emit({
                v: 1,
                type: 'terminal.liveChat',
                watchId,
                hostId,
                terminalId,
                replace: false,
                conversation: null,
              })
            } else show('Read complete', false)
            ctx.watches.delete(watchId)
          }, 600),
        )
      }, 100),
    )
  }
  if (m.type === 'terminal.unwatchChat') {
    clearTimeout(ctx.watches.get(m.watchId))
    ctx.watches.delete(m.watchId)
  }
}
function input(ctx: MockContext, m: ClientMessage) {
  if (m.type === 'terminal.attach' && ctx.chat?.terminalAttention && !ctx.waitingPane) {
    ctx.waitingPane = m.terminalId
    ctx.emit({
      v: 1,
      type: 'agents.changed',
      hostId: m.hostId,
      sessions: [{ ...sessions[1]!, hostId: m.hostId, terminalId: ctx.waitingPane }],
      available: ['claude', 'codex'],
    })
  }
  if (m.type === 'terminal.attach' && m.phone)
    ctx.emit({
      v: 1,
      type: 'terminal.fit',
      hostId: m.hostId,
      terminalId: m.terminalId,
      mode: 'phone',
      cols: m.cols,
      rows: m.rows,
    })
  if (m.type === 'terminal.close') ctx.connections.closed(m.terminalId)
  if (m.type === 'terminal.restore')
    ctx.emit({ v: 1, type: 'terminal.fit', hostId: m.hostId, terminalId: m.terminalId, mode: 'desktop' })
}
function terminalScreen(ctx: MockContext, terminalId: string) {
  const demo = ctx.chat?.demo
  const prompt = demo && ctx.connections.prompt(terminalId)
  if (prompt) {
    const notice =
      demo.lang === 'ko' ? '예시 화면이에요. 명령을 실행하지 않아요.' : 'This is a preview. Commands do not run here.'
    return notice + '\r\n' + prompt
  }
  return typeof location !== 'undefined' && new URLSearchParams(location.search).has('imageSample')
    ? 'a => b\r\n\x1bPq#1;2;100;0;0#1!32~\x1b\\\r\nuser@host st % '
    : typeof location !== 'undefined' && new URLSearchParams(location.search).has('linkSample')
      ? 'https://example.com/report'
      : (ctx.launched.get(terminalId) ?? 'user@host st % ' + (ctx.chat?.terminalOutput ?? ''))
}
function terminal(ctx: MockContext, m: ClientMessage, offsets: Map<string, number>) {
  if (!('terminalId' in m && 'hostId' in m)) return
  const key = m.hostId + '\0' + m.terminalId
  if (m.type === 'terminal.detach' || m.type === 'terminal.close') offsets.delete(key)
  if (m.type === 'terminal.input' && ctx.chat?.echoInput) {
    const offset = offsets.get(key)
    if (offset !== undefined) offsets.set(key, offset + new TextEncoder().encode(m.data).length)
    ctx.emit({ v: 1, type: 'terminal.data', hostId: m.hostId, terminalId: m.terminalId, data: m.data })
  }
  if (m.type === 'terminal.resize') {
    const offset = offsets.get(key)
    if (offset !== undefined) ctx.emit({ ...m, type: 'terminal.size', offset })
  }
  if (m.type === 'terminal.attach') {
    offsets.set(key, 0)
    ctx.emit({
      v: 1,
      type: 'terminal.snapshot',
      hostId: m.hostId,
      terminalId: m.terminalId,
      ...(ctx.chat?.cwd ? { cwd: ctx.chat.cwd } : {}),
      serialized: terminalScreen(ctx, m.terminalId),
      cols: m.cols,
      rows: m.rows,
      answered: true,
      ...(m.hostId === 'win' ? { gap: true as const } : {}),
    })
  }
}
export function sender(ctx: MockContext) {
  const demo = demoSender(ctx)
  const offsets = new Map<string, number>()
  return (m: ClientMessage) => {
    if (demo?.(m)) return
    if (ctx.watchWork(m)) return
    skills(ctx, m)
    attach(ctx, m)
    options(ctx, m)
    answers(ctx, m)
    queue(ctx, m)
    commands(ctx, m)
    watch(ctx, m)
    if (m.type === 'terminal.chat') return terminalChat(ctx, m)
    input(ctx, m)
    terminal(ctx, m, offsets)
  }
}
