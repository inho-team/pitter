import { useEffect, useState } from 'react'
import type { GitCompare, GitStatus, Ticket } from '@pitter/protocol'
import { usePitter, type PitterStore, type WorktreeRef, type DiffSource } from '../api/store.js'
import { ChangeRow } from '../git/ChangeRow.js'
import { useI18n } from '../i18n/index.js'

type Props = {
  store: PitterStore
  ticket: Ticket
  afterSave?: (go: () => void) => void
}
type Place = { store: PitterStore; place: WorktreeRef; afterSave?: Props['afterSave'] }

function project(store: PitterStore, { hostId, worktreeId }: WorktreeRef) {
  const s = store.get()
  if (s.disconnected || !s.hosts.some((h) => h.id === hostId && h.state === 'connected')) return
  for (const repo of s.trees[hostId] ?? []) {
    if (repo.kind === 'krill' || repo.folderOnly) continue
    const w = repo.worktrees.find((w) => w.id === worktreeId)
    if (w) return repo.name + ' / ' + w.displayName
  }
}

function Files({ store, place, afterSave }: Place) {
  const { t } = useI18n()
  const { hostId, worktreeId } = place
  const [status, setStatus] = useState<GitStatus | null>()
  const [branch, setBranch] = useState<GitCompare | null>()
  useEffect(() => {
    let live = true
    const git = store.client.git
    void git.status(hostId, worktreeId).then(
      (s) => {
        if (live) setStatus(s)
      },
      () => {
        if (live) setStatus(null)
      },
    )
    void git.compare(hostId, worktreeId).then(
      (s) => {
        if (live) setBranch(s)
      },
      () => {
        if (live) setBranch(null)
      },
    )
    return () => {
      live = false
    }
  }, [store, hostId, worktreeId])
  const open = (path: string, diff: DiffSource) => {
    const go = () => {
      if (project(store, place)) store.openFile(place, path, diff)
    }
    if (afterSave) afterSave(go)
    else go()
  }
  return (
    <div style={{ maxHeight: 240, overflow: 'auto', minWidth: 0 }}>
      {status === undefined ? (
        t('git.loading')
      ) : status === null ? (
        t('ticket.noDiff')
      ) : (
        <>
          {status.incomplete && <div>{t('git.incomplete')}</div>}
          {!status.changes.length && !status.incomplete && <div>{t('git.noChanges')}</div>}
          {(['staged', 'unstaged', 'untracked'] as const).map((area) => {
            const files = status.changes.filter((c) => c.area === area)
            if (!files.length) return null
            return (
              <div key={area}>
                <b>
                  {t(area === 'staged' ? 'panel.staged' : area === 'unstaged' ? 'panel.unstaged' : 'ticket.untracked')}{' '}
                  ({files.length})
                </b>
                {files.map((c) => (
                  <ChangeRow key={c.path} change={c} onOpen={() => open(c.path, { staged: area === 'staged' })} />
                ))}
              </div>
            )
          })}
        </>
      )}
      {branch === undefined ? (
        t('compare.loading')
      ) : branch?.state === 'ready' ? (
        <>
          <b>
            {t(branch.files.length ? 'compare.files' : 'compare.none', { n: branch.files.length, base: branch.base })}
          </b>
          {branch.files.map((file) => (
            <ChangeRow
              key={file.path}
              change={file}
              onOpen={() =>
                open(file.path, {
                  base: branch.base,
                  head: branch.head,
                  mergeBase: branch.mergeBase,
                  ...(file.oldPath ? { oldPath: file.oldPath } : {}),
                })
              }
            />
          ))}
        </>
      ) : (
        <div>{t('compare.error')}</div>
      )}
    </div>
  )
}

function WorktreeChanges({ store, place, afterSave }: Place) {
  const { t } = useI18n()
  const label = usePitter(store, () => project(store, place))
  const [revision, refresh] = useState(0)
  if (!label) return <div>{t('ticket.noDiff')}</div>
  return (
    <section style={{ border: '1px solid var(--line2)', borderRadius: 8, padding: 10, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
        <strong style={{ overflowWrap: 'anywhere' }}>{label}</strong>
        <button type="button" className="room-link" onClick={() => refresh((n) => n + 1)}>
          {t('panel.refresh')}
        </button>
      </div>
      <Files key={revision} store={store} place={place} afterSave={afterSave} />
    </section>
  )
}

export function TicketChanges({ store, ticket, afterSave }: Props) {
  const refs: WorktreeRef[] = []
  const add = (ref?: WorktreeRef | null) => {
    if (ref) refs.push(ref)
  }
  add(ticket.session ?? ticket.workspace)
  for (const run of store.get().runs ?? []) {
    if (run.ticketId !== ticket.id) continue
    add(run.space)
    run.sessions?.forEach(add)
  }
  return <PlaceChanges store={store} refs={refs} afterSave={afterSave} />
}

export function PlaceChanges({
  store,
  refs,
  afterSave,
}: {
  store: PitterStore
  refs: WorktreeRef[]
  afterSave?: Props['afterSave']
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const [selected, select] = useState('')
  const places = new Map<string, WorktreeRef>()
  const add = (ref?: WorktreeRef | null) => {
    if (ref)
      places.set(JSON.stringify([ref.hostId, ref.worktreeId]), { hostId: ref.hostId, worktreeId: ref.worktreeId })
  }
  refs.forEach(add)
  if (!places.size) return null
  return (
    <details onToggle={(e) => setExpanded(e.currentTarget.open)} style={{ minWidth: 0, fontSize: 13 }}>
      <summary style={{ cursor: 'pointer', color: 'var(--accent)', paddingBlock: 6 }}>{t('ticket.changes')}</summary>
      {expanded && (
        <>
          <p>{t('ticket.liveChanges')}</p>
          {[...places].map(([key, place]) =>
            places.size === 1 || key === selected ? (
              <WorktreeChanges key={key} store={store} place={place} afterSave={afterSave} />
            ) : (
              <button type="button" className="room-link" key={key} onClick={() => select(key)}>
                {project(store, place) ?? t('ticket.noDiff')}
              </button>
            ),
          )}
        </>
      )}
    </details>
  )
}
