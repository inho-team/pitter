import { useRef, useEffect, useState } from 'react'
import type { StudioProject, VideoJob } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Watching, type Presence } from './LiveEdits.js'
import { clock } from './Timeline.js'
export function Monitor({
  store,
  active,
  project: p,
  at,
  seek,
  output,
  proposal,
  following,
  stop,
}: {
  following?: Presence | undefined
  stop: () => void
  proposal: string | undefined
  store: PitterStore
  active: boolean
  project: StudioProject
  at: number
  seek: (v: number) => void
  output: VideoJob | undefined
}) {
  const { t } = useI18n()
  const { url, video, picture, key, error, setError } = useMonitor(
    store,
    active,
    p,
    at,
    output,
    proposal,
    following?.draftId,
  )
  const step = 1 / p.fps
  return (
    <div className="st-monitor">
      <div className="st-screen" aria-busy={!url && picture?.key !== key && !error}>
        {url ? (
          <video
            ref={video}
            playsInline
            controls
            src={url}
            onLoadedMetadata={(e) => {
              e.currentTarget.currentTime = at
            }}
            onTimeUpdate={(e) => seek(Math.min(p.totalSecs, e.currentTarget.currentTime))}
            onError={() => setError(t('studio.editor.cannotPlayPreview'))}
          />
        ) : (
          picture && <img alt={t('studio.editor.enginePreview')} src={picture.src} />
        )}
        {error ? (
          <span role="alert">{error}</span>
        ) : (
          !url && picture?.key !== key && <span>{t('studio.editor.drawingFrame')}</span>
        )}
      </div>
      {following && <Watching p={p} c={following} stop={stop} />}
      <div className="st-transport">
        <button aria-label={t('studio.editor.previousFrame')} onClick={() => seek(Math.max(0, at - step))}>
          ◀
        </button>
        <output>{clock(at)}</output>
        {proposal && <b>{t('studio.editor.proposedEdit')}</b>}
        <button aria-label={t('studio.editor.nextFrame')} onClick={() => seek(Math.min(p.totalSecs, at + step))}>
          ▶
        </button>
        <small>{url ? 'MP4' : t('studio.editor.renderToPlayContinuously')}</small>
      </div>
    </div>
  )
}

function useMonitor(
  store: PitterStore,
  active: boolean,
  p: StudioProject,
  at: number,
  output: VideoJob | undefined,
  proposal: string | undefined,
  draftId?: string,
) {
  const { t } = useI18n()
  const [picture, setPicture] = useState<{ key: string; src: string }>()
  const [error, setError] = useState('')
  const [link, setLink] = useState<{ id: string; url: string }>()
  const url = link && link.id === output?.id ? link.url : ''
  const video = useRef<HTMLVideoElement>(null)
  const key = p.episode + p.revision + '@' + at + ':' + (proposal ?? draftId)
  const api = store.client.video
  useEffect(() => {
    let live = true
    if (output?.out)
      void api.link(output.id, output.out.split(/[\\/]/).at(-1)!).then(
        (l) => {
          if (live) setLink({ id: output.id, url: l.url })
        },
        () => {
          if (live) setError(t('studio.previewFailed'))
        },
      )
    return () => {
      live = false
    }
  }, [api, output?.id, output?.out, t])
  useEffect(() => {
    if (!active) {
      video.current?.pause()
      return
    }
    if (url) {
      const player = video.current
      if (player && Math.abs(player.currentTime - at) > 0.08) player.currentTime = at
      return
    }
    if (picture?.key === key) return
    let live = true
    const timer = setTimeout(
      () =>
        void api.studio({ action: 'preview', episode: p.episode, revision: p.revision, at, proposal, draftId }).then(
          (r) => {
            if (live && r.image) {
              setError('')
              setPicture({ key, src: r.image })
            }
          },
          () => {
            if (live) setError(t('studio.previewFailed'))
          },
        ),
      150,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [api, key, active, url, p.episode, p.revision, at, picture?.key, proposal, draftId, t])
  return { url, video, picture, key, error, setError }
}
