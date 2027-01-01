import { NotificationLevel } from '../settings/NotificationLevel.js'
import { layers } from '../theme/layers.js'
import { sendKeys } from '../agent/send-shortcut.js'
import type { HostSummary, PitterSettings } from '@pitter/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { useI18n, type Lang } from '../i18n/index.js'
import { PreferencePanel } from '../settings/PreferencePanel.js'
import { RemoteProjects } from '../settings/ProjectDefaultsPanel.js'
import { isComputerPage, SettingsIndex, titles, type PhonePage } from './SettingsIndex.js'
import './mobile-settings.css'
import { MenuEditor, StartAgentEditor } from '../settings/MenuEditor.js'
import { FontPanel } from '../settings/FontPanel.js'
import { Segment } from '../settings/SettingsControls.js'
import { ScreenSwitch } from '../settings/ScreenSwitch.js'
import { usePitterSettings, usePitterUsage } from '../settings/SettingsProvider.js'
import { UsageOverview } from '../settings/UsageOverview.js'
import { DeviceCards } from '../settings/UsageBars.js'
import { BackIcon } from '../theme/icons.js'
import type { AdminKind } from './AdminScreen.js'
import { IconButton } from './parts.js'
import { disablePush, enablePush, pushState, type PushApi, type PushEnv, type PushState } from '../pwa/push.js'

type PushControl = { env: PushEnv; api: PushApi & { test(): Promise<void> } }

type Props = {
  store?: import('../api/store.js').PitterStore
  focusAgentMenu?: boolean
  hosts: HostSummary[]
  lang: Lang
  onLang(l: Lang): void
  onBack(): void
  note?: string
  /** Only on a phone (device): turns web push on or off and tests it. */
  push?: PushControl
  onError?: (e: unknown) => void
  /** Opens the device management and phone access screens. */
  onAdmin?(kind: AdminKind): void
}

const card = {
  borderRadius: 14,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
} as const
const screenStyle = {
  position: 'absolute',
  inset: 0,
  zIndex: layers.overlay,
  background: 'var(--bg)',
  display: 'flex',
  flexDirection: 'column',
} as const
function projectPanel(store: Props['store'], live: HostSummary[]) {
  const host = live.find((h) => h.isLocal)
  if (!store || !host) return null
  return <RemoteProjects key={host.id} client={store.client.settings} id={host.id} />
}

