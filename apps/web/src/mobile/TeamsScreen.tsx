import { MenuHost, RowMenu, botItems, teamItems } from '../chrome/RowMenu.js'
import { TeamSettings, type TeamTarget } from './TeamSettings.js'
import { memberLabel } from '@pitter/protocol'
import { exceptAssistant, memberStatus, type Member } from '@pitter/protocol'
import { useId, useMemo, useState } from 'react'
import { DefaultBotRow } from '../agent/Assistant.js'
import { EngineMark } from '../agent/EngineMark.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { Avatar, MemberBadge, memberLine } from '../chrome/AgentsPanel.js'
import { useI18n } from '../i18n/index.js'
import { nearLimit, primaryUsage } from '../settings/appearance.js'
import { usePitterUsage } from '../settings/SettingsProvider.js'
import { UsageBar } from '../settings/UsageBars.js'
import { ChevronDown, GearIcon } from '../theme/icons.js'
import { IconButton } from './parts.js'
import { BottomTabs, type MobileTab } from './SpacesScreen.js'
import { MemberSheet, NewTeamSheet } from './TeamSheets.js'
import { lazyPanel } from '../lazy-panel.js'

const WorkflowScreen = lazyPanel(() => import('./WorkflowScreen.js').then((m) => m.WorkflowScreen))

type Props = {
  store: PitterStore
  /** 팀원 세션을 열었다(세션 화면으로 간다). */
  onOpen(): void
  onSettings(): void
  onTab(tab: MobileTab): void
}

