import type { ClientMessage } from '@pitter/protocol'
import { isAgentTerminal } from '../terminal-id.js'
import { type MockContext } from './context.js'

export function terminalChat(ctx: MockContext, m: Extract<ClientMessage, { type: 'terminal.chat' }>) {
  const { hostId, terminalId, reqId, action } = m
  const key = JSON.stringify([hostId, terminalId])
  const options = ctx.terminalOptions.get(key) ?? { model: 'opus', effort: 'medium' }

  if (action.kind === 'stop') {
    if (ctx.chat?.terminalWork === 'unknown') {
      ctx.emit({ v: 1, type: 'error', reqId, code: 'unconfirmed', message: 'No response' })
      return
    }
    if (action.binding.sessionId === key && action.binding.incarnation === 'mock' && action.agent === 'codex')
      ctx.stopped.add(key)
  }
  function configure() {
    if (ctx.chat?.claudeTerminal && action.kind === 'send') {
      if (action.text === '/model haiku') ctx.terminalOptions.set(key, { ...options, model: 'haiku' })
      if (action.text === '/model sonnet') {
        for (const data of ['Switch\x1b[2Cmodel?', 'This conversation is cached for the current model'])
          ctx.emit({ v: 1, type: 'terminal.data', hostId, terminalId, data })
      }
      if (action.text.startsWith('/effort ')) ctx.terminalOptions.set(key, { ...options, effort: action.text.slice(8) })
    }
  }
  configure()
  if (action.kind === 'send' && ctx.chat?.delivery === 'unconfirmed') {
    setTimeout(() => ctx.emit({ v: 1, type: 'error', code: 'unconfirmed', message: 'No response', reqId }), 500)
    return
  }
  if (action.kind === 'send' && (ctx.chat?.delivery === 'late-enter' || ctx.chat?.delivery === 'lost-enter')) {
    ctx.emit({ v: 1, type: 'error', reqId, code: 'terminal_submit_unknown', message: 'No acknowledgement' })
    if (ctx.chat.delivery === 'lost-enter') return
    ctx.publishedAt.set(key, Date.now() + 1000)
  }
  if (action.kind === 'send' && ctx.chat?.delivery === 'delayed') ctx.publishedAt.set(key, Date.now() + 1400)

  function record() {
    const items =
      (action.kind === 'read' && Date.now() < (ctx.publishedAt.get(key) ?? 0)
        ? undefined
        : ctx.terminalChats.get(key)) ??
      ctx.chat?.items ??
      []
    const end = action.kind === 'read' ? (action.cursor?.beforeOffset ?? items.length) : items.length
    const start = Math.max(0, end - (ctx.chat?.paged ?? items.length))
    if (action.kind === 'send')
      ctx.terminalChats.set(key, [
        ...items,
        {
          kind: 'user',
          id: 'sent' + items.length,
          revision: 0,
          text: action.text,
          ...(action.files ? { files: action.files.map((id) => ctx.heldNames.get(id) ?? '') } : {}),
        },
      ])
    if (action.kind === 'send' && ctx.chat?.delivery === 'late-enter') return

    function publish() {
      ctx.emit({
        v: 1,
        type: 'terminal.conversation',
        hostId,
        terminalId,
        reqId,
        conversation:
          ctx.chat && ctx.chat.terminalOutput === undefined && isAgentTerminal(terminalId)
            ? {
                sessionId: key,
                incarnation: 'mock',
                agent: ctx.chat.claudeTerminal ? 'claude' : 'codex',
                status:
                  !ctx.chat.terminalWork || ctx.stopped.has(key)
                    ? 'idle'
                    : ctx.chat.terminalWork === 'attention'
                      ? 'attention'
                      : 'working',
                ...(action.kind === 'probe'
                  ? {
                      commands: [
                        { kind: 'command' as const, name: 'model', opensInTerminal: true as const },
                        ...(ctx.chat.claudeTerminal
                          ? []
                          : [{ kind: 'command' as const, name: 'permissions', opensInTerminal: true as const }]),
                        { kind: 'command' as const, name: 'clear' },
                        { kind: 'command' as const, name: 'status', opensInTerminal: true as const },
                        { kind: 'command' as const, name: 'review', opensInTerminal: true as const },
                      ],
                    }
                  : {}),
                ...(action.kind === 'read'
                  ? {
                      ...(ctx.chat.claudeTerminal ? options : { model: 'example-model', effort: 'high' }),
                      items: items.slice(start, end).filter((row) => row.imageKey !== 'mock-image-u2'),
                      ...(ctx.chat?.paged ? { source: 'a'.repeat(64), beforeOffset: start || undefined } : {}),
                    }
                  : {}),
              }
            : null,
      })
    }
    publish()
  }
  record()
}
