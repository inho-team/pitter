import { useRef } from 'react'
import { ImageNotesPanel } from './ImageNotesPanel.js'
import { ImageNavigation, ImageExport } from './ImageTools.js'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { badgePoint, moveMark } from './image-notes.js'
import { useImageViewer, imageInteractions, type Viewer, type ImageViewerProps } from './use-image-viewer.js'
import './image-viewer.css'

function ViewerTools({ viewer }: { viewer: Viewer }) {
  const { t } = useI18n()
  const {
    setDock,
    space,
    dock,
    inset,
    count,
    index,
    blocked,
    step,
    zoom,
    fit,
    zoomBy,
    width,
    tooLarge,
    saving,
    annotating,
    setAnnotating,
    setVisible,
    visible,
    finish,
    panel,
    name,
    src,
    notes,
    copy,
  } = viewer
  return (
    <div
      className="media-tools"
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setDock({ space, top: e.currentTarget.offsetTop })
      }}
      onPointerLeave={() => setDock(undefined)}
      style={{ top: dock?.space === space ? dock.top : 'calc(100% + 15px - ' + inset + 'px)' }}
    >
      <ImageNavigation
        count={count}
        index={index}
        blocked={blocked}
        step={step}
        zoom={zoom}
        fit={fit}
        toggleZoom={() => zoomBy(null)}
      />
      <button
        type="button"
        disabled={!width || tooLarge || saving}
        title={tooLarge ? t('notes.large') : undefined}
        aria-pressed={annotating}
        onClick={() => {
          if (!annotating) {
            setAnnotating(true)
            setVisible(true)
          } else if (!visible) setVisible(true)
          else void finish()
        }}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M3 21V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H7Z" />
        </svg>
        {t(!annotating ? 'notes.annotate' : visible ? 'notes.done' : 'notes.show')}
        {panel && <kbd aria-hidden="true">Esc</kbd>}
      </button>
      <ImageExport name={name} src={src} disabled={!width || tooLarge} annotated={!!notes.length} copy={copy} />
    </div>
  )
}
function ImageStage({ viewer, interactions }: { viewer: Viewer; interactions: ReturnType<typeof imageInteractions> }) {
  const { t } = useI18n()
  const {
    width,
    annotating,
    finish,
    stage,
    name,
    saving,
    edit,
    photo,
    setEdit,
    notes,
    setVisible,
    height,
    zoom,
    index,
    src,
    setSize,
    setError,
    marks,
    pending,
    setNotes,
    offset,
    select,
  } = viewer
  const { start, change, release } = interactions
  const outside = useRef<{ x: number; y: number } | undefined>(undefined)
  return (
    <div
      className="media-stage"
      onPointerDown={(e) => {
        outside.current =
          e.target === e.currentTarget && e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : undefined
      }}
      onPointerUp={(e) => {
        const start = outside.current
        outside.current = undefined
        if (
          start &&
          e.target === e.currentTarget &&
          width &&
          !annotating &&
          Math.hypot(start.x - e.clientX, start.y - e.clientY) < 4
        )
          void finish()
      }}
      ref={stage}
      tabIndex={0}
      aria-label={name}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || !annotating || saving || edit || e.key !== 'Enter' || !width) return
        e.preventDefault()
        const a = e.currentTarget.getBoundingClientRect(),
          b = photo.current!.getBoundingClientRect()
        setEdit({
          index: notes.length,
          text: '',
          mark: { kind: 'pin', x: (a.x + a.width / 2 - b.x) / b.width, y: (a.y + a.height / 2 - b.y) / b.height },
        })
        setVisible(true)
      }}
    >
      <div
        className="media-image"
        data-draw={annotating || undefined}
        style={{ width, height, ...(!annotating ? { cursor: zoom === 1 ? 'zoom-in' : 'zoom-out' } : {}) }}
        onPointerDown={start}
        onPointerMove={(e) => change(e)}
        onPointerUp={(e) => change(e, true)}
        onLostPointerCapture={release}
      >
        <img
          key={index}
          src={src}
          ref={photo}
          alt={name}
          draggable={false}
          onLoad={(e) => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
          onError={() => setError(t('notes.failed'))}
        />
        {marks.map((m, i) => {
          const badge = badgePoint(m, width, height, 10)
          return (
            <button
              type="button"
              data-kind={m.kind}
              data-mark={i}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey || !e.key.startsWith('Arrow'))
                  return
                e.preventDefault()
                e.stopPropagation()
                if (pending || (edit && edit.index !== i)) return
                const amount = e.shiftKey ? 0.1 : 0.01
                const mark = moveMark(
                  m,
                  e.key === 'ArrowLeft' ? -amount : e.key === 'ArrowRight' ? amount : 0,
                  e.key === 'ArrowUp' ? -amount : e.key === 'ArrowDown' ? amount : 0,
                )
                if (edit) setEdit({ ...edit, mark })
                else setNotes(notes.map((note, at) => (at === i ? { ...note, mark } : note)))
              }}
              key={i}
              disabled={saving}
              aria-label={t('notes.edit', { number: i + offset + 1 })}
              onClick={(e) => {
                if (e.detail === 0 && notes[i]) select(i)
              }}
              style={
                m.kind === 'box'
                  ? { left: m.x * width, top: m.y * height, width: m.width * width, height: m.height * height }
                  : { left: badge.x, top: badge.y }
              }
            >
              <span
                style={m.kind === 'box' ? { left: badge.x - m.x * width - 1, top: badge.y - m.y * height - 1 } : {}}
              >
                {i + offset + 1}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function ImageViewer(props: ImageViewerProps) {
  const { t } = useI18n()
  const viewer = useImageViewer(props)
  const interactions = imageInteractions(viewer)
  const { navigate, toggleNotes } = interactions
  const {
    dialog,
    name,
    edit,
    confirm,
    setVisible,
    setConfirm,
    cancelEdit,
    finish,
    editor,
    saving,
    annotating,
    restore,
    resetZoom,
    zoomBy,
    notes,
    panel,
    inset,
    space,
    offset,
    canUndo,
    setNotes,
    select,
    remove,
    setEdit,
    saveEdit,
    error,
  } = viewer
  return createPortal(
    <dialog
      className="media-viewer"
      ref={dialog}
      aria-label={name}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onCancel={(e) => {
        e.preventDefault()
        if (edit) {
          if (edit.text.trim() && !confirm) {
            setVisible(true)
            setConfirm(true)
          } else if (!confirm) cancelEdit()
          else setConfirm(false)
        } else void finish()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing || e.keyCode === 229) {
          if (e.key === 'Escape') e.preventDefault()
          return
        }
        if (e.target === editor.current || saving) return
        if (annotating && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault()
          if (!edit) restore(e.shiftKey)
          return
        }
        if (!e.altKey && ['+', '=', '-', '0'].includes(e.key)) {
          e.preventDefault()
          if (e.key === '0') resetZoom()
          else zoomBy(e.key === '-' ? 0.8 : 1.25)
          return
        }
        if (e.metaKey || e.ctrlKey || e.altKey) return
        navigate(e)
        toggleNotes(e)
      }}
    >
      <header>
        <span>{name}</span>
        <button
          type="button"
          aria-label={t(notes.length ? 'notes.finish' : 'notes.close')}
          disabled={saving}
          onClick={() => void finish()}
        >
          <CloseIcon size={16} />
        </button>
      </header>
      <div className="media-layout" data-panel={panel || undefined}>
        <ImageStage viewer={viewer} interactions={interactions} />
        <ViewerTools viewer={viewer} />
        {panel && (
          <ImageNotesPanel
            inset={inset}
            height={space.height}
            notes={notes}
            offset={offset}
            canUndo={canUndo}
            saving={saving}
            edit={edit}
            editor={editor}
            confirm={confirm}
            restore={restore}
            clear={() => {
              setNotes([])
              cancelEdit()
            }}
            hide={() => setVisible(false)}
            select={select}
            remove={remove}
            setEdit={setEdit}
            cancelEdit={cancelEdit}
            saveEdit={saveEdit}
          />
        )}
      </div>
      {error && (
        <div role="alert" className="media-error">
          {error}
        </div>
      )}
    </dialog>,
    document.body,
  )
}
