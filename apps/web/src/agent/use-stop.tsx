import { errorMessage } from '../api/api-failure.js'
import { useEffect, useState } from 'react'
import type { PaneModel } from './use-agent-pane.js'
export function useStop(data: PaneModel) {
  const [request, setRequest] = useState<string>()
  const [message, setMessage] = useState<string>()
  const [seconds, setSeconds] = useState(0)
  const stopping = data.view.stopping
  useEffect(() => {
    if (!stopping) return
    const start = Date.now() - stopping.elapsed
    const tick = () => setSeconds(Math.floor((Date.now() - start) / 1000))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [stopping])
  function stop(id?: string) {
    if (!id && (request || stopping)) return
    if (id && !window.confirm(data.t('control.confirm'))) return
    const key = id ?? 'stop'
    setRequest(key)
    setMessage(undefined)
    void data.store
      .stopAgent(data.tab.id, id, data.view.turnId)
      .then(
        () => {
          if (!id) data.store.notify(data.t('control.accepted'))
        },
        (e: Error) => {
          const text = errorMessage(e)
          setMessage(text)
          data.store.notify(text)
        },
      )
      .finally(() => setRequest((current) => (current === key ? undefined : current)))
  }
  const { view, tab } = data
  return {
    stop,
    waiting: !!(request || stopping),
    status: (
      <>
        {message && <div role="alert">{message}</div>}
        {view.forced && <div role="status">{data.t('control.closed')}</div>}
        {(request || stopping) && !view.forced && (
          <div role="status">
            {data.t('control.stopping', { seconds })}
            {stopping?.force && !data.local && !tab.assistant && (
              <button
                type="button"
                disabled={request === stopping.id || data.offline}
                onClick={() => stop(stopping.id)}
              >
                {data.t('control.force')}
              </button>
            )}
          </div>
        )}
      </>
    ),
  }
}
