import { useRailTools, railTools, toolLooks } from '../chrome/rail-tools.js'
import { HiddenProjects } from './HiddenProjects.js'
import { NotificationLevel } from '../settings/NotificationLevel.js'
import { QuietHours } from './QuietHours.js'
import { Select } from '../theme/pick.js'
import { sendKeys } from '../agent/send-shortcut.js'
import { MenuEditor, StartAgentEditor } from './MenuEditor.js'
import { RemotePanel, RestorePicker } from '../chrome/RemotePanel.js'
import { ShortcutEditor } from './ShortcutEditor.js'
import { type HostSummary, type PitterSettings, type RemoteStatus } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { WorkspaceModeRow } from './WorkspaceMode.js'
import { SkinPicker } from './SkinPicker.js'
import { UsageOverview, UsagePolicy } from './UsageOverview.js'
import { DeviceCards } from './UsageBars.js'
import { usePitterSettings, usePitterUsage } from './SettingsProvider.js'
import { card, Row, Segment, type Props } from './SettingsControls.js'
export function General({ hosts, store, focusAgentMenu = false, local, lang, onLang, client }: Props) {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const rail = useRailTools()
  const { keys, alternate, breakLine } = chatKeys(settings)
  return (
    <>
      <div className="prefs-title">
        <h3 className="settings-caption">{t('settings.display')}</h3>
      </div>
      <div style={card}>
        <Row title={t('settings.theme')} desc={t('settings.themeDesc')}>
          <Segment
            value={settings.theme}
            options={(['dark', 'light', 'system'] as const).map((v) => ({ value: v, label: t(`settings.theme.${v}`) }))}
            onPick={(theme) => void patch({ theme })}
          />
        </Row>
        <SkinPicker />
        <WorkspaceModeRow />
        <Row title={t('settings.fileIconTheme')}>
          <Segment
            value={settings.fileIconTheme}
            options={(['material', 'mono'] as const).map((v) => ({
              value: v,
              label: t(`settings.fileIconTheme.${v}`),
            }))}
            onPick={(fileIconTheme) => void patch({ fileIconTheme })}
          />
        </Row>
        <Row title={t('settings.language')} last>
          <Select
            compact
            aria-label={t('settings.language')}
            value={lang}
            onChange={onLang}
            options={[
              { value: 'en', label: 'English' },
              { value: 'ko', label: '한국어' },
            ]}
          />
        </Row>
      </div>
      <div style={{ ...card, marginTop: 12 }}>
        <h3 className="settings-caption">{t('rail.label')}</h3>
        {railTools.map((id) => (
          <Row key={id} title={t(toolLooks[id].title)}>
            <input
              type="checkbox"
              style={{ accentColor: 'var(--accent)' }}
              aria-label={t(toolLooks[id].title)}
              checked={rail.enabled.includes(id)}
              onChange={(e) => {
                try {
                  rail.toggle(id, e.target.checked)
                } catch {
                  store?.notify(t('space.saveFailed'))
                }
              }}
            />
          </Row>
        ))}
        <Row title={t('settings.appRailAutoHide')} desc={t('settings.railHint')}>
          <input
            type="checkbox"
            aria-label={t('settings.appRailAutoHide')}
            style={{ accentColor: 'var(--accent)' }}
            checked={settings.appRailAutoHide}
            onChange={(e) => void patch({ appRailAutoHide: e.target.checked })}
          />
        </Row>
        <Row title={t('settings.ctrlTabOrderMode')} desc={t('settings.ctrlTabHint')} last>
          <Select
            compact
            aria-label={t('settings.ctrlTabOrderMode')}
            value={settings.ctrlTabOrderMode}
            onChange={(v) => void patch({ ctrlTabOrderMode: v === 'sequential' ? 'sequential' : 'mru' })}
            options={[
              { value: 'mru', label: t('settings.mru') },
              { value: 'sequential', label: t('settings.sequential') },
            ]}
          />
        </Row>
      </div>
      <HiddenProjects hosts={hosts} />
      <MenuEditor layout={settings.newTabMenuLayout} save={(newTabMenuLayout) => void patch({ newTabMenuLayout })} />
      {store && <StartAgentEditor store={store} focus={focusAgentMenu} />}
      <div className="prefs-title">
        <h3 className="settings-caption">{t('settings.chat')}</h3>
      </div>
      <div style={card}>
        <Row title={t('settings.chatSendShortcut')} desc={t('settings.breakLine') + ' · ' + breakLine}>
          <Segment
            value={settings.chatSendShortcut}
            options={(['enter', 'mod-enter', 'shift-enter'] as const).map((value) => ({ value, label: keys[value] }))}
            onPick={(chatSendShortcut) => void patch({ chatSendShortcut })}
          />
        </Row>
        <Row
          title={t('settings.chatQueueFollowUps')}
          desc={t(settings.chatQueueFollowUps ? 'settings.sendNowHint' : 'settings.queueHint', { key: alternate })}
          last
        >
          <input
            type="checkbox"
            aria-label={t('settings.chatQueueFollowUps')}
            style={{ accentColor: 'var(--accent)' }}
            checked={settings.chatQueueFollowUps}
            onChange={(e) => void patch({ chatQueueFollowUps: e.target.checked })}
          />
        </Row>
      </div>
      {local && (
        <>
          <div className="prefs-title">
            <h3 className="settings-caption">{t('mobile.admin.remote')}</h3>
          </div>
          <div style={card}>
            <RestoreRow remote={client.remote} />
          </div>
        </>
      )}
      <p className="ui-hint">{t('settings.shared')}</p>
    </>
  )
}

