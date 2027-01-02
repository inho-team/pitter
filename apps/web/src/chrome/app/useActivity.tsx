import { useMemo, useRef, useState } from 'react'
import { pendingRequests } from '../pending-requests.js'
import { exceptAssistant } from '@pitter/protocol'
import type { TicketStatus } from '@pitter/protocol'
import { usePitter } from '../../api/store.js'
import { unsaved } from '../../api/drafts.js'
import { useOpenSpace } from '../../pwa/open-space.js'
import { type ShortcutsModel } from './useShortcuts.js'

export function useActivity(model: ShortcutsModel) {
  const { store, t, tabs, agents, closeDrawer, openSettings } = model
  const openTerminals = useMemo(
    () => tabs.reduce((n, tab) => n + (tab.kind === 'terminal' ? tab.panes.length : 0), 0),
    [tabs],
  )
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const notificationBell = useRef<HTMLButtonElement>(null)
  const showNotifications = () => {
    closeDrawer()
    setNotificationsOpen(true)
  }
  const drafts = usePitter(store, (s) => s.drafts)
  const unsavedTabs = Object.keys(drafts).filter((id) => unsaved(drafts[id]))
  const assistant = usePitter(store, (s) => s.assistant)
  const workAgents = useMemo(
    () =>
      assistant
        ? {
            ...agents,
            [assistant.hostId]: (agents[assistant.hostId] ?? []).filter((s) => s.sessionId !== assistant.sessionId),
          }
        : agents,
    [agents, assistant],
  )
  const allSessions = useMemo(() => Object.values(agents).flat(), [agents])
  const browserPages = usePitter(store, (s) => s.browserPages)
  const browserSpaces = usePitter(store, (s) => s.browserSpaces)
  const waiting = browserSpaces.filter((s) => s.state === 'waiting')
  const pendingSessions = allSessions.filter((s) => s.status === 'attention' && !s.hidden)
  const approvals = usePitter(store, (s) => s.approvals)
  useOpenSpace(store, closeDrawer, model.rooms, () => openSettings('ai'))
  const teams = usePitter(store, (s) => s.teams)
  const members = usePitter(store, (s) => s.members)
  // 비서는 목록 맨 위에 따로 보인다. 고르는 곳에는 members를 그대로 쓴다.
  const bots = useMemo(() => exceptAssistant(members), [members])
  /** 팀원 설정 대화상자: 팀원 id, 새 팀원이면 'new'. */
  const [bot, setBot, confirmBot] = useEditTarget()
  /** 팀 대화상자: 'new' 또는 팀 id. */
  const [teamAt, setTeamAt, confirmTeam] = useEditTarget()
  const tickets = usePitter(store, (s) => s.tickets)
  const workflows = usePitter(store, (s) => s.workflows)
  const runs = usePitter(store, (s) => s.runs)
  const pending = pendingRequests(model.rooms.data, approvals, runs)
  const needsYou = pendingSessions.length + waiting.length
  const inboxCount = needsYou + pending.requests.length + pending.decisions.length + pending.threads.length
  const editor = usePitter(store, (s) => s.editor)
  const flow = editor ? workflows.find((w) => w.id === editor.workflowId) : undefined
  /** 티켓 대화상자: 티켓 id, 또는 새 티켓의 처음 상태. */
  const [ticketAt, setTicketAt] = useState<{
    id?: string
    status?: TicketStatus
    seed?: import('../../ticket/room-tickets.js').Seed
  }>()
  const scenesReady = usePitter(store, (s) => s.scenesReady)
  const startTicket = (id: string) => {
    const r = store.startTicket(id, ({ roomId, threadId }) => {
      store.openRoom(roomId)
      const tab = store.get().activeTabId
      if (tab) store.showThread(tab, threadId)
    })
    if (r === 'no-assignee') store.notify(new Error(t('ticket.noAssignee')))
    else if (r === 'busy') store.notify(new Error(t('ticket.busy')))
    else if (r === 'no-worktree') store.notify(new Error(t('menu.noWorktree')))
    else closeDrawer()
  }

  return {
    ...model,
    openTerminals,
    unsavedTabs,
    workAgents,
    allSessions,
    browserPages,
    browserSpaces,
    pending,
    inboxCount,
    notificationsOpen,
    setNotificationsOpen,
    showNotifications,
    notificationBell,
    pendingSessions,
    waiting,
    needsYou,
    teams,
    members,
    bots,
    bot,
    setBot,
    confirmBot,
    confirmTeam,
    teamAt,
    setTeamAt,
    tickets,
    workflows,
    runs,
    flow,
    ticketAt,
    setTicketAt,
    scenesReady,
    startTicket,
  }
}
export type ActivityModel = ReturnType<typeof useActivity>

function useEditTarget() {
  const [target, set] = useState<{ id: string; confirm: boolean }>()
  const edit = (id: string | undefined, confirm = false) => set(id ? { id, confirm } : undefined)
  return [target?.id, edit, target?.confirm ?? false] as const
}
