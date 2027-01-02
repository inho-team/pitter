import './draft-tools.css'
import { Archive } from 'lucide-react'
import { CompareModels } from './CompareModels.js'
import { useId, useState } from 'react'
import type { ComposerModel } from './use-composer.js'
import { promptText } from './image-references.js'

type Metadata = { path: string; size: number }
type Saved = { name: string; text: string; files: Metadata[] }
const key = 'pitter.stash.v1'
const max = 20

function valid(value: unknown): value is Saved {
  if (!value || typeof value !== 'object' || !('name' in value) || !('text' in value) || !('files' in value))
    return false
  return (
    typeof value.name === 'string' &&
    typeof value.text === 'string' &&
    Array.isArray(value.files) &&
    value.files.every((file) => typeof file?.path === 'string' && Number.isSafeInteger(file.size))
  )
}
function read() {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(data) && data.length <= max && data.every(valid)) return data
  } catch {
    /* Storage may be unavailable. */
  }
  return undefined
}
function describe(files: Metadata[]) {
  return files.map((f) => f.path + ' · ' + f.size + ' B').join(', ')
}

export function DraftTools({ model }: { model: ComposerModel }) {
  const { t, p } = model
  const [open, setOpen] = useState(false)
  return (
    <div className="draft-tools" style={{ fontSize: 12, minWidth: 0, paddingInline: 6 }}>
      <button
        aria-label={t('stash.title')}
        title={t('stash.title')}
        type="button"
        className="ui-btn small"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Archive className="draft-icon" size={17} aria-hidden="true" />
        <span className="draft-full">{t('stash.title')}</span>
        <span className="draft-short">{t('stash.short')}</span>
      </button>
      {p.compareStore && p.hostId && p.worktreeId && (
        <CompareModels
          store={p.compareStore}
          hostId={p.hostId}
          worktreeId={p.worktreeId}
          text={model.text.trim()}
          disabled={!model.ready || model.listening || !!model.reply || !!model.files.length}
        />
      )}
      {p.handoff}
      {model.input.usage}
      {open && <Stash model={model} close={() => setOpen(false)} />}
    </div>
  )
}

function Stash({ model, close }: { model: ComposerModel; close(): void }) {
  const { t, files, prompt, reply, hasDraft, sending, listening, p } = model
  const hintId = useId()
  const [name, setName] = useState('')
  const [rows, setRows] = useState(read)
  const blocked = sending || listening || !!p.busy
  const occupied = !!(prompt.text || files.length || reply)
  function write(next: Saved[]) {
    try {
      if (JSON.stringify(read()) === JSON.stringify(rows)) {
        localStorage.setItem(key, JSON.stringify(next))
        setRows(next)
        return true
      }
    } catch {
      /* Keep the original input on quota or permission errors. */
    }
    setRows(undefined)
    return false
  }
  function replace(text: string, attachments: Metadata[]) {
    model.setPrompt({ text, marks: [] })
    model.setFiles([])
    model.setNote(attachments.length ? t('stash.files') + ' ' + describe(attachments) : undefined)
    p.onDraftInput?.()
    close()
    model.box.current?.focus()
  }
  if (!rows) return <div role="alert">{t('stash.error')}</div>
  function saveHint() {
    if (rows?.length === max) return t('stash.full')
    if (sending) return t('stash.sending')
    if (listening) return t('stash.listening')
    if (p.busy) return t('stash.busy')
    if (reply) return t('stash.reply')
    if (!hasDraft) return t('stash.needDraft')
    if (!name.trim()) return t('stash.needName')
  }
  const hint = saveHint()
  return (
    <div style={{ maxHeight: '30vh', overflowY: 'auto', padding: 6 }}>
      <div>{t('stash.hint')}</div>
      {!rows.length && <div role="status">{t('stash.empty')}</div>}
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        <input
          aria-label={t('stash.name')}
          placeholder={t('stash.name')}
          maxLength={80}
          value={name}
          style={{ minWidth: 0, maxWidth: '100%', boxSizing: 'border-box' }}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="button"
          className="ui-btn"
          disabled={!!hint}
          aria-describedby={hint ? hintId : undefined}
          onClick={() => {
            const entry = {
              name: name.trim(),
              text: promptText(prompt, []),
              files: files.map((f) => ({ path: f.webkitRelativePath || f.name, size: f.size })),
            }
            if (write([entry, ...rows])) replace('', [])
          }}
        >
          {t('stash.save')}
        </button>
      </div>
      <div id={hintId} role="status">
        {hint}
      </div>
      {occupied && !!rows.length && <div>{t('stash.occupied')}</div>}
      <ul style={{ padding: 0, listStyle: 'none' }}>
        {rows.map((row, i) => (
          <li key={i} style={{ overflowWrap: 'anywhere', paddingBlock: 4 }}>
            <strong>{row.name}</strong>
            <div>{row.text.slice(0, 120)}</div>
            <div>{describe(row.files)}</div>
            <button
              type="button"
              className="ui-btn"
              disabled={blocked || occupied}
              onClick={() => replace(row.text, row.files)}
            >
              {t('stash.restore')}
            </button>
            <button type="button" className="ui-btn" onClick={() => write(rows.filter((r) => r !== row))}>
              {t('stash.delete')}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
