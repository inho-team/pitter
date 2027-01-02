import { useEffect, useRef } from 'react'
import type { ChannelSnapshot } from '@pitter/protocol'
import { alertThread, openThread, type Thread } from '../chrome/pending-requests.js'
import { isSshHost } from '../api/terminal-id.js'
import type { PitterState, PitterStore } from '../api/store.js'

type Want =
  | { assistant: true }
  | { usage: true }
  | { space: string }
  | { approvalId: string }
  | { run: string }
  | { hostId: string; sessionId: string }
  | { hostId: string; terminalId: string }
type Place = Exclude<Want, { usage: true }>
type Opened = (screen: 'teams' | 'session') => void
const PARAMS = [
  'space',
  'approval',
  'run',
  'terminalHost',
  'terminal',
  'sessionHost',
  'session',
  'chatHost',
  'chat',
  'assistant',
  'usage',
]

function address(params: URLSearchParams): Want | undefined {
  const [space, approvalId, run, hostId, terminalId, sessionHost, session, chatHost, chat] = PARAMS.map((key) =>
    params.get(key),
  )
  if (approvalId) return { approvalId }
  if (params.get('assistant') === '1') return { assistant: true }
  if (params.get('usage') === '1') return { usage: true }
  if (space) return { space }
  if (run) return { run }
  if (hostId && terminalId) return { hostId, terminalId }
  if (sessionHost && session) return { hostId: sessionHost, sessionId: session }
  if (chatHost && chat) return { hostId: chatHost, sessionId: chat }
}

function message(data: unknown): Want | undefined {
  if (!data || typeof data !== 'object' || !('type' in data)) return
  const d: Record<string, unknown> = { ...data }
  if (d.type === 'open-assistant') return { assistant: true }
  if (d.type === 'open-usage') return { usage: true }
  if (d.type === 'open-space' && typeof d.space === 'string') return { space: d.space }
  if (d.type === 'open-run' && typeof d.run === 'string') return { run: d.run }
  if (d.type === 'open-approval' && typeof d.approvalId === 'string') return { approvalId: d.approvalId }
  if (d.type === 'open-terminal') return coordinates(d.terminal, true)
  if (d.type === 'open-session') return coordinates(d.session, false)
  if (d.type === 'open-chat') return coordinates(d.chat, false)
}

function coordinates(ref: unknown, terminal: boolean): Want | undefined {
  if (!ref || typeof ref !== 'object' || !('hostId' in ref) || typeof ref.hostId !== 'string') return
  const hostId = ref.hostId
  if (terminal) {
    if ('terminalId' in ref && typeof ref.terminalId === 'string') return { hostId, terminalId: ref.terminalId }
  } else if ('sessionId' in ref && typeof ref.sessionId === 'string') return { hostId, sessionId: ref.sessionId }
}

function canOpenThread(target: Place) {
  return 'sessionId' in target || 'approvalId' in target || 'run' in target
}

function list(s: PitterState, w: Place) {
  if ('assistant' in w) return s.hosts
  if ('space' in w) return s.browserSpaces
  if ('approvalId' in w) return s.approvals
  if ('run' in w) return s.runs
  if ('sessionId' in w) return s.agents[w.hostId]
  return isSshHost(w.hostId) ? s.ssh.terminals : s.trees[w.hostId]
}

function terminalAction(store: PitterStore, hostId: string, terminalId: string) {
  const { trees, ssh } = store.get()
  if (isSshHost(hostId)) {
    const term = ssh.terminals.find((t) => t.hostId === hostId && t.terminalId === terminalId)
    if (!term) return
    const title = ssh.connections.find((c) => c.id === term.connectionId)?.name ?? 'SSH'
    return () => store.attachTerminal(hostId, terminalId, title)
  }
  const repos = trees[hostId]
  if (!Array.isArray(repos)) return
  for (const repo of repos)
    for (const tree of repo.worktrees) {
      const term = tree.terminals.find((t) => t.id === terminalId)
      if (term) return () => store.attachTerminal(hostId, terminalId, term.title || 'zsh', tree.id)
    }
}

