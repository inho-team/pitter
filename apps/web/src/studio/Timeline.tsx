import { useSceneName } from './scene-name.js'
import type { StudioProject } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { useEffect, useRef, useState } from 'react'
import './timeline.css'
import { AgentBar, LivePointers, type Presence } from './LiveEdits.js'
const pad = (n: number) => String(n).padStart(2, '0')
export function clock(s: number) {
  const n = Math.round(s * 100)
  return pad(Math.floor(n / 6000)) + ':' + pad(Math.floor(n / 100) % 60) + '.' + pad(n % 100)
}
function level(p: StudioProject, index: number, following?: Presence) {
  const active =
    following?.edit?.field === 'gain_db' && following.edit.index === index
      ? following
      : p.cursors?.find((c) => c.edit?.field === 'gain_db' && c.edit.index === index)
  return active?.edit ? Number(active.edit.value) : (p.lines[index]?.gainDb ?? 0)
}
function Waveform({ peaks, db }: { peaks: number[]; db: number }) {
  return (
    <svg data-gain={db} aria-hidden="true" viewBox="0 0 128 32" preserveAspectRatio="none">
      <path
        d={peaks
          .map((v, i) => {
            const h = Math.max(0.5, Math.sqrt(Math.min(1, (v / 255) * 10 ** (db / 20))) * 16)
            return 'M' + i + ' ' + (16 - h) + 'v' + 2 * h
          })
          .join(' ')}
        stroke="currentColor"
        strokeWidth=".8"
      />
    </svg>
  )
}
type TimelineProps = {
  following?: Presence | undefined
  follow?: (c: Presence) => void
  project: StudioProject
  at: number
  seek: (s: number) => void
  move: (from: number, to: number) => void
  busy: boolean
}

