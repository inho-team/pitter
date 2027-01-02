import { TICKET_STATUSES, type TreeRepo, type WorktreeMove } from '@pitter/protocol'
import { useRef, useState } from 'react'
import { EngineMark } from '../agent/EngineMark.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { FixChecks } from '../git/FixChecks.js'
import { webUrl } from '../git/checks.js'
import { useI18n } from '../i18n/index.js'
import { STATUS_DOT } from '../ticket/tags.js'
import { StatusDot } from './CardGroups.js'
import { arrangeWorktrees, worktreeStatus, type WorktreeNode } from './worktree-lineage.js'

export function flatten(nodes: WorktreeNode[]): WorktreeNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children)])
}

export function boardCards(trees: Record<string, TreeRepo[]>) {
  return Object.entries(trees)
    .flatMap(([hostId, repos]) =>
      flatten(arrangeWorktrees(repos).flatMap((r) => r.roots)).map((node) => ({
        node,
        hostId,
        id: JSON.stringify([hostId, node.wt.id]),
        status: node.wt.board?.status ?? 'todo',
        order: node.wt.board?.order,
      })),
    )
    .map((c, i) => ({ ...c, order: c.order ?? i }))
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
}
type Card = ReturnType<typeof boardCards>[number]

export function dropOrder(cards: Card[], id: string, status: (typeof TICKET_STATUSES)[number], before?: string) {
  const col = cards.filter((c) => c.id !== id && c.status === status)
  const i = col.findIndex((c) => c.id === before)
  if (i < 0) return (col.at(-1)?.order ?? -1) + 1
  const next = col[i]!.order
  return i === 0 ? next - 1 : (next + col[i - 1]!.order) / 2
}

function BoardFix({ store, review }: { store: PitterStore; review: import('@pitter/protocol').WatchedReview }) {
  const pr = review.status.pr
  return pr ? <FixChecks store={store} worktree={review} pr={pr} checks={review.checks} /> : null
}
function positionOf(move: WorktreeMove | undefined, card: Card) {
  return move ? (move.status ?? '') : (card.node.wt.board?.status ?? '')
}

export function WorkBoardPane({ store }: { store: PitterStore }) {
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const agents = usePitter(store, (s) => s.agents)
  const reviews = usePitter(store, (s) => s.reviews)
  const dragging = useRef<Card | undefined>(undefined)
  const [over, setOver] = useState<(typeof TICKET_STATUSES)[number]>()
  const [pending, setPending] = useState<Map<string, WorktreeMove>>(new Map())
  const cards = boardCards(trees)
    .map((c) => {
      const move = pending.get(c.id)
      return move ? { ...c, status: move.status ?? 'todo', order: move.order ?? c.order } : c
    })
    .sort((a, b) => a.order - b.order)
  async function move(card: Card, status: (typeof TICKET_STATUSES)[number] | null, before?: string) {
    setOver(undefined)
    dragging.current = undefined
    if (before === card.id || pending.has(card.id)) return
    const input = { worktree: card.node.wt.id, status, order: dropOrder(cards, card.id, status ?? 'todo', before) }
    setPending((p) => new Map(p).set(card.id, input))
    try {
      await store.client.worktrees.move(card.hostId, input)
      await store.refreshTree(card.hostId)
    } catch (e) {
      store.notify(e)
    } finally {
      setPending((p) => {
        const next = new Map(p)
        next.delete(card.id)
        return next
      })
    }
  }
  return (
    <section
      aria-label={t('panel.workBoard')}
      style={{
        flex: 1,
        minWidth: 0,
        overflow: 'auto',
        display: 'grid',
        gridTemplateColumns: 'repeat(4,minmax(230px,1fr))',
        gap: 12,
        padding: 16,
        background: 'var(--panel)',
      }}
    >
      {TICKET_STATUSES.map((status) => {
        const col = cards.filter((c) => c.status === status)
        return (
          <div
            key={status}
            role="group"
            aria-label={t(`ticket.status.${status}`)}
            data-column={status}
            onDragOver={(e) => {
              e.preventDefault()
              setOver(status)
            }}
            onDrop={(e) => {
              e.preventDefault()
              if (dragging.current) void move(dragging.current, status)
            }}
            style={{
              borderRadius: 12,
              padding: 10,
              background: 'var(--bg)',
              border: '1px solid ' + (over === status ? 'var(--accent)' : 'var(--line)'),
            }}
          >
            <h3 style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, margin: '4px 2px 12px' }}>
              <span style={{ background: STATUS_DOT[status], borderRadius: '50%', width: 8, height: 8 }} />
              {t(`ticket.status.${status}`)} <span style={{ color: 'var(--muted)' }}>{col.length}</span>
            </h3>
            {col.map((card) => {
              const { node, hostId, id } = card
              const { wt, repo } = node
              const host = hosts.find((h) => h.id === hostId)
              const disabled = host?.state !== 'connected' || pending.has(id)
              const local = agents[hostId] ?? []
              const dot = worktreeStatus(node, local, true)
              const review = reviews.find(
                (r) => r.hostId === hostId && r.worktreeId === wt.id && r.status.branch === wt.branch,
              )
              const pr = review?.status.pr
              const link = wt.links?.find((l) => l.kind === 'pr')
              const href = webUrl(pr ? pr.url : link?.url)
              const ref = { hostId, worktreeId: wt.id }
              return (
                <article
                  key={id}
                  draggable={!disabled}
                  onDragStart={(e) => {
                    dragging.current = card
                    e.dataTransfer?.setData('text/plain', wt.displayName)
                  }}
                  onDragEnd={() => {
                    dragging.current = undefined
                    setOver(undefined)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    if (dragging.current) void move(dragging.current, status, id)
                  }}
                  style={{
                    marginBottom: 8,
                    padding: 12,
                    borderRadius: 8,
                    background: 'var(--panel)',
                    border: '1px solid var(--line2)',
                    display: 'grid',
                    gap: 8,
                    overflowWrap: 'anywhere',
                    opacity: disabled ? 0.65 : 1,
                  }}
                >
                  <button
                    disabled={disabled}
                    onClick={() => store.selectWorktree(ref)}
                    style={{ display: 'flex', gap: 7, alignItems: 'center', textAlign: 'left', fontWeight: 600 }}
                  >
                    {dot && <StatusDot status={dot} />}
                    {wt.displayName || wt.branch}
                  </button>
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {host?.name} · {repo.name} · {wt.branch}
                  </span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    {[...new Set(local.filter((a) => a.worktreeId === wt.id).map((a) => a.agent))].map((agent) => (
                      <EngineMark key={agent} agent={agent} size={15} />
                    ))}
                    {href && (
                      <a href={href} target="_blank" rel="noreferrer">
                        {pr ? '#' + pr.number : link?.key}
                      </a>
                    )}
                    <select
                      aria-label={wt.displayName || wt.branch}
                      disabled={disabled}
                      value={positionOf(pending.get(id), card)}
                      onChange={(e) =>
                        void move(card, (e.target.value || null) as (typeof TICKET_STATUSES)[number] | null)
                      }
                      style={{ marginLeft: 'auto', background: 'var(--panel)', color: 'var(--text)', minHeight: 30 }}
                    >
                      <option value="">{t('panel.unset')}</option>
                      {TICKET_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {t(`ticket.status.${s}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {!disabled && review && <BoardFix store={store} review={review} />}
                </article>
              )
            })}
          </div>
        )
      })}
    </section>
  )
}
