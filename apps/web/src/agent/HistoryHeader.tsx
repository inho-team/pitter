import { Spinner } from '../chrome/EmptyState.js'
import { EngineMark } from './EngineMark.js'
import { StartExamples } from './StartExamples.js'
import type { PaneModel } from './use-agent-pane.js'

function FirstMessage(data: PaneModel) {
  const { tab, t, sessionId, currentSession, view, ended, offline } = data
  if (data.retired || offline || ended || view.working || view.items.length || tab.pendingText !== undefined)
    return null
  const connecting = sessionId && !currentSession?.view
  if (connecting)
    return (
      <div role="status" className="first-message">
        <Spinner />
        {t('agent.connecting')}
      </div>
    )
  if (tab.assistant) return <div className="first-message">{t('assistant.welcome')}</div>
  return (
    <StartExamples
      icon={<EngineMark agent={tab.agent} size={40} />}
      onPick={(text) => {
        data.composer.current?.take('', text)
        data.composer.current?.focus()
      }}
    />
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
