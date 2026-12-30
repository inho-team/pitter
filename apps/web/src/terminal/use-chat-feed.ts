import { useDraftCarry } from './composer-draft-read.js'
import { isAgentTerminal, isLocalTerminal } from '../api/terminal-id.js'
import { useComposerDraft } from '../agent/Composer.js'
import type { TerminalConversation } from '@pitter/protocol'
import { useMemo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePitter, type Pane, type PitterStore } from '../api/store.js'
import { sameTerminal as same, mergeTerminalPage } from './terminal-history.js'
import { deliveryRows } from './terminal-delivery.js'

type Memory = ReturnType<PitterStore['terminalMemory']>
function useStopState(open: boolean, view: TerminalConversation | null) {
  const [stopState, setStopState] = useState<'pending' | 'waiting' | 'unknown'>()
  // Tells confirmation that Esc was delivered apart from the work actually ending. Uncertain input is not repeated automatically.
  if (stopState && stopState !== 'pending' && (!open || view?.status !== 'working')) setStopState(undefined)
  useEffect(() => {
    if (stopState !== 'waiting') return
    const timer = setTimeout(() => setStopState('unknown'), 5000)
    return () => clearTimeout(timer)
  }, [stopState])
  return [stopState, setStopState] as const
}

function useSaveDraft(memory: Memory, target: TerminalConversation | null, draft: ReturnType<typeof useComposerDraft>) {
  useLayoutEffect(() => {
    if (!target) return
    if (!draft.text && !draft.files.length && !draft.reply) {
      memory.saveDraft()
      return
    }
    const { sessionId, incarnation, agent } = target
    memory.saveDraft({
      identity: { sessionId, incarnation, agent },
      text: draft.text,
      recalled: draft.prompt.recalled,
      files: draft.files,
      reply: draft.reply,
    })
  }, [memory, target, draft.text, draft.prompt.recalled, draft.files, draft.reply])
}

