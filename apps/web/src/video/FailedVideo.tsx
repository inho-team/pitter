import { errorMessage } from '../api/api-failure.js'
import type { VideoJob } from '@pitter/protocol'
import { useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { useI18n, videoText } from '../i18n/index.js'

/** Says what happened and offers the next step first. The engine's own words stay folded. */
export function FailedVideo({
  store,
  job,
  error,
  onStarted,
}: {
  store: PitterStore
  job: VideoJob
  error: NonNullable<VideoJob['error']>
  onStarted: (id: string) => void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const render = job.kind === 'render'
  const again = async () => {
    setBusy(true)
    setProblem(undefined)
    try {
      const { episode, out, final } = job
      const next = await store.startVideo({
        kind: 'render',
        episode,
        ...(out ? { out } : {}),
        ...(final ? { final } : {}),
      })
      onStarted(next.id)
    } catch (e) {
      setProblem(errorMessage(e, videoText))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="video-failed">
      <strong>{t('video.failedTitle')}</strong>
      <p>{t(render ? 'video.failedRender' : 'video.failedOther')}</p>
      {render && (
        <button className="ui-btn primary" disabled={busy} onClick={() => void again()}>
          {t('video.again')}
        </button>
      )}
      {problem && (
        <p role="alert" className="video-error">
          {problem}
        </p>
      )}
      <details>
        <summary>{t('video.failedDetail')}</summary>
        <pre className="video-log" aria-label={t('video.engineSaid')}>
          {videoText(error.message.trim()) || t('video.exit', { code: error.code ?? '-' })}
        </pre>
      </details>
    </div>
  )
}
