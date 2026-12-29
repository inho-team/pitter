import { save, ext } from './drive-download.js'
import { driveFolder, type DriveItem, type DrivePage, type DriveQuery } from '@pitter/protocol'
import { useRef, useState, useEffect } from 'react'
import { useI18n } from '../i18n/index.js'
import { ApiFailure } from '../api/api-failure.js'
import { isLocked } from '../admin/unlock.js'
import type { PitterStore } from '../api/store.js'
export type Client = NonNullable<PitterStore['client']['drive']>
export const views = ['folder', 'shared', 'drives', 'trash'] as const
export type Place = { id: string; name: string; view: (typeof views)[number] }
export function useDrive(client: Client, close: () => void) {
  const { t } = useI18n()
  const [path, navigate] = useState<Place[]>([{ id: 'root', name: t('drive.folder'), view: 'folder' }])
  const place = path.at(-1)!
  const [data, show] = useState<DrivePage>({ files: [] })
  const [search, find] = useState('')
  const [selected, select] = useState<DriveItem>()
  const [moving, move] = useState<DriveItem>()
  const [name, edit] = useState('')
  const [confirm, ask] = useState<'trash' | 'disconnect' | 'replace' | undefined>()
  const [message, say] = useState('')
  const [busy, wait] = useState(true)
  const abort = useRef(new AbortController())
  const input = useRef<HTMLInputElement>(null)
  const replacingRef = useRef<DriveItem | undefined>(undefined)
  const go = (next: Place[]) => {
    show({ files: [] })
    wait(true)
    navigate(next)
    find('')
    select(undefined)
    edit('')
    ask(undefined)
  }
  async function run(fn: () => Promise<void>) {
    wait(true)
    say('')
    try {
      await fn()
    } catch (e) {
      if (isLocked(e)) {
        close()
        return
      }
      say(e instanceof ApiFailure ? e.message : t('drive.failed'))
    } finally {
      wait(false)
    }
  }
  async function load(page?: string) {
    const result = await client.files({ action: 'ls', id: place.id, view: place.view, search, page })
    show((prev) => (page ? { ...result, files: [...prev.files, ...result.files] } : result))
  }
  useEffect(() => {
    const current = new AbortController()
    abort.current = current
    void client
      .files({ action: 'ls', id: place.id, view: place.view })
      .then(
        (result) => {
          if (!current.signal.aborted) show(result)
        },
        (error) => {
          if (!current.signal.aborted) say(error instanceof ApiFailure ? error.message : t('drive.failed'))
        },
      )
      .finally(() => {
        if (!current.signal.aborted) wait(false)
      })
    return () => current.abort()
  }, [place, client, t])
  const change = (q: DriveQuery) =>
    void run(async () => {
      await client.files(q)
      select(undefined)
      ask(undefined)
      move(undefined)
      edit('')
      await load()
    })
  const choose = (item: DriveItem) =>
    void run(async () => {
      const file = item.shortcutDetails
        ? (await client.files({ action: 'info', id: item.shortcutDetails.targetId })).files[0]!
        : item
      if (file.mimeType === driveFolder && !file.trashed)
        return go([...path, { id: file.id, name: file.name, view: 'folder' }])
      select(file)
      edit(file.name)
      ask(undefined)
    })
  const upload = (file: File) =>
    void run(async () => {
      const item = replacingRef.current
      const q = item
        ? { action: 'replace' as const, id: item.id, size: file.size }
        : { action: 'upload' as const, id: place.id, name: file.name, size: file.size }
      await client.upload(q, file, abort.current.signal)
      select(undefined)
      edit('')
      ask(undefined)
      await load()
    })
  const download = (file: DriveItem, pdf = false) =>
    void run(async () => {
      const blob = await client.download(file.id, pdf, abort.current.signal)
      save(blob, file.name + (pdf ? '.pdf' : (ext[file.mimeType] ?? '')))
    })
  return {
    path,
    place,
    data,
    search,
    find,
    selected,
    select,
    moving,
    move,
    name,
    edit,
    confirm,
    ask,
    message,
    say,
    busy,
    input,
    replacingRef,
    go,
    run,
    load,
    change,
    choose,
    upload,
    download,
  }
}
export type DriveUI = ReturnType<typeof useDrive>
