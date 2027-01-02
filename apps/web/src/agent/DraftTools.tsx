import './draft-tools.css'
import { Archive, Hand, Paperclip, Plus } from 'lucide-react'
import { CompareModels } from './CompareModels.js'
import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { InfoTip } from '../theme/InfoTip.js'
import { isMode } from './PermissionMenu.js'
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

export function DraftTools({ model, attach }: { model: ComposerModel; attach?: () => void }) {
  const { t, p, sending } = model
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useMenuDismiss(root, menu, setMenu)
  const permission = phonePermission(p)
  return (
    <div className="draft-tools" ref={root}>
      <button
        type="button"
        className="draft-plus"
        aria-label={t('agent.add')}
        title={t('agent.add')}
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
      >
        <Plus size={16} />
      </button>
      {/* The buttons stay mounted while the menu is closed, because their dialogs and panels belong to them. */}
      <div
        className="draft-menu"
        role={menu ? 'group' : undefined}
        aria-label={menu ? t('agent.add') : undefined}
        data-open={menu || undefined}
        onClick={(e) => {
          if (menu && (e.target as Element).closest('button')) setMenu(false)
        }}
      >
        {attach && (
          <button type="button" className="ui-btn" disabled={sending} onClick={attach}>
            <Paperclip size={16} aria-hidden="true" />
            {t('agent.attachFiles')}
          </button>
        )}
        <button type="button" className="ui-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Archive size={16} aria-hidden="true" />
          {t('stash.title')}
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
        {permission && (
          <button
            type="button"
            className="ui-btn"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={p.onPermissionClick}
          >
            <Hand size={16} aria-hidden="true" />
            {permission.mode ? `${t('agent.permissions')} · ${t(`perm.${permission.mode}`)}` : t('agent.permissions')}
          </button>
        )}
        {menu && <small>{t(pickerHint(p))}</small>}
        {menu && p.compact && p.contextPercent !== undefined && (
          <small>{t('agent.context', { percent: Math.round(p.contextPercent) })}</small>
        )}
      </div>
      {permission && p.permissionMenu}
      {open && <Stash model={model} close={() => setOpen(false)} />}
    </div>
  )
}

/** What @ and / find in this chat. */
function pickerHint(p: ComposerModel['p']) {
  const commands = p.commands || p.builtins?.length
  if (p.people?.length) return commands ? 'agent.fullPicks' : 'agent.skillPicks'
  return commands ? 'agent.fileCommandPicks' : 'agent.fileSkillPicks'
}

/** On a phone the permission is in the menu. Full access stays on the bar, where it cannot be missed. */
function phonePermission(p: ComposerModel['p']) {
  if (!p.compact || !p.onPermissionClick || p.terminalDraft) return undefined
  const mode = isMode(p.permission) ? p.permission : undefined
  return mode === 'full-access' ? undefined : { mode }
}

function useMenuDismiss(root: RefObject<HTMLDivElement | null>, open: boolean, setOpen: (open: boolean) => void) {
  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLElement>('.draft-menu button:enabled')?.focus({ preventScroll: true })
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
      root.current?.querySelector('button')?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [root, open, setOpen])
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
    if (!name.trim()) return t('stash.needName')
  }
  const hint = saveHint()
  return (
    <div className="draft-panel">
      <div role={rows.length ? undefined : 'status'}>
        <span>{rows.length ? t('stash.title') : t('stash.empty')}</span> <InfoTip text={t('stash.hint')} />
      </div>
      {hasDraft && (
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
      )}
      {hasDraft && (
        <div id={hintId} role="status">
          {hint}
        </div>
      )}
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
