import { ActionButton } from '../theme/ActionButton.js'
import { layers } from '../theme/layers.js'
import { memberLabel } from '@pitter/protocol'
import { TEAM_COLORS, TEAM_WORKFLOWS, type Member, type Team, type TeamInput } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
import { lazyPanel } from '../lazy-panel.js'
import { useId, useState, type ReactNode } from 'react'
import { Avatar } from '../chrome/AgentsPanel.js'
import { useI18n } from '../i18n/index.js'
import { ChevronDown } from '../theme/icons.js'
import { TextArea, TextInput } from '../theme/field.js'
import { FieldGroup, Tabs } from '../theme/form.js'
import { Select } from '../theme/pick.js'
import { DialogFrame } from '../theme/DialogFrame.js'

const TeamWorkflow = lazyPanel(() => import('./TeamWorkflow.js').then((m) => m.TeamWorkflow))

/** 팀 색 → CSS 색(시안 4.10절 견본). */
export const TEAM_CSS: Record<Team['color'], { fg: string; bg: string }> = {
  purple: { fg: 'var(--purple)', bg: 'var(--tagpurple)' },
  blue: { fg: 'var(--blue)', bg: 'var(--tagblue)' },
  green: { fg: 'var(--green)', bg: 'var(--taggreen)' },
  orange: { fg: 'var(--engc)', bg: 'var(--tagamber)' },
}

export type TeamDraft = Required<Omit<TeamInput, 'defaultSpace' | 'leadId'>> & {
  leadId: string | null
  defaultSpace: { hostId: string; worktreeId: string } | null
}
export type SpaceOption = { hostId: string; worktreeId: string; label: string }

type Props = {
  channel?: {
    store: PitterStore
    teams: Team[]
    choices: Team[]
    select(id: string): void
    initial: 'team' | 'workers'
    sessions: ReactNode
    count: number
  }
  team?: Team
  members: Member[]
  spaces: SpaceOption[]
  onSave(d: TeamDraft): Promise<void>
  /** 새 팀을 만들고 그 워크플로우 편집기를 연다. */
  onCreateAndEdit?(d: TeamDraft): Promise<void>
  /** Bot이 하나도 없을 때 이 창 위에 새 Bot 창을 연다. */
  onNewMember?(): void
  confirmDelete?: boolean
  onDelete?(): Promise<void>
  onClose(): void
}

const quiet = { fontSize: 12.5, fontWeight: 400, color: 'var(--muted)', wordBreak: 'keep-all' } as const
const key = (s: { hostId: string; worktreeId: string }) => `${s.hostId}\u0000${s.worktreeId}`

/** 새 팀·팀 고치기(시안 4.10절). 팀장은 고른 칩의 ★로 정한다(Q10). */
export function TeamDialog({
  confirmDelete,
  channel,
  team,
  members,
  spaces,
  onSave,
  onCreateAndEdit,
  onNewMember,
  onDelete,
  onClose,
}: Props) {
  const { t } = useI18n()
  const [d, setD] = useState<TeamDraft>(initialDraft(team))
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(confirmDelete ?? false)
  /** 이름만 있으면 팀을 만들 수 있어, 새 팀에서는 나머지를 접어 둔다. */
  const [more, setMore] = useState(!!team)
  const unnamed = !d.name.trim()
  const save = (run: (d: TeamDraft) => Promise<void> = onSave) => {
    setBusy(true)
    run({ ...d, name: d.name.trim() }).then(onClose, () => setBusy(false))
  }
  const c = TEAM_CSS[d.color]
  return (
    <TeamFrame
      channel={channel}
      team={team}
      members={members}
      onClose={onClose}
      footer={
        <>
          {team && onDelete && (
            <ActionButton
              onClick={() => (confirm ? void onDelete().then(onClose, () => undefined) : setConfirm(true))}
              variant="danger"
              style={{ marginRight: 'auto' }}
            >
              {confirm ? t('teamDlg.deleteConfirm', { name: team.name }) : t('teamDlg.delete')}
            </ActionButton>
          )}
          <ActionButton onClick={onClose}>{t('member.cancel')}</ActionButton>
          {onCreateAndEdit && (
            <ActionButton
              disabled={!onCreateAndEdit || !d.name.trim() || busy}
              onClick={() => onCreateAndEdit && save(onCreateAndEdit)}
            >
              {t(team ? 'room.editFlow' : 'teamDlg.createAndEdit')}
            </ActionButton>
          )}
          <ActionButton disabled={!d.name.trim() || busy} onClick={() => save()} variant="primary">
            {team ? t('member.save') : t('teamDlg.create')}
          </ActionButton>
        </>
      }
    >
      <div className="ui-form">
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <span
            aria-hidden="true"
            style={{
              width: 44,
              height: 44,
              marginTop: 25,
              flex: 'none',
              borderRadius: 12,
              background: c.bg,
              color: c.fg,
              fontSize: 18,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {Array.from(d.name.trim())[0]?.toUpperCase() ?? '?'}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <TextInput
              label={t('teamDlg.name')}
              autoFocus={!team}
              required
              hint={unnamed && t('teamDlg.nameNeeded')}
              placeholder={t('teamDlg.nameHint')}
              value={d.name}
              maxLength={64}
              onChange={(name) => setD({ ...d, name })}
            />
          </div>
          <span style={{ display: 'flex', gap: 6, paddingTop: 36 }}>
            {TEAM_COLORS.map((col) => (
              <button
                key={col}
                aria-label={t('teamDlg.colour', { colour: col })}
                aria-pressed={d.color === col}
                onClick={() => setD({ ...d, color: col })}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 6,
                  background: TEAM_CSS[col].fg,
                  outline: d.color === col ? '2px solid var(--text)' : 'none',
                  outlineOffset: 2,
                }}
              />
            ))}
          </span>
        </div>
        <TextArea
          label={t('teamDlg.owns')}
          placeholder={t('teamDlg.ownsHint')}
          rows={2}
          value={d.owns}
          onChange={(owns) => setD({ ...d, owns })}
        />
        <TeamMembers {...{ members, d, setD, onNewMember }} />
        <button
          aria-expanded={more}
          onClick={() => setMore((v) => !v)}
          className="ui-label"
          style={{ justifySelf: 'start', height: 28 }}
        >
          <ChevronDown size={12} style={{ transform: more ? 'none' : 'rotate(-90deg)' }} />
          {t('teamDlg.more')}
        </button>
        {more && <TeamOptions {...{ team, spaces, d, setD, unnamed }} />}
      </div>
    </TeamFrame>
  )
}

