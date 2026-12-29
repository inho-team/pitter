import type { AgentSession, AgentSink, AgentView } from '../store-types.js'
import { paneKey } from '../../terminal/pane-layout.js'
import type { StoreContext } from './context.js'

type Connect = (host: string, id: string, sink: AgentSink, suggestions?: boolean) => AgentSession

// A thread and a session tab share one host subscription. Only the tab controls suggestions and resume.
export function sharedStreams(ctx: StoreContext, connect: Connect) {
  function create(host: string, id: string, suggestions: boolean) {
    const sinks = new Set<AgentSink>()
    let latest: AgentView | undefined
    const connection = connect(
      host,
      id,
      {
        update(view) {
          latest = view
          for (const sink of sinks) sink.update(view)
        },
        ended(reason) {
          latest = undefined
          for (const sink of sinks) sink.ended(reason)
        },
      },
      suggestions,
    )
    return {
      connection,
      sinks,
      idle: () =>
        !!latest &&
        !latest.working &&
        !latest.sending &&
        !latest.stopping &&
        !latest.forced &&
        !latest.queue?.messages.length &&
        !latest.items.some((i) => !i.historical && (i.ask?.state === 'pending' || i.approval?.state === 'pending')),
      add(sink: AgentSink) {
        sinks.add(sink)
        if (latest) sink.update(latest)
      },
    }
  }
  const streams = new Map<string, ReturnType<typeof create>>()
  function subscribe(host: string, id: string, sink: AgentSink, tab: boolean, suggestions = false) {
    const key = paneKey({ hostId: host, terminalId: id })
    if (tab) ctx.agentSessions.get(key)?.dispose()
    const stream = streams.get(key) ?? create(host, id, suggestions)
    streams.set(key, stream)
    stream.add(sink)
    const handle: AgentSession = {
      idle: stream.idle,
      resume: () => stream.connection.resume?.(),
      setSuggestions(enabled) {
        if (stream.sinks.has(sink)) stream.connection.setSuggestions(enabled)
      },
      dispose() {
        if (!stream.sinks.delete(sink)) return
        if (ctx.agentSessions.get(key) === handle) ctx.agentSessions.delete(key)
        if (!stream.sinks.size) {
          streams.delete(key)
          stream.connection.dispose()
        }
      },
    }
    if (tab) {
      ctx.agentSessions.set(key, handle)
      handle.setSuggestions(suggestions)
    }
    return handle
  }
  return {
    connectAgent: (host: string, id: string, sink: AgentSink, suggestions = false) =>
      subscribe(host, id, sink, true, suggestions),
    observePrompts: (host: string, id: string, sink: AgentSink) => subscribe(host, id, sink, false).dispose,
  }
}
