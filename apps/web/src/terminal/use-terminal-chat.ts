import { ApiFailure } from '../api/client.js'
import { useClaudeModels, useModelConfirmation } from './claude-options.js'
import type { TerminalConversation } from '@pitter/protocol'
import { worktreeOf, type Pane, type PitterStore } from '../api/store.js'
import { sameTerminal as same } from './terminal-history.js'
import { useChatFeed } from './use-chat-feed.js'

type Memory = ReturnType<PitterStore['terminalMemory']>
function prepareEcho(
  memory: Memory,
  target: TerminalConversation,
  view: TerminalConversation | null,
  text: string,
  files: File[],
  fromComposer: boolean,
  sentAt: number,
) {
  const token = text.split(/\s/, 1)[0]
  const command = !files.length && (!fromComposer || target.commands?.some((c) => token === '/' + c.name))
  const after = view?.items?.at(-1)
  const echo =
    fromComposer &&
    !command &&
    (files.length || (!text.startsWith('/') && !(target.agent === 'codex' && text.startsWith('$'))))
      ? memory.delivery.add(target, after, text, files, sentAt)
      : undefined
  const modelChange = target.agent === 'claude' && !files.length && /^\/model\s+\S+$/.test(text.trim())
  return { echo, command, token, after, modelChange }
}

function useChatOptions(
  store: PitterStore,
  pane: Pane,
  target: TerminalConversation | null,
  view: TerminalConversation | null,
  enabled: boolean,
) {
  const { hostId, terminalId } = pane
  const { checking, observeModel } = useModelConfirmation(
    store,
    hostId,
    terminalId,
    enabled ? target?.sessionId : undefined,
    view?.model,
  )
  const worktreeId = enabled ? (worktreeOf(store.get(), hostId, terminalId)?.worktreeId ?? pane.worktreeId) : undefined
  const claude = target?.agent === 'claude' && !!target.commands?.some((c) => c.name === 'model' && c.opensInTerminal)
  const models = useClaudeModels(store, hostId, claude ? worktreeId : undefined)
  return {
    checking,
    observeModel,
    claude,
    models,
    worktreeId,
    picker: {
      agent: target?.agent ?? '',
      ...(enabled && target?.commands ? { builtins: target.commands } : {}),
      hostId,
      ...(worktreeId ? { worktreeId, files: store.client.files, skills: store.workspaceSkills } : {}),
    },
  }
}

function canSubmit(
  view: TerminalConversation | null,
  failed: false | 'upload' | 'delivery',
  active: boolean,
  offline: boolean,
  sending: boolean,
  checking: boolean,
) {
  return active && !offline && !sending && !checking && !!view && view.status !== 'attention' && failed !== 'delivery'
}

