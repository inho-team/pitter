import { errorMessage } from '../api/api-failure.js'
import { ArchiveReview } from './ArchiveReview.js'
import type { ReactNode } from 'react'
import {
  needsForce,
  type ChannelSnapshot,
  type HostSummary,
  type RemovalCheck,
  type TidyCandidate,
} from '@pitter/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { ApiFailure } from '../api/client.js'
import { refusedText } from '../api/daemon-failure.js'
import { unsaved } from '../api/drafts.js'
import { archiveCandidates, keyOf, type ArchiveCandidate } from './archive-candidates.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { sizeText } from '../chrome/MachineTools.js'
import '../chrome/machine-tools.css'
import { useMachine } from '../chrome/useMachine.js'
import { forgetWorkspace } from '../git/kept.js'
import { useI18n, serverText } from '../i18n/index.js'
import { BroomIcon } from '../theme/icons.js'
import { TidyResources, extraKey, type Extra } from './TidyResources.js'
import { Button, Frame } from './Frame.js'

/** To find candidates the device reads git for every worktree. Not asked often. */
const EVERY_MS = 30 * 60_000
const LATER = 'pitter.tidy.later'

type Item = TidyCandidate & { hostId: string; host: string }
type Row = {
  check?: RemovalCheck
  error?: string
  picked?: boolean
  suggested?: boolean
  result?: string
  done?: boolean
  pending?: boolean
  closedTabs?: number
}

const readLater = (): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(LATER) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** The cleanup button in the status bar. When newly merged worktrees appear, asks with a card and removes only those the user chooses. */
export function TidyTool({
  store,
  hosts,
  channels,
  children,
}: {
  store: PitterStore
  hosts: HostSummary[]
  channels?: ChannelSnapshot
  children?: (tool: ReactNode, notice: ReactNode) => ReactNode
}) {
  const { t } = useI18n()
  const tickets = usePitter(store, (s) => s.tickets)
  const runs = usePitter(store, (s) => s.runs)
  const trees = usePitter(store, (s) => s.trees)
  const archive = useMemo(
    () => archiveCandidates(hosts, { tickets, runs, trees }, channels),
    [hosts, tickets, runs, trees, channels],
  )
  const connected = hosts.filter((h) => h.state === 'connected')
  const ids = connected.map((h) => h.id)
  const { readings, read } = useMachine(ids, (id) => store.client.worktrees.merged(id), EVERY_MS)
  const resources = useMachine(ids, async (id) => store.client.worktrees.resources?.(id) ?? [], EVERY_MS)
  const extra = ids.flatMap((host) => (resources.readings[host]?.value ?? []).map((item) => ({ host, item })))
  const [open, setOpen] = useState<Item[]>()
  const [later, setLater] = useState(readLater)
  const items: Item[] = connected.flatMap((h) =>
    (readings[h.id]?.value ?? []).map((w) => ({ ...w, hostId: h.id, host: h.name })),
  )
  const errors = connected.flatMap((h) => {
    const error = readings[h.id]?.error ?? resources.readings[h.id]?.error
    return error ? [`${h.name}: ${error}`] : []
  })
  const merged = items.map(keyOf)
  const count = new Set([...merged, ...archive.keys()]).size + extra.length
  const keys = [...merged, ...extra.map(extraKey), ...[...archive.keys()].map((k) => 'archive:' + k)]
  const dismissed = new Set(later)
  const fresh = keys.some((k) => !dismissed.has(k))
  const postpone = () => {
    setLater(keys)
    localStorage.setItem(LATER, JSON.stringify(keys))
  }
  const review = () => {
    postpone()
    setOpen(items)
  }
  const refresh = () => void Promise.all(ids.map(resources.read))
  const again = () => {
    refresh()
    return Promise.all(ids.map(read))
  }
  const notice = fresh && !open && (
    <div role="status" className="tidy-card">
      <p>
        {archive.size > 0 && count === archive.size
          ? t('tidy.reviewCompleted', { n: archive.size })
          : extra.length || archive.size
            ? t('tidy.extraAsk', { n: count })
            : t('tidy.ask', { n: items.length })}
      </p>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button className="status-act" onClick={postpone}>
          {t('tidy.later')}
        </button>
        <button className="status-act" onClick={review}>
          {t('tidy.view')}
        </button>
      </div>
    </div>
  )
  const tool = (
    <div className="status-tool">
      <button aria-label={t('tidy.title')} title={t('tidy.title')} aria-haspopup="dialog" onClick={review}>
        <BroomIcon size={16} />
        {count > 0 && <span>{count}</span>}
      </button>
      {open && (
        <TidyDialog
          key={open.map(keyOf).join()}
          store={store}
          items={open}
          archive={archive}
          extra={extra}
          hosts={connected}
          refresh={refresh}
          errors={errors}
          onAgain={() => {
            setOpen(undefined)
            void again()
          }}
          onClose={() => {
            setOpen(undefined)
            void again()
          }}
        />
      )}
    </div>
  )
  return (
    <ArchiveReview value={{ archive, review }}>
      {children ? (
        children(tool, notice)
      ) : (
        <>
          {tool}
          {notice}
        </>
      )}
    </ArchiveReview>
  )
}

