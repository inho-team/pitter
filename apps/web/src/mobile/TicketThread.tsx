import type { Ticket } from '@pitter/protocol'
import { useMemo } from 'react'
import { ChatFiles } from '../agent/ChatFiles.js'
import { usePitter, worktreeOptions, type PitterStore } from '../api/store.js'
import { roomAt, useRooms } from '../chrome/rooms.js'
import { roomComposer, roomLog } from '../chrome/RoomView.js'
import { useDmLocations, useRoomView } from '../chrome/use-room-view.js'
import { BackIcon } from '../theme/icons.js'

/** Keep the source conversation on the phone, where desktop channel tabs are hidden. */
type ThreadProps = {
  store: PitterStore
  thread: NonNullable<Ticket['thread']>
  back(): void
  onOpen?(): void
}
export function TicketThread(props: ThreadProps) {
  const shared = useRooms(props.store)
  return <ThreadScreen {...props} shared={shared} fromTicket />
}
export function ThreadScreen({
  store,
  thread,
  back,
  onOpen,
  shared,
  fromTicket,
}: ThreadProps & { shared: ReturnType<typeof useRooms>; fromTicket?: boolean }) {
  const rooms = roomAt(shared, thread.roomId, thread.threadId)
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const spaces = useMemo(
    () =>
      worktreeOptions(
        hosts.filter((host) => host.state === 'connected'),
        trees,
      ).map(({ hostId, worktreeId, host, repo, w }) => ({
        hostId,
        worktreeId,
        label: [host.name, repo.name, w.displayName].join(' · '),
      })),
    [hosts, trees],
  )
  const model = useRoomView({
    store,
    rooms,
    spaces,
    dmLocations: useDmLocations(spaces),
    teams: usePitter(store, (s) => s.teams),
    members: usePitter(store, (s) => s.members),
    workflows: usePitter(store, (s) => s.workflows),
    selected: undefined,
    skills: store.client.channels.skills,
    tools: store.client.botTools,
    choose: store.selectWorktree,
    openRoom: store.openRoom,
    configureRoom: store.openRoom,
    editMember: (id) => rooms.edit({ person: id }),
    openSession: ({ hostId, sessionId }) => {
      store.attachAgent(hostId, sessionId)
      onOpen?.()
    },
    reader: {
      files: (at, children) => (
        <ChatFiles store={store} hostId={at.hostId} worktreeId={at.worktreeId}>
          {children}
        </ChatFiles>
      ),
      visual: (at, file, lang, signal) => store.client.visual(at.hostId, at.sessionId, file, lang, signal),
    },
  })
  const { t } = model
  const title = t('room.thread')
  return (
    <section className="room-tab" aria-label={title}>
      <div className="ch-head">
        <button onClick={back}>
          <BackIcon size={18} />
          {t(fromTicket ? 'mobile.tickets' : 'wf.back')}
        </button>
        {title}
      </div>
      {rooms.error && <div role="alert">{t('room.offline')}</div>}
      {model.messages.some((m) => m.id === thread.threadId) ? (
        <>
          {roomLog(model, title)}
          {roomComposer(model, title)}
        </>
      ) : (
        !rooms.error && <p>{t(rooms.loaded ? 'ticket.sourceGone' : 'rf.loading')}</p>
      )}
    </section>
  )
}
