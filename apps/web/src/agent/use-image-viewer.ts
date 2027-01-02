import { dismissAfterExit } from '../theme/exit.js'
import { useNoteHistory } from './use-note-history.js'
import type { Edit } from './ImageNotesPanel.js'
import { useImageZoom } from './use-image-zoom.js'
import type { Gallery } from './image-gallery.js'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { useI18n } from '../i18n/index.js'
import { drawNotes, markFromDrag, moveMark, notesText, type Note, type Mark } from './image-notes.js'

type Point = { x: number; y: number }
export type ImageViewerProps = {
  gallery: Gallery
  offset: number
  onClose(): void
  onSave(blob: Blob, notes: string, name: string): string | undefined
}

export function useImageViewer({ gallery, offset, onClose, onSave }: ImageViewerProps) {
  const [index, setIndex] = useState(gallery.index)
  const { name, src } = gallery.images[index]!
  const count = gallery.images.length
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const photo = useRef<HTMLImageElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [space, setSpace] = useState({ width: 0, height: 0 })
  const [dock, setDock] = useState<{ space: typeof space; top: number }>()
  const [annotating, setAnnotating] = useState(false)
  const [visible, setVisible] = useState(true)
  const { notes, setNotes, canUndo, restore: restoreNotes, reset: resetHistory } = useNoteHistory()
  const [edit, setEdit] = useState<Edit>()
  const [pending, setPending] = useState<{ mark: Mark; index: number }>()
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [saving, setSaving] = useState(false)
  const drag = useRef<{ id: number; start: Point; index?: number; mark?: Mark } | undefined>(undefined)
  const pan = useRef<{ id: number; x: number; y: number; start: Point; moved: boolean } | undefined>(undefined)
  const locked = useRef(false)
  const target = useRef(onSave)
  useLayoutEffect(() => {
    target.current = onSave
  }, [onSave])
  const panel = annotating && visible
  const tooLarge = size.width * size.height > 33000000
  const fit = Math.min(1, space.width / (size.width || 1), space.height / (size.height || 1))
  const { zoom, change: zoomBy, reset: resetZoom } = useImageZoom(stage, photo, fit)
  const width = size.width * fit * zoom,
    height = size.height * fit * zoom
  const inset = Math.max(0, (space.height - height) / 2)
  const numbered = (items: Note[]) => items.map((n, i) => ({ ...n, number: offset + i + 1 }))
  const active = useViewerDialog(dialog, stage, setSpace)
  useEffect(() => {
    if (edit?.index !== undefined && panel) editor.current?.focus()
  }, [edit?.index, panel])
  const cancelEdit = () => {
    setEdit(undefined)
    setConfirm(false)
    setError('')
  }
  const restore = (redo = false) => {
    if (!restoreNotes(redo)) return
    cancelEdit()
    setVisible(true)
  }
  const saveEdit = () => {
    if (!edit?.text.trim()) return
    const next = notes.slice()
    next[edit.index] = { mark: edit.mark, text: edit.text.trim(), number: offset + edit.index + 1 }
    setNotes(next)
    cancelEdit()
    stage.current?.focus({ preventScroll: true })
  }
  const finish = async () => {
    if (locked.current) return
    if (edit) {
      if (
        edit.text.trim() &&
        (edit.text !== notes[edit.index]?.text || JSON.stringify(edit.mark) !== JSON.stringify(notes[edit.index]?.mark))
      ) {
        setVisible(true)
        setConfirm(true)
        return
      }
      cancelEdit()
    }
    if (!notes.length) {
      dismissAfterExit(dialog.current, onClose)
      return
    }
    if (!photo.current) return
    locked.current = true
    setSaving(true)
    setError('')
    try {
      const blob = await drawNotes(photo.current, size, notes)
      if (!active.current) return
      const failed = target.current(blob, notesText(name, notes), name)
      if (failed) setError(failed)
      else onClose()
    } catch {
      setError(t('notes.failed'))
    } finally {
      locked.current = false
      if (active.current) setSaving(false)
    }
  }
  const blocked = !!(notes.length || edit || pending || saving)
  const step = (delta: number) => {
    if (blocked || drag.current || pan.current || index + delta < 0 || index + delta >= count) return
    // Moving to an image with the same address does not rerun the earlier note or inherit its zoom level.
    resetHistory()
    setError('')
    setSize({ width: 0, height: 0 })
    resetZoom()
    setIndex(index + delta)
  }
  const remove = (index: number) => {
    setNotes(numbered(notes.filter((_, i) => i !== index)))
    if (edit?.index === index) cancelEdit()
    else if (edit && edit.index > index) setEdit({ ...edit, index: edit.index - 1 })
  }
  const select = (index: number) => {
    if (edit && edit.index !== index && edit.text.trim()) {
      setVisible(true)
      setConfirm(true)
      return
    }
    if (edit?.index === index) {
      editor.current?.focus()
      return
    }
    const n = notes[index]!
    setVisible(true)
    setEdit({ index, text: n.text, mark: n.mark })
  }
  const marks = notes.map((n) => n.mark)
  if (edit) marks[edit.index] = edit.mark
  if (pending) marks[pending.index] = pending.mark
  const copy = async () => {
    try {
      if (notes.length) await navigator.clipboard.writeText(notesText(name, notes, true))
      else if (photo.current)
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': drawNotes(photo.current, size, []) })])
      setError('')
    } catch {
      setError(t('notes.copyFailed'))
    }
  }
  return {
    index,
    name,
    src,
    count,
    dialog,
    photo,
    stage,
    editor,
    setSize,
    space,
    dock,
    setDock,
    annotating,
    setAnnotating,
    visible,
    setVisible,
    notes,
    setNotes,
    canUndo,
    edit,
    setEdit,
    pending,
    setPending,
    error,
    setError,
    confirm,
    setConfirm,
    saving,
    drag,
    pan,

    panel,
    tooLarge,
    fit,
    zoom,
    zoomBy,
    resetZoom,
    width,
    height,
    inset,
    cancelEdit,
    restore,
    saveEdit,
    finish,
    blocked,
    step,
    remove,
    select,
    marks,
    copy,
    offset,
  }
}