function TidyDialog(p: {
  extra: Extra[]
  hosts: HostSummary[]
  refresh: () => void
  store: PitterStore
  archive: Map<string, ArchiveCandidate>
  items: Item[]
  errors: string[]
  onAgain(): void
  onClose(): void
}) {
  const { t } = useI18n()
  const { store, items } = p
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  const put = (w: Item, row: Row) =>
    alive.current && setRows((all) => ({ ...all, [keyOf(w)]: { ...all[keyOf(w)], ...row } }))

  const hasDraft = (w: Item) => {
    const { drafts } = store.get()
    return store.worktreeTabs(w).some((id) => unsaved(drafts[id]))
  }
  /** Preselects only those with nothing to lose. Files that exist only in this folder are for the user to review and select. */
  const checked = (w: Item, check: RemovalCheck): Row => ({
    check,
    suggested:
      !p.archive.has(keyOf(w)) &&
      !blocked(check) &&
      !store.worktreeTabs(w).some((id) => id === store.get().activeTabId) &&
      !hasDraft(w) &&
      !needsForce(check, true, true),
  })

  useEffect(() => {
    alive.current = true
    // Checks one at a time so git reads do not pile up on the device.
    void (async () => {
      for (const w of items) {
        if (!alive.current) return
        await store.client.worktrees.checkRemoval(w.hostId, w.worktreeId).then(
          (c) => put(w, checked(w, c)),
          (e: unknown) => put(w, { error: errorMessage(e) }),
        )
      }
    })()
    return () => void (alive.current = false)
    // Checks only the list from when the dialog opened. If the list changes, key opens it anew.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const picked = (w: Item) => {
    const row = rows[keyOf(w)]
    return row?.picked ?? (!!row?.suggested && !p.archive.has(keyOf(w)))
  }
  const chosen = items.filter((w) => picked(w) && !rows[keyOf(w)]?.done)

  const finished = items.filter((w) => rows[keyOf(w)]?.done)
  const removed = finished.filter((w) => !rows[keyOf(w)]?.pending)
  const pending = finished.length - removed.length
  const closedTabs = finished.reduce((n, w) => n + (rows[keyOf(w)]?.closedTabs ?? 0), 0)
  const bytes = removed.every((w) => w.bytes !== undefined) ? removed.reduce((n, w) => n + (w.bytes ?? 0), 0) : 0

  /** Removes one. false means the user gave up unlocking, so the rest stop too. */
  const removeOne = async (w: Item, check: RemovalCheck): Promise<boolean> => {
    if (hasDraft(w)) {
      put(w, { picked: false, error: t('tidy.unsaved') })
      return true
    }
    const tabs = store.worktreeTabs(w)
    const reselect = store.unselectWorktree(w)
    try {
      const r = await store.client.worktrees.remove(w.hostId, {
        worktree: w.worktreeId,
        token: check.token,
        deleteBranch: true,
        force: needsForce(check, true, true),
        merged: true,
      })
      if (r.state === 'changed') {
        reselect()
        put(w, { check: r.check, picked: false, error: t('wt.changed') })
        return true
      }
      forgetWorkspace(store.client, { hostId: w.hostId, worktreeId: w.worktreeId })
      tabs.forEach(store.closeTab)
      const notes = [
        r.state === 'removing'
          ? t('wt.removing', { name: w.name })
          : r.branch === 'deleted'
            ? t('tidy.done')
            : t('tidy.branchKept'),
        ...(r.portsLeft?.length ? [t('tidy.portsLeft', { ports: r.portsLeft.join(', ') })] : []),
        ...(r.scriptSkipped ? [t('wt.archiveSkipped')] : []),
        ...(r.warning ? [serverText(r.warning)] : []),
      ]
      put(w, { done: true, pending: r.state === 'removing', closedTabs: tabs.length, result: notes.join(' · ') })
    } catch (e) {
      reselect()
      if (isDeclined(e)) return false
      const unknown = !(e instanceof ApiFailure) || e.error.code === 'outcome_unknown'
      put(w, { picked: false, error: unknown ? t('tidy.unknown') : refusedText(e.error, t) })
    }
    return true
  }
  const run = async () => {
    setBusy(true)
    for (const w of chosen) if (!(await removeOne(w, rows[keyOf(w)]!.check!))) break
    for (const id of new Set(chosen.map((w) => w.hostId))) void store.refreshTree(id)
    if (alive.current) setBusy(false)
  }

  return (
    <Frame
      title={t('tidy.title')}
      phone={false}
      onClose={p.onClose}
      footer={
        <>
          <Button phone={false} autoFocus onClick={p.onClose}>
            {t(finished.length ? 'pick.close' : 'add.cancel')}
          </Button>
          {items.length > 0 ? (
            (!finished.length || chosen.length > 0) && (
              <Button phone={false} kind="danger" disabled={busy || !chosen.length} onClick={() => void run()}>
                {busy ? t('wt.deleting') : t('tidy.run', { n: chosen.length })}
              </Button>
            )
          ) : (
            <Button phone={false} onClick={p.onAgain}>
              {t('tidy.refresh')}
            </Button>
          )}
        </>
      }
    >
      {!busy && finished.length > 0 && (
        <div aria-live="polite" style={{ display: 'grid', gap: 4 }}>
          {!!removed.length && <strong>{t('tidy.removedCount', { n: removed.length })}</strong>}
          {bytes > 0 && <span>{t('tidy.estimatedSpace', { size: sizeText(bytes) })}</span>}
          {pending > 0 && <span>{t('tidy.pendingCount', { n: pending })}</span>}
          {closedTabs > 0 && <span>{t('tidy.closedTabs', { n: closedTabs })}</span>}
        </div>
      )}
      {p.archive.size > 0 && (
        <section style={{ ...line, overflowWrap: 'anywhere' }}>
          <strong>{t('tidy.archive', { n: p.archive.size })}</strong>
          <ul style={{ paddingInlineStart: 18 }}>
            {[...p.archive].map(([key, a]) => (
              <li key={key}>
                {a.location}
                <small style={{ ...small, color: 'var(--muted)' }}>
                  {[...a.tickets, a.threads.length > 0 && t('tidy.threads', { n: a.threads.length })]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </li>
            ))}
          </ul>
          {t('tidy.reviewOnly')}
        </section>
      )}
      {(items.length > 0 || !p.archive.size) && <span style={line}>{t(items.length ? 'tidy.hint' : 'tidy.none')}</span>}
      <TidyResources api={store.client.worktrees} items={p.extra} hosts={p.hosts} refresh={p.refresh} />
      {p.errors.map((e) => (
        <span key={e} role="alert" style={{ ...line, color: 'var(--redtext)' }}>
          {e}
        </span>
      ))}
      {items.map((w) => (
        <TidyRow
          key={keyOf(w)}
          item={w}
          row={{ ...rows[keyOf(w)], picked: picked(w) }}
          candidate={p.archive.has(keyOf(w))}
          busy={busy}
          draft={hasDraft(w)}
          onPick={(picked) => put(w, { picked })}
        />
      ))}
    </Frame>
  )
}

function TidyRow(p: {
  candidate: boolean
  item: Item
  row: Row
  busy: boolean
  draft: boolean
  onPick(picked: boolean): void
}) {
  const { t } = useI18n()
  const { item: w, row: r, draft } = p
  const c = r.check
  return (
    <label style={{ ...line, display: 'flex', alignItems: 'flex-start', gap: 8 }}>
      <input
        type="checkbox"
        checked={!!r.picked}
        disabled={p.busy || !c || blocked(c) || r.done || draft}
        onChange={(e) => p.onPick(e.target.checked)}
        style={{ width: 15, height: 15, marginTop: 3, flex: 'none', accentColor: 'var(--accent)' }}
      />
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {w.repo} / {w.name}
        <small style={{ ...small, color: 'var(--muted)' }}>
          {[w.host, p.candidate && t('tidy.candidate'), w.pr && t('tidy.pr', { n: w.pr }), w.bytes && sizeText(w.bytes)]
            .filter(Boolean)
            .join(' · ')}
        </small>
        {!c && !r.error && <small style={small}>{t('wt.checking')}</small>}
        {c && !r.done && <Losses check={c} />}
        {!r.done && draft && <small style={{ ...small, color: 'var(--redtext)' }}>{t('tidy.unsaved')}</small>}
        {r.error && (
          <small role="alert" style={{ ...small, color: 'var(--redtext)' }}>
            {r.error}
          </small>
        )}
        {r.result && (
          <small role="status" style={small}>
            {r.result}
          </small>
        )}
      </span>
    </label>
  )
}

/** What will be shut down and which files lost by removing, or a notice that it cannot be removed. */
function Losses({ check: c }: { check: RemovalCheck }) {
  const { t } = useI18n()
  if (blocked(c)) return <small style={{ ...small, color: 'var(--redtext)' }}>{t('tidy.blocked')}</small>
  const files = c.localOnly
  const servers = c.servers ?? 0
  return (
    <>
      {servers + c.sessions + c.terminals > 0 && (
        <small style={small}>{t('tidy.closes', { servers, sessions: c.sessions, terminals: c.terminals })}</small>
      )}
      {(!files || files.count > 0 || !files.complete) && (
        <small style={{ ...small, color: 'var(--redtext)' }}>
          {files?.count ? t('wt.lost.localOnly', { n: files.count }) : t('wt.lost.unknown')}
          {files?.count ? `: ${files.samples.slice(0, 3).join(', ')}` : ''}
          {files && files.count > 3 ? ' …' : ''}
        </small>
      )}
    </>
  )
}

/** A state in which the server would refuse the cleanup. */
const blocked = (c: RemovalCheck) => c.changes > 0 || !c.complete || c.branch === null

const line = { fontSize: 13.5, lineHeight: 1.5 } as const
const small = { display: 'block', fontSize: 12 } as const
