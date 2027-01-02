import { Select } from '../theme/pick.js'
import { useEffect, useState } from 'react'
import { checkChoices, delayChoices, type DesktopOptions } from '@pitter/protocol'
import type { DesktopState, AwakeSetting } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'
import { useAwake } from './useAwake.js'

export function DesktopPanel() {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const api = window.pitter?.desktopOptions
  const awake = useAwake(true)
  const [state, set] = useState<DesktopState>()
  const [busy, wait] = useState(false)
  const [failed, fail] = useState(false)
  useEffect(() => {
    let live = true
    let heard = false
    let latest: DesktopState['update']
    const off = api?.onUpdate?.((update) => {
      heard = true
      latest = update
      set((prev) => (prev ? { ...prev, update } : prev))
    })
    api?.get().then(
      (s) => {
        if (live) set(heard ? { ...s, update: latest } : s)
      },
      () => {
        if (live) fail(true)
      },
    )
    return () => {
      live = false
      off?.()
    }
  }, [api])
  async function change(value?: Partial<DesktopOptions>) {
    if (!api || busy) return
    wait(true)
    fail(false)
    try {
      if (value) {
        const next = await api.patch(value)
        if (!next) throw Error()
        set(next)
      } else if (!(await api.check())) throw Error()
    } catch {
      fail(true)
    } finally {
      wait(false)
    }
  }
  const options = state?.options
  const mode = awake.state?.mode
  const tray = window.pitter?.platform === 'darwin' ? 'showMenuBarIcon' : 'minimizeToTrayOnClose'
  const power = (value: AwakeSetting) => {
    fail(false)
    void awake.update(value).catch(() => fail(true))
  }
  const powerSettings = () => (
    <>
      {window.pitter?.caffeinate && (
        <>
          <h3 className="settings-caption">{t('awake.title')}</h3>
          {awake.state && mode ? (
            <div className="prefs-list">
              <label data-setting="computerAwakeMode">
                <span>
                  {t('settings.computerAwakeMode')}
                  <small>{t(`awake.${mode}Hint`)}</small>
                </span>
                <Select
                  compact
                  aria-label={t('settings.computerAwakeMode')}
                  disabled={awake.busy}
                  value={mode}
                  onChange={(v) => power({ mode: v, screen: awake.state!.screen })}
                  options={(['on', 'agents', 'off'] as const).map((m) => ({ value: m, label: t(`awake.${m}`) }))}
                />
              </label>
              <label data-setting="keepScreenOn">
                <span>
                  {t('awake.screen')}
                  {awake.state.active && <small>{t('awake.now')}</small>}
                </span>
                <input
                  aria-label={t('awake.screen')}
                  type="checkbox"
                  checked={mode !== 'off' && awake.state.screen}
                  disabled={awake.busy || mode === 'off'}
                  onChange={(e) => power({ mode, screen: e.target.checked })}
                />
              </label>
            </div>
          ) : (
            !awake.failed && <small>{t('hostPrefs.loading')}</small>
          )}
        </>
      )}
    </>
  )
  return (
    <>
      <div className="prefs-title">
        <h3 className="settings-caption">{t('settings.display')}</h3>
      </div>
      <div className="prefs-list">
        {(['showTitlebarAppName', 'showUsageInStatusBar', 'reduceVisualEffects'] as const).map((key) => (
          <label data-setting={key} key={key}>
            <span>{t(`settings.${key}`)}</span>
            <input type="checkbox" checked={settings[key]} onChange={(e) => void patch({ [key]: e.target.checked })} />
          </label>
        ))}
        {options && (
          <label data-setting={tray}>
            <span>
              {t(`settings.${tray}`)}
              <small>{t(tray === 'showMenuBarIcon' ? 'settings.dockHint' : 'settings.trayHint')}</small>
            </span>
            <input
              aria-label={t(`settings.${tray}`)}
              type="checkbox"
              disabled={busy}
              checked={options[tray]}
              onChange={(e) => void change({ [tray]: e.target.checked })}
            />
          </label>
        )}
      </div>
      {powerSettings()}
      <UpdateSettings state={state} busy={busy} change={change} />
      {(!api || (state && !state.canCheck)) && (
        <p className="ui-hint">{t(api ? 'settings.packagedOnly' : 'settings.desktopOnly')}</p>
      )}
      {(failed || awake.failed) && <p role="alert">{t('settings.desktopError')}</p>}
    </>
  )
}