export function resolveNotification(
  store: PitterStore,
  w: Place,
  data?: ChannelSnapshot,
): (() => void | boolean) | undefined {
  const s = store.get()
  if (data && canOpenThread(w)) {
    const thread = alertThread(data, w, s.approvals)
    if (thread)
      return () => {
        openThread(store, thread)
        if ('approvalId' in w) store.selectApproval(w.approvalId)
      }
  }
  if ('assistant' in w) return () => store.openAssistant()
  if ('approvalId' in w) {
    if (s.approvals?.some((r) => r.id === w.approvalId)) return () => store.selectApproval(w.approvalId)
  } else if ('run' in w) {
    const run = s.runs.find((r) => r.id === w.run)
    if (run && s.workflows.some((f) => f.id === run.workflowId))
      return () => store.selectProcess(run.workflowId, run.id)
  } else if ('space' in w) {
    if (s.browserSpaces.some((x) => x.id === w.space)) return () => store.openSpace(w.space)
  } else if ('terminalId' in w) {
    return terminalAction(store, w.hostId, w.terminalId)
  } else if (Array.isArray(s.agents[w.hostId]) && s.agents[w.hostId]?.some((x) => x.sessionId === w.sessionId)) {
    // The agent pane presents its pending question card inline.
    return () => store.attachAgent(w.hostId, w.sessionId)
  }
}

/** Handle both cold launch URLs and running PWA/desktop clicks. Retry only until the next relevant list. */
export function useOpenSpace(
  store: PitterStore,
  onOpened: Opened,
  rooms?: { data: ChannelSnapshot; loaded: boolean; error: boolean; visit?: (thread: Thread) => void },
  onUsage?: () => void,
): void {
  const channels = useRef(rooms)
  const checkPending = useRef<() => void>(() => {})
  useEffect(() => {
    channels.current = rooms
    checkPending.current()
  }, [rooms])
  const opened = useRef(onOpened)
  const openUsage = useRef(onUsage)
  useEffect(() => {
    opened.current = onOpened
    openUsage.current = onUsage
  })
  const pending = useRef<{ target: Place; seen: unknown } | undefined>(undefined)
  useEffect(() => {
    function check() {
      if (!pending.current) return
      const { target, seen } = pending.current
      const snapshot = channels.current
      if (snapshot && !snapshot.loaded && !snapshot.error && canOpenThread(target)) return
      if (snapshot?.visit && canOpenThread(target)) {
        const thread = alertThread(snapshot.data, target, store.get().approvals)
        if (thread) {
          pending.current = undefined
          opened.current('session')
          snapshot.visit(thread)
          if ('approvalId' in target) store.selectApproval(target.approvalId)
          return
        }
      }
      const open = resolveNotification(store, target, snapshot?.data)
      if (!open && list(store.get(), target) === seen) return
      pending.current = undefined
      if (!open) return
      if (open() === false && 'assistant' in target) {
        pending.current = { target, seen }
        return
      }
      if (!('approvalId' in target)) opened.current('run' in target ? 'teams' : 'session')
    }
    function look(target: Want | undefined) {
      if (!target) return
      if ('usage' in target) return openUsage.current?.()
      pending.current = { target, seen: list(store.get(), target) }
      check()
    }
    checkPending.current = check
    const url = new URL(location.href)
    if (PARAMS.some((p) => url.searchParams.has(p))) {
      const target = address(url.searchParams)
      for (const p of PARAMS) url.searchParams.delete(p)
      history.replaceState(history.state, '', url)
      look(target)
    }
    const sw = navigator.serviceWorker
    const listener = ({ data }: MessageEvent) => look(message(data))
    sw?.addEventListener('message', listener)
    const off = window.pitter?.onCommand?.((cmd) => {
      if (cmd.startsWith('notification:')) look(address(new URLSearchParams(cmd.slice('notification:'.length))))
    })
    const unsubscribe = store.subscribe(check)
    check()
    return () => {
      unsubscribe()
      off?.()
      sw?.removeEventListener('message', listener)
    }
  }, [store])
}
