import { usePitter, worktreeOptions, type PitterStore } from '../api/store.js'
import { AssistantDialog } from '../team/AssistantDialog.js'
import { MemberDialog } from '../team/MemberDialog.js'
import { TeamDialog } from '../team/TeamDialog.js'

export type TeamTarget = { kind: 'assistant' } | { kind: 'team' | 'member'; id: string; confirm?: boolean }

export function TeamSettings({
  store,
  target,
  onClose,
  onSettings,
}: {
  store: PitterStore
  target: TeamTarget
  onClose(): void
  onSettings(): void
}) {
  const teams = usePitter(store, (s) => s.teams)
  const members = usePitter(store, (s) => s.members)
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const onConnectEngine = () => {
    onClose()
    onSettings()
  }
  if (target.kind === 'assistant')
    return <AssistantDialog store={store} onClose={onClose} onConnectEngine={onConnectEngine} />
  const { id, confirm = false } = target
  if (target.kind === 'team') {
    const team = teams.find((t) => t.id === id)
    if (!team) return null
    const spaces = worktreeOptions(hosts, trees).map(({ hostId, worktreeId, host, repo, w }) => ({
      hostId,
      worktreeId,
      label: `${host.name} · ${repo.name} · ${w.displayName}`,
    }))
    return (
      <TeamDialog
        team={team}
        members={members}
        spaces={spaces}
        confirmDelete={confirm}
        onSave={(d) => store.patchTeam(id, d)}
        onDelete={() => store.deleteTeam(id)}
        onClose={onClose}
      />
    )
  }
  const member = members.find((m) => m.id === id)
  if (!member) return null
  return (
    <MemberDialog
      member={member}
      teams={teams}
      memberTeams={teams.filter((t) => t.memberIds.includes(id)).map((t) => t.id)}
      confirmDelete={confirm}
      onSave={(d) => store.patchMember(id, d)}
      onDelete={() => store.deleteMember(id)}
      onClose={onClose}
      onConnectEngine={onConnectEngine}
    />
  )
}
