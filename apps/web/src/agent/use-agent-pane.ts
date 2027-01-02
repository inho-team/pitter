import { useTurnReview } from './use-turn-review.js'
import type { AgentSession } from '../api/store.js'
import type { Navigation } from './VirtualRows.js'
import { useDockFit } from './use-dock-fit.js'
import { useChatVisible, useNewMessages } from './ChatProgress.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import {
  callTargets,
  isRetiredAgent,
  visibleRequest,
  type AgentItem,
  type AgentAnswer,
  type AgentModel,
  type PermissionMode,
} from '@pitter/protocol'
import { useEffectEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usePitter, type AgentTab, type AgentView, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { type VisualSource } from './AgentItems.js'
import { type ComposerHandle } from './Composer.js'
import { useReadingPosition } from './reading-position.js'
import { useStick } from './use-stick.js'

const emptyView: AgentView = { items: [], working: false }

export type PaneProps = {
  store: PitterStore
  tab: AgentTab
  active: boolean
  /** Mobile screen (section 5.3): padding 16, gap 18, 14px. */
  mobile?: boolean
}
function useSession(data: PaneProps & { mobile: boolean }) {
  const { store, tab, active } = data
  const { t } = useI18n()
  const { hostId, sessionId, worktreeId } = tab
  // A conversation without history is also connected once its first snapshot arrives.
  const { settings, loaded } = usePitterSettings()
  const tree = usePitter(store, (s) =>
    worktreeId ? s.trees[hostId]?.flatMap((r) => r.worktrees).find((w) => w.id === worktreeId) : undefined,
  )
  const host = usePitter(store, (s) => s.hosts.find((h) => h.id === hostId))
  const visible = useChatVisible()
  const reading = active && visible
  const retired = isRetiredAgent(tab.agent)
  const wantsSuggestions = !retired && reading && loaded && settings.nativeChatPromptSuggestions
  const currentPreference = useEffectEvent(() => wantsSuggestions)
  const connection = useRef<AgentSession>(undefined)
  const [received, setReceived] = useState<{ hostId: string; sessionId: string; view?: AgentView; ended?: string }>()
  const currentSession = received?.hostId === hostId && received.sessionId === sessionId ? received : undefined
  const view = currentSession?.view ?? emptyView
  const ended = currentSession?.ended
  const [menu, setMenu] = useState<'model' | 'permission' | null>(null)
  const menuOpen = menu !== null
  const [modes, setModes] = useState<PermissionMode[] | undefined>()
  const [models, setModels] = useState<AgentModel[] | undefined>()
  const [current, setCurrent] = useState<{ model?: string; effort?: string; permissionMode?: string }>({})
  const summary = usePitter(store, (s) =>
    tab.sessionId ? s.agents[tab.hostId]?.find((x) => x.sessionId === tab.sessionId) : undefined,
  )
  const offline = usePitter(
    store,
    (s) => s.disconnected || s.hosts.some((h) => h.id === tab.hostId && h.state !== 'connected'),
  )
  const teams = usePitter(store, (s) => s.teams)
  const members = usePitter(store, (s) => s.members)
  const people = useMemo(() => callTargets({ teams, members }), [teams, members])
  const scroller = useRef<HTMLDivElement>(null)
  const composer = useRef<ComposerHandle>(null)
  const queueControls = useRef<{ sendHead(): void }>(null)
  useLayoutEffect(() => {
    if (!active) return
    const quote = store.takeAgentQuote(tab)
    if (quote && (ended || offline || !composer.current?.quote(quote))) store.notify(t('term.quoteFailed'))
  }, [active, store, tab, ended, offline, t])
  const navigation = useRef<Navigation | null>(null)
  const reply = useCallback((item: AgentItem) => composer.current?.reply(item), [])
  const earlier = useRef<HTMLButtonElement>(null)
  const fill = useRef({ pages: 0, height: 0 })
  const log = useRef<HTMLDivElement>(null)
  // While the user has scrolled up to read, new items or growing images do not pull the view down.
  const stick = useStick(scroller, log, true, navigation)

  useEffect(() => {
    if (!sessionId) return
    const session = store.connectAgent(
      hostId,
      sessionId,
      {
        update: (view) => setReceived({ hostId, sessionId, view }),
        ended: (reason) =>
          setReceived((prev) =>
            prev?.hostId === hostId && prev.sessionId === sessionId
              ? { ...prev, ended: reason }
              : { hostId, sessionId, ended: reason },
          ),
      },
      currentPreference(),
    )
    connection.current = session
    return () => {
      connection.current = undefined
      session.dispose()
    }
  }, [store, hostId, sessionId])

  useEffect(() => {
    fill.current = { pages: 0, height: 0 }
  }, [hostId, sessionId])
  useEffect(() => {
    const root = scroller.current
    const button = earlier.current
    const history = view.history
    if (
      !root ||
      !button ||
      !active ||
      offline ||
      ended ||
      history?.state !== 'ready' ||
      typeof IntersectionObserver === 'undefined'
    )
      return
    let live = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (!live || !entries.at(-1)?.isIntersecting || !root.clientHeight) return
        const height = root.scrollHeight
        if (height - root.clientHeight <= 4) {
          const content = log.current?.scrollHeight ?? 0
          if (fill.current.pages >= 4 || content <= fill.current.height) return
          fill.current = { pages: fill.current.pages + 1, height: content }
        } else if (height - root.clientHeight - root.scrollTop <= 4) return
        history.load()
      },
      { root, rootMargin: '600px 0px 0px 0px' },
    )
    observer.observe(button)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [active, offline, ended, view.history])

  const { restore } = stick
  const chat = JSON.stringify([tab.id, hostId, sessionId])
  useReadingPosition(chat, active && view.items.length > 0, scroller, navigation, restore)
  useLayoutEffect(() => {
    if (view.jumped) restore(0)
  }, [view.jumped, restore])
  useLayoutEffect(() => stick.settle(), [stick, view, active])

  // Reads the options once when a session appears, so the model button can show a name instead of an id.
  useEffect(() => connection.current?.setSuggestions(wantsSuggestions), [wantsSuggestions])

  return {
    ...data,
    t,
    chat,
    hostId,
    sessionId,
    worktreeId,
    settings,
    loaded,
    tree,
    local: !!host?.localChat,
    retired,
    canDelegate: !retired && !!host,
    reading,
    wantsSuggestions,
    currentSession,
    view,
    ended,
    menu,
    setMenu,
    menuOpen,
    modes,
    setModes,
    models,
    setModels,
    current,
    setCurrent,
    summary,
    offline,
    people,
    scroller,
    composer,
    queueControls,
    navigation,
    reply,
    earlier,
    log,
    stick,
  }
}
function useControls(data: ReturnType<typeof useSession>) {
  const {
    store,
    tab,
    chat,
    hostId,
    sessionId,
    worktreeId,
    settings,
    loaded,
    reading,
    view,
    menu,
    setMenu,
    menuOpen,
    setModes,
    models,
    setModels,
    current,
    setCurrent,
    offline,
    scroller,
    composer,
  } = data
  const tabId = tab.id
  useEffect(() => {
    if (data.retired || offline || (!sessionId && !menuOpen)) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // Before a new session opens, the host may return an empty result while it prepares the model list.
    const load = async (attempt: number) => {
      try {
        const o = await store.agentOptions(tabId)
        if (!live) return
        setModes(tab.assistant ? o.permissionModes.filter((m) => m === 'ask') : o.permissionModes)
        if (menuOpen && !sessionId && worktreeId && !o.models.length && attempt < 2) {
          timer = setTimeout(() => void load(attempt + 1), attempt === 0 ? 750 : 2000)
          return
        }
        setModels(o.models)
        setCurrent(o.current)
      } catch (e) {
        if (!live || !menuOpen) return
        setModels([])
        setModes((m) => m ?? [])
        store.notify(e)
      }
    }
    void load(0)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [
    store,
    data.retired,
    tab.assistant,
    tabId,
    sessionId,
    worktreeId,
    menuOpen,
    offline,
    setCurrent,
    setModes,
    setModels,
  ])

  const readTool = useCallback(
    async (itemId: string, revision: number) =>
      sessionId ? store.toolOutput(hostId, sessionId, itemId, revision) : null,
    [hostId, sessionId, store],
  )
  const onApprove = useCallback(
    (itemId: string, revision: number, optionId: string) => store.approve(tabId, itemId, revision, optionId),
    [store, tabId],
  )
  const onAnswer = useCallback(
    (itemId: string, revision: number, answers: AgentAnswer[]) => store.answer(tabId, itemId, revision, answers),
    [store, tabId],
  )
  const onQueueNote = useCallback((note: string, text?: string) => composer.current?.take(note, text), [composer])
  const visuals = useMemo<VisualSource | undefined>(
    () =>
      sessionId
        ? {
            chat,
            read: (file, lang, signal) => store.client.visual(hostId, sessionId, file, lang, signal),
            viewImage: (gallery) => composer.current?.view(gallery),
            image: (item, index, signal) => store.client.chatImage(hostId, sessionId, item, index, signal),
            scroller,
          }
        : undefined,
    [store, chat, hostId, sessionId, composer, scroller],
  )
  const review = useTurnReview(
    store,
    hostId,
    worktreeId,
    reading,
    offline,
    settings.nativeChatOpenedPullRequests ? view.items : [],
  )
  const [picking, setPicking] = useState(false)
  const [forking, setForking] = useState(false)
  const canFork =
    loaded &&
    settings.nativeChatContinueInTerminalButton &&
    sessionId &&
    worktreeId &&
    !tab.assistant &&
    !tab.memberId &&
    ['claude', 'codex', 'grok'].includes(tab.agent) &&
    (!data.local || store.agentTerminalState(tab.id) === 'ready')
  const closeMenu = useCallback(() => setMenu(null), [setMenu])
  const toggle = (which: 'model' | 'permission') => {
    if (!models?.length) setModels(undefined)
    setMenu(menu === which ? null : which)
  }
  const permission = sessionId ? current.permissionMode : tab.permissionMode
  const speech = store.client.speech
  const voice = useMemo(() => ({ speech, hostId, worktreeId }), [speech, hostId, worktreeId])

  return {
    ...data,
    tabId,
    readTool,
    onApprove,
    onAnswer,
    onQueueNote,
    visuals,
    review,
    picking,
    setPicking,
    forking,
    setForking,
    canFork,
    closeMenu,
    toggle,
    permission,
    voice,
  }
}
function useEffort(data: ReturnType<typeof useControls>) {
  const { tab, t, models, current, summary } = data

  const modelId = current.model ?? tab.model ?? summary?.model
  const model = models?.find((m) => m.id === modelId)
  const effortId = current.effort ?? tab.effort ?? (summary?.model === modelId ? summary?.effort : undefined)
  const effortShort =
    effortId === 'minimal' || effortId === 'medium' || effortId === 'xhigh' ? t(`agent.effort.${effortId}`) : undefined
  const effortModel = model ?? (!modelId ? models?.find((m) => m.isDefault) : undefined)
  const effort = effortModel?.efforts.find((e) => e.value === effortId)?.label ?? effortId

  return { ...data, modelId, model, effortId, effortShort, effort }
}
function useMessages(data: ReturnType<typeof useEffort>) {
  const { tab, hostId, sessionId, settings, reading, view, stick } = data
  const items = useMemo<AgentItem[]>(
    () =>
      view.items.length === 0 && tab.pendingText !== undefined
        ? [
            {
              id: 'pending',
              revision: 0,
              kind: 'user',
              text: tab.assistant ? visibleRequest(tab.pendingText) : tab.pendingText,
            },
          ]
        : // Also strips the guidance from an assistant conversation that has not started afresh. If the text is unchanged, reuses the same value to avoid a redraw.
          view.items
            .filter((i) => i.kind !== 'handoff')
            .map((i) => {
              const text = i.kind === 'user' && i.text ? visibleRequest(i.text) : i.text
              return text === i.text ? i : { ...i, text }
            }),
    [view.items, tab.pendingText, tab.assistant],
  )
  const pending = useMemo(
    () =>
      items.filter(
        (i) =>
          !i.historical &&
          ((i.kind === 'approval' && i.approval?.state === 'pending') ||
            (i.kind === 'question' && i.ask?.state === 'pending' && i.ask.questions.length > 0)),
      ),
    [items],
  )
  const transcript = useMemo(
    () => (pending.length ? items.filter((i) => !pending.includes(i)) : items),
    [items, pending],
  )
  const { dock, tight } = useDockFit(pending.length > 0)

  const marker = useNewMessages(
    hostId,
    sessionId,
    reading,
    view.items,
    view.working,
    settings.nativeChatMarkNewMessages,
    stick.revealMarker,
  )

  return { ...data, items, pending, transcript, dock, tight, marker }
}
export function useAgentPane(props: PaneProps & { mobile: boolean }) {
  const session = useSession(props)
  const controls = useControls(session)
  const effort = useEffort(controls)
  const messages = useMessages(effort)
  return messages
}
export type PaneModel = ReturnType<typeof useAgentPane>
