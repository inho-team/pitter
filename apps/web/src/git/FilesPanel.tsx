import { EmptyState } from '../chrome/EmptyState.js'
import type { FileEntry, GitChange } from '@pitter/protocol'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject, type KeyboardEvent } from 'react'
import type { PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'
import { useKept } from './kept.js'
import { useI18n } from '../i18n/index.js'
import { DotsIcon, ChevronDown } from '../theme/icons.js'
import { useLongPress } from '../theme/long-press.js'
import { STATUS_COLOR } from './ChangeRow.js'
import { indentStep, splitName, treeRows, treeStatus } from './file-tree.js'
import { FileTypeIcon } from './FileTypeIcon.js'
import { FILE_DRAG } from './file-drag.js'
import { GIT_POLL_MS } from './useGit.js'
import { useIgnored } from './useIgnored.js'

/** Hidden items: the worktree's .git (file or folder). */
const HIDDEN = new Set(['.git'])
const sortEntries = (list: FileEntry[]) =>
  list.filter((e) => !HIDDEN.has(e.name)).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))

const NONE: ReadonlySet<string> = new Set()

/** The number of extra rows drawn above and below the visible range. */
const OVERSCAN = 12
const COARSE = '(pointer: coarse)'

/**
 * The file tree. Folders are read when expanded, and only visible rows are drawn.
 * Up and down arrows move; right and left expand and collapse. Only one row is in the Tab order.
 */
type FilesProps = {
  client: PitterClient
  worktree: WorktreeRef | undefined
  changes: GitChange[]
  notify(e: unknown): void
  onFolder?(path: string): void
  onOpen(path: string): void
  onPreview?(path: string): void
  /** Rereads when it changes (after creating or deleting here). */
  rev?: number
  poll?: boolean
  folders?: [ReadonlySet<string>, (next: ReadonlySet<string>) => void]
  showHidden?: boolean
  /** It is a git repository, so ignored items can be queried. */
  git?: boolean
  showIgnored?: boolean
  /** The file being viewed. Only marked in the tree; does not scroll to it by itself. */
  current?: string | undefined
  created?: string | undefined
  onRevealed?(): void
  /** The row's context menu. Without it, there is no menu. */
  onMenu?: ((path: string, folder: boolean, x: number, y: number, keyboard?: boolean) => void) | undefined
}

/** Builds a new tree when the worktree changes (late answers for the previous worktree go to the removed tree and are dropped). */
export function FilesPanel(p: FilesProps) {
  const { t } = useI18n()
  if (!p.worktree) return <div style={{ padding: 24, fontSize: 12, color: 'var(--muted)' }}>{t('git.noWorktree')}</div>
  return <FilesTree key={`${p.worktree.hostId}\u0000${p.worktree.worktreeId}`} {...p} worktree={p.worktree} />
}

// Drop deleted folders only when their parent was read successfully.
function pruneFolders(
  dirs: Record<string, FileEntry[]>,
  open: ReadonlySet<string>,
  setOpen: (next: ReadonlySet<string>) => void,
) {
  const remaining = new Set(open)
  for (const path of open) {
    const slash = path.lastIndexOf('/')
    const parent = dirs[path.slice(0, Math.max(0, slash))]
    if (parent && !parent.some((entry) => entry.dir && entry.name === path.slice(slash + 1))) {
      for (const child of remaining) if (child === path || child.startsWith(path + '/')) remaining.delete(child)
    }
  }
  if (remaining.size !== open.size) setOpen(remaining)
  return remaining
}

