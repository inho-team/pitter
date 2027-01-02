import type { DbConnection } from '@pitter/protocol'
import { useState } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DotsIcon, PlusIcon } from '../theme/icons.js'
import { EmptyState } from '../chrome/EmptyState.js'
import type { MenuItem } from '../chrome/tab-menu.js'
import { Frame, Button, CloseButton } from '../worktree/Frame.js'
import { DbForm } from './DbForm.js'
import './connections.css'

type Props = {
  store: PitterStore
  onOpened(): void
  onMenu(items: MenuItem[], x: number, y: number, keyboard: boolean): void
}

export function DbPanel({ store, onOpened, onMenu }: Props) {
  const { t } = useI18n()
  const list = usePitter(store, (s) => s.databases)
  const tabs = usePitter(store, (s) => s.tabs)
  const [editing, edit] = useState<DbConnection | null>()
  const [removing, remove] = useState<DbConnection>()
  const groups = Map.groupBy(
    list.toSorted((a, b) => a.name.localeCompare(b.name)),
    (c) => c.group ?? '',
  )
  const open = (db: DbConnection) => {
    store.openQuery(db)
    onOpened()
  }
  const drop = async (db: DbConnection) => {
    await store.client.database.remove(db.id)
    for (const tab of store.get().tabs) if (tab.kind === 'db-query' && tab.dbId === db.id) store.closeTab(tab.id)
    remove(undefined)
    await store.loadDatabases()
  }
  function row(c: DbConnection) {
    const last = tabs.findLast((x) => x.kind === 'db-query' && x.dbId === c.id)
    const state = last?.kind === 'db-query' ? last.status : 'closed'
    const menu: MenuItem[] = [
      { label: t('db.newQuery'), run: () => open(c) },
      { label: t('ssh.edit'), line: true, run: () => edit(c) },
      { label: t('ssh.remove'), line: true, danger: true, run: () => remove(c) },
    ]
    return (
      <div
        key={c.id}
        className="row cn-row"
        onContextMenu={(e) => {
          e.preventDefault()
          onMenu(menu, e.clientX, e.clientY, false)
        }}
      >
        <button className="cn-open" onClick={() => (last ? (store.activate(last.id), onOpened()) : open(c))}>
          <span className="cn-dot" role="img" data-state={state} aria-label={t(`ssh.state.${state}`)} />
          <span className="cn-text">
            <span className="cn-title">
              <span>{c.name}</span>
              {c.color && <span className="cn-swatch" style={{ background: c.color }} />}
              {c.production && <span className="cn-prod">{t('ssh.productionShort')}</span>}
            </span>
            <span className="cn-sub">
              <span aria-hidden="true">{t(`ssh.state.${state}`)} · </span>
              {c.database} · {c.user}@{c.host}:{c.port}
            </span>
          </span>
        </button>
        <button
          className="cn-icon hover-plus"
          aria-label={c.name + ' · ' + t('ssh.menu')}
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            onMenu(menu, box.left, box.bottom, e.detail === 0)
          }}
        >
          <DotsIcon size={14} />
        </button>
      </div>
    )
  }
  return (
    <>
      <div className="workspace-heading cn-heading">
        <h2>PostgreSQL</h2>
        <button className="cn-icon" aria-label={t('db.new')} onClick={() => edit(null)}>
          <PlusIcon size={14} />
        </button>
      </div>
      <div className="cn-list">
        {!list.length && (
          <EmptyState
            layout="stack"
            title={t('db.empty')}
            actions={
              <button className="cn-create" onClick={() => edit(null)}>
                {t('db.new')}
              </button>
            }
          >
            {t('db.emptyHint')}
          </EmptyState>
        )}
        {[...groups.keys()]
          .sort((a, b) => (a ? (b ? a.localeCompare(b) : -1) : 1))
          .map((name) => (
            <div key={name} role="group" aria-label={name || t('ssh.noGroup')}>
              {(name || groups.size > 1) && <div className="lbl cn-group">{name || t('ssh.noGroup')}</div>}
              {groups.get(name)?.map(row)}
            </div>
          ))}
      </div>
      {editing !== undefined && (
        <div className="kr">
          <DbForm store={store} db={editing} close={() => edit(undefined)} />
        </div>
      )}
      {removing && (
        <Frame
          title={t('ssh.remove')}
          phone={false}
          onClose={() => remove(undefined)}
          footer={
            <>
              <CloseButton phone={false} onClose={() => remove(undefined)} />
              <Button phone={false} kind="danger" onClick={() => void drop(removing).catch(store.notify)}>
                {t('ssh.remove')}
              </Button>
            </>
          }
        >
          <strong>{removing.name}</strong>
          {t('ssh.removeBody')}
        </Frame>
      )}
    </>
  )
}
