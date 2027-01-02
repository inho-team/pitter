import { errorMessage } from '../api/api-failure.js'
import type { PitterStore } from '../api/store.js'
import { requestWorkflowEdit } from './RoomWorkflows.js'
import { type RoomReader } from './RoomText.js'
import { useCommandPicker } from '../agent/CommandPicker.js'
import { usePreloadMarkdown } from '../agent/LazyMarkdown.js'
import type { BotToolsClient } from './BotTools.js'
import { callTargets, channelTeams } from '@pitter/protocol'
import type { Member, Workflow, Team, ChannelMessage, ChannelRef } from '@pitter/protocol'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { workspaceKey } from './panel-routing.js'
import type { Rooms } from './rooms.js'

export type RoomTab = 'chat' | 'team' | 'workers'
export type Space = ChannelRef & { label: string }
export type Props = {
  ticketActions?: import('../ticket/room-tickets.js').MessageActions
  workflows: Workflow[]
  requestEdit?: (id: string, text: string) => void
  openProcess?: (id: string, runId?: string) => void
  store: PitterStore
  configureRoom: (id: string, locations?: boolean) => void
  teams: Team[]
  skills: () => Promise<{ name: string; description: string }[]>
  tools: BotToolsClient
  rooms: Rooms
  reader: RoomReader
  members: Member[]
  spaces: Space[]
  dmLocations: ReturnType<typeof useDmLocations>
  selected: ChannelRef | undefined
  choose: (s: ChannelRef) => void
  openSession: (s: NonNullable<Member['session']>) => void
  editMember: (id: string) => void
  openRoom: (id: string) => void
  /** 제목 줄의 양 끝에 두는 단추(패널 열기, 새 탭). */
  start?: ReactNode
  end?: ReactNode
  /** Whether the tab is visible. The scroll position lost while hidden is restored when shown again. */
  visible?: boolean
}

export type RoomViewProps = Props & {
  firstUse?: { hasTicket: boolean; connect?: (() => void) | undefined; ticket(): void; phone(): void } | undefined
}