function useDirectories(p: FilesProps & { worktree: WorktreeRef }, viewport: RefObject<HTMLDivElement | null>) {
  const [dirs, setDirs] = useState<Record<string, FileEntry[]>>({})
  const own = useKept<ReadonlySet<string>>(p.client, p.worktree, 'folders', NONE)
  const [open, setOpen] = p.folders ?? own
  const [loaded, setLoaded] = useState(false)
  const openRef = useRef(open)
  const generation = useRef(0)
  const requests = useRef(new Map<string, number>())
  const pending = useRef(0)
  const snapshot = useRef(dirs)
  const lastError = useRef<string | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    snapshot.current = dirs
    openRef.current = open
  })
  const { client, worktree, notify, poll: polling } = p
  // When the change list changes (new files and so on), rereads the root and expanded folders. Folders that are gone drop out.
  const changesKey = `${p.rev ?? 0}\n${p.changes.map((c) => `${c.status}:${c.path}`).join('\n')}`
  useEffect(() => {
    let live = true
    const epoch = ++generation.current
    let busy = false
    const read = async (poll: boolean) => {
      if (busy || (poll && (pending.current || document.hidden || !viewport.current?.offsetParent))) return
      busy = true
      const folders = new Set(openRef.current)
      const paths = ['', ...folders]
      const results = await Promise.allSettled(
        paths.map((d) => client.files.list(worktree.hostId, worktree.worktreeId, d)),
      )
      busy = false
      if (!live) return
      const report = (failure?: PromiseRejectedResult) => {
        const message = failure && String(failure.reason)
        if (failure && lastError.current !== message) notify(failure.reason)
        lastError.current = message
      }
      const old = snapshot.current
      const root = results[0]!
      if (root.status === 'rejected') {
        if (!old['']) setFailed(true)
        report(root)
        return
      }
      const next: Record<string, FileEntry[]> = {}
      results.forEach((r, i) => {
        const path = paths[i]!
        if (r.status === 'fulfilled') next[path] = sortEntries(r.value)
        else if (old[path]) next[path] = old[path]
      })
      for (const path of openRef.current) if (!folders.has(path) && old[path]) next[path] = old[path]
      const remaining = pruneFolders(next, openRef.current, setOpen)
      report(results.find((r, i): r is PromiseRejectedResult => r.status === 'rejected' && remaining.has(paths[i]!)))
      if (poll && JSON.stringify(old) === JSON.stringify(next)) return
      setFailed(false)
      setDirs(next)
      setLoaded(true)
    }
    void read(false)
    const timer = polling ? setInterval(() => void read(true), GIT_POLL_MS) : undefined
    return () => {
      clearInterval(timer)
      generation.current = epoch + 1
      live = false
    }
  }, [client, worktree.hostId, worktree.worktreeId, changesKey, notify, viewport, polling, setOpen])

  const toggle = (path: string) => {
    const next = new Set(open)
    if (next.has(path)) next.delete(path)
    else {
      next.add(path)
      const current = generation.current
      const seq = (requests.current.get(path) ?? 0) + 1
      requests.current.set(path, seq)
      if (!dirs[path]) {
        pending.current++
        client.files
          .list(worktree.hostId, worktree.worktreeId, path)
          .then((list) => {
            if (generation.current === current && requests.current.get(path) === seq)
              setDirs((d) => ({ ...d, [path]: sortEntries(list) }))
          })
          .catch((e) => {
            if (generation.current === current && requests.current.get(path) === seq) notify(e)
          })
          .finally(() => {
            pending.current--
          })
      }
    }
    setOpen(next)
  }
  return { dirs, open, loaded, failed, toggle }
}

function entryColor(status: keyof typeof STATUS_COLOR | undefined, ignored: boolean | undefined, folder: boolean) {
  if (status) return STATUS_COLOR[status]
  if (ignored) return 'var(--muted)'
  return folder ? 'var(--text3)' : 'var(--text4)'
}

function hasModifier(e: KeyboardEvent<HTMLElement>) {
  return e.metaKey || e.ctrlKey || e.altKey
}

