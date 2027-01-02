import { toolLabels } from './tool-labels.js'
import { dayLabel } from './day-label.js'
import { Select } from '../theme/pick.js'
import { McpActions } from './McpActions.js'
import type { McpMode } from './mcp-mode.js'
import type { ToolChange, ToolData } from '@pitter/protocol'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'

export type PendingToolChange = { id: string; action: string; edit: ToolChange }
export function ToolRows({
  data,
  busy,
  pending,
  ask,
  save,
  visible,
  displayName,
  manage,
}: {
  data: ToolData
  busy: boolean
  pending: PendingToolChange | undefined
  ask: (next: PendingToolChange | undefined) => void
  save: (edit: ToolChange) => Promise<void>
  visible: Set<string>
  displayName: (i: { id: string; name: string }) => string
  manage: (mode: McpMode) => void
}) {
  const { t, lang } = useI18n()
  const { local } = toolLabels(t)
  const locked = <small>{t('settings.toolLocked')}</small>
  function row(i: { id: string; name: string }, detail: ReactNode, actions: ReactNode) {
    if (!visible.has(i.id)) return null
    return (
      <div className="quick-row tool-row" key={i.id}>
        <div>
          <strong>{i.name}</strong>
          <small>{detail}</small>
        </div>
        {pending?.id === i.id ? (
          <div className="cleanup-actions" role="alert">
            <strong>{pending.action}</strong>
            {t(
              pending.edit.kind === 'stopLink'
                ? 'settings.stopWarning'
                : pending.edit.kind === 'remove'
                  ? 'settings.toolRemove'
                  : 'settings.toolConfirm',
            )}
            <button autoFocus disabled={busy} onClick={() => ask(undefined)}>
              {t('settings.quickCancel')}
            </button>
            <button disabled={busy} onClick={() => void save(pending.edit)}>
              {t('settings.toolApply')}
            </button>
          </div>
        ) : (
          actions
        )}
      </div>
    )
  }
  function button(edit: Extract<ToolChange, { id: string }>, action: string) {
    return (
      <button disabled={busy || !!pending} onClick={() => ask({ id: edit.id, action, edit })}>
        {action}
      </button>
    )
  }
  const serviceRows = () => (
    <>
      {(data.page === 'permissions' || data.page === 'emulator') &&
        data.items.map((i) =>
          row({ ...i, name: displayName(i) }, null, <small>{t(`settings.check.${i.state}`)}</small>),
        )}
      {data.page === 'providers' &&
        data.items.map((i) =>
          row(
            i,
            [
              { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode', devin: 'Devin' }[i.provider],
              i.active ? t('settings.providerActive') : '',
              i.paused ? t('settings.providerPaused') : '',
            ]
              .filter(Boolean)
              .join(' · '),
            <>
              {i.up &&
                button(
                  { kind: 'moveProvider', id: i.id, version: i.version, direction: 'up' },
                  t('settings.providerUp'),
                )}
              {i.down &&
                button(
                  { kind: 'moveProvider', id: i.id, version: i.version, direction: 'down' },
                  t('settings.providerDown'),
                )}
              {i.canPause
                ? button(
                    { kind: 'pauseProvider', id: i.id, version: i.version, paused: !i.paused },
                    t(i.paused ? 'settings.providerResume' : 'settings.providerPause'),
                  )
                : locked}
            </>,
          ),
        )}
      {data.page === 'links' &&
        data.items.map((i) =>
          row(
            i,
            dayLabel(Date.parse(i.createdAt), lang),
            button({ kind: 'stopLink', id: i.id, createdAt: i.createdAt }, t('settings.stopLink')),
          ),
        )}
      {data.page === 'integrations' &&
        data.items.map((i) =>
          row(
            i,
            t(`settings.check.${i.state}`),
            i.choices.length > 0 && (
              <Select
                compact
                aria-label={i.name}
                disabled={busy || !!pending || i.state !== 'configured'}
                value={i.selected ?? ''}
                onChange={(v) => {
                  const choice = i.choices.find((c) => c.id === v)
                  if (choice && (i.id === 'linear' || i.id === 'jira'))
                    ask({
                      id: i.id,
                      action: choice.name,
                      edit: { kind: 'selectService', service: i.id, id: choice.id },
                    })
                }}
                options={[
                  ...(!i.choices.some((c) => c.id === i.selected)
                    ? [
                        {
                          value: i.selected ?? '',
                          label: i.selected === 'all' ? t('settings.quickAll') : t('settings.chooseService'),
                          disabled: true,
                        },
                      ]
                    : []),
                  ...i.choices.map((c) => ({ value: c.id, label: c.name })),
                ]}
              />
            ),
          ),
        )}
    </>
  )
  return (
    <div className="prefs-list">
      {serviceRows()}
      <AccountRows {...{ data, row, button, locked }} />
      {data.page === 'mcp' &&
        data.items.map((i) =>
          row(
            i,
            [
              local(i.transport),
              i.keyMissing
                ? t('settings.mcpKeyMissing')
                : i.signIn?.state === 'lost'
                  ? t('settings.mcpLost')
                  : i.signIn && local(i.signIn.state),
              i.signIn?.limited && t('settings.mcpLimited'),
            ]
              .filter(Boolean)
              .join(' · '),
            <McpActions data={data} i={i} manage={manage} disabled={busy || !!pending} ask={ask} />,
          ),
        )}
    </div>
  )
}

function AccountRows({
  data,
  row,
  button,
  locked,
}: {
  data: ToolData
  row: (i: { id: string; name: string }, detail: ReactNode, actions: ReactNode) => ReactNode
  button: (edit: Extract<ToolChange, { id: string }>, action: string) => ReactNode
  locked: ReactNode
}) {
  const { t } = useI18n()
  const { local } = toolLabels(t)
  return (
    <>
      {data.page === 'profiles' &&
        data.items.map((i) =>
          row(
            i,
            local(i.scope),
            i.scope === 'isolated' && !i.managed
              ? button({ kind: 'remove', id: i.id, label: i.name }, t('settings.quickDelete'))
              : locked,
          ),
        )}
      {data.page === 'account' &&
        data.items.map((i) =>
          row(
            i,
            null,
            i.id === data.current
              ? t('settings.toolSelected')
              : data.state === 'signed-in'
                ? button({ kind: 'organization', id: i.id }, t('settings.organization'))
                : locked,
          ),
        )}
    </>
  )
}