export function SettingsScreen(props: Props) {
  const { hosts, lang, onLang, onBack, note, onAdmin } = props
  const { store, focusAgentMenu = false } = props
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const [page, setPage] = useState<PhonePage | undefined>(focusAgentMenu ? 'agent' : undefined)
  const [query, setQuery] = useState('')
  const title = page ? t(titles[page]) : t('settings.title')
  const keys = sendKeys()
  const live = hosts.filter((h) => h.state === 'connected')
  const projects = projectPanel(store, live)
  const remote = live.filter((h) => !h.isLocal).length
  function goBack() {
    if (page && !focusAgentMenu) setPage(undefined)
    else onBack()
  }
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="phone-settings" style={screenStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '12px 8px 8px' }}>
        <IconButton label={t('mobile.back')} onClick={goBack}>
          <BackIcon size={20} />
        </IconButton>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>{title}</h1>
      </div>
      <div className="phone-page" key={page ?? 'index'}>
        {!page && (
          <SettingsIndex
            query={query}
            change={setQuery}
            open={setPage}
            agent={!!store}
            projects={!!projects}
            {...(onAdmin ? { admin: onAdmin } : {})}
          />
        )}
        {page === 'ai' && <PhoneUsage live={live} />}
        {page === 'projects' && (projects ?? <p role="status">{t('projectHub.load')}</p>)}
        {page === 'basics' && (
          <>
            <div style={card}>
              <Row label={t('settings.theme')} tall={false}>
                <Segment
                  big
                  value={settings.theme}
                  options={(['dark', 'light', 'system'] as const).map((v) => ({
                    value: v,
                    label: t(`settings.theme.${v}`),
                  }))}
                  onPick={(theme) => void patch({ theme })}
                />
              </Row>
              <Row label={t('settings.language')} tall={false}>
                <Segment
                  big
                  value={lang}
                  options={[
                    { value: 'en' as const, label: 'English' },
                    { value: 'ko' as const, label: '한국어' },
                  ]}
                  onPick={onLang}
                />
              </Row>
              <Row label={t('settings.chatSendShortcut')}>
                <select
                  aria-label={t('settings.chatSendShortcut')}
                  value={settings.chatSendShortcut}
                  onChange={(e) =>
                    void patch({ chatSendShortcut: e.target.value as PitterSettings['chatSendShortcut'] })
                  }
                  style={{
                    background: 'var(--surface)',
                    color: 'var(--text)',
                    fontSize: 16,
                    minHeight: 44,
                    border: '1px solid var(--line)',
                    borderRadius: 8,
                  }}
                >
                  {(['enter', 'mod-enter', 'shift-enter'] as const).map((v) => (
                    <option key={v} value={v}>
                      {keys[v]}
                    </option>
                  ))}
                </select>
              </Row>
              <Row toggle label={t('settings.chatQueueFollowUps')}>
                <Box
                  label={t('settings.chatQueueFollowUps')}
                  checked={settings.chatQueueFollowUps}
                  onChange={(chatQueueFollowUps) => void patch({ chatQueueFollowUps })}
                />
              </Row>
              <Row label={t('mobile.remoteDaemons')}>
                <span className="mono" style={{ fontSize: 12, color: remote ? 'var(--green)' : 'var(--muted)' }}>
                  {t('mobile.remoteCount', { count: remote })}
                </span>
              </Row>
            </div>
            <ScreenStatus hosts={hosts} />
          </>
        )}
        {page === 'notifications' && <PhoneNotifications {...props} />}
        {page === 'newTab' && (
          <MenuEditor
            layout={settings.newTabMenuLayout}
            save={(newTabMenuLayout) => void patch({ newTabMenuLayout })}
          />
        )}
        {page === 'agent' && store && <StartAgentEditor store={store} focus={focusAgentMenu} />}
        {page === 'fonts' && <FontPanel compact />}
        {page && isComputerPage(page) && (
          <div className="mobile-prefs" style={card}>
            <PreferencePanel compact page={page} local={false} />
          </div>
        )}
        {note && (
          <div style={{ padding: '4px 4px 0', fontSize: 13, color: 'var(--muted)', lineHeight: 1.5 }}>{note}</div>
        )}
      </div>
    </div>
  )
}

function ScreenStatus({ hosts }: Pick<Props, 'hosts'>) {
  const { t } = useI18n()
  // Screen status shows the devices reported by the daemon, regardless of the orca connection.
  const screenHosts = hosts.filter((h) => h.daemon?.screen)
  if (!screenHosts.length) return null
  return (
    <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <span className="ui-hint">{t('mobile.screenStatus')}</span>
      {screenHosts.map((h) => (
        <section key={h.id} aria-label={`${h.name} · ${t('screenSwitch.name')}`}>
          {screenHosts.length > 1 && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{h.name}</span>}
          <ScreenSwitch host={h} />
        </section>
      ))}
    </div>
  )
}

function Row({
  label,
  children,
  last,
  tall = true,
  toggle,
}: {
  label: string
  children: ReactNode
  last?: boolean
  tall?: boolean
  toggle?: boolean
}) {
  const Tag = toggle ? 'label' : 'div'
  return (
    <Tag
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        flexWrap: 'nowrap',
        minHeight: 52,
        padding: tall ? '0 14px' : '10px 14px',
        borderBottom: last ? 'none' : '1px solid var(--line)',
        fontSize: 14,
      }}
    >
      <span>{label}</span>
      <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center' }}>{children}</span>
    </Tag>
  )
}

function Box({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <input
      type="checkbox"
      role="switch"
      aria-label={label}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  )
}