function TeamFrame({
  channel,
  team,
  members,
  onClose,
  children,
  footer,
}: {
  channel: Props['channel']
  team: Props['team']
  members: Member[]
  onClose(): void
  children: ReactNode
  footer: ReactNode
}) {
  const { t } = useI18n()
  const panel = useId()
  const [tab, setTab] = useState<'team' | 'workflow' | 'workers'>(channel?.initial ?? 'team')
  const [opened, setOpened] = useState(false)
  return (
    <DialogFrame
      title={team ? t('teamDlg.edit', { name: team.name }) : t('teamDlg.new')}
      maxWidth={600}
      zIndex={layers.dialog}
      onClose={onClose}
      {...(channel && team
        ? {
            height: 680,
            tabs: (
              <>
                {channel.choices.length > 1 && (
                  <select
                    className="room-team-choice"
                    aria-label={t('room.teamTab')}
                    value={team.id}
                    onChange={(e) => channel.select(e.target.value)}
                  >
                    {channel.choices.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                )}
                <Tabs
                  label={t('room.teamSettings')}
                  panel={panel}
                  value={tab}
                  onPick={(next) => {
                    setTab(next)
                    if (next === 'workflow') setOpened(true)
                  }}
                  tabs={[
                    { id: 'team', label: t('room.teamTab') },
                    { id: 'workflow', label: t('room.workflowTab') },
                    { id: 'workers', label: t('room.sessions'), count: channel.count },
                  ]}
                />
              </>
            ),
          }
        : {})}
      footer={tab === 'team' && footer}
    >
      <div id={panel} role={channel ? 'tabpanel' : undefined}>
        {opened && channel && team && (
          <div hidden={tab !== 'workflow'}>
            <TeamWorkflow store={channel.store} team={team} teams={channel.teams} members={members} close={onClose} />
          </div>
        )}
        {tab === 'workers' && channel?.sessions}
        {tab === 'team' && children}
      </div>
    </DialogFrame>
  )
}

function initialDraft(team: Props['team']): TeamDraft {
  return {
    name: team?.name ?? '',
    color: team?.color ?? 'purple',
    owns: team?.owns ?? '',
    memberIds: team?.memberIds ?? [],
    leadId: team?.leadId ?? null,
    defaultSpace: team?.defaultSpace ?? null,
    autoStartTickets: team?.autoStartTickets ?? false,
    pickUp: team?.pickUp ?? 'label',
    workflow: team?.workflow ?? 'review',
  }
}
type DraftFields = { d: TeamDraft; setD(d: TeamDraft): void }
function TeamMembers({
  members,
  d,
  setD,
  onNewMember,
}: DraftFields & Pick<Props, 'members'> & { onNewMember: Props['onNewMember'] }) {
  const { t } = useI18n()
  const toggleMember = (id: string) => {
    const on = d.memberIds.includes(id)
    setD({
      ...d,
      memberIds: on ? d.memberIds.filter((x) => x !== id) : [...d.memberIds, id],
      leadId: on && d.leadId === id ? null : d.leadId,
    })
  }
  return (
    <FieldGroup label={t('teamDlg.members')}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {members.map((m) => {
          const on = d.memberIds.includes(m.id)
          const lead = d.leadId === m.id
          return (
            <span
              key={m.id}
              style={{
                height: 34,
                padding: '0 4px 0 4px',
                borderRadius: 999,
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                border: `1px solid ${on ? 'var(--accent)' : 'var(--line2)'}`,
                background: on ? 'var(--active)' : 'transparent',
              }}
            >
              <button
                aria-label={memberLabel(m)}
                aria-pressed={on}
                onClick={() => toggleMember(m.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 7,
                  fontSize: 12.5,
                  color: on ? 'var(--text)' : 'var(--text4)',
                  paddingRight: on ? 0 : 8,
                }}
              >
                <Avatar m={m} size={26} font={11} />
                {memberLabel(m)}
              </button>
              {on && (
                <button
                  aria-label={t('teamDlg.makeLead', { name: m.name })}
                  aria-pressed={lead}
                  title={t('team.lead')}
                  onClick={() => setD({ ...d, leadId: lead ? null : m.id })}
                  style={{
                    padding: '0 6px',
                    fontSize: 10.5,
                    color: lead ? 'var(--accent)' : 'var(--muted)',
                  }}
                >
                  {lead ? `★ ${t('teamDlg.lead')}` : '☆'}
                </button>
              )}
            </span>
          )
        })}
      </div>
      {members.length > 0 ? (
        <span style={quiet}>{t('teamDlg.membersHelp')}</span>
      ) : (
        <span style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={quiet}>{t('teamDlg.noMembers')}</span>
          {onNewMember && (
            <ActionButton onClick={onNewMember} size="small">
              {t('teamDlg.newMember')}
            </ActionButton>
          )}
        </span>
      )}
    </FieldGroup>
  )
}
function TeamOptions({
  team,
  spaces,
  d,
  setD,
  unnamed,
}: DraftFields & Pick<Props, 'spaces'> & { team: Props['team']; unnamed: boolean }) {
  const { t } = useI18n()
  return (
    <>
      <div className="ui-pair">
        <Select
          label={t('teamDlg.space')}
          value={d.defaultSpace ? key(d.defaultSpace) : ''}
          onChange={(v) => {
            const s = spaces.find((x) => key(x) === v)
            setD({ ...d, defaultSpace: s ? { hostId: s.hostId, worktreeId: s.worktreeId } : null })
          }}
          options={[
            { value: '', label: t('teamDlg.noSpace') },
            ...spaces.map((s) => ({ value: key(s), label: s.label })),
          ]}
        />
        <Select<TeamDraft['pickUp']>
          label={t('teamDlg.pickUp')}
          value={d.pickUp}
          onChange={(pickUp) => setD({ ...d, pickUp })}
          options={[
            {
              value: 'label',
              label: unnamed ? t('teamDlg.pickUp.labelAny') : t('teamDlg.pickUp.label', { name: d.name.trim() }),
            },
            { value: 'assigned', label: t('teamDlg.pickUp.assigned') },
          ]}
        />
      </div>
      <label>
        <input
          type="checkbox"
          checked={d.autoStartTickets}
          onChange={(e) => setD({ ...d, autoStartTickets: e.target.checked })}
        />{' '}
        {t('teamDlg.startTickets')}
      </label>
      <FieldGroup label={t('teamDlg.workflow')}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
          {TEAM_WORKFLOWS.map((w) => {
            const on = d.workflow === w
            return (
              <button
                key={w}
                aria-pressed={on}
                onClick={() => setD({ ...d, workflow: w })}
                style={{
                  padding: 12,
                  borderRadius: 10,
                  border: `1.5px solid ${on ? 'var(--accent)' : 'var(--line2)'}`,
                  background: on ? 'var(--active)' : 'var(--surface)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  textAlign: 'left',
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 600 }}>{t(`teamDlg.wf.${w}`)}</span>
                <span style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.4 }}>
                  {t(`teamDlg.wf.${w}.desc`)}
                </span>
              </button>
            )
          })}
        </div>
        {team && d.workflow !== team.workflow && (
          <span role="note" style={{ fontSize: 11.5, color: 'var(--hash)' }}>
            {t('teamDlg.workflowReplace')}
          </span>
        )}
        {!team && <span style={quiet}>{t('teamDlg.workflowOff')}</span>}
      </FieldGroup>
    </>
  )
}