/** A hidden terminal keeps receiving output. Only the conversation history updates just in the active tab. */
export function useTerminalChat(
  store: PitterStore,
  pane: Pane,
  active: boolean,
  offline: boolean,
  readLine?: () => string | undefined,
) {
  const { hostId, terminalId } = pane
  const {
    target,
    memory,
    open,
    view,
    setView,
    problem,
    setProblem,
    cursor,
    setCursor,
    historyFailed,
    setHistoryFailed,
    refresh,
    sending,
    setSending,
    failed,
    setFailed,
    stopState,
    setStopState,
    carry,
    draft,
    visible,
    hold,
    mounted,
  } = useChatFeed(store, pane, active, offline)
  const requestPane = { hostId, terminalId }
  const { checking, observeModel, claude, models, worktreeId, picker } = useChatOptions(
    store,
    pane,
    target,
    view,
    open && active && !offline && !problem,
  )
  const blocked = !!stopState || !!hold || !!problem || !canSubmit(view, failed, active, offline, sending, checking)
  const stop = async () => {
    if (!target || !open || blocked || memory.pending || view?.status !== 'working') return
    const done = memory.beginSend()
    const { sessionId, incarnation, agent } = target
    setStopState('pending')
    try {
      const result = await store.terminalChat(requestPane, { kind: 'stop', binding: { sessionId, incarnation }, agent })
      if (!same(target, result)) {
        setProblem('changed')
        setStopState(undefined)
        return
      }
      if (result?.status === 'working') memory.delivery.clear(target)
      setStopState('waiting')
    } catch {
      setStopState('unknown')
    } finally {
      done()
      refresh((n) => n + 1)
    }
  }
  const send = async (text: string, files: File[], fromComposer = false) => {
    if (!target || !open || blocked || memory.pending || (!text.trim() && !files.length)) return false
    const sentAt = Date.now()
    const outgoing = fromComposer ? memory.draft : undefined
    const done = memory.beginSend()
    const { echo, command, token, after, modelChange } = prepareEcho(
      memory,
      target,
      view,
      text,
      files,
      fromComposer,
      sentAt,
    )
    setSending(true)
    setFailed(false)
    const finish = modelChange ? observeModel(() => store.setPaneChat(requestPane, undefined)) : undefined
    const accept = () => {
      // Commands handled directly by the TUI may not remain in the conversation.
      if (command) {
        memory.rememberCommand(target, text.trim(), sentAt, after?.id)
        if (token === '/clear') memory.delivery.clear(target)
      }
      if (outgoing && outgoing === memory.draft) memory.saveDraft()
      refresh((n) => n + 1)
    }
    let requested = false
    let accepted = false
    let waiting = false
    const reject = (error: unknown) => {
      if (requested && echo && error instanceof ApiFailure && error.error.code === 'terminal_submit_unknown') {
        memory.waitForSubmit(target, echo, outgoing)
        waiting = true
        refresh((n) => n + 1)
        return false
      }
      if (requested) {
        const { sessionId, incarnation, agent } = target
        memory.markUncertain({ sessionId, incarnation, agent })
      }
      setFailed(requested ? 'delivery' : 'upload')
      return false
    }
    try {
      const ids = await Promise.all(files.map(async (file) => (await store.client.holdFile(file)).id))
      if (!mounted.current) return false
      requested = true
      const result = await store.terminalChat(requestPane, {
        ...(ids.length ? { files: ids } : {}),
        kind: 'send',
        binding: { sessionId: target.sessionId, incarnation: target.incarnation },
        text,
      })
      if (!same(target, result)) {
        setProblem('changed')
        return false
      }
      accepted = true
      accept()
      return true
    } catch (error) {
      return reject(error)
    } finally {
      if (!accepted && !waiting && echo) memory.delivery.cancel(echo)
      finish?.(accepted)
      done()
      setSending(false)
    }
  }
  return {
    hostId,
    active,
    store,
    terminalImage: store.client.terminalImage,
    memory,
    claude,
    models,
    worktreeId,
    checking,
    picker,
    target,
    open,
    view,
    problem,
    offline,
    draft,
    voice: { speech: store.client.speech, hostId, worktreeId },
    send,
    stop,
    stopState,
    sending: sending || stopState === 'pending',
    confirming: !!hold,
    visible,
    blocked,
    failed,
    history:
      view?.source && view.beforeOffset
        ? {
            state: cursor ? 'loading' : historyFailed ? 'failed' : 'ready',
            load: () => setCursor({ source: view.source!, beforeOffset: view.beforeOffset! }),
          }
        : undefined,
    toggle: () => {
      setCursor(undefined)
      setHistoryFailed(false)
      if (!target) return
      const { sessionId, incarnation, agent } = target
      store.setPaneChat(requestPane, open ? undefined : { sessionId, incarnation, agent })
      if (!open) {
        if (active && !offline && !memory.pending && !hold && !sending) carry(readLine?.())
        memory.markUncertain()
        setProblem(null)
        setView((prev) => (prev?.source ? prev : null))
        setFailed(false)
      }
    },
  }
}
