import { useDrive, views, type Client, type DriveUI, type Place } from './use-drive.js'
import { ext } from './drive-download.js'
import { driveFolder, type DriveStatus } from '@pitter/protocol'
import { useState, useEffect } from 'react'
import { useI18n } from '../i18n/index.js'
import { ApiFailure } from '../api/api-failure.js'
import { isDeclined } from '../admin/unlock.js'
import type { PitterStore } from '../api/store.js'
import { Frame, Button } from '../worktree/Frame.js'
import './drive.css'

const link = (id: string) => 'https://drive.google.com/open?id=' + encodeURIComponent(id)
export function DrivePanel({ store }: { store: PitterStore }) {
  const { t } = useI18n()
  const [status, set] = useState<DriveStatus>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const client = store.client.drive
  useEffect(
    () => () => {
      if (status?.connected && !status.manage) void client?.close().catch(() => undefined)
    },
    [status, client],
  )
  async function account(action: 'open' | 'connect' | 'disconnect') {
    if (!client) return
    wait(true)
    fail('')
    try {
      if (
        action === 'open' &&
        (await store.client.whoami()).kind === 'device' &&
        !(await store.client.unlock.gate.ask('unlock'))
      )
        return
      const result = await client.account(action)
      set(result)
    } catch (e) {
      if (!isDeclined(e)) fail(e instanceof ApiFailure ? e.message : t('drive.failed'))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <div className="workspace-heading cn-heading">
        <h2>Google Drive</h2>
      </div>
      <div className="cn-list drive">
        {!client ? (
          <p>{t('drive.host')}</p>
        ) : (
          <button disabled={busy} onClick={() => void account('open')}>
            {t('drive.open')}
          </button>
        )}
        {client &&
          status &&
          !status.connected &&
          (status.manage ? (
            <button disabled={busy} onClick={() => void account('connect')}>
              {t('drive.connect')}
            </button>
          ) : (
            <p>{t('drive.host')}</p>
          ))}
        {error && <p role="alert">{error}</p>}
        {status?.connected && client && (
          <Browser
            client={client}
            manage={status.manage}
            close={() => set(undefined)}
            disconnect={() => void account('disconnect')}
          />
        )}
      </div>
    </>
  )
}

function Browser({
  client,
  manage,
  close,
  disconnect,
}: {
  client: Client
  manage: boolean
  close(): void
  disconnect(): void
}) {
  const { t } = useI18n()
  const ui = useDrive(client, close)
  const { busy, message } = ui
  const phone = window.innerWidth < 640
  return (
    <Frame
      title="Google Drive"
      phone={phone}
      onClose={close}
      footer={
        <Button phone={phone} onClick={close}>
          {t('drive.close')}
        </Button>
      }
    >
      <fieldset className="drive" disabled={busy}>
        <Listing ui={ui} />
        <Actions ui={ui} />
        <Settings ui={ui} manage={manage} close={close} disconnect={disconnect} />
      </fieldset>
      {busy && <div role="status">{t('drive.busy')}</div>}
      {message && <div role="status">{message}</div>}
    </Frame>
  )
}

function Listing({ ui }: { ui: DriveUI }) {
  const { t } = useI18n()
  const { path, go, place, search, find, moving, move, change, run, load, data, busy, choose, select, edit, ask } = ui
  return (
    <>
      <div className="drive-actions">
        {path.length > 1 && <button onClick={() => go(path.slice(0, -1))}>{t('drive.up')}</button>}
        <select
          aria-label={t('drive.location')}
          value={path[0]!.view}
          onChange={(e) => {
            const view = e.target.value as Place['view']
            go([{ id: 'root', name: t(view === 'trash' ? 'drive.trashView' : `drive.${view}`), view }])
          }}
        >
          {views.map((view) => (
            <option key={view} value={view}>
              {t(view === 'trash' ? 'drive.trashView' : `drive.${view}`)}
            </option>
          ))}
        </select>
      </div>
      {path.length > 1 && <strong>{place.name}</strong>}
      {place.view !== 'drives' && (
        <form
          className="drive-actions"
          onSubmit={(e) => {
            e.preventDefault()
            void run(() => load())
          }}
        >
          <input
            type="search"
            placeholder={t('drive.search')}
            aria-label={t('drive.search')}
            value={search}
            onChange={(e) => find(e.target.value)}
          />
          <button>{t('drive.searchButton')}</button>
        </form>
      )}
      {moving && (
        <div className="drive-actions">
          <span>{moving.name}</span>
          {place.view === 'folder' && (
            <button onClick={() => change({ action: 'move', id: moving.id, to: place.id })}>
              {t('drive.moveHere')}
            </button>
          )}
          <button onClick={() => move(undefined)}>{t('add.cancel')}</button>
        </div>
      )}
      <div className="drive-files">
        {data.files.map((item) => (
          <div className="drive-row" key={item.id}>
            <button onClick={() => choose(item)}>
              <strong>{item.name}</strong>
              <small>
                {[
                  item.shortcutDetails
                    ? t('drive.shortcut')
                    : item.mimeType === driveFolder
                      ? t('drive.folderType')
                      : item.size && Number(item.size).toLocaleString() + ' B',
                  item.modifiedTime && new Date(item.modifiedTime).toLocaleString(),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </button>
            <button
              aria-label={t('drive.actions', { name: item.name })}
              onClick={() => {
                select(item)
                edit(item.name)
                ask(undefined)
              }}
            >
              •••
            </button>
          </div>
        ))}
        {!busy && !data.files.length && <p>{t('drive.empty')}</p>}
        {data.nextPageToken && (
          <button onClick={() => void run(() => load(data.nextPageToken))}>{t('drive.more')}</button>
        )}
      </div>
    </>
  )
}
function Actions({ ui }: { ui: DriveUI }) {
  const { t } = useI18n()
  const { input, upload, selected, select, edit, ask, change, run, say, download, name, move, place, replacingRef } = ui
  return (
    <>
      <input
        hidden
        ref={input}
        type="file"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) upload(file)
          e.target.value = ''
        }}
      />
      {selected ? (
        <div className="drive-actions">
          <strong>{selected.name}</strong>
          <button
            onClick={() => {
              select(undefined)
              edit('')
              ask(undefined)
            }}
          >
            {t('add.cancel')}
          </button>
          {selected.trashed ? (
            <button
              disabled={selected.capabilities?.canUntrash === false}
              onClick={() => change({ action: 'restore', id: selected.id })}
            >
              {t('drive.restore')}
            </button>
          ) : (
            <>
              <a href={link(selected.id)} target="_blank" rel="noreferrer">
                {t('drive.browser')}
              </a>
              <button
                onClick={() =>
                  void run(async () => {
                    await navigator.clipboard.writeText(link(selected.id))
                    say(t('drive.copied'))
                  })
                }
              >
                {t('drive.copy')}
              </button>
              {selected.mimeType !== driveFolder && !selected.shortcutDetails && (
                <>
                  <button disabled={selected.capabilities?.canDownload === false} onClick={() => download(selected)}>
                    {t('drive.download')}
                  </button>
                  {ext[selected.mimeType] ? (
                    <button onClick={() => download(selected, true)}>PDF</button>
                  ) : (
                    <button disabled={selected.capabilities?.canEdit === false} onClick={() => ask('replace')}>
                      {t('drive.replace')}
                    </button>
                  )}
                </>
              )}
              <input value={name} aria-label={t('drive.name')} onChange={(e) => edit(e.target.value)} />
              <button
                disabled={!name.trim() || name === selected.name || selected.capabilities?.canRename === false}
                onClick={() => change({ action: 'rename', id: selected.id, name })}
              >
                {t('drive.rename')}
              </button>
              <button
                onClick={() => {
                  move(selected)
                  select(undefined)
                  edit('')
                  ask(undefined)
                }}
              >
                {t('drive.move')}
              </button>
              <button disabled={selected.capabilities?.canTrash === false} onClick={() => ask('trash')}>
                {t('drive.trash')}
              </button>
            </>
          )}
        </div>
      ) : (
        place.view === 'folder' && (
          <div className="drive-actions">
            <button
              onClick={() => {
                replacingRef.current = undefined
                input.current?.click()
              }}
            >
              {t('drive.upload')}
            </button>
            <input
              value={name}
              placeholder={t('drive.name')}
              aria-label={t('drive.name')}
              onChange={(e) => edit(e.target.value)}
            />
            <button disabled={!name.trim()} onClick={() => change({ action: 'mkdir', id: place.id, name })}>
              {t('drive.mkdir')}
            </button>
          </div>
        )
      )}
    </>
  )
}
function Settings({
  ui,
  manage,
  close,
  disconnect,
}: {
  ui: DriveUI
  manage: boolean
  close(): void
  disconnect(): void
}) {
  const { t } = useI18n()
  const { path, place, data, change, ask, confirm, selected, replacingRef, input } = ui
  return (
    <>
      {manage && (
        <details>
          <summary>{t('drive.settings')}</summary>
          {path.length > 1 && place.view === 'folder' && (
            <label>
              {t('drive.grant')}
              <select
                value={data.mode ?? 'off'}
                onChange={(e) =>
                  change({ action: 'grant', id: place.id, mode: e.target.value as 'off' | 'read' | 'upload' })
                }
              >
                <option value="off">{t('drive.off')}</option>
                <option value="read">{t('drive.read')}</option>
                <option value="upload">{t('drive.write')}</option>
              </select>
            </label>
          )}
          <div className="drive-actions">
            <button onClick={() => ask('disconnect')}>{t('drive.disconnect')}</button>
            <a href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer">
              {t('drive.revoke')}
            </a>
          </div>
        </details>
      )}
      {confirm && (
        <div className="drive-actions">
          <span>{t(`drive.confirm.${confirm}`, { name: selected?.name ?? '' })}</span>
          <button onClick={() => ask(undefined)}>{t('add.cancel')}</button>
          <button
            onClick={() => {
              if (confirm === 'disconnect') {
                close()
                disconnect()
              } else if (confirm === 'trash' && selected) change({ action: 'trash', id: selected.id })
              else if (confirm === 'replace' && selected) {
                replacingRef.current = selected
                input.current?.click()
                ask(undefined)
              }
            }}
          >
            {t(`drive.${confirm}`)}
          </button>
        </div>
      )}
    </>
  )
}
