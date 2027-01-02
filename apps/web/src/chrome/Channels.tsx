import { RowMenu } from './RowMenu.js'
import type { MenuItem } from './tab-menu.js'
import { memberLabel } from '@pitter/protocol'
import type { Rooms } from './rooms.js'
import { isPending, memberOf, memberSession, type AgentSummary, type Member } from '@pitter/protocol'
import { createContext, useContext, useEffect, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import type { WorktreeRef } from '../api/store.js'
import { EngineMark, engineOf } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { Avatar } from './AgentsPanel.js'
import { workspaceKey } from './panel-routing.js'
import { dragOfRoom, setDraggedTab } from './tab-drag.js'
import { ChevronDown, FolderIcon, PlusIcon, TicketsIcon, WorkIcon, PulseIcon } from '../theme/icons.js'
import './channels.css'

export const Sender = createContext<{ agent: string; member: Member | undefined } | null>(null)
export function Byline({ self = false }: { self?: boolean }) {
  const sender = useContext(Sender)
  const { t } = useI18n()
  if (!sender) return null
  return (
    <div className="ch-by">
      {self ? (
        <span className="ch-face">{t('channel.me')[0]}</span>
      ) : sender.member ? (
        <Avatar m={sender.member} size={34} font={15} />
      ) : (
        <span className="ch-face">
          <EngineMark agent={sender.agent} size={21} />
        </span>
      )}
      {self ? t('channel.me') : (sender.member?.name ?? engineOf(sender.agent).name)}
    </div>
  )
}

type Props = {
  scope?: (WorktreeRef & { name: string }) | undefined
  switchWorkspace?: () => void
  showWork?: boolean
  rooms: Rooms
  /** fresh opens a new tab. */
  openRoom: (id: string, fresh?: boolean) => void
  roomMenu: (id: string) => MenuItem[]
  talking: boolean
  spaces: (WorktreeRef & { label: string; name: string; host: string })[]
  selected: WorktreeRef | undefined
  agents: Record<string, AgentSummary[]>
  chats: AgentSummary[]
  members: Member[]
  /** 승인을 기다리는 도구가 있는 팀원. */
  toolWaiting?: Set<string>
  query: string
  active: string | undefined
  onSelect: (ref: WorktreeRef, chat?: AgentSummary) => void
  add: () => void
  addHost: (() => void) | undefined
  tickets: () => void
  work: () => void
  activity: () => void
  browserSpaces: ReactNode
  advanced: boolean
  expanded: boolean
  toggleTree: () => void
  /** 찾는 중이 아닐 때 보일 기기·워크트리 트리. */
  children: ReactNode
}
/** 왼쪽 목록: 채널, 다이렉트 메시지, 공유 워크트리. 위쪽 검색으로 찾는 동안은 맞는 것만 한 줄씩 보인다. */
export function Channels(p: Props) {
  const { t } = useI18n()
  const q = p.query.trim().toLowerCase()
  const matches = (s: string) => s.toLowerCase().includes(q)
  const olderMatches = useOlderMatches(p.rooms, q)
  const pending = p.rooms.data.runs.filter(isPending)
  const attention = new Set(pending.filter((x) => x.state === 'waiting').map((x) => x.messageId))
  const needs = new Set(p.rooms.data.messages.filter((m) => attention.has(m.id)).map((m) => m.roomId))
  const rooms = p.rooms.data.rooms.filter(
    (r) =>
      (!p.scope ||
        !r.participants.some((x) => x.ref) ||
        r.participants.some((x) => workspaceKey(x.ref ?? undefined) === workspaceKey(p.scope))) &&
      (matches(r.name) ||
        olderMatches?.has(r.id) ||
        (!!q && p.rooms.data.messages.some((m) => m.roomId === r.id && matches(m.text)))),
  )
  const spaces = p.spaces.filter((s) => matches(s.label))
  const chats = p.chats.filter((s) => matches([s.title, s.agent, s.lastMessage].join(' ')))
  const members = p.members.filter((m) => matches(m.name + ' ' + m.role))
  /** Click opens the room, ⌘-click opens a new tab, and dragging opens it in a split where dropped. */
  const opens = (id: string) => ({
    draggable: true,
    onClick: (e: MouseEvent) => p.openRoom(id, e.metaKey || e.ctrlKey),
    onDragStart: (e: DragEvent) => {
      // Draw the drop areas after the drag starts. Chromium cancels the drag if they appear at once.
      setTimeout(() => setDraggedTab(dragOfRoom(id)))
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('application/x-pitter-tab', dragOfRoom(id))
    },
    onDragEnd: () => setDraggedTab(undefined),
  })
  const current = (s: AgentSummary) => JSON.stringify([s.hostId, s.sessionId]) === p.active
  return (
    <>
      {p.switchWorkspace && (
        <div className="workspace-heading">
          <h2>
            <button onClick={p.switchWorkspace}>
              {p.scope?.name ?? t('rail.global')}
              <ChevronDown />
            </button>
          </h2>
        </div>
      )}
      <div className="ch-list" data-searching={!!q || undefined}>
        {!q && (
          <>
            <button className="ch-row" onClick={p.tickets}>
              <TicketsIcon size={17} />
              {t('right.tickets')}
            </button>
            {p.showWork !== false && (
              <button className="ch-row" onClick={p.work}>
                <WorkIcon size={17} />
                {t('work.title')}
              </button>
            )}
            <button className="ch-row" onClick={p.activity}>
              <PulseIcon size={17} />
              {t('left.activity')}
            </button>
          </>
        )}
        <h3>
          {t('channel.channels')}
          <button aria-label={t('room.new')} onClick={() => p.rooms.edit({})}>
            <PlusIcon size={16} />
          </button>
        </h3>
        {rooms.map((room) => (
          <RowMenu key={room.id} name={room.name} items={p.roomMenu(room.id)}>
            <button className="ch-row" aria-pressed={p.talking && room.id === p.rooms.roomId} {...opens(room.id)}>
              <b>#</b>
              <span>{room.name}</span>
              <small>{needs.has(room.id) ? t('room.waiting') : room.participants.length}</small>
            </button>
          </RowMenu>
        ))}
        {q && !rooms.length && !spaces.length && !chats.length && !members.length && <p>{t('channel.none')}</p>}
        <h3>
          {t('channel.dm')}
          <button aria-label={t('left.addMember')} onClick={p.add}>
            <PlusIcon size={16} />
          </button>
        </h3>
        {members.map((m) => {
          const a = memberSession(m, p.agents)
          const runs = pending.filter((r) => r.memberId === m.id)
          const need = a?.status === 'attention' || runs.some((r) => r.state === 'waiting')
          const label = need
            ? t('room.waiting')
            : runs.length
              ? t('room.running') + ' ' + runs.length
              : a
                ? t(`agent.status.${a.status}`)
                : null
          return (
            <RowMenu key={m.id} name={m.name} items={p.roomMenu('dm:' + m.id)}>
              <button
                className="ch-row"
                title={memberLabel(m)}
                aria-current={p.talking && m.id === p.rooms.dmId}
                {...opens('dm:' + m.id)}
              >
                <Avatar m={m} size={22} font={11} />
                <span>{memberLabel(m)}</span>
                {p.toolWaiting?.has(m.id) && (
                  <i className="tool-wait" role="img" title={t('tool.waiting')} aria-label={t('tool.waiting')} />
                )}
                {label && <small data-need={need || undefined}>{label}</small>}
              </button>
            </RowMenu>
          )
        })}
        {!q && !p.expanded && p.browserSpaces}
        {(!p.switchWorkspace || !!q) && <ProjectRows p={p} spaces={spaces} searching={!!q} />}
        {!!q && !!chats.length && (
          <>
            <h3>{t('room.sessions')}</h3>
            {chats.map((a) => (
              <button
                className="ch-row"
                key={JSON.stringify([a.hostId, a.sessionId])}
                title={a.title + ' · ' + t(`agent.status.${a.status}`)}
                aria-current={current(a)}
                onClick={() => p.onSelect(a, a)}
              >
                <EngineMark agent={a.agent} size={17} />
                <span>{a.title || a.agent}</span>
                {a.status !== 'idle' && <small>{t(`agent.status.${a.status}`)}</small>}
              </button>
            ))}
          </>
        )}
      </div>
      {!q && <ChannelFooter {...p} />}
    </>
  )
}

export function ThreadFeed({
  chats,
  members,
  spaces,
  onSelect,
  create,
}: Pick<Props, 'chats' | 'members' | 'spaces' | 'onSelect'> & { create: () => void }) {
  const { t } = useI18n()
  return (
    <section className="ch-feed">
      <h2>{t('channel.threads')}</h2>
      {chats.map((a) => {
        const member = memberOf(members, a)
        const space = spaces.find((s) => workspaceKey(s) === workspaceKey(a))
        return (
          <button key={JSON.stringify([a.hostId, a.sessionId])} onClick={() => onSelect(a, a)}>
            {member ? (
              <Avatar m={member} size={36} font={15} />
            ) : (
              <span className="ch-face">
                <EngineMark agent={a.agent} size={22} />
              </span>
            )}
            <span>
              <b>{member?.name ?? engineOf(a.agent).name}</b>{' '}
              <small>
                <span data-need={a.status === 'attention' || undefined}>{t(`agent.status.${a.status}`)}</span>{' '}
                {space && ' · # ' + space.name}
              </small>
              <span>{a.title}</span>
              {a.lastMessage && <span className="ch-preview">{a.lastMessage}</span>}
            </span>
          </button>
        )
      })}
      {!chats.length && <p>{t('channel.empty')}</p>}
      <button className="ui-btn ch-create" onClick={create}>
        <PlusIcon size={16} />
        {t('tabs.newLabel')}
      </button>
    </section>
  )
}

function ProjectRows({ p, spaces, searching }: { p: Props; spaces: Props['spaces']; searching: boolean }) {
  const { t } = useI18n()
  if ((p.advanced && !searching) || !spaces.length) return null
  return (
    <>
      <h3>{t(p.advanced ? 'room.resources' : 'settings.projects')}</h3>
      {spaces.map((s) => {
        const rows = p.agents[s.hostId]?.filter((a) => a.worktreeId === s.worktreeId) ?? []
        const count = rows.filter((a) => a.status === 'attention').length
        return (
          <button
            className="ch-row"
            key={workspaceKey(s)}
            title={s.label}
            aria-pressed={!p.talking && workspaceKey(s) === workspaceKey(p.selected)}
            onClick={() => p.onSelect(s)}
          >
            <b>›</b>
            <span>{s.name}</span>
            {p.spaces.some((x) => x.name === s.name && x.hostId !== s.hostId) && <small>{s.host}</small>}
            {!!count && <strong aria-label={t('header.needsYou', { count })}>{count}</strong>}
          </button>
        )
      })}
    </>
  )
}

function ChannelFooter(p: Props) {
  const { t } = useI18n()
  return (
    <>
      {!p.switchWorkspace && window.pitter?.openLocalProject && (
        <button className="ch-add" onClick={() => void window.pitter?.openLocalProject?.()}>
          <FolderIcon size={16} />
          {t('add.folder')}
        </button>
      )}
      {p.addHost && (
        <button className="ch-add" onClick={p.addHost}>
          <PlusIcon size={16} />
          {t('add.title')}
        </button>
      )}
      {p.advanced && (
        <div className="workspace-heading">
          <h2>
            <button aria-expanded={p.expanded} onClick={p.toggleTree}>
              <ChevronDown size={16} />
              {t('room.resources')}
            </button>
          </h2>
        </div>
      )}
      {p.expanded && p.children}
    </>
  )
}

function useOlderMatches({ data, search }: Rooms, query: string) {
  const hasOlder = !!data.older?.length
  const [result, setResult] = useState<{ query: string; search: Rooms['search']; ids: Set<string> }>()
  useEffect(() => {
    if (!query || !hasOlder || !search) return
    let active = true
    const timer = setTimeout(async () => {
      const ids = await search(query).catch(() => [])
      if (active) setResult({ query, search, ids: new Set(ids) })
    }, 200)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [query, hasOlder, search, data.revision])
  return hasOlder && result?.query === query && result.search === search ? result.ids : undefined
}
