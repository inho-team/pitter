import { useState } from 'react'
import { TeamDialog } from '../team/TeamDialog.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { layers } from '../theme/layers.js'
import { labelFor } from './RoomMessage.js'
import type { RoomViewModel } from './use-room-view.js'

export function RoomTeam({ model, initial }: { model: RoomViewModel; initial: 'team' | 'workers' }) {
  const { p, members, spaces, t, settingsTeams, workers, direct, setSettingsTab } = model
  const [selected, select] = useState(settingsTeams[0]?.id)
  const team = settingsTeams.find((x) => x.id === selected) ?? settingsTeams[0]
  const close = () => setSettingsTab(undefined)
  const sessions = <RoomSessions model={model} />
  if (!team)
    return (
      <DialogFrame title={t('room.sessions')} maxWidth={600} zIndex={layers.dialog} onClose={close}>
        {sessions}
      </DialogFrame>
    )
  return (
    <TeamDialog
      key={team.id}
      team={team}
      members={members}
      spaces={spaces}
      channel={{
        store: p.store,
        teams: p.teams,
        choices: settingsTeams,
        select,
        initial,
        sessions,
        count: workers.length + direct.length,
      }}
      onNewMember={() => p.editMember('new')}
      onSave={(d) => p.store.patchTeam(team.id, d)}
      onDelete={() => p.store.deleteTeam(team.id)}
      onClose={close}
    />
  )
}

function RoomSessions({ model }: { model: RoomViewModel }) {
  const { p, members, spaces, data, t, direct, workers, setSettingsTab } = model
  const open: typeof p.openSession = (s) => {
    setSettingsTab(undefined)
    p.openSession(s)
  }
  return (
    <div className="room-sessions">
      {!direct.length && !workers.length && <p>{t('room.noSessions')}</p>}
      {workers.toReversed().map(({ hostId, worktreeId, sessionId, ...w }) => (
        <button key={w.id} disabled={!worktreeId} onClick={() => worktreeId && open({ hostId, worktreeId, sessionId })}>
          <b>{members.find((m) => m.id === w.memberId)?.name ?? w.agent}</b>
          <span>{w.title}</span>
          <small>
            {[
              w.agent,
              worktreeId && labelFor(spaces, { hostId, worktreeId }),
              t(w.asks ? 'room.workerAsks' : `room.task.${w.state}`),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </button>
      ))}
      {direct
        .slice()
        .reverse()
        .map((s) => {
          const run = data.runs.findLast((x) => x.sessionId === s.sessionId)
          return (
            <button key={s.sessionId} onClick={() => open(s)}>
              <b>{members.find((m) => m.id === s.memberId)?.name ?? s.agent}</b>
              <span>{data.messages.find((m) => m.id === s.threadId)?.text.slice(0, 60)}</span>
              <small>
                {[s.model ?? s.agent, s.effort, labelFor(spaces, s), run && t(`room.${run.state}`)]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </button>
          )
        })}
    </div>
  )
}
