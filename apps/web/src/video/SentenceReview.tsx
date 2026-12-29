import type { VideoCue, VideoJob } from '@pitter/protocol'
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { PitterStore } from '../api/store.js'
import { useI18n, videoText } from '../i18n/index.js'

type Props = {
  store: PitterStore
  job: VideoJob
  player: RefObject<HTMLVideoElement | null>
  onStarted: (id: string) => void
}
function stamp(s: number) {
  return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0')
}
function playSentence(player: HTMLVideoElement, cue: VideoCue, fail: (e: Error) => void) {
  let frame = 0
  let active = true
  const stop = () => {
    active = false
    cancelAnimationFrame(frame)
    player.removeEventListener('timeupdate', check)
    player.removeEventListener('pause', stop)
  }
  const check = () => {
    if (player.currentTime >= cue.end) {
      stop()
      player.pause()
    }
  }
  const tick = () => {
    check()
    if (active) frame = requestAnimationFrame(tick)
  }
  player.currentTime = cue.start
  player.addEventListener('timeupdate', check)
  player.addEventListener('pause', stop)
  void player.play().then(
    () => {
      if (active) tick()
    },
    (e: Error) => {
      if (active) {
        stop()
        fail(e)
      }
    },
  )
  return stop
}

export function SentenceReview({ store, job, player, onStarted }: Props) {
  const { t } = useI18n()
  const [cues, setCues] = useState<VideoCue[]>([])
  const [cue, setCue] = useState<VideoCue>()
  const [spoken, setSpoken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const cleanup = useRef<() => void>(() => {})
  const fail = (e: unknown) => setError(videoText(e instanceof Error ? e.message : String(e)))
  useEffect(() => {
    let current = true
    void store.client.video.cues(job.id).then(
      (rows) => {
        if (current) setCues(rows)
      },
      (e) => {
        if (current) fail(e)
      },
    )
    return () => {
      current = false
      cleanup.current()
    }
  }, [job.id, store])
  const play = (row: VideoCue) => {
    if (!player.current) return
    cleanup.current()
    setError(undefined)
    if (cue !== row) setSpoken(row.spoken ?? '')
    setCue(row)
    cleanup.current = playSentence(player.current, row, fail)
  }
  const retake = async () => {
    if (!cue?.id || busy) return
    setBusy(true)
    setError(undefined)
    try {
      const next = await store.startVideo({
        kind: 'synthesize',
        episode: job.episode,
        ...(job.gpuHost ? { gpuHost: job.gpuHost } : {}),
        retake: { reviewId: job.id, line: cue.id, spoken: spoken.trim() },
      })
      onStarted(next.id)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {cues.length > 0 && (
        <section className="video-cues" aria-label={t('video.playSentence')}>
          <h3 className="video-label">{t('video.playSentence')}</h3>
          <div className="video-lines">
            {cues.map((row, i) => (
              <button
                type="button"
                disabled={busy}
                key={i}
                aria-current={row === cue ? 'true' : undefined}
                onClick={() => play(row)}
              >
                <span>{stamp(row.start)}</span>
                {row.text}
              </button>
            ))}
          </div>
          {cue?.id && cue.spoken && (
            <>
              <label className="video-label">
                {t('video.pronunciation')}
                <input
                  className="ui-input video-input"
                  value={spoken}
                  maxLength={4000}
                  disabled={busy}
                  onChange={(e) => setSpoken(e.target.value)}
                />
              </label>
              <p className="video-note">{t('video.retakeHint')}</p>
              <div className="video-actions">
                <button
                  className="ui-btn video-ghost"
                  type="button"
                  disabled={busy || !spoken.trim() || spoken.trim() === cue.spoken}
                  onClick={() => void retake()}
                >
                  {t('video.retake')}
                </button>
              </div>
            </>
          )}
        </section>
      )}
      {error && (
        <p className="video-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

export function TakePlayer({
  line,
  selection,
  load,
}: {
  line?: string
  selection?: { url: string; name: string }
  load: (name: string) => void
}) {
  const { t } = useI18n()
  const before = 'previous.' + line + '.wav'
  const after = line + '.wav'
  const label =
    line && selection?.name === before
      ? 'video.before'
      : line && selection?.name === after
        ? 'video.after'
        : 'video.listen'
  return (
    <>
      {line && (
        <div className="video-actions">
          <span className="video-label">{line}</span>
          <button className="ui-btn video-ghost" aria-pressed={label === 'video.before'} onClick={() => load(before)}>
            {t('video.before')}
          </button>
          <button className="ui-btn video-ghost" aria-pressed={label === 'video.after'} onClick={() => load(after)}>
            {t('video.after')}
          </button>
        </div>
      )}
      {selection && <audio key={selection.url} controls autoPlay src={selection.url} aria-label={t(label)} />}
    </>
  )
}

export function ReviewExport({
  store,
  job,
  onStarted,
}: {
  store: PitterStore
  job: VideoJob
  onStarted: (id: string) => void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  if (!job.review || job.status !== 'done') return null
  const approve = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const next = await store.startVideo({
        kind: 'render',
        episode: job.episode,
        audio: job.review?.audio,
        final: true,
        reviewId: job.id,
      })
      onStarted(next.id)
    } catch (e) {
      setError(videoText(e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="video-actions">
      <button className="ui-btn video-ghost" disabled={busy} onClick={() => void approve()}>
        {t('video.approveReview')}
      </button>
      {error && (
        <p role="alert" className="video-error">
          {error}
        </p>
      )}
    </div>
  )
}