function useSceneTrack({ project: p, at, seek, move, busy }: TimelineProps) {
  const sceneName = useSceneName()
  const { t } = useI18n()
  const last = p.scenes.at(-1)
  const fixed = last?.kind === 'title' && !p.lines.some((l) => l.start >= last.start && l.start < last.end)
  const count = p.scenes.length - Number(fixed)
  const enabled = !busy && !p.pending.length && count > 1
  const drag = useRef<{ id: number; from: number; start: number; x: number; frame: number; active: boolean } | null>(
    null,
  )
  const [drop, setDrop] = useState<{ from: number; to: number }>()
  const suppressClick = useRef(false)
  function cancel() {
    if (drag.current) cancelAnimationFrame(drag.current.frame)
    drag.current = null
    setDrop(undefined)
  }
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (drag.current && e.key === 'Escape') {
        e.stopPropagation()
        cancel()
      }
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
      cancel()
    }
  }, [p.episode, p.revision, enabled])

  function destination(track: HTMLElement, x: number) {
    const rect = track.getBoundingClientRect()
    const time = ((x - rect.left) / rect.width) * p.totalSecs
    return Math.max(
      0,
      Math.min(
        count - 1,
        p.scenes.findLastIndex((s) => s.start <= time),
      ),
    )
  }
  function pointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    d.x = e.clientX
    if (d.active || Math.abs(d.x - d.start) < 5) return
    d.active = true
    suppressClick.current = true
    const track = e.currentTarget.parentElement!
    const scroll = track.closest<HTMLElement>('.st-scroll')!
    function update() {
      if (!d || drag.current !== d) return
      const { left, right } = scroll.getBoundingClientRect()
      const edge = Math.min(0, d.x - left - 36) + Math.max(0, d.x - right + 36)
      if (edge) scroll.scrollLeft += Math.max(-16, Math.min(16, edge / 3))
      const to = destination(track, d.x)
      setDrop((old) => (old?.to === to ? old : { from: d.from, to }))
      d.frame = requestAnimationFrame(update)
    }
    update()
  }
  const hint = t('studio.editor.dragOrUseAltLeftRight')
  const target = drop && p.scenes[drop.to]
  const track = (
    <div className="st-scene-track">
      {p.scenes.map((s, i) => {
        const movable = enabled && i < count
        return (
          <button
            key={i}
            style={{ left: (100 * s.start) / p.totalSecs + '%', width: (100 * (s.end - s.start)) / p.totalSecs + '%' }}
            aria-current={s.start <= at && at < s.end}
            data-movable={movable}
            data-dragging={drop?.from === i}
            title={
              movable ? hint : p.pending.length ? t('studio.editor.reviewPendingProposalsBeforeReordering') : undefined
            }
            aria-keyshortcuts={movable ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
            onKeyDown={(e) => {
              if (!movable || !e.altKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
              e.preventDefault()
              const to = i + (e.key === 'ArrowLeft' ? -1 : 1)
              if (!e.repeat && to >= 0 && to < count) {
                move(i, to)
                e.currentTarget.parentElement?.querySelectorAll('button')[to]?.focus()
              }
            }}
            onPointerDown={(e) => {
              if (drag.current || e.button !== 0 || !e.isPrimary) return
              suppressClick.current = false
              if (!movable) return
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { id: e.pointerId, from: i, start: e.clientX, x: e.clientX, frame: 0, active: false }
            }}
            onPointerMove={pointerMove}
            onPointerUp={(e) => {
              const d = drag.current
              if (!d || d.id !== e.pointerId) return
              cancel()
              if (!d.active || !movable) return
              const to = destination(e.currentTarget.parentElement!, e.clientX)
              if (i !== to) move(i, to)
            }}
            onLostPointerCapture={(e) => {
              if (drag.current?.id === e.pointerId) cancel()
            }}
            onPointerCancel={(e) => {
              if (drag.current?.id === e.pointerId) cancel()
            }}
            onClick={(e) => {
              if (!e.detail || !suppressClick.current) seek(s.start)
            }}
          >
            {i + 1} · {sceneName(s.kind)}
          </button>
        )
      })}
      {drop && target && drop.from !== drop.to && (
        <span
          aria-hidden="true"
          className="st-drop"
          style={{ left: (100 * (drop.from < drop.to ? target.end : target.start)) / p.totalSecs + '%' }}
        />
      )}
    </div>
  )
  return { track, enabled, drop }
}

export function Timeline(props: TimelineProps) {
  const { project: p, at, seek } = props
  function scrub(e: React.PointerEvent<HTMLDivElement>) {
    const { left, width } = e.currentTarget.getBoundingClientRect()
    seek(Math.max(0, Math.min(1, (e.clientX - left) / width)) * p.totalSecs)
  }
  const { track, enabled, drop } = useSceneTrack(props)
  const scroller = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const tickSeconds = Math.max(1, Math.ceil(p.totalSecs / (6 * zoom)))
  const tickWidth = (100 * tickSeconds) / Math.max(p.totalSecs, tickSeconds) + '%'
  const { following, follow } = props
  const followTime = following?.at
  useEffect(() => {
    const el = scroller.current
    if (el && followTime !== undefined) el.scrollLeft = (followTime / p.totalSecs) * el.scrollWidth - el.clientWidth / 2
  }, [followTime, following?.actor, p.totalSecs, zoom])
  const { t } = useI18n()

  const pct = (s: number) => (100 * s) / p.totalSecs + '%'
  const pos = (s: { start: number; end: number }) => ({ left: pct(s.start), width: pct(s.end - s.start) })

  return (
    <section className="st-timeline" aria-label={t('studio.editor.timeline')}>
      <AgentBar p={p} following={following} follow={follow ?? ((c) => seek(c.at))} clock={clock} />
      <div className="st-labels">
        <div>
          <button aria-label={t('studio.editor.zoomOut')} disabled={zoom === 1} onClick={() => setZoom(zoom / 2)}>
            −
          </button>
          <button aria-label={t('studio.editor.zoomIn')} disabled={zoom >= 8} onClick={() => setZoom(zoom * 2)}>
            +
          </button>
        </div>
        <div className="st-order-label">
          {drop ? (
            <strong>
              {drop.from + 1} → {drop.to + 1}
            </strong>
          ) : (
            <>
              {t('studio.editor.video')}
              {enabled && <span aria-hidden="true">↔</span>}
            </>
          )}
        </div>
        <div>{t('studio.editor.narration')}</div>
        <div>{t('studio.editor.proposals')}</div>
      </div>
      <div ref={scroller} className="st-scroll">
        <div className="st-tracks" style={{ width: 100 * zoom + '%', backgroundSize: tickWidth + ' 100%' }}>
          <div
            className="st-ruler"
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              e.currentTarget.querySelector('input')?.focus({ preventScroll: true })
              scrub(e)
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) scrub(e)
            }}
          >
            {Array.from({ length: Math.max(1, Math.floor(p.totalSecs / tickSeconds)) }, (_, i) => (
              <small key={i} style={{ width: tickWidth }}>
                {clock(tickSeconds * i).split('.')[0]}
              </small>
            ))}
            <input
              type="range"
              aria-label={t('studio.editor.playhead')}
              min="0"
              max={p.totalSecs}
              step="any"
              value={at}
              onChange={(e) => seek(+e.target.value)}
            />
          </div>
          {track}
          <div>
            {p.lines.map((l, i) => (
              <button
                key={l.id}
                title={l.narration}
                style={pos(l)}
                aria-current={l.start <= at && at < l.end}
                onClick={() => seek(l.start)}
              >
                {l.peaks && <Waveform peaks={l.peaks} db={level(p, i, following)} />}
                {l.id} · {l.narration}
              </button>
            ))}
          </div>
          <div>
            {p.pending.map(({ id, edit: e, actor }) => {
              const span = (e.target === 'scene' ? p.scenes : p.lines)[e.index]!
              return (
                <button key={id} title={actor + ' · ' + e.field} style={pos(span)} onClick={() => seek(span.start)}>
                  {actor}
                </button>
              )
            })}
          </div>
          <i style={{ left: pct(at) }} />
          <LivePointers p={p} following={following} />
        </div>
      </div>
    </section>
  )
}
