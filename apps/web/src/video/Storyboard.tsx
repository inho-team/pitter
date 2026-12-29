import { useEffect, useState, useRef } from 'react'
import { useI18n } from '../i18n/index.js'
import { loadBoard, saveNotes, type Review } from './review.js'

declare global {
  interface Window {
    showDirectoryPicker?: (options: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>
  }
}

export function Storyboard({ active, readOnly = false }: { active: boolean; readOnly?: boolean }) {
  const { t } = useI18n()
  const [board, setBoard] = useState<Review>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [status, setStatus] = useState<'dirty' | 'saved'>()
  const root = useRef<HTMLDivElement>(null)
  const urls = board?.urls
  useEffect(() => () => urls?.forEach((url) => URL.revokeObjectURL(url)), [urls])
  useEffect(() => {
    if (!active) root.current?.querySelectorAll('audio').forEach((a) => a.pause())
  }, [active])
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(false)
    try {
      await action()
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(true)
    } finally {
      setBusy(false)
    }
  }
  async function open(file?: File) {
    const input = file ?? (await window.showDirectoryPicker?.({ mode: 'readwrite' }))
    if (!input) return
    setBoard(await loadBoard(input))
    setStatus(undefined)
  }
  const reviewed = board?.notes.filter((n) => n.reviewed).length
  return (
    <div ref={root}>
      <div className="story-controls">
        <h2 className="video-h">{t('video.board')}</h2>
        {!readOnly && window.showDirectoryPicker ? (
          <button
            className="ui-btn video-ghost"
            disabled={busy || status === 'dirty'}
            onClick={() => run(() => open())}
          >
            {t('video.openBoard')}
          </button>
        ) : (
          <label>
            {t('video.readBoard')}
            <input
              type="file"
              accept=".json"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void run(() => open(f))
              }}
            />
          </label>
        )}
        {!readOnly && board?.directory && (
          <>
            <button
              className="ui-btn primary"
              disabled={busy || status !== 'dirty'}
              onClick={() =>
                run(async () => {
                  await saveNotes(board)
                  setStatus('saved')
                })
              }
            >
              {t('video.saveBoard')}
            </button>
            <span role="status">
              {reviewed} / {board.notes.length} {t('video.reviewed')} {status && t(`video.${status}`)}{' '}
              {status !== 'dirty' && reviewed === board.notes.length && t('video.complete')}
            </span>
          </>
        )}
      </div>
      {error && <p role="alert">{t('video.boardError')}</p>}
      <div className="story-cards">
        {board?.notes.map((entry, i) => {
          const card = board.manifest.cards[i]!
          const media = !readOnly && board.media[i]
          function change(patch: Partial<typeof entry>) {
            setBoard(
              (current) =>
                current && { ...current, notes: current.notes.map((n) => (n.index === i ? { ...n, ...patch } : n)) },
            )
            setStatus('dirty')
          }
          return (
            <article key={i}>
              <strong>
                {i + 1} · {card.kind} · {card.start.toFixed(2)}–{card.end.toFixed(2)} s
              </strong>
              {media && <img loading="lazy" alt={card.kind} src={entry.candidate ? media.candidate : media.still} />}
              <div>{card.captions.join(' ')}</div>
              {media && (
                <>
                  <audio controls preload="none" src={media.audio} />
                  {media.candidate && (
                    <label>
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={entry.candidate}
                        onChange={(e) => change({ candidate: e.target.checked, reviewed: false })}
                      />
                      {t('video.alternate')}
                    </label>
                  )}
                  <textarea
                    disabled={busy}
                    aria-label={t('video.note')}
                    placeholder={t('video.note')}
                    value={entry.note}
                    onChange={(e) => change({ note: e.target.value, reviewed: false })}
                  />
                  <label>
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={entry.reviewed}
                      onChange={(e) => change({ reviewed: e.target.checked })}
                    />
                    {t('video.reviewed')}
                  </label>
                </>
              )}
            </article>
          )
        })}
      </div>
    </div>
  )
}
