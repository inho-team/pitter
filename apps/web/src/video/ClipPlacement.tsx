import { errorMessage } from '../api/api-failure.js'
import { formatDateTime, type VideoClipTimeline, type VideoJob, type VideoEdit } from '@pitter/protocol'
import { useState, useEffect } from 'react'
import { type PitterStore, usePitter } from '../api/store.js'
import { useI18n, videoText } from '../i18n/index.js'
type Props = { job: VideoJob; store: PitterStore; onStarted: (id: string) => void }
const message = (e: unknown) => errorMessage(e, videoText)

export function ClipPlacement(props: Props) {
  const { job, store } = props
  const { t } = useI18n()
  const jobs = usePitter(store, (s) => s.videoJobs)
  const [open, setOpen] = useState(false)
  if (job.kind !== 'clip' || job.status !== 'done') return null
  if (!job.clipHash) return <p className="video-note">{t('video.oldClip')}</p>
  const takes = jobs
    .filter((j) => j.episode === job.episode && j.status === 'done' && j.audioDir)
    .sort((a, b) => b.createdAt - a.createdAt)
  return (
    <details className="video-desktop" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('video.placement')}</summary>
      {open && <Placement {...props} takes={takes} />}
    </details>
  )
}

function Placement({ job, store, onStarted, takes }: Props & { takes: VideoJob[] }) {
  const { t, lang } = useI18n()
  const [audioJob, setAudio] = useState(takes[0]?.id ?? '')
  const [plan, setPlan] = useState<VideoClipTimeline>()
  const [scene, select] = useState(-1)
  const [offset, setOffset] = useState('0')
  const [hold, setHold] = useState(false)
  const [contain, setContain] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, reload] = useState(0)
  const [edit, save] = useState<VideoEdit>()
  function reset() {
    setPlan(undefined)
    select(-1)
    setHold(false)
    setError('')
  }
  useEffect(() => {
    let active = true
    void store.client.video.timeline(job.id, { audioJob: audioJob || undefined }).then(
      (p) => {
        if (active) setPlan(p)
      },
      (e) => {
        if (active) setError(message(e))
      },
    )
    return () => {
      active = false
    }
  }, [store, job.id, audioJob, retry])
  const locked = busy || !!edit
  const { span, from, valid, gap, needsHold } = clipTiming(plan, scene, offset)
  async function render() {
    if (!plan || !span || !valid || busy) return
    setBusy(true)
    setError('')
    try {
      const next =
        edit ??
        (await store.client.video.place(job.id, {
          audioJob: audioJob || undefined,
          revision: plan.revision,
          from,
          scene,
          fit: contain ? 'contain' : 'cover',
          hold: needsHold && hold,
        }))
      save(next)
      const review = await store.startVideo({ kind: 'render', ...next })
      onStarted(review.id)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="video-desktop-fields">
      <label className="video-label">
        {t('video.placementAudio')}
        <select
          className="ui-input video-input"
          disabled={locked}
          value={audioJob}
          onChange={(e) => {
            reset()
            setAudio(e.target.value)
          }}
        >
          <option value="">{t('video.originalAudio')}</option>
          {takes.map((j) => (
            <option key={j.id} value={j.id}>
              {formatDateTime(j.createdAt, lang)} · {j.id}
            </option>
          ))}
        </select>
      </label>
      {!plan && !error && <p role="status">{t('video.loadingScenes')}</p>}
      {plan && (
        <>
          <p className="video-note">{t('video.placementHint', { n: plan.duration.toFixed(2) })}</p>
          <div className="video-actions video-scenes">
            {plan.scenes.map((s, i) => (
              <button
                type="button"
                key={i}
                className="ui-btn video-ghost"
                disabled={!s.selectable || locked}
                aria-pressed={i === scene}
                onClick={() => {
                  select(i)
                  setHold(false)
                }}
              >
                {i + 1} · {s.start.toFixed(2)}–{s.end.toFixed(2)}s · {s.text || s.kind}
              </button>
            ))}
          </div>
          <label className="video-label">
            {t('video.clipFrom')}
            <input
              className="ui-input video-input"
              disabled={locked}
              type="number"
              min="0"
              step="0.01"
              value={offset}
              aria-invalid={!valid}
              onChange={(e) => {
                setOffset(e.target.value)
                setHold(false)
              }}
            />
          </label>
          <label className="video-label">
            {t('video.clipFit')}
            <select
              className="ui-input video-input"
              disabled={locked}
              value={contain ? 'contain' : 'cover'}
              onChange={(e) => setContain(e.target.value === 'contain')}
            >
              <option value="cover">{t('video.cover')}</option>
              <option value="contain">{t('video.contain')}</option>
            </select>
          </label>
          {needsHold && (
            <label className="video-check">
              <input type="checkbox" disabled={locked} checked={hold} onChange={(e) => setHold(e.target.checked)} />
              {t('video.confirmHold', { n: gap.toFixed(2) })}
            </label>
          )}
          <button
            className="ui-btn primary"
            type="button"
            disabled={!span || !valid || (needsHold && !hold) || busy}
            onClick={() => void render()}
          >
            {t('video.placeReview')}
          </button>
        </>
      )}
      {error && (
        <>
          <p role="alert" className="video-warning">
            {error} {edit?.episode}
          </p>
          {!edit && (
            <button
              type="button"
              className="ui-btn video-ghost"
              onClick={() => {
                reset()
                reload(retry + 1)
              }}
            >
              {t('video.reloadScenes')}
            </button>
          )}
        </>
      )}
    </div>
  )
}

function clipTiming(plan: VideoClipTimeline | undefined, scene: number, offset: string) {
  const span = plan?.scenes[scene]
  const from = Number(offset)
  const valid = !!plan && offset !== '' && from >= 0 && from < plan.duration
  const gap = span && plan && valid ? span.end - span.start - (plan.duration - from) : 0
  const needsHold = !!plan && gap > 1 / plan.fps + 1e-5
  return { span, from, valid, gap, needsHold }
}