function useRoomMessages(p: RoomViewProps) {
  const { rooms: r, members, spaces } = p
  const { data, room, dmId, roomId, thread } = r
  const { t, lang } = useI18n()
  const dm = members.find((m) => m.id === dmId)
  const participants = dm ? [dm] : members.filter((m) => room?.participants.some((x) => x.memberId === m.id))
  const lead = dm ?? participants.find((m) => m.id === room?.leadId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const { skills } = p
  const commands = useMemo(
    () => async () => ({
      commands: (await skills()).map((s) => ({ kind: 'skill' as const, ...s })),
      pending: false,
    }),
    [skills],
  )
  const invited = room ? channelTeams(room, p.teams) : []
  const people = dm
    ? []
    : [
        ...callTargets({
          teams: invited,
          members: participants,
        }).filter((target) => target.name !== 'all'),
        { kind: 'team' as const, id: 'all', name: t('mention.everyone'), detail: t('mention.everyoneHelp') },
      ]
  const menu = useCommandPicker(
    { agent: 'channel', hostId: 'channel', sessionId: 'channel', commands, people },
    input,
    r.draft,
    r.write,
    busy,
  )
  const log = useRef<HTMLDivElement>(null)
  const lines = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const scrolled = useRef(0)
  const [reading, setReading] = useState<{ key: string; id: string }>()
  const key = JSON.stringify([roomId, thread])
  const seen = reading?.key === key ? reading.id : undefined
  const settingsTeams = dm ? p.teams.filter((team) => team.memberIds.includes(dm.id)) : invited
  const [picked, setPicked] = useState<{ key: string; tab: RoomTab }>()
  // Moving to another thread returns to the chat, as does losing the last team.
  const tab = picked?.key !== key || (picked.tab === 'team' && !settingsTeams.length) ? 'chat' : picked.tab
  const setTab = (next: RoomTab) => setPicked({ key, tab: next })
  const setAway = (away: boolean) => {
    const id = messages.at(-1)?.id
    setReading((old) => (!away || !id ? undefined : old?.key === key ? old : { key, id }))
  }
  const jump = () => {
    if (!log.current) return
    stickRef.current = true
    log.current.scrollTop = log.current.scrollHeight
    setReading(undefined)
    input.current?.focus({ preventScroll: true })
  }
  const { messages, byThread, byRun, jobs } = useMemo(() => {
    const messages = data.messages.filter((m) => m.roomId === roomId && (!thread || m.threadId === thread))
    const byThread = new Map<string, ChannelMessage[]>()
    for (const m of messages) {
      if (m.id === m.threadId) continue
      const list = byThread.get(m.threadId) ?? []
      list.push(m)
      byThread.set(m.threadId, list)
    }
    const byRun = new Map(data.runs.map((r) => [r.id, r]))
    const jobs = new Map<string, typeof data.runs>()
    for (const run of data.runs) {
      if (run.state === 'done' && !run.flow) continue
      const list = jobs.get(run.messageId) ?? []
      list.push(run)
      jobs.set(run.messageId, list)
    }
    return { messages, byThread, byRun, jobs }
  }, [data, roomId, thread])
  const bindings = data.sessions.filter((s) => s.roomId === roomId && (!thread || s.threadId === thread))
  // A bot's own chat is not a worker. Count only its tasks and sessions opened directly in a worktree.
  const direct = bindings.filter((s) => !s.home)
  const roomOf = new Map(data.messages.map((m) => [m.id, m]))
  const workers = [
    ...new Map(
      data.runs.flatMap((x) => {
        const from = roomOf.get(x.messageId)
        if (from?.roomId !== roomId || (thread && from?.threadId !== thread)) return []
        return (x.workers ?? []).map((w) => [w.id, { ...w, memberId: x.memberId }] as const)
      }),
    ).values(),
  ]
  const last = messages.at(-1)
  /** 채널 목록에서 요청 바로 아래에 이미 펼쳐 보이는 답. */
  const isShown = (m: ChannelMessage) => !!m.runId && byRun.get(m.runId)?.origin === m.threadId
  const openThread = (id: string) => {
    // 새로 볼 답글이 있으면 끝에서, 이미 다 본 스레드면 처음 요청부터 보인다.
    stickRef.current = (byThread.get(id) ?? []).some((m) => !isShown(m))
    if (!stickRef.current && log.current) log.current.scrollTop = 0
    setReading(undefined)
    r.reply(id)
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
  }
  const closeThread = () => {
    stickRef.current = true
    setReading(undefined)
    r.reply(undefined)
  }
  useLayoutEffect(() => {
    // Shortcuts and the left list also close a thread. The room then shows from its end.
    if (!thread) stickRef.current = true
    scrolled.current = 0
    const el = log.current
    if (el) el.scrollTop = stickRef.current ? el.scrollHeight : 0
  }, [thread, roomId])
  useLayoutEffect(() => {
    const el = log.current
    // Hiding loses the scroll position, so return to where the reader was when shown again.
    if (el) el.scrollTop = stickRef.current ? el.scrollHeight : scrolled.current
  }, [last?.id, p.visible, tab])
  // 그림은 글보다 늦게 자리를 잡는다. 끝을 보고 있었으면 계속 끝을 보인다.
  useEffect(() => {
    if (!lines.current || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(() => {
      const el = log.current
      if (el && stickRef.current) el.scrollTop = el.scrollHeight
    })
    observer.observe(lines.current)
    return () => observer.disconnect()
  }, [roomId])

  return {
    p,
    r,
    members,
    spaces,
    data,
    room,
    roomId,
    thread,
    t,
    lang,
    dm,
    participants,
    lead,
    busy,
    setBusy,
    error,
    setError,
    settingsTeams,
    tab,
    setTab,
    input,
    invited,
    menu,
    log,
    lines,
    stickRef,
    scrolled,
    seen,
    setAway,
    jump,
    messages,
    byThread,
    byRun,
    jobs,
    bindings,
    direct,
    workers,
    isShown,
    openThread,
    closeThread,
  }
}

// Keep explicit choices in the desktop window while room tabs unmount.
// An explicit "no worktree" must suppress the team default, even after a tree disappears.
export function useDmLocations(spaces: ChannelRef[]) {
  const [locations, setLocations] = useState(new Map<string, string>())
  if (locations.size) {
    const available = new Set(spaces.map(workspaceKey))
    const none = workspaceKey()
    const stale = [...locations].filter(([, key]) => key !== none && !available.has(key))
    if (stale.length) {
      const next = new Map(locations)
      for (const [id] of stale) next.set(id, none)
      setLocations(next)
    }
  }
  const scope = (dm: Member) => JSON.stringify([dm.session?.hostId, dm.id])
  return {
    get: (dm: Member) => locations.get(scope(dm)),
    choose: (dm: Member, ref?: ChannelRef) => setLocations((old) => new Map(old).set(scope(dm), workspaceKey(ref))),
  }
}

export function useRoomView(props: RoomViewProps) {
  usePreloadMarkdown(true)
  const base = useRoomMessages(props)
  const { p, r, spaces, data, roomId, thread, dm, busy, setBusy, setError, input, stickRef } = base
  const prior = data.runs.find((run) => run.messageId === thread)
  const chooseLocation = (ref?: ChannelRef) => {
    if (dm && !thread) p.dmLocations.choose(dm, ref)
  }
  // Only an unambiguous team default can supply a location for a new DM.
  const defaults = new Set(
    p.teams.flatMap((team) =>
      dm && team.memberIds.includes(dm.id) && team.defaultSpace ? [workspaceKey(team.defaultSpace)] : [],
    ),
  )
  const key = dm && (p.dmLocations.get(dm) ?? (defaults.size === 1 ? [...defaults][0] : undefined))
  const at = dm
    ? spaces.find((s) => workspaceKey(s) === (thread ? workspaceKey(prior?.ref ?? undefined) : key))
    : undefined
  const lengthHintId = useId()
  const text = r.draft.trim()
  const tooLong = text.length > 16_000
  const canSend = !!roomId && !busy && !!text && !tooLong
  const send = async () => {
    if (!canSend) return
    setBusy(true)
    setError('')
    try {
      if (requestWorkflowEdit(r.draft, p.workflows, p.requestEdit)) {
        r.write('')
        return
      }
      await r.act({
        kind: 'post',
        id: crypto.randomUUID(),
        roomId,
        text,
        threadId: thread,
        dmRef: at && { hostId: at.hostId, worktreeId: at.worktreeId },
      })
      r.write('')
      stickRef.current = true
      requestAnimationFrame(() => input.current?.focus())
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const [targets, setTargets] = useState<Record<string, string>>({})
  const target = (id: string) => spaces.find((s) => workspaceKey(s) === targets[id])
  const chooseFlow = async (runId: string, workflowId: string | null, space?: Space, fresh = false) => {
    setError('')
    try {
      await r.act({
        kind: 'choose',
        ...(fresh ? { fresh: true } : {}),
        runId,
        workflowId,
        workspace: space && { hostId: space.hostId, worktreeId: space.worktreeId },
      })
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return { ...base, chooseLocation, at, send, canSend, tooLong, lengthHintId, targets, setTargets, target, chooseFlow }
}

export type RoomViewModel = ReturnType<typeof useRoomView>