/** 모바일 Bots 탭 화면(시안 5.1절): 기본 Bot → 팀 머리 → 팀원 행 → 새 팀·Bot 추가. */
export function TeamsScreen({ store, onOpen, onSettings, onTab }: Props) {
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const agents = usePitter(store, (s) => s.agents)
  const teams = usePitter(store, (s) => s.teams)
  const members = usePitter(store, (s) => s.members)
  const runs = usePitter(store, (s) => s.runs)
  const editor = usePitter(store, (s) => s.editor)
  const flow = usePitter(store, (s) => s.workflows.find((w) => w.id === editor?.workflowId))
  const usage = primaryUsage(hosts, usePitterUsage().usage)
  const [target, setTarget] = useState<TeamTarget>()
  const [adding, setAdding] = useState(false)
  const [newTeam, setNewTeam] = useState(false)
  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members])
  // 어느 팀에도 없는 팀원도 보이게 한다.
  const loose = exceptAssistant(members).filter((m) => !teams.some((x) => x.memberIds.includes(m.id)))
  const groups = [
    ...teams.map((x) => ({
      id: x.id,
      name: x.name,
      leadId: x.leadId,
      count: x.memberIds.length,
      list: exceptAssistant(x.memberIds.flatMap((id) => byId.get(id) ?? [])),
    })),
    ...(loose.length > 0 ? [{ id: '', name: t('team.noTeam'), leadId: null, count: loose.length, list: loose }] : []),
  ]
  const open = (m: Member) => {
    if (store.openMember(m.id) === 'no-worktree') return store.notify(new Error(t('menu.noWorktree')))
    onOpen()
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
      <div className="phone-heading">
        <h1 style={{ margin: 0, flex: 1, fontSize: 22, fontWeight: 600 }}>{t('mobile.teams')}</h1>
        <IconButton caption label={t('mobile.settings')} onClick={onSettings}>
          <GearIcon size={19} />
        </IconButton>
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '0 12px calc(108px + env(safe-area-inset-bottom))',
        }}
      >
        <UsageWarning usage={usage} />
        <MenuHost>
          <DefaultBotRow store={store} onOpen={onOpen} onEdit={() => setTarget({ kind: 'assistant' })} large />
          {groups.length === 0 && (
            <p style={{ padding: '14px 8px', fontSize: 13, color: 'var(--muted)' }}>{t('team.empty')}</p>
          )}
          {groups.map((g) => (
            <section key={g.id || 'loose'} role="group" aria-label={g.name}>
              <TeamHeader
                g={g}
                setTarget={setTarget}
                workflow={() => void store.openWorkflow('team', g.id).catch(() => {})}
              />
              {g.list.map((m) => {
                const status = memberStatus(m, agents)
                return (
                  <RowMenu
                    key={m.id}
                    name={m.name}
                    items={botItems(t, {
                      edit: () => setTarget({ kind: 'member', id: m.id }),
                      chat: () => open(m),
                      remove: () => setTarget({ kind: 'member', id: m.id, confirm: true }),
                      workflow: () => void store.openWorkflow('member', m.id).catch(() => {}),
                    })}
                    data-member={m.id}
                    style={{ display: 'flex', alignItems: 'center', borderRadius: 12 }}
                  >
                    <button
                      onClick={() => open(m)}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: '10px 4px 10px 8px',
                        textAlign: 'left',
                      }}
                    >
                      <Avatar m={m} size={40} font={16} />
                      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                          <span
                            style={{
                              minWidth: 0,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              fontSize: 15,
                              fontWeight: 600,
                            }}
                          >
                            {memberLabel(m)}
                          </span>
                          {g.leadId === m.id && (
                            <span title={t('team.lead')} style={{ fontSize: 12, color: 'var(--accent)' }}>
                              ★
                            </span>
                          )}
                          <MemberBadge status={status} large />
                        </span>
                        <span
                          style={{
                            fontSize: 13,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            color: status === 'need' ? 'var(--redtext)' : 'var(--text4)',
                          }}
                        >
                          {memberLine(m, agents, t('team.notStarted'))}
                        </span>
                      </span>
                    </button>
                  </RowMenu>
                )
              })}
            </section>
          ))}
        </MenuHost>
        <div style={{ display: 'flex', gap: 8, margin: '12px 8px 0' }}>
          {[
            { label: t('mobile.newTeam'), onClick: () => setNewTeam(true) },
            { label: t('mobile.addMember'), onClick: () => setAdding(true) },
          ].map((b) => (
            <button
              key={b.label}
              onClick={b.onClick}
              style={{
                flex: 1,
                height: 46,
                borderRadius: 12,
                border: '1px dashed var(--ui-line)',
                color: 'var(--text4)',
                fontSize: 14,
              }}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
      <BottomTabs active="teams" onTab={onTab} />
      {target && (
        <TeamSettings store={store} target={target} onClose={() => setTarget(undefined)} onSettings={onSettings} />
      )}
      {adding && (
        <MemberSheet
          onSave={(d) => store.createMember(d)}
          onConnectEngine={() => {
            setAdding(false)
            onSettings()
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {flow && (
        <WorkflowScreen
          workflow={flow}
          runId={editor?.runId}
          runs={runs}
          teams={teams}
          members={members}
          onSave={(input) => store.saveWorkflow(flow.id, input)}
          onOn={(on) => store.setWorkflowOn(flow.id, on)}
          onTest={() => store.runWorkflow(flow.id)}
          onDecide={store.decideRun}
          onOwner={(scope, id) => void store.openWorkflow(scope, id).catch(() => {})}
          onClose={store.closeWorkflow}
        />
      )}
      {newTeam && (
        <NewTeamSheet
          members={members}
          onCreate={(input) => store.createTeam(input)}
          onClose={() => setNewTeam(false)}
        />
      )}
    </div>
  )
}

/** Shown only when a bot is about to stop working. It opens in place, because phone settings have no usage page. */
function UsageWarning({ usage }: { usage: ReturnType<typeof primaryUsage> }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const details = useId()
  const near = nearLimit(usage)
  if (!near) return null
  const windows = usage?.engines.find((e) => e.engine === near.engine)?.windows ?? []
  return (
    <div style={{ margin: '0 8px 4px', paddingBottom: open ? 4 : 0, borderRadius: 12, background: 'var(--redbg)' }}>
      <button
        aria-expanded={open}
        aria-controls={details}
        onClick={() => setOpen(!open)}
        style={{
          width: '100%',
          minHeight: 44,
          padding: '8px 12px',
          borderRadius: 12,
          background: 'none',
          color: 'var(--redtext)',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          fontSize: 14,
          fontWeight: 600,
          textAlign: 'left',
        }}
      >
        <EngineMark agent={near.engine} size={17} />
        <span style={{ flex: 1 }}>
          {t('mobile.nearLimit', { engine: t(`engine.${near.engine}`), percent: near.percent })}
        </span>
        <span aria-hidden="true" style={{ display: 'flex', transform: open ? 'rotate(180deg)' : 'none' }}>
          <ChevronDown size={18} />
        </span>
      </button>
      <div
        id={details}
        hidden={!open}
        style={{
          margin: '0 4px',
          padding: 12,
          borderRadius: 8,
          background: 'var(--surface)',
          // An inline display would win over hidden.
          ...(open && { display: 'grid', gap: 12 }),
        }}
      >
        {windows.map((w) => (
          <UsageBar key={w.kind} w={w} compact />
        ))}
      </div>
    </div>
  )
}

function TeamHeader({
  g,
  setTarget,
  workflow,
}: {
  g: { id: string; name: string; count: number }
  setTarget(target: TeamTarget): void
  workflow(): void
}) {
  const { t } = useI18n()
  return (
    <RowMenu
      name={g.name}
      items={
        g.id
          ? teamItems(
              t,
              () => setTarget({ kind: 'team', id: g.id }),
              workflow,
              () => setTarget({ kind: 'team', id: g.id, confirm: true }),
            )
          : []
      }
      style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 8px 6px' }}
    >
      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text3)' }}>{g.name}</span>
      <span
        style={{
          fontSize: 13,
          borderRadius: 12,
          padding: '2px 8px',
          background: 'var(--surface)',
          color: 'var(--text3)',
        }}
      >
        {g.count}
      </span>
      <span style={{ flex: 1 }} />
    </RowMenu>
  )
}
