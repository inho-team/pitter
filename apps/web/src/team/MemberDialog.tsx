import { errorMessage } from '../api/api-failure.js'
import { ActionButton } from '../theme/ActionButton.js'
import { PromptProfileField } from './PromptProfileField.js'
import { layers } from '../theme/layers.js'
import type { MemberDraft } from './member-draft.js'
export type { MemberDraft } from './member-draft.js'
import { DEFAULT_PERSONALITY, type AssistantBot, type Member, type Team } from '@pitter/protocol'
import { useId, useState, type ReactNode } from 'react'
import { Avatar } from '../chrome/AgentsPanel.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { Section, Tabs } from '../theme/form.js'
import { ChatIcon } from '../theme/icons.js'
import {
  botSessions,
  ChannelRunFields,
  SessionsTab,
  SkillsTab,
  useBotProfile,
  type BotProfile,
  type ProfileSource,
} from './BotProfile.js'
import { DeleteConfirm } from '../theme/DeleteConfirm.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { MoreActions, type MoreAction } from '../theme/MoreActions.js'
import {
  EngineFields,
  InstructionsField,
  ModelFields,
  NameFields,
  PersonalityField,
  TeamField,
} from './MemberFields.js'

type Props = {
  member?: Member | AssistantBot
  teams: Team[]
  /** 이 팀원이 지금 속한 팀 id. */
  memberTeams: string[]
  onSave(d: MemberDraft): Promise<void>
  /** 없으면 지울 수 없는 Bot이다. */
  confirmDelete?: boolean
  onDelete?(): Promise<void>
  onClose(): void
  onConnectEngine(): void
  /** 이 팀원의 워크플로우를 연다(있는 팀원만). */
  onWorkflow?(): void
  /** 비서 설정이면 비서에만 있는 칸과 바닥 단추. 워크플로우와 팀은 감춘다. */
  assistant?: { fields: ReactNode; actions: MoreAction[] }
  /** For a bot used in channels, adds tabs for skills and tools, run settings, and sessions. */
  profile?: ProfileSource
}

/** Bot settings. An existing bot gets tabs; a new bot is a single page. */
export function MemberDialog(props: Props) {
  const { member, teams, memberTeams, onSave, onDelete, onClose, assistant, profile: source } = props
  const { t } = useI18n()
  const [d, setD] = useState<MemberDraft>(() => draftOf(member, memberTeams, !!assistant))
  const [first] = useState(d)
  const profile = useBotProfile(source, member?.id ?? '', d.engine)
  const [confirm, setConfirm] = useState(props.confirmDelete ?? false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<Tab>('info')
  const panel = useId()
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      // Do not resend the bot when only its channel settings changed.
      if (!source || JSON.stringify(d) !== JSON.stringify(first))
        await onSave({ ...d, name: d.name.trim(), role: d.role.trim() })
      await profile.save()
      onClose()
    } catch (e) {
      if (source) setError(errorMessage(e))
      setBusy(false)
    }
  }
  const tabbed = member && source ? { member, source } : undefined
  const parts = { ...props, d, setD, profile }
  const actions = moreActions(props, t, () => setConfirm(true))
  return (
    <DialogFrame
      title={member ? t('member.title', { name: member.name }) : t('member.new')}
      maxWidth={tabbed ? 640 : 540}
      {...(tabbed ? { height: 720 } : {})}
      // Also opens on top of the new-team and channel dialogs.
      zIndex={layers.modal}
      onClose={onClose}
      alert={error}
      {...(member ? { head: <Head {...parts} member={member} source={source} /> } : {})}
      {...(tabbed ? { tabs: <BotTabs {...tabbed} value={tab} panel={panel} profile={profile} onPick={setTab} /> } : {})}
      footer={
        confirm && member && onDelete ? (
          <DeleteConfirm
            question={t('member.deleteConfirm', { name: member.name })}
            onCancel={() => (props.confirmDelete ? onClose() : setConfirm(false))}
            onDelete={() => void onDelete().then(onClose, () => undefined)}
          />
        ) : (
          <>
            <MoreActions items={actions} />
            <span style={{ marginRight: 'auto' }} />
            <ActionButton onClick={onClose}>{t('member.cancel')}</ActionButton>
            <ActionButton
              variant="primary"
              disabled={!d.name.trim() || busy || !profile.valid}
              onClick={() => void save()}
            >
              {t('member.save')}
            </ActionButton>
          </>
        )
      }
    >
      {tabbed ? (
        <div role="tabpanel" id={panel}>
          <TabBody {...parts} {...tabbed} tab={tab} />
        </div>
      ) : (
        <div className="ui-form" style={member ? undefined : { paddingInline: 20 }}>
          <NameFields d={d} setD={setD} />
          <EngineFields d={d} setD={setD} onConnect={props.onConnectEngine} />
          <InstructionsField d={d} setD={setD} teams={teams} assistant={!!assistant} />
          <details className="ui-more">
            <summary>{t('member.more')}</summary>
            <TeamField d={d} setD={setD} teams={teams} />
            <PersonalityField d={d} setD={setD} />
            <ModelFields d={d} setD={setD} assistant={!!assistant} />
          </details>
          {assistant?.fields}
        </div>
      )}
    </DialogFrame>
  )
}

