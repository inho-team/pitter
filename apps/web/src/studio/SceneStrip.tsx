import { useSceneName } from './scene-name.js'
import type { StudioProject } from '@pitter/protocol'
import { useEffect, useId, useRef, useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { clock } from './Timeline.js'

// Render only visible thumbnails, one at a time. Keep the small canvas, release the full-size frame.
export function SceneStrip({
  p,
  store,
  active,
  selected,
  seek,
}: {
  p: StudioProject
  store: PitterStore
  active: boolean
  selected: number
  seek: (time: number) => void
}) {
  const sceneName = useSceneName()
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const list = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!active || !list.current || typeof IntersectionObserver === 'undefined') return
    let live = true
    const queue = new Set<HTMLCanvasElement>()
    let loading = false
    async function draw() {
      if (loading || !live) return
      const canvas = queue.values().next().value
      if (!canvas) return
      queue.delete(canvas)
      loading = true
      try {
        const { image } = await store.client.video.studio({
          action: 'preview',
          episode: p.episode,
          revision: p.revision,
          at: Number(canvas.dataset.time),
        })
        if (!image || !live) return
        const img = new Image()
        img.src = image
        await img.decode()
        const ctx = canvas.getContext('2d')
        if (!live || !ctx) return
        const ratio = Math.min(canvas.width / img.width, canvas.height / img.height)
        const w = img.width * ratio,
          h = img.height * ratio
        ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
        canvas.dataset.ready = 'true'
      } catch {
        /* A missing thumbnail must not block scene navigation. */
      } finally {
        loading = false
        void draw()
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const c = entry.target
          if (!(c instanceof HTMLCanvasElement)) continue
          if (entry.isIntersecting && !c.dataset.ready) queue.add(c)
          else queue.delete(c)
        }
        void draw()
      },
      { root: list.current },
    )
    for (const c of list.current.querySelectorAll('canvas')) observer.observe(c)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [p.episode, p.revision, active, store])
  useEffect(() => {
    const rail = list.current
    const item = rail?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!active || !rail || !item) return
    // Scroll only the scene list. Seeking from the timeline must not move the whole editor.
    const box = rail.getBoundingClientRect()
    const rect = item.getBoundingClientRect()
    if (rect.left < box.left || rect.right > box.right) rail.scrollLeft += rect.left - box.left
    if (rect.top < box.top || rect.bottom > box.bottom) rail.scrollTop += rect.top - box.top
  }, [selected, active, expanded, p.episode])
  return (
    <div className="st-scene-panel">
      <button
        type="button"
        className="st-scene-toggle"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        {t('studio.editor.scenes')} · {p.scenes.length}
        <span>{expanded ? t('studio.editor.collapse') : t('studio.editor.showAll')}</span>
      </button>
      <nav id={id} data-expanded={expanded} className="st-scenes" ref={list} aria-label={t('studio.editor.scenes')}>
        <h3>
          {t('studio.editor.scenes')} · {p.scenes.length}
        </h3>
        {p.scenes.map((s, i) => {
          const title =
            s.heading ||
            s.text ||
            p.lines.find((l) => l.start >= s.start && l.start < s.end)?.narration ||
            sceneName(s.kind)
          return (
            <button key={p.revision + i} aria-current={selected === i} title={title} onClick={() => seek(s.start)}>
              <span>{String(i + 1).padStart(2, '0')}</span>
              {s.kind !== 'cinematic' && (
                <canvas aria-hidden="true" width="160" height="90" data-time={(s.start + s.end) / 2} />
              )}
              <div>
                <b>{title}</b>
                <small>{clock(s.start)}</small>
              </div>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