function FilesTree(p: FilesProps & { worktree: WorktreeRef }) {
  const {
    t,
    failed,
    loaded,
    menu,
    open,
    viewport,
    scroll,
    saveScroll,
    worktree,
    onMenu,
    rows,
    statusOf,
    size,
    rowHeight,
    setCursor,
    toggle,
    at,
    onKeyDown,
  } = useFilesTree(p)
  if (failed)
    return (
      <div ref={viewport} role="alert" style={{ padding: 16 }}>
        {t('panel.readError')}
      </div>
    )
  if (!loaded) return <EmptyState loading>{t('git.loading')}</EmptyState>
  const step = indentStep(
    size.width,
    rows.reduce((n, r) => Math.max(n, r.depth), 0),
  )
  const first = Math.max(0, Math.floor(scroll / rowHeight) - OVERSCAN)
  const last = Math.ceil((scroll + (size.height || 800)) / rowHeight) + OVERSCAN
  const outsideWindow = (i: number) => (i < first || i > last) && i !== at
  return (
    <div
      ref={viewport}
      onScroll={(e) => saveScroll(e.currentTarget.scrollTop)}
      style={{ overflowY: 'auto', minHeight: 0, padding: '4px 8px 20px' }}
    >
      <div
        role="tree"
        aria-label={t('right.files')}
        style={{ position: 'relative', height: rows.length * rowHeight, minWidth: 0 }}
      >
        {rows.map((r, i) => {
          if (outsideWindow(i)) return null
          const { path, entry: e, depth } = r
          const status = r.ignored ? undefined : statusOf.get(path)
          const [stem, tail] = splitName(e.name)
          return (
            <div
              key={path}
              className="row"
              role="none"
              style={{
                position: 'absolute',
                top: i * rowHeight,
                left: 0,
                right: 0,
                height: rowHeight,
                display: 'flex',
                alignItems: 'center',
                borderRadius: 5,
                ...(path === p.current && { background: 'var(--active)' }),
              }}
              {...(onMenu && { 'data-path': path, ...(e.dir && { 'data-folder': '' }), ...menu })}
            >
              {depth > 0 && (
                <span
                  aria-hidden
                  style={{
                    position: 'absolute',
                    left: 12,
                    width: depth * step,
                    height: '100%',
                    pointerEvents: 'none',
                    background: `repeating-linear-gradient(to right, var(--line2) 0 1px, transparent 1px ${step}px)`,
                  }}
                />
              )}
              <button
                data-file-row={path}
                role="treeitem"
                aria-level={depth + 1}
                aria-expanded={e.dir ? open.has(path) : undefined}
                aria-selected={path === p.current}
                draggable={!e.dir}
                onDragStart={(ev) => {
                  const { hostId, worktreeId } = worktree
                  ev.dataTransfer.effectAllowed = 'copy'
                  ev.dataTransfer.setData(FILE_DRAG, JSON.stringify({ hostId, worktreeId, path }))
                  ev.dataTransfer.setData('text/plain', path)
                }}
                tabIndex={i === at ? 0 : -1}
                title={r.ignored ? `${path} · ${t('files.ignored')}` : path}
                onFocus={() => setCursor(path)}
                onKeyDown={onKeyDown}
                onClick={(event) => {
                  setCursor(path)
                  if (e.dir) toggle(path)
                  else if (event.detail === 1 && p.onPreview) p.onPreview(path)
                  else p.onOpen(path)
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  height: '100%',
                  padding: `0 6px 0 ${6 + depth * step}px`,
                  outlineOffset: -2,
                  fontSize: 12.5,
                  textAlign: 'left',
                  color: entryColor(status, r.ignored, e.dir),
                }}
              >
                <span aria-hidden style={{ display: 'flex', color: 'var(--muted)', width: 12, flex: 'none' }}>
                  {e.dir && <ChevronDown size={11} style={{ transform: open.has(path) ? '' : 'rotate(-90deg)' }} />}
                </span>
                <FileTypeIcon entry={e} open={open.has(path)} ignored={r.ignored} />
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    whiteSpace: 'nowrap',
                    ...(r.ignored && { fontStyle: 'italic' }),
                  }}
                >
                  <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{stem}</span>
                  {tail && <span style={{ flex: 'none' }}>{tail}</span>}
                </span>
                {r.ignored && !r.inherited && (
                  <svg
                    role="img"
                    aria-label={t('files.ignored')}
                    width="11"
                    height="11"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    style={{ flex: 'none' }}
                  >
                    <path d="M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM3.8 3.8l8.4 8.4" />
                  </svg>
                )}
                {status && <span style={{ color: STATUS_COLOR[status] }}>{status}</span>}
              </button>
              {onMenu && (
                <button
                  className="hover-plus"
                  aria-label={t('files.menu', { name: e.name })}
                  title={t('files.menu', { name: e.name })}
                  tabIndex={i === at ? 0 : -1}
                  onClick={(ev) => {
                    const b = ev.currentTarget.getBoundingClientRect()
                    onMenu(path, e.dir, b.right, b.bottom)
                  }}
                  style={{
                    flex: 'none',
                    width: 24,
                    height: 24,
                    marginRight: 4,
                    borderRadius: 5,
                    color: 'var(--muted)',
                  }}
                >
                  <DotsIcon size={14} />
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function useFilesTree(p: FilesProps & { worktree: WorktreeRef }) {
  const { t } = useI18n()
  const { client, worktree, notify } = p
  const viewport = useRef<HTMLDivElement>(null)
  const { dirs, open, loaded, failed, toggle } = useDirectories(p, viewport)
  const [scroll, saveScroll] = useKept(p.client, p.worktree, 'fileScroll', 0)
  const { created, onRevealed } = p
  useEffect(() => {
    if (!loaded || !viewport.current) return
    viewport.current.scrollTop = scroll
  }, [loaded, scroll])
  const { onMenu } = p
  const menu = useLongPress((x, y, el) => onMenu?.(el.dataset.path!, 'folder' in el.dataset, x, y))

  const { ignored, unknown } = useIgnored(client, worktree, dirs, p.git === true, notify)
  const showHidden = p.showHidden !== false
  const showIgnored = p.showIgnored !== false
  const rows = useMemo(
    () => treeRows(dirs, { open, ignored, showHidden, showIgnored, unknown }),
    [dirs, open, ignored, showHidden, showIgnored, unknown],
  )
  const statusOf = useMemo(() => treeStatus(p.changes), [p.changes])
  const [size, setSize] = useState({ width: 300, height: 0 })
  useLayoutEffect(() => {
    const el = viewport.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [loaded, failed])
  // Phone screens do not pass folder state. Touch devices keep a height that a finger can press.
  const rowHeight = !p.folders ? 44 : typeof matchMedia === 'function' && matchMedia(COARSE).matches ? 36 : 26

  /** The row with the keyboard. Stays drawn even when scrolled off screen so focus is not lost. */
  const [cursor, setCursor] = useState<string>()
  const selected = cursor && rows.find((r) => r.path === cursor)
  const folder = selected ? (selected.entry.dir ? selected.path : selected.path.split('/').slice(0, -1).join('/')) : ''
  const { onFolder } = p
  useEffect(() => {
    onFolder?.(folder)
  }, [folder, onFolder])
  const focusNext = useRef(false)
  useEffect(() => {
    if (!focusNext.current) return
    focusNext.current = false
    viewport.current?.querySelector<HTMLElement>('[data-file-row][tabindex="0"]')?.focus({ preventScroll: true })
  }, [cursor])
  const show = (index: number) => {
    const el = viewport.current
    if (!el) return
    const top = index * rowHeight
    if (top < el.scrollTop) el.scrollTop = top
    else if (el.clientHeight && top + rowHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = top + rowHeight - el.clientHeight
  }
  const createdAt = created ? rows.findIndex((r) => r.path === created) : -1
  useEffect(() => {
    if (createdAt < 0) return
    show(createdAt)
    onRevealed?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- moves only once, when the created file appears in the tree.
  }, [createdAt, created])

  const moveTo = (index: number) => {
    const row = rows[index]
    if (!row) return
    focusNext.current = row.path !== cursor
    show(index)
    setCursor(row.path)
  }
  const at = Math.max(
    0,
    rows.findIndex((r) => r.path === cursor),
  )
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const row = rows[at]
    if (!row || hasModifier(e)) return
    const { path, entry } = row
    if (e.key === 'F10' && e.shiftKey && onMenu) {
      const b = e.currentTarget.getBoundingClientRect()
      onMenu(path, entry.dir, b.left + 24, b.bottom, true)
    } else if (e.shiftKey) return
    else if (e.key === 'ArrowDown') moveTo(at + 1)
    else if (e.key === 'ArrowUp') moveTo(at - 1)
    else if (e.key === 'Home') moveTo(0)
    else if (e.key === 'End') moveTo(rows.length - 1)
    else if (e.key === 'ArrowRight') {
      if (entry.dir && !open.has(path)) toggle(path)
      else if (entry.dir && rows[at + 1]?.path.startsWith(`${path}/`)) moveTo(at + 1)
    } else if (e.key === 'ArrowLeft') {
      if (entry.dir && open.has(path)) toggle(path)
      else moveTo(rows.findIndex((r) => r.path === path.slice(0, path.lastIndexOf('/'))))
    } else return
    e.preventDefault()
  }
  return {
    t,
    failed,
    loaded,
    menu,
    open,
    viewport,
    scroll,
    saveScroll,
    worktree,
    onMenu,
    rows,
    statusOf,
    size,
    rowHeight,
    setCursor,
    toggle,
    at,
    onKeyDown,
  }
}