function moreActions({ member, assistant, onWorkflow, onDelete, onClose }: Props, t: Translate, askDelete: () => void) {
  const actions: MoreAction[] = [...(assistant?.actions ?? [])]
  if (onWorkflow)
    actions.push({
      label: t('member.editWorkflow'),
      run: () => {
        onClose()
        onWorkflow()
      },
    })
  if (member && onDelete) actions.push({ label: t('member.delete'), danger: true, run: askDelete })
  return actions
}

type Tab = 'info' | 'skills' | 'run' | 'sessions'
type Parts = Omit<Props, 'profile'> & { d: MemberDraft; setD(d: MemberDraft): void; profile: BotProfile }
type Existing = { member: Member | AssistantBot; source: ProfileSource }

function draftOf(member: Props['member'], teamIds: string[], assistant: boolean): MemberDraft {
  return {
    name: member?.name ?? '',
    role: member?.role ?? '',
    engine: member?.engine ?? 'claude',
    model: member?.model ?? null,
    ...(member?.promptProfile ? { promptProfile: member.promptProfile } : {}),
    personality: member?.personality ?? DEFAULT_PERSONALITY,
    instructions: member?.instructions ?? '',
    teamIds,
    ...(assistant ? { effort: (member as AssistantBot | undefined)?.effort ?? null } : {}),
  }
}

function Head({
  d,
  member,
  source,
  onClose,
}: Parts & { member: Member | AssistantBot; source: ProfileSource | undefined }) {
  const { t } = useI18n()
  const about = [d.role.trim(), t(`engine.${d.engine}`), d.model]
  return (
    <div className="ui-person">
      <Avatar m={{ ...member, name: d.name || '?' }} size={44} font={18} />
      <div>
        <strong>{d.name || member.name}</strong>
        <small>{about.filter(Boolean).join(' · ')}</small>
      </div>
      <div className="ui-actions">
        {source && (
          <ActionButton
            onClick={() => {
              onClose()
              source.openRoom('dm:' + member.id)
            }}
          >
            <ChatIcon size={14} />
            {t('bot.message')}
          </ActionButton>
        )}
      </div>
    </div>
  )
}

function BotTabs(p: Existing & { value: Tab; panel: string; profile: BotProfile; onPick(tab: Tab): void }) {
  const { t } = useI18n()
  const { own, channel } = botSessions(p.source, p.member)
  return (
    <Tabs
      label={t('member.title', { name: p.member.name })}
      value={p.value}
      panel={p.panel}
      onPick={p.onPick}
      tabs={[
        { id: 'info', label: t('bot.tab.info') },
        { id: 'skills', label: t('bot.tab.skills'), count: p.profile.values.skills.length },
        { id: 'run', label: t('bot.tab.run') },
        { id: 'sessions', label: t('bot.tab.sessions'), count: own.length + channel.length },
      ]}
    />
  )
}

function InfoFields({ d, setD, teams, assistant }: Parts) {
  const { t } = useI18n()
  return (
    <>
      <NameFields d={d} setD={setD} />
      <InstructionsField d={d} setD={setD} teams={teams} assistant={!!assistant} />
      <details className="ui-more">
        <summary>{t(teams.length ? 'member.moreAbout' : 'member.personality')}</summary>
        <TeamField d={d} setD={setD} teams={teams} />
        <PersonalityField d={d} setD={setD} />
      </details>
    </>
  )
}

function TabBody(p: Parts & Existing & { tab: Tab }) {
  const { t } = useI18n()
  const { d, setD, assistant, member, source, profile } = p
  if (p.tab === 'skills') return <SkillsTab source={source} memberId={member.id} profile={profile} />
  if (p.tab === 'sessions') return <SessionsTab source={source} member={member} onClose={p.onClose} />
  if (p.tab === 'run')
    return (
      <div className="ui-form">
        <Section title={t('bot.engine')}>
          <EngineFields
            d={d}
            setD={(next) => {
              if (profile.loaded && next.engine !== d.engine) profile.edit({ effort: '', access: 'ask' })
              setD(next)
            }}
            onConnect={p.onConnectEngine}
          />
          <ModelFields d={d} setD={setD} assistant={!!assistant} />
        </Section>
        {source.profiles && <PromptProfileField client={source.profiles} id={member.id} d={d} setD={setD} />}
        <ChannelRunFields engine={d.engine} profile={profile} />
      </div>
    )
  return (
    <div className="ui-form">
      <InfoFields {...p} />
      {assistant?.fields}
    </div>
  )
}
