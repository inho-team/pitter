import { isVideoJobOver } from '@pitter/protocol'
import { useState } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

export function ChatVideo({ store, id }: { store: PitterStore; id: string }) {
  const { t } = useI18n()
  const job = usePitter(store, (s) => s.videoJobs.find((j) => j.id === id))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  if (job?.kind !== 'render') return null
  const movie = job.status === 'done' && job.outputs?.find((o) => o.name.endsWith('.mp4'))
  if (!movie && isVideoJobOver(job.status)) return null
  const act = async () => {
    setBusy(true)
    setFailed(false)
    try {
      if (!movie) return await store.cancelVideo(id)
      const link = await store.client.video.link(id, movie.name)
      const a = document.createElement('a')
      a.href = link.url
      a.download = movie.name
      a.click()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const { progress } = job
  return (
    <div className="room-video">
      {movie && <strong>{movie.name}</strong>}
      {!movie && progress && progress.total > 0 && (
        <progress aria-label={t('video.progress')} max={progress.total} value={progress.frame} />
      )}
      <button type="button" className="room-link" disabled={busy} onClick={act}>
        {movie ? t('video.download') : t('video.cancel')}
      </button>
      {failed && <span role="alert">{t('video.chatRetry')}</span>}
    </div>
  )
}
