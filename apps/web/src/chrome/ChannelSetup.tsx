import { errorMessage } from '../api/api-failure.js'
import { ActionButton } from '../theme/ActionButton.js'
import { CheckIcon, CloseIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import './channel-setup.css'
import { layers } from '../theme/layers.js'
import { channelRoster, type ChannelRef, type Member, type Room, type Team } from '@pitter/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { TextInput } from '../theme/field.js'
import { FieldGroup } from '../theme/form.js'
import { Select } from '../theme/pick.js'
import { Avatar } from './AgentsPanel.js'
import { workspaceKey } from './panel-routing.js'
import type { Rooms } from './rooms.js'
type Props = {
  rooms: Rooms
  members: Member[]
  teams: Team[]
  spaces: (ChannelRef & { label: string })[]
  openRoom: (id: string) => void
  editMember: (id: string) => void
}
function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
}
export function Configure(p: Props & { room: Room | undefined; onClose?: () => void; locations?: boolean }) {
  const { room, rooms: r, members, spaces } = p
  const { t } = useI18n()
  const [name, setName] = useState(room?.name ?? '')
  const [teamIds, setTeams] = useState(
    () => room?.teamIds?.filter((id) => p.teams.some((team) => team.id === id && team.memberIds.length)) ?? [],
  )
  const [botIds, setBots] = useState(() =>
    room
      ? (room.botIds ?? room.participants.map((x) => x.memberId)).filter((id) => members.some((m) => m.id === id))
      : members.length === 1
        ? [members[0]!.id]
        : [],
  )
  const [chosen, setLead] = useState(room?.leadId)
  const [overrides, setRefs] = useState(() => new Map(room?.participants.map((x) => [x.memberId, x.ref])))
  const roster = channelRoster(teamIds, botIds, p.teams, members)
  const refs = new Map(
    roster.participants.map(({ memberId, ref }) => [
      memberId,
      overrides.has(memberId) ? overrides.get(memberId)! : ref,
    ]),
  )
  const lead = chosen && refs.has(chosen) ? chosen : roster.leadId
  const included = new Set(p.teams.filter((team) => teamIds.includes(team.id)).flatMap((team) => team.memberIds))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const overLimit = refs.size > 32 || teamIds.length > 32
  const joined = members.filter((m) => refs.has(m.id))
  const close = p.onClose ?? (() => r.edit(undefined))
  const locations = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (p.locations && locations.current) {
      locations.current.open = true
      locations.current.scrollIntoView?.({ block: 'nearest' })
    }
  }, [p.locations])
  const save = async () => {
    setBusy(true)
    try {
      const participants = members.flatMap((m) => {
        const ref = refs.get(m.id)
        return refs.has(m.id)
          ? [{ memberId: m.id, ref: ref ? { hostId: ref.hostId, worktreeId: ref.worktreeId } : null }]
          : []
      })
      const result = await r.act({
        kind: 'room',
        id: room?.id,
        room: { name, teamIds, botIds, leadId: lead, participants },
      })
      p.openRoom(room?.id ?? result.rooms.at(-1)!.id)
      close()
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <SetupFrame
      panel={!!room}
      title={t(room ? 'room.configure' : 'room.new')}
      onClose={close}
      alert={overLimit ? t('room.rosterLimit') : error}
      footer={
        <>
          <ActionButton onClick={close}>{t('member.cancel')}</ActionButton>
          <ActionButton
            variant="primary"
            disabled={busy || overLimit || !name.trim() || !refs.has(lead)}
            onClick={() => void save()}
          >
            {t('room.save')}
          </ActionButton>
        </>
      }
    >
      <div className="ui-form">
        <TextInput label={t('room.name')} required autoFocus={!room} value={name} maxLength={64} onChange={setName} />
        <p className="ui-hint">{t('room.selectLead')}</p>
        {!!members.length && (
          <Roster
            members={members}
            teams={p.teams}
            joined={joined}
            included={included}
            teamIds={teamIds}
            botIds={botIds}
            setTeams={setTeams}
            setBots={setBots}
          />
        )}
        {!members.length && (
          <ActionButton
            onClick={() => {
              close()
              p.editMember('new')
            }}
          >
            {t('left.addMember')}
          </ActionButton>
        )}
        <Select
          label={t('room.lead')}
          value={lead}
          onChange={setLead}
          disabled={!refs.size}
          placeholder={t('room.leadFirst')}
          options={joined.map((m) => ({
            value: m.id,
            label: m.name,
            sub: m.role,
            icon: <Avatar m={m} size={20} font={10} />,
          }))}
        />
        {refs.size > 0 && (
          <details ref={locations} className="ui-more">
            <summary>
              {t('room.locations')}
              <small>
                {Array.from(refs.values()).filter(Boolean).length}/{refs.size}
              </small>
            </summary>
            <p className="ui-hint">{t('room.assign')}</p>
            {joined.map((m) => {
              const at = refs.get(m.id)
              const known = !at || spaces.some((s) => workspaceKey(s) === workspaceKey(at))
              return (
                <div key={m.id} className="ui-line">
                  <Avatar m={m} size={24} font={11} />
                  <span>{m.name}</span>
                  <Select
                    aria-label={m.name + ' ' + t('room.space')}
                    value={at ? workspaceKey(at) : ''}
                    onChange={(v) =>
                      setRefs(new Map(overrides).set(m.id, spaces.find((s) => workspaceKey(s) === v) ?? null))
                    }
                    options={[
                      { value: '', label: t('room.unassigned') },
                      ...(known ? [] : [{ value: workspaceKey(at), label: `${at.hostId} · ${at.worktreeId}` }]),
                      ...spaces.map((s) => ({ value: workspaceKey(s), label: s.label })),
                    ]}
                  />
                </div>
              )
            })}
          </details>
        )}
      </div>
    </SetupFrame>
  )
}