/** Phone notification row: status text, turn on or off, send a test. */
function PushRow({ push, lang, onError }: { push: PushControl; lang: Lang; onError?: (e: unknown) => void }) {
  const { t } = useI18n()
  const [state, setState] = useState<PushState | undefined>()
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  useEffect(() => {
    let live = true
    pushState(push.env, push.api).then(
      (s) => live && setState(s),
      (e: unknown) => {
        if (live) setState('off')
        onError?.(e)
      },
    )
    return () => {
      live = false
    }
  }, [push, onError])
  const run = (f: () => Promise<PushState | void>) => {
    setBusy(true)
    f().then(
      (s) => {
        if (s) setState(s)
        setBusy(false)
      },
      (e: unknown) => {
        setBusy(false)
        onError?.(e)
      },
    )
  }
  const btn = {
    minHeight: 44,
    padding: '0 12px',
    borderRadius: 8,
    border: '1px solid var(--line2)',
    background: 'transparent',
    color: 'var(--text)',
    fontSize: 13,
  } as const
  const note = (text: string) => <span style={{ fontSize: 13, color: 'var(--muted)', textAlign: 'right' }}>{text}</span>
  return (
    <Row label={t('mobile.push')}>
      {state === undefined && note('…')}
      {state === 'unsupported' && note(t('mobile.push.unsupported'))}
      {state === 'needsInstall' && note(t('mobile.push.needsInstall'))}
      {state === 'denied' && note(t('mobile.push.denied'))}
      {state === 'off' && (
        <button disabled={busy} onClick={() => run(() => enablePush(push.env, push.api, lang))} style={btn}>
          {t('mobile.push.turnOn')}
        </button>
      )}
      {state === 'on' && (
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {sent && note(t('mobile.push.sent'))}
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                setSent(false)
                await push.api.test()
                setSent(true)
              })
            }
            style={btn}
          >
            {t('mobile.push.test')}
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                setSent(false)
                return disablePush(push.env, push.api)
              })
            }
            style={btn}
          >
            {t('mobile.push.turnOff')}
          </button>
        </span>
      )}
    </Row>
  )
}

function PhoneUsage({ live }: { live: HostSummary[] }) {
  const { t } = useI18n()
  const { usage, refreshUsage, refreshing } = usePitterUsage()
  return (
    <>
      <UsageOverview hosts={live} />
      <button type="button" className="ui-btn" disabled={refreshing} onClick={refreshUsage}>
        {t('usage.refresh')}
      </button>
      {live.map((h) => {
        const u = usage[h.id]
        return (
          <details className="phone-usage" key={h.id} name="usage-host" aria-label={h.name} role="region">
            <summary>{h.name}</summary>
            {u instanceof Error && (
              <div style={{ ...card, padding: 14, fontSize: 13, color: 'var(--redtext)' }}>{t('usage.loadFailed')}</div>
            )}
            {u === undefined && (
              <div style={{ ...card, padding: 14, fontSize: 13, color: 'var(--muted)' }}>{t('usage.loading')}</div>
            )}
            {u && !(u instanceof Error) && <DeviceCards compact engines={u.engines} />}
          </details>
        )
      })}
    </>
  )
}

function PhoneNotifications({ push, lang, onError }: Pick<Props, 'push' | 'lang' | 'onError'>) {
  const { t } = useI18n()
  const { settings, patch, hasNotificationLevel } = usePitterSettings()
  return (
    <>
      <div style={card}>
        {push && <PushRow push={push} lang={lang} {...(onError ? { onError } : {})} />}
        <Row toggle label={t('settings.notify.needsYou')}>
          <Box
            label={t('settings.notify.needsYou')}
            checked={settings.notify.needsYou}
            onChange={(v) => void patch({ notify: { needsYou: v } })}
          />
        </Row>
        <Row toggle label={t('mobile.alert80')} last>
          <Box
            label={t('mobile.alert80')}
            checked={settings.usage.alert80}
            onChange={(v) => void patch({ usage: { alert80: v } })}
          />
        </Row>
      </div>
      <NotificationLevel />
      <details className="mobile-prefs" style={card}>
        <summary>{t('mobile.moreAlerts')}</summary>
        {(['workDone', 'failed', 'inbox', 'pushPr', 'prChecks', 'prPassed', 'dnd'] as const)
          .filter((k) => k !== 'failed' || hasNotificationLevel)
          .map((k) => (
            <Row toggle key={k} label={t(`settings.notify.${k}`)}>
              <Box
                label={t(`settings.notify.${k}`)}
                checked={settings.notify[k]}
                onChange={(v) => void patch({ notify: { [k]: v } })}
              />
            </Row>
          ))}
      </details>
    </>
  )
}
