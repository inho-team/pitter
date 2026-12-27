import { messageAnchor } from '../../ticket/room-tickets.js'
import { RoomDialog } from '../RoomView.js'
import { ASSISTANT_ID } from '@pitter/protocol'
import { AssistantDialog } from '../../team/AssistantDialog.js'
import { MemberDialog } from '../../team/MemberDialog.js'
import { TeamDialog } from '../../team/TeamDialog.js'
import { TicketDialog } from '../../ticket/TicketDialog.js'
import { type AppModel } from './model.js'
import { lazyPanel } from '../../lazy-panel.js'

const ConnectedWorkflowEditor = lazyPanel(() =>
  import('../../workflow/ConnectedWorkflowEditor.js').then((m) => m.ConnectedWorkflowEditor),
)

export function AppDialogs({ model }: { model: AppModel }) {
  const {
    store,
    rooms,
    openSettings,
    closeDrawer,
    spaces,
    browserSpaces,
    teams,
    members,
    teamAt,
    setTeamAt,
    tickets,
    ticketAt,
    setTicketAt,
    startTicket,
    editing,
    setEditing,
    roomProps,
  } = model

  return (
    <>
      {rooms.dialog && !rooms.dialog.person && <RoomDialog {...roomProps} />}
      {editing === ASSISTANT_ID && (
        <AssistantDialog
          store={store}
          profile={roomProps}
          onClose={() => setEditing(undefined)}
          onConnectEngine={() => {
            setEditing(undefined)
            openSettings('ai')
          }}
        />
      )}
      {editing && editing !== ASSISTANT_ID && (
        <MemberDialog
          confirmDelete={model.confirmBot}
          key={editing}
          {...(editing !== 'new' && members.find((m) => m.id === editing)
            ? { member: members.find((m) => m.id === editing)! }
            : {})}
          {...(editing === 'new' ? {} : { profile: roomProps })}
          teams={teams}
          memberTeams={editing === 'new' ? [] : teams.filter((x) => x.memberIds.includes(editing)).map((x) => x.id)}
          onSave={(d) =>
            editing === 'new' ? store.createMember({ ...d, model: d.model }) : store.patchMember(editing, d)
          }
          onDelete={() => store.deleteMember(editing)}
          onClose={() => setEditing(undefined)}
          onConnectEngine={() => {
            setEditing(undefined)
            openSettings('ai')
          }}
          onWorkflow={() => void store.openWorkflow('member', editing).catch(() => {})}
        />
      )}
      {ticketAt && (
        <TicketDialog
          store={store}
          key={ticketAt.id ?? 'new'}
          seed={ticketAt.seed}
          onMessage={(link) => {
            const msg = rooms.data.messages.find((m) => '#' + messageAnchor(m) === link)
            if (!msg) return store.notify(new Error(model.t('ticket.sourceGone')))
            setTicketAt(undefined)
            model.openRoom(msg.roomId)
            const tab = store.get().tabs.find((x) => x.kind === 'room' && x.roomId === msg.roomId)
            if (tab && msg.threadId !== msg.id) store.showThread(tab.id, msg.threadId)
            requestAnimationFrame(() => document.getElementById(link.slice(1))?.scrollIntoView({ block: 'center' }))
          }}
          {...(ticketAt.id && tickets.find((k) => k.id === ticketAt.id)
            ? { ticket: tickets.find((k) => k.id === ticketAt.id)! }
            : {})}
          {...(ticketAt.status ? { status: ticketAt.status } : {})}
          gone={!!ticketAt.id && !tickets.some((k) => k.id === ticketAt.id)}
          members={members}
          spaces={browserSpaces}
          onSpace={(id) => {
            closeDrawer()
            store.openSpace(id)
          }}
          onSave={(d) =>
            ticketAt.id ? store.patchTicket(ticketAt.id, d) : store.createTicket({ ...ticketAt.seed, ...d })
          }
          onDelete={() => (ticketAt.id ? store.deleteTicket(ticketAt.id) : Promise.resolve())}
          onStart={() => ticketAt.id && startTicket(ticketAt.id)}
          onClose={() => setTicketAt(undefined)}
        />
      )}
      {teamAt && (
        <TeamDialog
          confirmDelete={model.confirmTeam}
          {...(teamAt !== 'new' && teams.find((x) => x.id === teamAt)
            ? { team: teams.find((x) => x.id === teamAt)! }
            : {})}
          members={members}
          spaces={spaces}
          onNewMember={() => setEditing('new')}
          onSave={(d) => (teamAt === 'new' ? store.createTeam(d) : store.patchTeam(teamAt, d))}
          onCreateAndEdit={async (d) => {
            if (teamAt !== 'new') {
              await store.patchTeam(teamAt, d)
              await store.openWorkflow('team', teamAt)
              return
            }
            await store.createTeam(d)
            // 방금 만든 팀: 같은 이름 중 가장 늦게 만든 팀.
            const made = store
              .get()
              .teams.filter((x) => x.name === d.name)
              .sort((a, b) => b.createdAt - a.createdAt)[0]
            if (made) await store.openWorkflow('team', made.id)
          }}
          onDelete={() => store.deleteTeam(teamAt)}
          onClose={() => setTeamAt(undefined)}
        />
      )}
      <FlowDialog model={model} />
    </>
  )
}

function FlowDialog({ model }: { model: AppModel }) {
  const { store, spaces, teams, members, workflows, runs, flow, editRequest, setEditRequest } = model
  return (
    <>
      {' '}
      {flow && (
        <ConnectedWorkflowEditor
          store={store}
          onTicket={(id) => model.setTicketAt({ id })}
          agents={model.agents}
          open={model.roomProps.openSession}
          key={flow.id}
          workflow={flow}
          spaces={spaces}
          request={editRequest?.id === flow.id ? editRequest.text : ''}
          processes={workflows}
          runs={runs}
          teams={teams}
          members={members}
          onClose={() => {
            setEditRequest(undefined)
            store.closeWorkflow()
          }}
        />
      )}
    </>
  )
}
