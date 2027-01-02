import { useState } from 'react'
import { TeamDialog } from '../team/TeamDialog.js'
import { labelFor } from './RoomMessage.js'
import type { RoomViewModel } from './use-room-view.js'

export function RoomTeam({ id, model }: { id: string; model: RoomViewModel }) {
  const { p, members, spaces, t, settingsTeams, tab, setTab } = model
  const [selected, select] = useState<string>()
  const [opened, setOpened] = useState(false)
  if (tab === 'team' && !opened) setOpened(true)
  const team = settingsTeams.find((x) => x.id === selected) ?? settingsTeams[0]
  if (!opened || !team) return null
  return (
    <div id={id} className="room-pane" role="tabpanel" aria-label={t('room.teamSettings')} hidden={tab !== 'team'}>
      <TeamDialog
        key={team.id}
        team={team}
        members={members}
        spaces={spaces}
        channel={{ store: p.store, teams: p.teams, choices: settingsTeams, select }}
        onNewMember={() => p.editMember('new')}
        onSave={(d) => p.store.patchTeam(team.id, d)}
        onDelete={() => p.store.deleteTeam(team.id)}
        onClose={() => setTab('chat')}
      />
    </div>
  )
}

export function RoomSessions({ model }: { model: RoomViewModel }) {
  const { p, members, spaces, data, t, direct, workers, setTab } = model
  const open: typeof p.openSession = (s) => {
    setTab('chat')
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
