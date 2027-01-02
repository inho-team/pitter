import { useState } from 'react'
import { FolderIcon, PlusIcon, CheckIcon } from '../theme/icons.js'
import { ActionButton } from '../theme/ActionButton.js'
import { DeleteConfirm } from '../theme/DeleteConfirm.js'
import { TextInput } from '../theme/field.js'
import { Select } from '../theme/pick.js'
import { Frame } from '../worktree/Frame.js'
import { RowMenu } from './RowMenu.js'
import { workspaceKey } from './panel-routing.js'
import type { AppModel } from './app/model.js'
import type { WorktreeRef } from '../api/store.js'

const storageKey = 'pitter.workspace-list.v1'
type List = { entries: Record<string, string | null>; current: string }
function read(): List {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (
      typeof data?.current === 'string' &&
      data.entries &&
      typeof data.entries === 'object' &&
      Object.values(data.entries).every((v) => v === null || typeof v === 'string')
    )
      return data
  } catch {
    /* Start with the available folders. */
  }
  return { entries: {}, current: '' }
}

export function useWorkspaceList(
  spaces: (WorktreeRef & { name: string; label: string; host: string; primary: boolean })[],
  model: AppModel,
) {
  const [list, set] = useState(read)
  const rows = spaces
    .filter((s) =>
      s.primary ? list.entries[workspaceKey(s)] !== null : typeof list.entries[workspaceKey(s)] === 'string',
    )
    .map((s) => ({ ...s, name: list.entries[workspaceKey(s)] || s.name }))
  const current = rows.find((s) => workspaceKey(s) === list.current)
  function write(next: List) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      set(next)
      return true
    } catch {
      model.store.notify(model.t('space.saveFailed'))
      return false
    }
  }
  function choose(key: string) {
    if (!write({ ...list, current: key })) return
    const row = rows.find((r) => workspaceKey(r) === key)
    if (row) model.chooseChannel(row)
    model.setFilter('')
    model.setLeftTab('spaces')
  }
  function update(old: string, key: string, name: string) {
    const entries = { ...list.entries }
    if (old) entries[old] = null
    if (key) entries[key] = name.trim()
    const changing = !!old && old === list.current
    if (!write({ entries, current: changing ? key : list.current })) return false
    if (changing && key) {
      const row = spaces.find((r) => workspaceKey(r) === key)
      if (row) model.chooseLaunchSpace(row)
    }
    return true
  }
  return { rows, current, choose, update, spaces }
}

export function WorkspaceList({ model, list }: { model: AppModel; list: ReturnType<typeof useWorkspaceList> }) {
  const { t, store, who, setAdding } = model
  const [form, edit] = useState<{ old: string; key: string; name: string; remove: boolean }>()
  const open = window.pitter?.openLocalProject
  const add = () => {
    const available = list.spaces.find((s) => !list.rows.some((r) => workspaceKey(r) === workspaceKey(s)))
    if (!available) {
      if (open) void open().catch(store.notify)
      else if (who?.kind !== 'device') setAdding(true)
      return
    }
    edit({ old: '', key: workspaceKey(available), name: '', remove: false })
  }
  const options = list.spaces.filter(
    (s) => !list.rows.some((r) => workspaceKey(r) === workspaceKey(s)) || workspaceKey(s) === form?.old,
  )
  const submit = () => {
    if (form && list.update(form.old, form.remove ? '' : form.key, form.name)) edit(undefined)
  }
  return (
    <>
      <div className="workspace-heading">
        <h2>{t('rail.workspaces')}</h2>
        <button
          className="heading-add"
          disabled={!open && who?.kind === 'device' && list.rows.length === list.spaces.length}
          aria-label={t('rail.register')}
          title={t('rail.register')}
          onClick={add}
        >
          <PlusIcon />
        </button>
      </div>
      <div className="ch-list">
        <button className="ch-row" aria-pressed={!list.current} onClick={() => list.choose('')}>
          {t('rail.global')}
        </button>
        {list.rows.map((row) => {
          const key = workspaceKey(row)
          const start = (remove: boolean) => edit({ old: key, key, name: row.name, remove })
          const selected = key === workspaceKey(list.current)
          return (
            <RowMenu
              key={key}
              name={row.name}
              items={[
                { label: t('rail.edit'), run: () => start(false) },
                { label: t('rail.remove'), danger: true, run: () => start(true) },
              ]}
            >
              <button className="ch-row" title={row.label} aria-pressed={selected} onClick={() => list.choose(key)}>
                {selected ? <CheckIcon /> : <FolderIcon />}
                <span>{row.name}</span>
                <small>{row.host}</small>
              </button>
            </RowMenu>
          )
        })}
      </div>
      {window.pitter?.openLocalProject && (
        <button className="ch-add" onClick={() => void window.pitter?.openLocalProject?.().catch(store.notify)}>
          <FolderIcon />
          {t('add.folder')}
        </button>
      )}
      {who?.kind !== 'device' && (
        <button className="ch-add" onClick={() => setAdding(true)}>
          <PlusIcon />
          {t('add.title')}
        </button>
      )}
      {form && (
        // Drawn at the app root. Inside the left list it would take the colors of the list.
        <Frame
          title={t(form.remove ? 'rail.remove' : form.old ? 'rail.edit' : 'rail.register')}
          phone={false}
          onClose={() => edit(undefined)}
          footer={
            form.remove ? (
              <DeleteConfirm
                question={t('rail.confirm')}
                action={t('rail.remove')}
                onCancel={() => edit(undefined)}
                onDelete={submit}
              />
            ) : (
              <>
                <ActionButton onClick={() => edit(undefined)}>{t('rail.cancel')}</ActionButton>
                <ActionButton variant="primary" disabled={!form.key} onClick={submit}>
                  {t('rail.save')}
                </ActionButton>
              </>
            )
          }
        >
          <form
            className="ui-form"
            onSubmit={(e) => {
              e.preventDefault()
              if (form.key) submit()
            }}
          >
            {form.remove ? (
              <strong>{form.name}</strong>
            ) : (
              <>
                <Select
                  label={t('rail.folder')}
                  value={form.key}
                  onChange={(key) => edit({ ...form, key })}
                  options={options.map((s) => ({ value: workspaceKey(s), label: s.name, sub: s.host }))}
                  hint={options.find((s) => workspaceKey(s) === form.key)?.label}
                />
                <TextInput
                  label={t('rail.name')}
                  value={form.name}
                  maxLength={80}
                  onChange={(name) => edit({ ...form, name })}
                />
              </>
            )}
          </form>
        </Frame>
      )}
    </>
  )
}