const modifier = () => (navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl')

function chatKeys({ chatSendShortcut: shortcut }: PitterSettings) {
  const keys = sendKeys()
  return {
    keys,
    alternate: shortcut === 'mod-enter' ? keys.alternate : keys['mod-enter'],
    // Shift+Enter로 보내도록 바꾸면 줄바꿈은 Enter가 맡는다.
    breakLine: shortcut === 'shift-enter' ? keys.enter : keys['shift-enter'],
  }
}

export function Shortcuts({ local }: { local: boolean }) {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const { keys: send, breakLine } = chatKeys(settings)
  const shortcuts = [
    ['chatSendShortcut', send[settings.chatSendShortcut]],
    ['breakLine', breakLine],
    ['search', modifier() + ' + F'],
    ['closeDialog', 'Esc'],
  ] as const
  return (
    <>
      <div style={card} data-setting="terminalShortcutPolicy">
        <Row last title={t('settings.terminalShortcutPolicy')} desc={t('settings.shortcutPolicyHint')}>
          <Select
            compact
            aria-label={t('settings.terminalShortcutPolicy')}
            value={settings.terminalShortcutPolicy}
            onChange={(v) =>
              void patch({
                terminalShortcutPolicy: v === 'terminal-first' ? 'terminal-first' : 'pitter-first',
              })
            }
            options={[
              { value: 'pitter-first', label: t('settings.pitterFirst') },
              { value: 'terminal-first', label: t('settings.terminalFirst') },
            ]}
          />
        </Row>
      </div>
      <ShortcutEditor local={local} />
      <div style={card}>
        {shortcuts.map(([key, keys], index) => (
          <Row key={key} title={t(`settings.${key}`)} last={index === shortcuts.length - 1}>
            <kbd>{keys}</kbd>
          </Row>
        ))}
      </div>
    </>
  )
}

export function MobileAccess({ client }: Pick<Props, 'client'>) {
  return <RemotePanel client={client} local settingsPage />
}

/** 폰 크기 세션 복원(원격 설정 restoreMinutes·keepPhoneSize를 그대로 쓴다). */
function RestoreRow({ remote }: { remote: PitterClient['remote'] }) {
  const { t } = useI18n()
  const [status, setStatus] = useState<RemoteStatus>()
  useEffect(() => {
    let live = true
    remote.status().then(
      (s) => live && setStatus(s),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [remote])
  const [error, fail] = useState(false)
  const [saving, save] = useState(false)
  return (
    <Row title={t('settings.restore')} desc={t('settings.restoreDesc')} last>
      {error && <span role="alert">{t('remote.saveError')}</span>}
      <RestorePicker
        status={status}
        busy={saving}
        patch={(p) => {
          save(true)
          fail(false)
          void remote
            .patch(p)
            .then(setStatus, () => fail(true))
            .finally(() => save(false))
        }}
      />
    </Row>
  )
}

function Check({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint?: string | undefined
  checked: boolean
  onChange(v: boolean): void
}) {
  return (
    <label>
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

export function ConnectedAI({ hosts, local }: { hosts: HostSummary[]; local: boolean }) {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const { usage } = usePitterUsage()
  const live = hosts.filter((h) => h.state === 'connected')
  return (
    <>
      {!local && <UsageOverview hosts={live} />}
      {live.map((h) => {
        const u = usage[h.id]
        return (
          <section key={h.id} aria-label={h.name} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {live.length > 1 && (
              <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: '.06em', color: 'var(--muted)' }}>
                {h.name}
              </span>
            )}
            {u === undefined && <span style={{ fontSize: 13, color: 'var(--muted)' }}>{t('usage.loading')}</span>}
            {u instanceof Error && (
              <div style={{ ...card, padding: 16, fontSize: 13, color: 'var(--redtext)' }}>{t('usage.loadFailed')}</div>
            )}
            {u && !(u instanceof Error) && <DeviceCards engines={u.engines} />}
          </section>
        )
      })}
      {local && (
        <>
          <UsagePolicy />
          <div className="prefs-list">
            <Check
              label={t('settings.alert80')}
              checked={settings.usage.alert80}
              onChange={(v) => void patch({ usage: { alert80: v } })}
            />
            <Check
              label={t('settings.handoff')}
              checked={settings.usage.handoff}
              onChange={(v) => void patch({ usage: { handoff: v } })}
            />
            <Check
              label={t('settings.autoResume')}
              checked={settings.usage.autoResume === true}
              onChange={(v) => void patch({ usage: { autoResume: v } })}
            />
            <Check
              label={t('settings.stopAt50')}
              checked={settings.usage.stopAt50}
              onChange={(v) => void patch({ usage: { stopAt50: v } })}
            />
          </div>
          <p className="ui-hint">{t('settings.usageNote')}</p>
        </>
      )}
      <p className="ui-hint">{t('usage.loginHint')}</p>
    </>
  )
}

export function Notifications() {
  const { t } = useI18n()
  const { settings, patch, hasNotificationLevel } = usePitterSettings()
  const keys = [
    'needsYou',
    'workDone',
    'channelMessages',
    'failed',
    'inbox',
    'pushPr',
    'prChecks',
    'prPassed',
    'bell',
    'dnd',
  ] as const
  return (
    <>
      <NotificationLevel />
      <section className="prefs-group">
        <div className="prefs-list">
          {keys
            .filter((k) => k !== 'failed' || hasNotificationLevel)
            .map((k) => (
              <Check
                key={k}
                label={t(`settings.notify.${k}`)}
                hint={k === 'needsYou' ? t('settings.notify.needsYouHint') : undefined}
                checked={settings.notify[k] ?? false}
                onChange={(v) => void patch({ notify: { [k]: v } })}
              />
            ))}
        </div>
        <p className="ui-hint">{t('settings.notify.where')}</p>
      </section>
      <QuietHours />
    </>
  )
}