export type Viewer = ReturnType<typeof useImageViewer>
export function imageInteractions(viewer: Viewer) {
  const {
    stage,
    drag,
    pan,
    saving,
    annotating,
    notes,
    edit,
    setConfirm,
    setVisible,
    cancelEdit,
    zoomBy,
    setPending,
    setEdit,
    zoom,
    count,
    step,
    width,
    tooLarge,
    setAnnotating,
    visible,
  } = viewer
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }
  const beginPan = (e: PointerEvent<HTMLDivElement>) => {
    const scroller = stage.current
    if (!scroller) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pan.current = {
      id: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      moved: e.altKey,
      x: e.clientX + scroller.scrollLeft,
      y: e.clientY + scroller.scrollTop,
    }
  }
  const start = (e: PointerEvent<HTMLDivElement>) => {
    if (saving || e.button !== 0 || drag.current || !e.isPrimary) return
    if (!annotating || e.altKey) {
      beginPan(e)
      return
    }
    const hit = (e.target as Element).closest<HTMLElement>('[data-mark]')
    const index = hit ? Number(hit.dataset.mark) : notes.length
    if (edit && (!hit || edit.index !== index) && edit.text.trim()) {
      setConfirm(true)
      setVisible(true)
      return
    }
    if (edit && !hit && !edit.text.trim()) cancelEdit()
    e.currentTarget.setPointerCapture(e.pointerId)
    const mark = hit ? (edit?.index === index ? edit.mark : notes[index]?.mark) : undefined
    drag.current = { id: e.pointerId, start: point(e), ...(mark ? { index, mark } : {}) }
  }
  const change = (e: PointerEvent<HTMLDivElement>, end = false) => {
    const move = pan.current
    if (move && move.id === e.pointerId) {
      if (Math.hypot(e.clientX - move.start.x, e.clientY - move.start.y) >= 4) move.moved = true
      if (move.moved && e.pointerType !== 'touch') stage.current?.scrollTo(move.x - e.clientX, move.y - e.clientY)
      if (end) {
        pan.current = undefined
        if (!move.moved) zoomBy(null, move.start)
      }
      return
    }
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const at = point(e)
    const mark = d.mark ? moveMark(d.mark, at.x - d.start.x, at.y - d.start.y) : markFromDrag(d.start, at)
    if (!end) {
      setPending({ mark, index: d.index ?? notes.length })
      return
    }
    drag.current = undefined
    setPending(undefined)
    setVisible(true)
    setConfirm(false)
    const index = d.index ?? notes.length
    setEdit({ index, mark, text: edit?.index === index ? edit.text : (notes[index]?.text ?? '') })
  }
  const navigate = (e: React.KeyboardEvent) => {
    if (e.key.startsWith('Arrow') && zoom !== 1) {
      e.preventDefault()
      const step = e.shiftKey ? 300 : 60
      stage.current?.scrollBy(
        e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
        e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0,
      )
    } else if (count > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault()
      step(e.key === 'ArrowLeft' ? -1 : 1)
    }
  }
  const toggleNotes = (e: React.KeyboardEvent) => {
    if (!e.shiftKey && e.key.toLowerCase() === 'c' && width && !tooLarge) {
      e.preventDefault()
      setAnnotating(true)
      setVisible(true)
      stage.current?.focus()
    }
    if (e.shiftKey && e.key.toLowerCase() === 'c' && annotating) {
      e.preventDefault()
      setVisible(!visible)
    }
  }
  return {
    start,
    change,
    navigate,
    toggleNotes,
    release: () => {
      pan.current = undefined
      drag.current = undefined
      setPending(undefined)
    },
  }
}

function useViewerDialog(
  dialog: React.RefObject<HTMLDialogElement | null>,
  stage: React.RefObject<HTMLDivElement | null>,
  setSpace: (size: { width: number; height: number }) => void,
) {
  const active = useRef(true)
  useLayoutEffect(() => {
    const d = dialog.current!
    active.current = true
    const origin = document.activeElement
    d.showModal()
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSpace({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(stage.current!)
    return () => {
      active.current = false
      observer.disconnect()
      d.close()
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus()
    }
  }, [dialog, stage, setSpace])
  return active
}
