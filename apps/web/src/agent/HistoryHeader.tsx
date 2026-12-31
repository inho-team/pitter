import { Spinner } from '../chrome/EmptyState.js'
import type { PaneModel } from './use-agent-pane.js'

function FirstMessage(data: PaneModel) {
  const { tab, t, sessionId, currentSession, view, ended, offline } = data
  if (data.retired || offline || ended || view.working || view.items.length || tab.pendingText !== undefined)
    return null
  const connecting = sessionId && !currentSession?.view
  return (
    <div style={{ color: 'var(--muted)', textAlign: 'center', paddingTop: 40 }}>
      {connecting ? t('agent.connecting') : tab.assistant ? t('assistant.welcome') : t('agent.empty')}
      {data.mobile && !tab.assistant && !connecting && (
        <div style={{ marginTop: 12 }}>
          <button
            type="button"
            className="ui-btn"
            style={{ minHeight: 44 }}
            onClick={() => data.composer.current?.focus()}
          >
            {t('agent.writeFirst')}
          </button>
        </div>
      )}
    </div>
  )
}

export function HistoryHeader(data: PaneModel) {
  const { t, view, ended, offline, earlier, items } = data
  return (
    <>
      <FirstMessage {...data} />
      {!view.history && items[0]?.historical && <div className="history-start">{t('agent.historyStart')}</div>}
      {view.history && (
        <button
          type="button"
          ref={earlier}
          className="history-load"
          onClick={view.history.load}
          disabled={offline || !!ended || view.history.state === 'loading'}
        >
          {t(
            view.history.state === 'failed'
              ? 'agent.olderFailed'
              : view.history.state === 'loading'
                ? 'agent.olderLoading'
                : 'agent.older',
          )}
        </button>
      )}
    </>
  )
}
export function Reconnecting({ store, t }: PaneModel) {
  return (
    <div role="status" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
      <Spinner />
      {t('agent.reconnecting')}
      {store.client.retryConnection && (
        <button className="ui-btn" style={{ minHeight: 44 }} onClick={() => store.client.retryConnection?.()}>
          {t('offline.retry')}
        </button>
      )}
    </div>
  )
}