function UpdateSettings({
  state,
  busy,
  change,
}: {
  state: DesktopState | undefined
  busy: boolean
  change: (value?: Partial<DesktopOptions>) => Promise<void>
}) {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const options = state?.options
  const news = state?.update
  const preview = () => (
    <>
      {news?.phase === 'checking' && <p role="status">{t('settings.checkingRelease')}</p>}
      {news?.phase === 'downloading' && (
        <progress aria-label={t('settings.downloadingRelease')} max={100} value={news.progress} />
      )}
      {news?.notes?.map((note) => (
        <section key={note.version} style={{ overflowWrap: 'anywhere' }}>
          <h4>
            v{note.version} {note.name}
          </h4>
          <small>{note.published}</small>
          <p style={{ whiteSpace: 'pre-wrap' }}>{note.body}</p>
        </section>
      ))}
      {state?.canCheck && (
        <div className="prefs-title">
          <button
            disabled={
              busy || news?.phase === 'checking' || news?.phase === 'downloading' || news?.phase === 'installing'
            }
            onClick={() => void change()}
          >
            {t('settings.updateNow')}
          </button>
        </div>
      )}
    </>
  )
  const updateSettings = () => (
    <>
      <div className="prefs-list">
        {options && (
          <>
            {options.updateTrack && (
              <label data-setting="updateTrack">
                <span>
                  {t('settings.updateTrack')}
                  {options.updateTrack === 'nightly' && <small>{t('settings.nightlyHint')}</small>}
                </span>
                <Select
                  compact
                  aria-label={t('settings.updateTrack')}
                  disabled={busy || news?.phase === 'downloading'}
                  value={options.updateTrack}
                  onChange={(updateTrack) => void change({ updateTrack })}
                  options={
                    [
                      { value: 'stable', label: 'Stable' },
                      { value: 'nightly', label: 'Nightly' },
                    ] as const
                  }
                />
              </label>
            )}
            <label data-setting="automaticUpdateMode">
              <span>
                {t('settings.automaticUpdateMode')}
                <small>
                  {t(options.automaticUpdateMode === 'install' ? 'settings.installHint' : 'settings.releaseHint')}
                </small>
              </span>
              <Select
                compact
                aria-label={t('settings.automaticUpdateMode')}
                disabled={busy}
                value={options.automaticUpdateMode}
                onChange={(v) => void change({ automaticUpdateMode: v })}
                options={(['off', 'notify', 'auto', 'install'] as const).map((m) => ({
                  value: m,
                  label: t(`settings.release.${m}`),
                }))}
              />
            </label>
            {options.updateCheckInterval && (
              <label data-setting="updateCheckInterval">
                <span>{t('settings.updateCheckInterval')}</span>
                <Select
                  compact
                  aria-label={t('settings.updateCheckInterval')}
                  disabled={busy || options.automaticUpdateMode === 'off'}
                  value={options.updateCheckInterval}
                  onChange={(updateCheckInterval) => void change({ updateCheckInterval })}
                  options={checkChoices.map((v) => ({ value: v, label: t(`settings.checkEvery.${v}`) }))}
                />
              </label>
            )}
            <label data-setting="updateDelayDays">
              <span>
                {t('settings.updateDelayDays')}
                <small>{t('settings.delayHint')}</small>
              </span>
              <Select
                compact
                aria-label={t('settings.updateDelayDays')}
                disabled={busy || options.automaticUpdateMode === 'off'}
                value={String(options.updateDelayDays)}
                onChange={(v) => void change({ updateDelayDays: Number(v) as DesktopOptions['updateDelayDays'] })}
                options={delayChoices.map((n) => ({
                  value: String(n),
                  label:
                    n === 0 ? t('settings.noDelay') : n === 1 ? t('settings.oneDay') : t('settings.releaseDays', { n }),
                }))}
              />
            </label>
            <label data-setting="updateLinkedComputers">
              <span>
                {t('settings.updateLinkedComputers')}
                <small>{t('settings.linkedHint')}</small>
              </span>
              <input
                type="checkbox"
                aria-label={t('settings.updateLinkedComputers')}
                checked={settings.updateLinkedComputers}
                onChange={(e) => void patch({ updateLinkedComputers: e.target.checked })}
              />
            </label>
          </>
        )}
        <label data-setting="checkAgentCliUpdates">
          <span>
            {t('settings.checkAgentCliUpdates')}
            <small>{t('settings.cliHint')}</small>
          </span>
          <input
            type="checkbox"
            aria-label={t('settings.checkAgentCliUpdates')}
            checked={settings.checkAgentCliUpdates}
            onChange={(e) => void patch({ checkAgentCliUpdates: e.target.checked })}
          />
        </label>
      </div>
    </>
  )
  return (
    <>
      <div className="prefs-title">
        <h3 className="settings-caption">{t('settings.updateSection')}</h3>
      </div>
      {state?.rosetta && <p role="status">{t('settings.rosetta')}</p>}
      {updateSettings()}
      {preview()}
    </>
  )
}
