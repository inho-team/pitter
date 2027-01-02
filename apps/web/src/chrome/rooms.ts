import { keepPages, prependPage } from './room-history.js'
import { useI18n } from '../i18n/index.js'
import { emptyChannels, memoryCommand, type ChannelAction, type ChannelSnapshot } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PitterStore } from '../api/store.js'

/** Data and drafts shared by all channel tabs. */
export function useRooms(store: PitterStore) {
  const { client } = store
  const { t } = useI18n()
  const [data, setData] = useState(emptyChannels)
  const [loaded, setLoaded] = useState(false)
  const revision = useRef(-1)
  const [error, setError] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [dialog, edit] = useState<{ person?: string }>()
  const expanded = useRef(new Set<string>())
  const loading = useRef(new Set<string>())
  const earlier = async (roomId: string, before: string) => {
    if (!client.channels.earlier || loading.current.has(roomId)) return
    loading.current.add(roomId)
    try {
      const page = await client.channels.earlier(roomId, before)
      expanded.current.add(roomId)
      setData((prev) => prependPage(prev, roomId, before, page))
    } catch {
      store.notify(t('agent.olderFailed'), 'error')
    } finally {
      loading.current.delete(roomId)
    }
  }
  const accept = useCallback(
    (next: ChannelSnapshot) => {
      if (next.revision < revision.current) return
      revision.current = next.revision
      store.syncRooms(next.rooms)
      setData((prev) => keepPages(prev, next, expanded.current))
      setLoaded(true)
    },
    [store],
  )
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    let generation = 0
    async function refresh() {
      clearTimeout(timer)
      const current = ++generation
      try {
        const next = await client.channels.list(revision.current)
        if (disposed || current !== generation) return
        if (next) accept(next)
        setError(false)
      } catch {
        if (!disposed && current === generation) setError(true)
      }
      if (!disposed && current === generation) timer = setTimeout(() => void refresh(), document.hidden ? 8000 : 1600)
    }
    void refresh()
    const off = client.onReconnect(() => void refresh())
    return () => {
      off()
      disposed = true
      clearTimeout(timer)
    }
  }, [client, accept])
  const act = async (action: ChannelAction) => {
    const snapshot = await client.channels.act(action)
    if (action.kind === 'post' && action.roomId.startsWith('dm:')) {
      const command = memoryCommand(action.text)
      if (command) store.notify(t(command.op === 'remember' ? 'assistant.saved' : 'assistant.forgot'), 'info')
    }
    accept(snapshot)
    return snapshot
  }
  return {
    ...(client.channels.search ? { search: client.channels.search } : {}),
    ...(client.channels.earlier ? { earlier } : {}),
    data,
    loaded,
    act,
    error,
    drafts,
    setDrafts,
    dialog,
    edit,
  }
}

/** The room and thread one tab shows. */
export function roomAt(
  shared: ReturnType<typeof useRooms>,
  roomId?: string,
  thread?: string,
  reply: (thread: string | undefined) => void = () => {},
) {
  const { data, loaded, act, error, drafts, setDrafts, dialog, edit } = shared
  const room = data.rooms.find((r) => r.id === roomId)
  const dmId = roomId?.startsWith('dm:') ? roomId.slice(3) : undefined
  const key = JSON.stringify([roomId, thread])
  const draft = drafts[key] ?? ''
  const write = (text: string) => setDrafts((prev) => ({ ...prev, [key]: text }))
  const before = data.older?.find((x) => x.roomId === roomId)?.before
  const loadEarlier = roomId && before && shared.earlier ? () => shared.earlier?.(roomId, before) : undefined
  return {
    ...(shared.search ? { search: shared.search } : {}),
    ...(loadEarlier ? { loadEarlier } : {}),
    data,
    loaded,
    roomId,
    room,
    dmId,
    act,
    thread,
    reply,
    error,
    draft,
    write,
    dialog,
    edit,
  }
}
export type Rooms = ReturnType<typeof roomAt>