type FrameProps = {
  panel: boolean
  title: string
  alert: string
  onClose(): void
  children: ReactNode
  footer: ReactNode
}
function SetupFrame({ panel, ...props }: FrameProps) {
  return panel ? <SettingsPanel {...props} /> : <DialogFrame {...props} maxWidth={590} zIndex={layers.modal} />
}

function SettingsPanel({ title, alert, onClose, children, footer }: Omit<FrameProps, 'panel'>) {
  const { t } = useI18n()
  useEscape(onClose)
  return (
    <section className="channel-settings" aria-label={title}>
      <header>
        <strong>{title}</strong>
        <ActionButton aria-label={t('add.close')} onClick={onClose}>
          <CloseIcon size={15} />
        </ActionButton>
      </header>
      <div className="channel-fields">{children}</div>
      {alert && (
        <div role="alert" className="ui-alert">
          {alert}
        </div>
      )}
      <div className="channel-buttons">{footer}</div>
    </section>
  )
}

function Roster({
  members,
  teams,
  joined,
  included,
  teamIds,
  botIds,
  setTeams,
  setBots,
}: {
  members: Member[]
  teams: Team[]
  joined: Member[]
  included: Set<string>
  teamIds: string[]
  botIds: string[]
  setTeams(ids: string[]): void
  setBots(ids: string[]): void
}) {
  const { t } = useI18n()
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const matches = (m: Member) => [m.name, m.role].some((value) => value.toLowerCase().includes(query))
  const available = members.filter((m) => !joined.includes(m) && matches(m))
  const other = available.filter((m) => !teams.some((team) => team.memberIds.includes(m.id)))
  const row = (m: Member) => {
    const inherited = included.has(m.id) && !botIds.includes(m.id)
    return (
      <label key={m.id} className="ui-row">
        <input
          type="checkbox"
          aria-label={m.name}
          disabled={inherited}
          checked={joined.includes(m)}
          onChange={() => setBots(toggle(botIds, m.id))}
        />
        <Avatar m={m} size={24} font={11} />
        <span>
          {m.name}
          <small>{inherited ? t('room.inTeam') : m.role || m.engine}</small>
        </span>
      </label>
    )
  }
  return (
    <div className="channel-roster">
      <input
        className="ui-input"
        type="search"
        aria-label={t('room.findBots')}
        placeholder={t('room.findBots')}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {!!joined.length && (
        <details open>
          <summary>{t('room.selectedBots', { count: joined.length })}</summary>
          <div className="ui-list">{joined.map(row)}</div>
        </details>
      )}
      {query && !members.some(matches) && <p className="ui-hint">{t('room.noBotsFound')}</p>}
      {!!teams.length && (
        <FieldGroup label={t('room.teams')}>
          {teams.map((team) => {
            const group = members.filter((m) => team.memberIds.includes(m.id))
            if (query && !group.some(matches)) return null
            return (
              <div className="ui-list" key={team.id}>
                <div className="channel-group">
                  <input
                    type="checkbox"
                    aria-label={team.name}
                    disabled={!group.length}
                    checked={teamIds.includes(team.id)}
                    onChange={() => setTeams(toggle(teamIds, team.id))}
                  />
                  <details open>
                    <summary>
                      {team.name} · {group.length || t('room.emptyTeam')}
                    </summary>
                    {group.filter((m) => available.includes(m)).map(row)}
                    {group
                      .filter((m) => joined.includes(m) && matches(m))
                      .map((m) => (
                        <small key={m.id}>
                          <CheckIcon size={12} /> {m.name}
                          {included.has(m.id) && !botIds.includes(m.id) && ' · ' + t('room.inTeam')}
                        </small>
                      ))}
                  </details>
                </div>
              </div>
            )
          })}
        </FieldGroup>
      )}
      {!!other.length && (
        <FieldGroup label={t(teams.length ? 'room.otherBots' : 'room.bots')}>
          <div className="ui-list">{other.map(row)}</div>
        </FieldGroup>
      )}
    </div>
  )
}
