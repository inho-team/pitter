import { useI18n } from '../i18n/index.js'
import type { Props } from './SettingsControls.js'

export function FirstChat({ hosts, onClose, onSection, onConnectRemote, firstChat }: Props) {
  const { t } = useI18n()
  const online = hosts.some((h) => h.state === 'connected')
  const candidates = online ? hosts.filter((h) => h.state === 'connected') : hosts
  const remote = window.pitter?.remote || (!firstChat && candidates.length > 0 && candidates.every((h) => !h.isLocal))
  return (
    <section className="prefs-list">
      <div className="quick-row">
        <div>
          <strong>{t(remote ? 'settings.firstRemote' : 'settings.firstLocal')}</strong>
          <small role="status">
            {firstChat
              ? firstChat.checking
                ? t('settings.toolWait')
                : firstChat.agents.length
                  ? t('settings.firstReady', { agents: firstChat.agents.join(', ') })
                  : t('settings.firstInstall')
              : t(online ? 'settings.firstConnected' : hosts.length ? 'settings.firstOffline' : 'settings.firstAdd')}
          </small>
        </div>
        {firstChat ? (
          <button disabled={!firstChat.agents.length} onClick={firstChat.open}>
            {t('settings.firstOpen')}
          </button>
        ) : (
          <button onClick={online ? onClose : onConnectRemote}>
            {t(online ? 'settings.firstChats' : 'settings.firstConnect')}
          </button>
        )}
      </div>
      <div className="quick-row">
        <small>{t('settings.firstOptional')}</small>
        <button onClick={() => onSection('mobileAccess')}>{t('settings.firstPhone')}</button>
        <button onClick={onClose}>{t('settings.firstSkip')}</button>
      </div>
    </section>
  )
}
