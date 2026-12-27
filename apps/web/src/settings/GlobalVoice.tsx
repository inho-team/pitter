import { useState, useEffect } from 'react'
import type { GlobalVoiceOptions, SpeechSetup, VoiceBridge, VoiceStatus } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { Select } from '../theme/pick.js'
import { globalModel } from '../voice/global-voice.js'

export function GlobalVoice({ api, host, setup }: { api: VoiceBridge; host: string; setup: SpeechSetup }) {
  const { t, lang } = useI18n()
  const [status, set] = useState<VoiceStatus>()
  const [pending, busy] = useState(false)
  const [error, fail] = useState(false)
  useEffect(() => {
    let live = true
    function refresh() {
      void api.settings().then(
        (s) => {
          if (live) set(s)
        },
        () => {
          if (live) fail(true)
        },
      )
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      live = false
      window.removeEventListener('focus', refresh)
    }
  }, [api])
  if (!status) return error ? <small role="alert">{t('settings.voiceError')}</small> : null
  const o = status.options
  const remote = window.pitter?.remote
  const mac = window.pitter?.platform === 'darwin'
  const blocked = ['denied', 'restricted'].includes(status.microphone)
  const registered = status.registered && o.host === host
  const model = globalModel(setup, o)
  const names = new Intl.DisplayNames([lang], { type: 'language' })
  async function act(action: GlobalVoiceOptions | 'microphone' | 'access') {
    busy(true)
    fail(false)
    try {
      set(await api.settings(action))
    } catch {
      fail(true)
    } finally {
      busy(false)
    }
  }
  const save = (patch: Partial<GlobalVoiceOptions>) => void act({ ...o, enabled: registered, ...patch, host })
  return (
    <fieldset disabled={pending}>
      <h3 className="settings-caption">{t('settings.globalVoice')}</h3>
      <small>{t(remote ? 'settings.globalRemote' : 'settings.globalLocal')}</small>
      <label className="quick-check">
        <input
          type="checkbox"
          checked={registered}
          disabled={!registered && (!model || blocked || !status.access)}
          onChange={(e) => save({ enabled: e.target.checked })}
        />
        {t('settings.globalEnable')}
      </label>
      <Permissions status={status} registered={registered} act={act} />
      <label>
        {t('settings.globalKey')}
        <Select
          compact
          aria-label={t('settings.globalKey')}
          value={o.key}
          onChange={(key) => save({ key })}
          options={['', 'Shift+'].flatMap((mod) =>
            Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (letter) => ({
              value: mod + letter,
              label: (mac ? '⌘' : 'Ctrl+') + mod + letter,
            })),
          )}
        />
      </label>
      <label>
        {t('settings.voiceMode')}
        <Select
          compact
          aria-label={t('settings.globalVoice')}
          value={o.mode}
          onChange={(mode) => save({ mode })}
          options={[
            { value: 'auto', label: t('settings.voiceAuto') },
            { value: 'hold', label: t('settings.voiceHold') },
            { value: 'toggle', label: t('settings.voiceToggle') },
          ]}
        />
      </label>
      <label>
        {t('settings.globalLanguage')}
        <Select
          compact
          aria-label={t('settings.globalLanguage')}
          value={o.language}
          onChange={(language) => save({ language })}
          options={[
            { value: 'auto', label: t('settings.globalAuto') },
            ...['ko', 'en', 'ja', 'zh'].map((value) => ({ value, label: names.of(value) ?? value })),
          ]}
        />
      </label>
      <small>{model?.label ?? t('settings.globalMissing')}</small>
      <Destination options={o} save={save} remote={!!remote} />
      <label className="quick-check">
        <input
          type="checkbox"
          checked={o.cloud}
          onChange={(e) => {
            if (!e.target.checked || window.confirm(t('settings.globalCloud'))) save({ cloud: e.target.checked })
          }}
        />
        {t('settings.globalAllow')} · {t('voice.cloud')}
      </label>
      {error && <small role="alert">{t('settings.voiceError')}</small>}
    </fieldset>
  )
}

function Permissions({
  status,
  registered,
  act,
}: {
  status: VoiceStatus
  registered: boolean
  act: (action: 'access' | 'microphone') => Promise<void>
}) {
  const { t } = useI18n()
  const mac = window.pitter?.platform === 'darwin'
  const blocked = ['denied', 'restricted'].includes(status.microphone)
  return (
    <>
      {mac && (
        <button onClick={() => void act('access')}>
          {t('settings.globalAccess')} · {t(status.access ? 'settings.voiceOn' : 'settings.voiceOff')}
        </button>
      )}
      <button onClick={() => void act('microphone')}>
        {t('settings.voiceMic')} ·{' '}
        {t(
          blocked
            ? 'settings.voiceOff'
            : status.microphone === 'granted'
              ? 'settings.voiceOn'
              : 'settings.globalUnknown',
        )}
      </button>
      {(!status.access || blocked) && <small role="alert">{t('settings.globalPermission')}</small>}
      {status.options.enabled && !registered && status.access && !blocked && (
        <small role="alert">{t('settings.globalConflict')}</small>
      )}
    </>
  )
}

function Destination({
  options,
  save,
  remote,
}: {
  options: GlobalVoiceOptions
  save: (patch: Partial<GlobalVoiceOptions>) => void
  remote: boolean
}) {
  const { t } = useI18n()
  return (
    <>
      <label>
        {t('settings.globalDestination')}
        <Select
          compact
          aria-label={t('settings.globalDestination')}
          value={options.destination}
          options={[
            { value: 'cursor', label: t('settings.globalCursor') },
            { value: 'assistant', label: t('settings.globalAssistant') },
          ]}
          onChange={(destination) => {
            if (destination === 'assistant' && !window.confirm(t('settings.globalDraftConsent'))) return
            save({ destination })
          }}
        />
      </label>
      {options.destination === 'assistant' ? (
        <small>{t('settings.globalDraftHint')}</small>
      ) : (
        <label className="quick-check">
          <input
            type="checkbox"
            checked={options.review || !!remote}
            disabled={remote}
            onChange={(e) => save({ review: e.target.checked })}
          />
          {t('settings.globalReview')}
        </label>
      )}
    </>
  )
}
