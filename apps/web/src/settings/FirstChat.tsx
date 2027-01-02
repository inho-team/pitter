import { useState } from 'react'
import { GuideProgress } from './SetupGuide.js'
import { useI18n } from '../i18n/index.js'
import type { Props } from './SettingsControls.js'

export function FirstChat({ hosts, onClose, onSection, onConnectRemote, firstChat }: Props) {
  const { t } = useI18n()
  const [checking, setChecking] = useState(false)
  const [failed, setFailed] = useState(false)
  const refresh = async () => {
    if (!firstChat?.refresh || checking) return
    setChecking(true)
    setFailed(false)
    try {
      await firstChat.refresh()
    } catch {
      setFailed(true)
    } finally {
      setChecking(false)
    }
  }
  const online = hosts.some((h) => h.state === 'connected')
  const candidates = online ? hosts.filter((h) => h.state === 'connected') : hosts
  const remote = window.pitter?.remote || (!firstChat && candidates.length > 0 && candidates.every((h) => !h.isLocal))
  return (
    <section className="prefs-list">
      {firstChat?.refresh && (
        <div className="cleanup-actions">
          <GuideProgress
            loading={checking || !!firstChat.checking}
            completed={Number(!!firstChat.agents.length) + Number(!!firstChat.hasFolder)}
            total={2}
          />
          <button disabled={checking} onClick={refresh}>
            {t('settings.firstRecheck')}
          </button>
          {failed && <span role="alert">{t('settings.firstRetry')}</span>}
        </div>
      )}
      <div className="quick-row">
        <div>
          <strong>{t(remote ? 'settings.firstRemote' : 'settings.firstLocal')}</strong>
          <small role="status">
            <Readiness firstChat={firstChat} hosts={hosts} online={online} />
          </small>
        </div>
        {firstChat ? (
          <button disabled={checking || !firstChat.agents.length} onClick={firstChat.open}>
            {t('settings.firstOpen')}
          </button>
        ) : (
          <button onClick={online ? onClose : onConnectRemote}>
            {t(online ? 'settings.firstChats' : 'settings.firstConnect')}
          </button>
        )}
      </div>
      {firstChat && !firstChat.checking && !firstChat.agents.length && (
        <div className="quick-row">
          <a href="https://code.claude.com/docs/en/overview" target="_blank" rel="noopener noreferrer">
            Claude Code
          </a>
          <a href="https://developers.openai.com/codex/cli/" target="_blank" rel="noopener noreferrer">
            Codex
          </a>
          <button onClick={() => onSection('ai')}>{t('settings.firstAI')}</button>
        </div>
      )}
      <div className="quick-row">
        <div>
          <strong>{t('settings.firstPhone')}</strong>
          <small>{t('settings.firstOptional')}</small>
        </div>
        <button aria-label={t('settings.firstPhone')} onClick={() => onSection('mobileAccess')}>
          {t('settings.guideOpen')}
        </button>
      </div>
    </section>
  )
}

function Readiness({ firstChat, hosts, online }: Pick<Props, 'firstChat' | 'hosts'> & { online: boolean }) {
  const { t } = useI18n()
  if (!firstChat)
    return t(online ? 'settings.firstConnected' : hosts.length ? 'settings.firstOffline' : 'settings.firstAdd')
  if (firstChat.checking) return t('settings.toolWait')
  if (!firstChat.agents.length) return t('settings.firstInstall')
  return t('settings.firstReady', { agents: firstChat.agents.join(', ') })
}