function useChatSession(store: PitterStore, pane: Pane) {
  const [target, setTarget] = useState<TerminalConversation | null>(null)
  const memory = store.terminalMemory(pane)
  const open = same(pane.chat, target)
  const [view, setView] = useState<TerminalConversation | null>(null)
  const [problem, setProblem] = useState<'changed' | 'readFailed' | null>(null)
  const [cursor, setCursor] = useState<{ source: string; beforeOffset: number }>()
  const [historyFailed, setHistoryFailed] = useState(false)
  const [revision, refresh] = useState(0)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState<false | 'upload' | 'delivery'>(false)
  const [stopState, setStopState] = useStopState(open, view)
  const localDraft = useComposerDraft()
  const { carry, undoCarry } = useDraftCarry(localDraft)
  const draft = { ...localDraft, undoCarry }
  const { setPrompt, setFiles, setReply } = draft
  useSaveDraft(memory, target, draft)
  const delivery = memory.delivery
  const entries = delivery.read(target)
  const { visible, keep, confirmed } = useMemo(() => deliveryRows(entries, view?.items ?? []), [entries, view?.items])
  useLayoutEffect(() => {
    delivery.settle(entries, keep, confirmed)
  }, [delivery, entries, keep, confirmed])
  const hold = same(target, memory.hold?.identity) ? memory.hold : undefined
  // Keeps the original confirmation deadline even after switching tabs or reopening the pane on a phone.
  useEffect(() => {
    if (!hold) return
    const matched = delivery.sawSubmission(hold.id)
    const timer = setTimeout(
      () => {
        if (!memory.finishSubmit(hold, matched)) return
        if (!matched) {
          setFailed('delivery')
          return
        }
        const original = hold.draft
        const current = memory.draft
        if (
          original &&
          current &&
          same(original.identity, current.identity) &&
          original.text === current.text &&
          original.files === current.files &&
          original.reply === current.reply
        ) {
          setPrompt({ text: '', marks: [] })
          setFiles([])
          setReply(undefined)
        }
        refresh((n) => n + 1)
      },
      matched ? 0 : Math.max(0, hold.deadline - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [hold, delivery, confirmed, memory, setFiles, setPrompt, setReply])
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  return {
    target,
    setTarget,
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
    revision,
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
  }
}

function useLiveChat(
  store: PitterStore,
  pane: Pane,
  active: boolean,
  offline: boolean,
  session: ReturnType<typeof useChatSession>,
) {
  const { hostId, terminalId } = pane
  const { open, target, view, problem, setCursor, setHistoryFailed, setView, setProblem, refresh } = session
  const source = view?.source
  const live = useRef(false)
  const received = useRef(0)
  const changed = problem === 'changed'
  useEffect(() => {
    if (!open || !source || !target || !active || offline || changed) return
    let cancelled = false
    let unsubscribe: (() => void) | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    const start = () => {
      if (cancelled || document.hidden) return
      unsubscribe = store.watchTerminalChat(
        { hostId, terminalId },
        { sessionId: target.sessionId, incarnation: target.incarnation },
        source,
        (page, replace) => {
          if (cancelled) return
          if (!page || !same(target, page) || page.source !== source) {
            live.current = false
            unsubscribe?.()
            retry = setTimeout(start, 15000)
            refresh((n) => n + 1)
            return
          }
          live.current = true
          received.current++
          if (replace) {
            setCursor(undefined)
            setHistoryFailed(false)
          }
          setView((prev) => (replace ? page : mergeTerminalPage(prev, page, false)))
          setProblem(null)
        },
      )
    }
    const stop = () => {
      clearTimeout(retry)
      unsubscribe?.()
      unsubscribe = undefined
      live.current = false
    }
    const visibility = () => {
      stop()
      start()
    }
    document.addEventListener('visibilitychange', visibility)
    start()
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', visibility)
      stop()
    }
  }, [
    open,
    source,
    target,
    active,
    offline,
    changed,
    store,
    hostId,
    terminalId,
    setCursor,
    setHistoryFailed,
    setView,
    setProblem,
    refresh,
  ])
  return { live, received }
}

export function useChatFeed(store: PitterStore, pane: Pane, active: boolean, offline: boolean) {
  const session = useChatSession(store, pane)
  const eligible = usePitter(store, (s) => isAgentTerminal(pane.terminalId) && isLocalTerminal(s.hosts, pane))
  const {
    target,
    setTarget,
    memory,
    open,
    view,
    setView,
    setProblem,
    cursor,
    setCursor,
    setHistoryFailed,
    revision,
    setFailed,
    draft,
  } = session
  const { hostId, terminalId } = pane
  const { setPrompt, setFiles, setReply } = draft
  const source = view?.source
  const requireNative = !!source
  const { live, received } = useLiveChat(store, pane, active && eligible, offline, session)
  useEffect(() => {
    if (offline || !active || !eligible) return
    let cancelled = false
    let recent = ''
    let timer: ReturnType<typeof setTimeout>
    let checked = 0
    const updatePage = (result: TerminalConversation | null, at: number) => {
      if (!result || !same(result, target)) {
        setProblem('changed')
        return false
      }
      if (!cursor && at !== received.current) {
        return true
      }
      if (cursor && (cursor.source !== result.source || (result.beforeOffset ?? 0) >= cursor.beforeOffset))
        throw new Error()
      // Periodic updates do not serialize the whole loaded history again.
      const snapshot = cursor ? '' : JSON.stringify(result)
      if (cursor || live.current || recent !== snapshot) {
        recent = snapshot
        setView((prev) => mergeTerminalPage(prev, result, !!cursor))
      }
      if (cursor) {
        setCursor(undefined)
        setHistoryFailed(false)
        return false
      }
      setProblem(null)
      return true
    }
    const restoreTarget = (result: TerminalConversation | null) => {
      // For a newly opened pane, carries over only the draft and view of the same run confirmed by the server.
      if (result && pane.chat && !same(result, pane.chat)) store.setPaneChat({ hostId, terminalId }, undefined)
      const saved = same(result, memory.draft?.identity) ? memory.draft : undefined
      setTarget(result)
      setView(null)
      setPrompt({ text: saved?.text ?? '', marks: [], recalled: saved?.recalled })
      setFiles(saved?.files ?? [])
      setReply(saved?.reply)
      if (result && !same(result, memory.uncertain)) memory.markUncertain()
      setFailed(same(result, memory.uncertain) ? 'delivery' : false)
    }
    const readPage = () =>
      store.terminalChat(
        { hostId, terminalId },
        open && target
          ? {
              kind: 'read',
              cursor,
              requireNative,
              binding: { sessionId: target.sessionId, incarnation: target.incarnation },
            }
          : { kind: 'probe' },
      )
    const needsRead = () => !document.hidden && (cursor || !live.current || Date.now() - checked >= 15000)
    const poll = async () => {
      // The draft can be reopened only after a request sent while viewing another pane has finished.
      if (!open && memory.pending) {
        await memory.pending
        if (cancelled) return
      }
      if (needsRead()) {
        checked = Date.now()
        const at = received.current
        try {
          const result = await readPage()
          if (cancelled) return
          if (open) {
            if (!updatePage(result, at)) return
          } else if (!same(result, target) && (result || target)) {
            restoreTarget(result)
            return
          }
        } catch {
          if (cancelled) return
          if (cursor) {
            setCursor(undefined)
            setHistoryFailed(true)
            return
          }
          if (open && at === received.current) setProblem('readFailed')
        }
      }
      if (!cancelled) timer = setTimeout(poll, open ? 2200 : 15000)
    }
    timer = setTimeout(poll, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [
    active,
    eligible,
    offline,
    store,
    hostId,
    terminalId,
    open,
    target,
    revision,
    cursor,
    requireNative,
    pane.chat,
    memory,
    setPrompt,
    setFiles,
    setReply,
    setCursor,
    setTarget,
    setView,
    setProblem,
    setHistoryFailed,
    setFailed,
    received,
    live,
  ])
  return session
}
