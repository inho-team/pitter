import { useDmLocations } from '../use-room-view.js'
import { botItems } from '../RowMenu.js'
import { roomAt } from '../rooms.js'
import type { RoomReader } from '../RoomText.js'
import { messageIndex, useTicketScope, context } from '../../ticket/room-tickets.js'
import { ChatFiles } from '../../agent/ChatFiles.js'
import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { type WorktreeRef } from '../../api/store.js'
import { tabTarget } from '../panel-routing.js'
import { type HeaderModel } from './useHeader.js'

export function useRoomState(model: HeaderModel) {
  const {
    store,
    t,
    hosts,
    activeTabId,
    selected,
    setLeftTab,
    rooms,
    setOverview,
    setFilter,
    closeDrawer,
    showPanel,
    selectTarget,
    spaces,
    allSessions,
    teams,
    members,
    bot,
    setBot,
    drawer,
    docked,
    hidePanel,
    workflows,
    talking,
    activeRoom,
  } = model
  // 같은 탭을 채널에서 다시 열어도 복귀 대상이 남지 않도록 이번 열기에만 묶는다.
  const [fromWork, setFromWork] = useState<number>()
  const openWorkChat = (at: { hostId: string; sessionId: string }) => {
    const session = allSessions.find((s) => s.hostId === at.hostId && s.sessionId === at.sessionId)
    selectTarget(session)
    store.attachAgent(at.hostId, at.sessionId)
    setFromWork(store.get().shows)
  }
  const openRoom = (id: string, fresh = false) => {
    store.openRoom(id, fresh)
    setFilter('')
    closeDrawer()
  }
  // Bot settings are the same dialog whether opened from the list or from a face in a channel.
  const editing = bot ?? rooms.dialog?.person
  const setEditing = (id: string | undefined, confirm = false) => {
    setBot(id, confirm)
    rooms.edit(undefined)
  }
  const roomMenu = (id: string) => {
    const place = (edge: 'right' | 'bottom') => () => {
      setOverview(false)
      store.placeRoom(id, store.get().groups.focused, edge)
      closeDrawer()
    }
    const edit = () => roomProps.configureRoom(id)
    const member = id.startsWith('dm:') ? id.slice(3) : undefined
    const actions = member
      ? botItems(t, {
          dm: true,
          edit: () => setEditing(member),
          chat: () => openRoom(id),
          remove: () => setEditing(member, true),
        })
      : [
          { label: t('room.configure'), run: edit },
          { label: t('row.members'), run: edit },
        ]
    return [
      { label: t('room.openTab'), run: () => openRoom(id, true) },
      { label: t('room.openRight'), run: place('right') },
      { label: t('room.openDown'), run: place('bottom') },
      ...actions.map((item, i) => (i === 0 ? { ...item, line: true } : item)),
    ]
  }
  // With channels available, open a tab for the first one instead of the first screen.
  const firstRoom = talking ? rooms.data.rooms[0]?.id : undefined
  useEffect(() => {
    if (firstRoom) store.openRoom(firstRoom)
  }, [firstRoom, store])
  const [editRequest, setEditRequest] = useState<{ id: string; text: string }>()
  const ticketScope = useTicketScope(activeRoom?.roomId, model.tickets)
  const newRoomTicket = () => model.setTicketAt({ seed: context(activeRoom?.roomId, rooms.data) })
  const index = useMemo(() => messageIndex(model.tickets), [model.tickets])
  const roomReader = useMemo<RoomReader>(
    () => ({
      files: (at, children) => (
        <ChatFiles store={store} hostId={at.hostId} worktreeId={at.worktreeId}>
          {children}
        </ChatFiles>
      ),
      visual: (at, file, lang, signal) => store.client.visual(at.hostId, at.sessionId, file, lang, signal),
    }),
    [store],
  )
  const [settings, setSettings] = useState<{ id: string; locations: boolean }>()
  const rightVisible = docked('right') || drawer === 'right'
  const channelSettings = settings && rooms.data.rooms.find((room) => room.id === settings.id)
  if (settings && (!rightVisible || !channelSettings)) setSettings(undefined)
  const closeChannelSettings = () => {
    setSettings(undefined)
    if (drawer === 'right') hidePanel('right')
  }
  const dmLocations = useDmLocations(spaces)
  const roomProps = {
    dmLocations,
    store,
    configureRoom: (id: string, locations = false) => {
      setSettings({ id, locations })
      showPanel('right')
    },
    reader: roomReader,
    requestEdit: (id: string, text: string) => {
      setEditRequest({ id, text })
      store.selectProcess(id)
    },
    ticketActions: { index, store, tickets: model.tickets, open: model.setTicketAt },
    workflows,
    openProcess: store.selectProcess,
    teams,
    skills: store.client.channels.skills,
    tools: store.client.botTools,
    profiles: store.client.teams.profiles,
    rooms: roomAt(rooms, activeRoom?.roomId),
    members,
    spaces,
    selected,
    openRoom,
    editMember: setEditing,
    choose: ({ hostId, worktreeId }: WorktreeRef) => store.selectWorktree({ hostId, worktreeId }),
    openSession: (s: WorktreeRef & { sessionId: string }) => {
      selectTarget({ hostId: s.hostId, worktreeId: s.worktreeId })
      store.attachAgent(s.hostId, s.sessionId)
      setOverview(false)
      closeDrawer()
    },
  }
  useLayoutEffect(() => {
    if (activeTabId) selectTarget(tabTarget(store.get(), activeTabId))
  }, [activeTabId, store, selectTarget])
  const openChannels = () => {
    setLeftTab('spaces')
    showPanel('left')
  }
  const remoteConnected = hosts.filter((h) => !h.isLocal && h.state === 'connected').length
  const hasLocal = hosts.some((h) => h.isLocal)
  const localName = t('host.thisMac')
  const connectLocal = () => store.addLocalHost(localName).catch(store.notify)

  return {
    ...model,
    channelSettings,
    showLocations: !!settings?.locations,
    closeChannelSettings,
    setRightTab: (tab: Parameters<typeof model.setRightTab>[0]) => {
      setSettings(undefined)
      model.setRightTab(tab)
    },
    fromWork,
    openWorkChat,
    openRoom,
    editing,
    setEditing,
    roomMenu,
    editRequest,
    setEditRequest,
    ticketScope,
    newRoomTicket,
    roomProps,
    openChannels,
    remoteConnected,
    hasLocal,
    localName,
    connectLocal,
  }
}
export type RoomStateModel = ReturnType<typeof useRoomState>
